// Tests of the WebSocket kernel (#27). They use only 127.0.0.1, on free ports.
// usage: npm run build && node --test test/impws.test.mjs
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { startKernel, originAllowed } from '../dist/imp-ws.mjs'

const LIMIT = { timeout: 20000 }
const CLI = fileURLToPath(new URL('../dist/impws.mjs', import.meta.url))
let kernel, logs = [], open = []

/** A client that keeps every frame; ask() gives the frames of one request, up to its last one. */
class Client {
  frames = []; seq = 0; waiting = []
  next() { return new Promise(ok => { this.waiting.push(ok) }) }
  static async open(url = kernel.url, options = {}) {
    let c = new Client(), ws = c.ws = new WebSocket(url, options)
    open.push(ws)
    ws.on('message', d => { c.frames.push(JSON.parse(d.toString())); for (let ok of c.waiting.splice(0)) ok() })
    await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no) })
    return c }
  post(msg_type, content = {}) {
    let header = { msg_id: `c-${++this.seq}`, msg_type, session: 'test' }
    this.ws.send(JSON.stringify({ header, parent_header: {}, metadata: {}, content }))
    return header }
  of(header) { return this.frames.filter(f => f.parent_header.msg_id === header.msg_id) }
  async answer(header) {
    let last = f => f.header.msg_type.endsWith('_reply') && f.header.msg_type !== 'execute_reply'
      || f.content.execution_state === 'idle'
    while (!this.of(header).some(last)) await this.next()
    return this.of(header) }
  ask(msg_type, content) { return this.answer(this.post(msg_type, content)) }
  run(code) { return this.ask('execute_request', { code }) }
  async text(code) {
    let fs = await this.run(code), r = fs.find(f => f.header.msg_type === 'execute_result')
    return r ? r.content.data['text/plain'] : 'ERROR ' + fs.find(f => f.header.msg_type === 'error').content.evalue }
}
const types = fs => fs.map(f => f.header.msg_type)

before(async () => { kernel = await startKernel({ port: 0, origins: ['https://ok.example'], log: l => logs.push(l) }) })
beforeEach(async () => { logs.length = 0; let c = await Client.open(); await c.ask('reset_request') })
after(async () => { for (let ws of open) ws.terminate(); await kernel.close() })

test('kernel_info_request', LIMIT, async () => {
  let c = await Client.open(), h = c.post('kernel_info_request'), [f, ...rest] = await c.answer(h)
  assert.equal(rest.length, 0)
  assert.deepEqual(Object.keys(f).sort(), ['content', 'header', 'metadata', 'parent_header'])
  assert.equal(f.header.msg_type, 'kernel_info_reply')
  assert.ok(f.header.msg_id && f.header.session)
  assert.deepEqual(f.parent_header, h)
  assert.deepEqual(f.metadata, {})
  assert.deepEqual(f.content, { status: 'ok', implementation: 'impws' }) })

test('execute ok: busy, result, reply, idle', LIMIT, async () => {
  let c = await Client.open(), h = c.post('execute_request', { code: '1 + 2' }), fs = await c.answer(h)
  let n = fs[1].content.execution_count
  assert.ok(Number.isInteger(n) && n > 0)
  assert.deepEqual(types(fs), ['status', 'execute_result', 'execute_reply', 'status'])
  assert.deepEqual(fs.map(f => f.content), [
    { execution_state: 'busy' },
    { execution_count: n, data: { 'text/plain': '3' } },
    { status: 'ok', execution_count: n },
    { execution_state: 'idle' }])
  for (let f of fs) assert.deepEqual(f.parent_header, h)
  assert.equal(new Set(fs.map(f => f.header.msg_id)).size, 4)
  assert.equal((await c.run('2'))[1].content.execution_count, n + 1) })

test('execute error: busy, error, reply, idle, and the kernel goes on', LIMIT, async () => {
  let c = await Client.open(), fs = await c.run('nosuchword'), msg = 'undefined word: nosuchword'
  let n = fs[2].content.execution_count
  assert.deepEqual(types(fs), ['status', 'error', 'execute_reply', 'status'])
  assert.deepEqual(fs.map(f => f.content), [
    { execution_state: 'busy' },
    { ename: 'ImplishError', evalue: msg, traceback: [msg] },
    { status: 'error', execution_count: n },
    { execution_state: 'idle' }])
  assert.equal(await c.text('2 + 2'), '4') })

test('read errors and bad code are errors', LIMIT, async () => {
  let c = await Client.open()
  assert.match(await c.text('[1 2'), /^ERROR .*unclosed delimiters/)
  assert.match(await c.text('[1 2)'), /^ERROR .*mismatched delimiters/)
  assert.match(await c.text('eval "null.x"'), /^ERROR Cannot read/)
  assert.match(await c.text('rln'), /^ERROR rln: this kernel has no input/)
  for (let content of [{}, { code: 5 }, null]) {
    let fs = await c.ask('execute_request', content)
    assert.deepEqual(types(fs), ['status', 'error', 'execute_reply', 'status']) }
  assert.equal(await c.text('1'), '1') })

test('output: echo, no value, many lines, text that is not ASCII', LIMIT, async () => {
  let c = await Client.open()
  assert.equal(await c.text('echo "a"; echo "b"; 7'), 'a\nb\n7')
  assert.equal(await c.text('echo "a"'), 'a')
  assert.equal(await c.text(''), '')
  assert.equal(await c.text('x: 5\nx + 1'), '6')
  assert.equal(await c.text('"\u00e9\u4e16"'), '"\u00e9\u4e16"')
  let fs = await c.run('echo "seen"; nosuchword')
  assert.deepEqual(types(fs), ['status', 'stream', 'error', 'execute_reply', 'status'])
  assert.deepEqual(fs[1].content, { name: 'stdout', text: 'seen\n' }) })

test('MIME types: a dictionary of strings with MIME keys', LIMIT, async () => {
  let c = await Client.open(), data = async code => (await c.run(code))[1].content.data
  assert.deepEqual(await data(':[`text/html "<b>hi</b>"; `image/png "AAAA"]'), { 'text/html': '<b>hi</b>', 'image/png': 'AAAA' })
  assert.deepEqual(await data('echo "e"; :[`text/plain "p"; `text/html "h"]'), { 'text/plain': 'e\np', 'text/html': 'h' })
  for (let code of [':[`a "b"]', ':[`text/html 5]', ':[`text/html "h"; `a "b"]'])
    assert.deepEqual(await data(code), { 'text/plain': code }) })

test('one environment over requests and connections', LIMIT, async () => {
  let a = await Client.open(), b = await Client.open()
  await a.run('n: 41')
  assert.equal(await b.text('n + 1'), '42')
  a.ws.close()
  assert.equal(await b.text('n'), '41') })

test('concurrent requests run one at a time, in order', LIMIT, async () => {
  let a = await Client.open(), b = await Client.open()
  let slow = 'eval "new Promise(ok => setTimeout(() => ok([\'INT\', null, 1]), 100))"'
  let hs = [a.post('execute_request', { code: `echo "slow"; ${slow}` }), a.post('execute_request', { code: 'echo "second"; 2' })]
  while (!a.of(hs[0]).length) await a.next()   // the first one is busy
  let other = b.text('echo "other"; 3')
  await b.ask('kernel_info_request')   // answered while code runs
  assert.equal(a.of(hs[0]).length, 1)
  await a.answer(hs[1])
  assert.deepEqual(a.frames.map(f => f.parent_header.msg_id), [...Array(4).fill(hs[0].msg_id), ...Array(4).fill(hs[1].msg_id)])
  assert.equal(a.of(hs[0])[1].content.data['text/plain'], 'slow\n1')
  assert.equal(a.of(hs[1])[1].content.data['text/plain'], 'second\n2')
  assert.equal(await other, 'other\n3') })

test('a client that leaves: its waiting requests are dropped, others go on', LIMIT, async () => {
  let a = await Client.open(), b = await Client.open()
  await b.run('gone: 0')
  let first = a.post('execute_request', { code: 'eval "new Promise(ok => setTimeout(() => ok([\'INT\', null, 1]), 200))"' })
  a.post('execute_request', { code: 'gone: 1' })
  while (!a.of(first).length) await a.next()
  await b.ask('kernel_info_request')
  a.ws.terminate()
  assert.equal(await b.text('gone'), '0') })

test('messages that are not requests are ignored', LIMIT, async () => {
  let c = await Client.open()
  for (let raw of ['not json', 'null', '[]', '5', '{}', '{"header":null}', '{"header":{"msg_type":"nope"}}', '{"header":{}}']) c.ws.send(raw)
  assert.equal(await c.text('1'), '1')
  assert.equal(c.frames.length, 4)
  assert.equal(logs.length, 8) })

test('an invalid frame closes only its own connection', LIMIT, async () => {
  let a = await Client.open(), b = await Client.open()
  a.ws.on('error', () => {})
  a.ws._socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff]))
  await new Promise(ok => a.ws.once('close', ok))
  assert.equal(await b.text('1'), '1') })

test('reset, snapshot and restore', LIMIT, async () => {
  let c = await Client.open(), id = async () => (await c.ask('snapshot_request'))[0].content.snapshot
  await c.run('a: 1')
  let one = await id()
  await c.run('a: 2; b: 3; ok: 9')
  let two = await id()
  assert.deepEqual((await c.ask('restore_request', { snapshot: one }))[0].content, { status: 'ok', snapshot: one })
  assert.equal(await c.text('a'), '1')
  assert.equal(await c.text('b'), 'ERROR undefined word: b')
  await c.run('a: 7')
  await c.ask('restore_request', { snapshot: one })
  assert.equal(await c.text('a'), '1')
  await c.ask('restore_request', { snapshot: two })
  assert.equal(await c.text('a + b + ok'), '14')
  assert.deepEqual((await c.ask('reset_request'))[0].content, { status: 'ok' })
  assert.equal(await c.text('a'), 'ERROR undefined word: a')
  assert.equal(await c.text('ok'), '')
  // the built-in words still see the live environment
  await c.run('zed: 1')
  assert.match(await c.text('words'), /`zed\b/)
  await c.ask('restore_request', { snapshot: two })
  assert.equal(await c.text('a'), '2') })

test('restore of an unknown snapshot changes nothing', LIMIT, async () => {
  let a = await Client.open(), b = await Client.open()
  await a.run('a: 1')
  let mine = (await a.ask('snapshot_request'))[0].content.snapshot
  for (let content of [{ snapshot: 99 }, {}, { snapshot: '__proto__' }]) {
    let r = (await a.ask('restore_request', content))[0].content
    assert.equal(r.status, 'error')
    assert.match(r.evalue, /no such snapshot/) }
  assert.equal((await b.ask('restore_request', { snapshot: mine }))[0].content.status, 'error')
  assert.equal(await a.text('a'), '1') })

test('origins: only known web pages may connect', LIMIT, async () => {
  for (let o of [undefined, 'http://localhost:5173', 'http://127.0.0.1', 'http://[::1]:80', 'https://web.minavo.app'])
    assert.ok(originAllowed(o), String(o))
  for (let o of ['', 'null', 'https://evil.example', 'https://evilminavo.app', 'http://web.minavo.app', 'https://web.minavo.app.evil.example',
    'http://localhost.evil.example', 'http://127.0.0.1.evil.example', 'http://localhost:1@evil.example'])
    assert.ok(!originAllowed(o), o)
  await Client.open(kernel.url, { origin: 'https://ok.example' })
  await assert.rejects(Client.open(kernel.url, { origin: 'https://evil.example' }), /403/)
  assert.match(logs.at(-1), /evil\.example/) })

/** Runs the command line until it prints a line or exits. */
function cli(args, env = {}) {
  let p = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH, ...env }, timeout: 15000 }), out = '', err = ''
  p.stderr.on('data', d => { err += d })
  let exited = new Promise(ok => p.on('close', code => ok(code)))
  let listening = new Promise(ok => { p.stdout.on('data', d => { out += d; if (out.includes('\n')) ok() }); exited.then(ok) })
  return { p, exited, listening, out: () => out, err: () => err } }

const freePort = async () => { let k = await startKernel({ port: 0 }); await k.close(); return k.port }

test('command line: the port and origins from flags or the environment', LIMIT, async () => {
  let [one, two, other] = [await freePort(), await freePort(), await freePort()]
  for (let [args, env, port] of [
    [['--port', String(one), '--origin', 'https://Mine.example/'], { IMPWS_PORT: String(other) }, one],
    [[], { IMPWS_PORT: String(two), IMPWS_ORIGINS: 'https://a.example, https://mine.example' }, two]]) {
    let r = cli(args, env)
    try {
      await r.listening
      assert.equal(r.out(), `impws listening on ws://127.0.0.1:${port}\n`, r.err())
      let c = await Client.open(`ws://127.0.0.1:${port}`, { origin: 'https://mine.example' })
      assert.equal(await c.text('6 * 7'), '42') }
    finally { r.p.kill(); await r.exited } }})

test('command line: bad arguments and a port in use', LIMIT, async () => {
  for (let args of [['--port', 'x'], ['--port', '65536'], ['--port', ''], ['--nope']]) {
    let r = cli(args)
    assert.equal(await r.exited, 2, args.join(' '))
    assert.match(r.err(), /^impws: /) }
  let r = cli(['--port', String(kernel.port)])
  assert.equal(await r.exited, 1)
  assert.match(r.err(), new RegExp(`port ${kernel.port} is in use`))
  let h = cli(['--help'])
  assert.equal(await h.exited, 0)
  assert.match(h.out(), /usage: impws/) })
