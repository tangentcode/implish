/** Implish WebSocket kernel ("impws")
 * Lets a client such as Minavo's browser REPL run implish code on this machine.
 * Speaks a small Jupyter-shaped JSON subset over a WebSocket: see docs/impws.md.
 * The command line is in impws.mts.
 */
import { randomUUID } from 'crypto'
import type { AddressInfo } from 'net'
import { WebSocketServer, WebSocket } from 'ws'
import { ImpT, ImpVal, SymTable } from './imp-core.mjs'
import { ImpLoader } from './imp-load.mjs'
import { impShow } from './imp-show.mjs'
import { impEval, impWords, setInputProvider, setOutputProvider } from './imp-eval.mjs'

export const HOST = '127.0.0.1'      // never any other interface: the kernel can run any code
export const DEFAULT_PORT = 4445     // the kernel port that Minavo tries first

// Any web page may open a WebSocket to 127.0.0.1, and implish code can read
// files and run JavaScript. So a browser page must come from a known origin.
const TRUSTED_ORIGINS = ['https://minavo.app', 'https://web.minavo.app', 'https://work.minavo.app']
const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

/** Programs other than browsers send no Origin header, and are let in. */
export function originAllowed(origin: string | undefined, extra: string[] = []): boolean {
  return origin === undefined || LOOPBACK_ORIGIN.test(origin)
    || TRUSTED_ORIGINS.includes(origin) || extra.includes(origin) }

type MimeBundle = Record<string, string>
type Result = { ok: true, data: MimeBundle } | { ok: false, message: string, output: string }

const MIME_KEY = /^(text|image|audio|video|application)\/[\w.+-]+$/
const errText = (e: unknown): string => e instanceof Error ? e.message : String(e)

/** Echoed lines and the value become text/plain. A dictionary whose keys are
 * all MIME types and whose values are all strings is a rich result: it has
 * text/plain only if it gives one or something was echoed. */
export function mimeBundle(value: ImpVal, output: string): MimeBundle {
  let data: MimeBundle = {}, rich = false, text = value[0] === ImpT.NIL ? '' : impShow(value)
  if (value[0] === ImpT.DCT) {
    let entries = [...value[2]]
    if (entries.length && entries.every(([k, v]) => MIME_KEY.test(k) && (v[0] === ImpT.STR || v[0] === ImpT.MLS))) {
      for (let [k, v] of entries) data[k] = v[2] as string
      rich = true
      text = data['text/plain'] ?? '' }}
  let plain = [output, text].filter(s => s !== '').join('\n')
  if (plain || !rich) data['text/plain'] = plain
  return data }

/** The interpreter state. impWords is one global dictionary, so a process has
 * one environment, shared by every connection, as in a Jupyter kernel. */
class Interpreter {
  count = 0
  private symtbl = new SymTable()    // one table for all requests, as in the REPL
  private clean = { ...impWords }
  private tail: Promise<unknown> = Promise.resolve()

  /** Runs jobs one at a time, in order of arrival: they share the words and the output. */
  queue(job: () => void | Promise<void>): Promise<void> {
    let run = this.tail.then(job)
    this.tail = run.catch(e => console.error('impws:', errText(e)))
    return run.catch(() => {}) }

  async run(code: string): Promise<Result> {
    let lines: string[] = []
    setOutputProvider({ writeLine: text => { lines.push(text) } })
    try {
      let loader = new ImpLoader()
      loader.symtbl = this.symtbl
      let open = loader.send(code).tree.stack.length   // before read(), which clears it
      let tree = loader.read()
      if (tree[0] === ImpT.ERR) throw tree[2]
      if (open) throw 'failed to read: mismatched delimiters'   // e.g. `[1 2)`
      let value = await impEval(tree)
      if (value[0] === ImpT.ERR) throw value[2]
      return { ok: true, data: mimeBundle(value, lines.join('\n')) }}
    catch (e) { return { ok: false, message: errText(e), output: lines.join('\n') }}}

  // Values are never changed in place, so a shallow copy of the words is a full
  // snapshot. The dictionary itself must stay: the built-in words refer to it.
  snapshot(): Record<string, ImpVal> { return { ...impWords } }
  restore(snap: Record<string, ImpVal>): void {
    for (let k of Object.keys(impWords)) delete impWords[k]
    Object.assign(impWords, snap) }
  reset(): void { this.restore(this.clean) }
}

let interpreter: Interpreter | null = null

export type KernelOptions = { port?: number, origins?: string[], log?: (line: string) => void }
export type Kernel = { port: number, url: string, close(): Promise<void> }

/** Starts the server. Rejects if the port is in use. Port 0 takes any free port. */
export function startKernel({ port = DEFAULT_PORT, origins = [], log = () => {} }: KernelOptions = {}): Promise<Kernel> {
  let imp = interpreter ??= new Interpreter()
  // The terminal of the server is not the user's REPL, so `rln` must not wait for it.
  setInputProvider({ readLine: async () => { throw 'rln: this kernel has no input' } })

  let server = new WebSocketServer({
    host: HOST, port,
    verifyClient: ({ origin }: { origin?: string }, done: (ok: boolean, code?: number, why?: string) => void) => {
      if (originAllowed(origin, origins)) return done(true)
      log(`refused a page from ${JSON.stringify(origin)} (to allow it: --origin ${JSON.stringify(origin)})`)
      done(false, 403, 'Origin not allowed') }})
  server.on('connection', ws => serve(ws, imp, log))

  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.once('listening', () => {
      server.off('error', fail)
      server.on('error', e => log(errText(e)))
      let { port } = server.address() as AddressInfo
      ok({ port, url: `ws://${HOST}:${port}`,
        close: () => new Promise(done => {
          for (let c of server.clients) c.terminate()
          server.close(() => done()) })})})})}

const isObject = (x: any): boolean => typeof x === 'object' && x !== null && !Array.isArray(x)

/** Handles the messages of one connection. */
function serve(ws: WebSocket, imp: Interpreter, log: (line: string) => void): void {
  let session = `impws-${randomUUID()}`, sent = 0
  let snapshots = new Map<number, Record<string, ImpVal>>()   // freed with the connection

  ws.on('error', e => log(errText(e)))   // e.g. an invalid frame; ws then closes the connection
  ws.on('message', raw => {
    let msg: any
    try { msg = JSON.parse(raw.toString()) } catch { log('ignored a message that is not JSON'); return }
    if (!isObject(msg) || !isObject(msg.header)) { log('ignored a message with no header'); return }
    let content = isObject(msg.content) ? msg.content : {}

    let send = (msg_type: string, content: object): void => {
      if (ws.readyState !== WebSocket.OPEN) return
      ws.send(JSON.stringify({
        header: { msg_id: `${session}-${++sent}`, msg_type, session },
        parent_header: msg.header, metadata: {}, content })) }
    let fail = (message: string) => ({ ename: 'ImplishError', evalue: message, traceback: [message] })
    // A client that is gone cannot see the answer, so its waiting requests are dropped.
    let queue = (job: () => void | Promise<void>): void => {
      imp.queue(() => ws.readyState === WebSocket.OPEN ? job() : undefined) }

    switch (msg.header.msg_type) {
      case 'kernel_info_request':   // answered at once, also while code runs
        return send('kernel_info_reply', { status: 'ok', implementation: 'impws' })

      case 'execute_request': return queue(async () => {
        let execution_count = ++imp.count
        send('status', { execution_state: 'busy' })
        let r: Result = typeof content.code === 'string' ? await imp.run(content.code)
          : { ok: false, message: 'execute_request: content.code must be a string', output: '' }
        if (r.ok) send('execute_result', { execution_count, data: r.data })
        else {
          if (r.output) send('stream', { name: 'stdout', text: r.output + '\n' })
          send('error', fail(r.message)) }
        send('execute_reply', { status: r.ok ? 'ok' : 'error', execution_count })
        send('status', { execution_state: 'idle' }) })

      case 'reset_request': return queue(() => {
        imp.reset()
        send('reset_reply', { status: 'ok' }) })

      case 'snapshot_request': return queue(() => {
        let snapshot = snapshots.size + 1
        snapshots.set(snapshot, imp.snapshot())
        send('snapshot_reply', { status: 'ok', snapshot }) })

      case 'restore_request': return queue(() => {
        let snap = snapshots.get(content.snapshot)
        if (!snap) return send('restore_reply', { status: 'error', ...fail(`no such snapshot: ${JSON.stringify(content.snapshot)}`) })
        imp.restore(snap)
        send('restore_reply', { status: 'ok', snapshot: content.snapshot }) })

      default: log(`ignored msg_type ${JSON.stringify(msg.header.msg_type)}`) }})}
