#!/usr/bin/env node
// Runs the IK tests: every TEST heading in ik/test/*.org and prim-tests.org goes through the
// quiet IK REPL. The format is the same as in test/run-org-tests.mjs, which
// always runs the implish REPL.
//
// usage: node ik/test/run-ik-tests.mjs [file.org ...]   (default: all)

import { spawnSync } from 'child_process'
import { readFileSync, readdirSync } from 'fs'
import { fileURLToPath } from 'url'
import * as path from 'path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const files = process.argv.length > 2 ? process.argv.slice(2).map(f => path.resolve(f))
  // The tests of the shared primitives must give the same results in IK.
  : [path.join(root, 'prim-tests.org'),
     ...readdirSync(here).filter(f => f.endsWith('.org')).sort().map(f => path.join(here, f))]

function parseTests(file) {
  const tests = []
  let cur = null, inSrc = false
  readFileSync(file, 'utf-8').split('\n').forEach((line, i) => {
    const m = /^\*+ (\S+) ([^ :]+)/.exec(line)
    if (m) {
      cur = m[1] === 'TEST' ? {where: `${path.relative(root, file)}:${i + 1}`, name: m[2], input: [], want: []} : null
      if (cur) tests.push(cur)
    } else if (/^#\+begin_src/.test(line)) inSrc = true
    else if (/^#\+end_src/.test(line)) inSrc = false
    else if (cur && inSrc && !line.startsWith('#')) {
      if (line.startsWith('> ')) cur.input.push(line.slice(2))
      else cur.want.push(line)
    }
  })
  return tests
}

let passed = 0, total = 0
for (const file of files) {
  const tests = parseTests(file)
  const input = tests.map(t => ['/reset', ...t.input, ''].join('\n')).join('')
  const r = spawnSync(process.execPath, ['dist/ik/ik-cmd.mjs', '-q'],
    {cwd: root, input, encoding: 'utf-8', timeout: 60000})
  if (r.error) throw r.error
  if (r.status !== 0) { console.log(r.stderr); process.exit(1) }
  const outs = r.stdout.split(/^Ready\.\n/m).slice(1)
  tests.forEach((t, i) => {
    total++
    const want = t.want.join('\n').trimEnd(), got = (outs[i] ?? '').trimEnd()
    if (got === want) { passed++; return }
    const show = s => s.split('\n').map(l => '    ' + l).join('\n')
    console.log(`FAIL ${t.where} ${t.name}\n  input:\n${show(t.input.join('\n'))}\n  expected:\n${show(want)}\n  got:\n${show(got)}`)
  })
}
console.log(`${passed}/${total} IK tests passed`)
process.exit(total > 0 && passed === total ? 0 : 1)
