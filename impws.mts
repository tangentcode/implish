#!/usr/bin/env node
// Command line of the implish WebSocket kernel. See docs/impws.md.
import { parseArgs } from 'util'
import { DEFAULT_PORT, startKernel } from './imp-ws.mjs'

const USAGE = `usage: impws [--port N] [--origin URL]...

Runs an implish kernel at ws://127.0.0.1:N for a REPL in the browser.

  -p, --port N      the port (default: $IMPWS_PORT, else ${DEFAULT_PORT}; 0 takes any free port)
  --origin URL      also let web pages from this origin connect, e.g. https://example.com
                    (repeatable; $IMPWS_ORIGINS is a comma-separated list)
  -h, --help        show this text`

function die(why: string, code: number): never {
  console.error(`impws: ${why}`)
  process.exit(code) }

function readArgs() {
  try {
    return parseArgs({ options: {
      port: { type: 'string', short: 'p' },
      origin: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' } }}).values }
  catch (e: any) { die(`${e.message}\n\n${USAGE}`, 2) }}

const args = readArgs()
if (args.help) { console.log(USAGE); process.exit(0) }

const portText = args.port ?? (process.env.IMPWS_PORT || String(DEFAULT_PORT))
const port = /^\d{1,5}$/.test(portText) ? Number(portText) : NaN
if (!(port <= 65535)) die(`the port must be a number from 0 to 65535, not ${JSON.stringify(portText)}`, 2)

const origins = [...args.origin ?? [], ...(process.env.IMPWS_ORIGINS ?? '').split(',')]
  .map(o => o.trim().replace(/\/$/, '').toLowerCase()).filter(o => o !== '')

// No SIGINT handler: the default one also stops implish code that never ends.
try {
  const kernel = await startKernel({ port, origins, log: line => console.error(`impws: ${line}`) })
  console.log(`impws listening on ${kernel.url}`) }
catch (e: any) {
  die(e.code === 'EADDRINUSE' ? `port ${port} is in use; choose another one with --port` : e.message, 1) }
