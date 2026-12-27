#!/usr/bin/env node
// run-tests.mjs : the tests of B4K. b4k/test runs this after a build.
//
// 1. static checks of b4k.b4a: it defines no word that imp.b4a, mm.b4a or
//    pre.b4a has (so it can't hide a shared primitive), other than
//    imp-eval; and each forward reference has a definition after it (b4i
//    does not report one that has none: the vm jumps to a wrong address)
// 2. b4k-tests.org and b4k-only-tests.org on each vm: the Rust b4i, the
//    Pascal b4i if there is one, and b4's js vm
// 3. b4k-tests.org on IK, if there is one: ik/ik here, or IK=path/to/ik
// 4. nesting: deeper and deeper code gives an answer or an error, and
//    never stops the vm
// 5. memory: each allocation of many lines fails in turn. the line must
//    say so, leave no memory in use, and leave the variables as they were
// 6. implish on b4 is still left to right
//
// b4/imp-b4.mjs reports a dirty vm stack, memory still in use and a dead
// vm on stderr. so each run must print nothing there, and exit 0.
//
// env: B4K_B4I, the Rust b4i (b4k/test sets it). B4, the b4 checkout.
// B4I_PAS, the Pascal b4i (default $B4/imp/pas/b4i). IK.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(here)
const tmp = path.join(root, '.tmp')
mkdirSync(tmp, { recursive: true })
const B4 = process.env.B4 || path.join(os.homedir(), 'ver', 'b4')
const RUST = process.env.B4K_B4I || path.join(root, '.b4-build', 'release', 'b4i')
const PASCAL = process.env.B4I_PAS || path.join(B4, 'imp', 'pas', 'b4i')
const read = f => readFileSync(f, 'utf8')

const totals = []
let failed = false
function section(name, results) {        // results: [ok, message] pairs
  const bad = results.filter(r => !r[0])
  for (const [, msg] of bad.slice(0, 10)) console.log(`FAIL ${name}: ${msg}`)
  if (bad.length || !results.length) failed = true
  totals.push(`  ${name}: ${results.length - bad.length}/${results.length}`)
}

// run lines through a repl; returns the output, or stops at a vm failure
function repl(cmd, lines, env = {}) {
  const r = spawnSync(cmd, ['-q'], { cwd: root, input: lines.map(l => l + '\n').join(''),
    env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 300000 })
  const problem = r.error ? String(r.error) : r.stderr || (r.status !== 0 ? `exit ${r.status}` : '')
  return { out: r.stdout ?? '', problem: problem.slice(0, 400) }
}

// ---- 1. static checks

const code = f => read(f).split('\n').map(l => l.replace(/(^|\s)#.*/, '')).join('\n')
const labels = src => [...src.matchAll(/^\s*:([^\s\d]\S*)|\s:([a-z]\S*)/gm)].map(m => ({ name: m[1] ?? m[2], at: m.index }))
{
  const src = code(path.join(here, 'b4k.b4a')), mine = labels(src), results = []
  const shared = new Set([path.join(B4, 'b4a', 'pre.b4a'), path.join(root, 'b4', 'mm.b4a'), path.join(root, 'b4', 'imp.b4a')]
    .flatMap(f => labels(code(f)).map(l => l.name)))
  for (const { name } of mine)
    results.push([name === 'imp-eval' || !shared.has(name), `${name} is defined in the shared code too`])
  for (const m of src.matchAll(/\s>([a-z]\S*)/g))
    results.push([mine.some(l => l.name === m[1] && l.at > m.index), `>${m[1]} has no definition after it`])
  const end = spawnSync(path.join(here, 'b4i-k'), ['-a', path.join(B4, 'b4a', 'pre.b4a'), '-a', path.join(root, 'b4', 'mm.b4a'), '-a', path.join(root, 'b4', 'imp.b4a')],
    { env: { ...process.env, B4K_B4I: RUST }, input: '@_ ?d\n/q\n', encoding: 'utf8' }).stdout
  const addr = parseInt(/ds: \[([0-9A-F]+)\]/.exec(end)?.[1], 16)
  results.push([addr < 0x8000, `the code must end below $8000, where the source line goes: ${end}`])
  section('static checks', results)
}

// ---- 2 and 3. the org suites

function parse(file) {
  const tests = []
  let on = false
  for (const l of read(path.join(here, file)).split('\n')) {
    if (l.startsWith('* TEST ')) tests.push({ name: l.slice(7).split(' ')[0], input: [], want: '' })
    else if (l.startsWith('#+begin_src')) on = true
    else if (l.startsWith('#+end_src')) on = false
    else if (on && l.startsWith('>')) tests.at(-1).input.push(l.replace(/^> ?/, ''))
    else if (on) tests.at(-1).want += l + '\n'
  }
  return tests
}
function suite(label, file, cmd, env) {
  const tests = parse(file)
  const { out, problem } = repl(cmd, tests.flatMap(t => ['/reset', ...t.input]), env)
  const got = out.split(/^Ready\.\n/m).slice(1)
  const results = tests.map((t, i) => [got[i] === t.want,
    `${t.name}\n--- expected\n${t.want}--- actual\n${got[i]}`])
  if (problem) results.push([false, problem])
  section(`${label} ${file}`, results)
}

const b4k = path.join(here, 'b4k')
const vms = [['rust', b4k, { B4I: RUST }]]
if (existsSync(PASCAL)) vms.push(['pascal', b4k, { B4I: PASCAL }])
else console.log(`skipped: no Pascal b4i at ${PASCAL}`)
{
  // the js vm runs a ram image, made with the same files
  const image = path.join(tmp, 'b4k-image.json')
  const r = spawnSync('node', [path.join(root, 'b4', 'mkimage.mjs'), image],
    { env: { ...process.env, B4, B4I: path.join(here, 'b4i-k'), B4K_B4I: RUST }, encoding: 'utf8' })
  if (r.status === 0) vms.push(['js', path.join(root, 'b4', 'imp-b4-js'), { IMP_B4_IMAGE: image }])
  else section('js image', [[false, r.stderr]])
}
for (const [name, cmd, env] of vms)
  for (const file of ['b4k-tests.org', 'b4k-only-tests.org']) suite(name, file, cmd, env)

const ik = process.env.IK || path.join(root, 'ik', 'ik')
if (existsSync(ik)) suite('IK', 'b4k-tests.org', ik, {})
else console.log('skipped: no IK (ik/ik, or IK=path/to/ik)')

// ---- 4. nesting

{
  const rep = (s, n) => s.repeat(n)
  const deepest = 'p: + 1' + rep(' ; p: + p', 11)
  const chain = (n, body) => ['f0: {p}', ...Array.from({ length: n }, (_, i) => `f${i + 1}: {${body(`f${i}`)}}`)]
  const cases = []
  for (let n = 1; n <= 60; n += n < 10 || n > 40 ? 3 : 1) cases.push(
    [rep('rev ', n) + '1 2'], [rep('1 2 + rev ', n) + '1 2'], ['f: {x}', rep('1 + f ', n) + '1'],
    [rep('a: ', n) + '1'], [rep('{', n) + '1' + rep('}', n)], [rep(', 1 , ', n) + '1'],
    [deepest, 'f: {p}', rep('1 + f ', n) + '1'])
  for (let n = 0; n <= 13; n++) for (const body of [f => `${f} x`, f => `1 + 1 + ${f} 0 + x`, f => `x: ${f} x`])
    for (const m of [0, 12, 24, 36])
      cases.push([deepest, ...chain(n, body), `g: {${rep('rev ', m)}f${n} x}`, 'g 1'])
  for (const [name, cmd, env] of vms) {
    const { out, problem } = repl(cmd, cases.flatMap(c => ['/reset', ...c, '40 + 2']), env)
    const got = out.split(/^Ready\.\n/m).slice(1)
    const results = cases.map((c, i) => [/^42\n$/m.test(got[i] ?? ''), `no answer after: ${c.at(-1).slice(0, 80)}`])
    if (problem) results.push([false, problem])
    section(`${name} nesting`, results)
  }
}

// ---- 5. memory: k-alloc stands in for mm-alloc in a copy of the code. it
// counts down, and fails at 0 (once), or from 0 on if k-stay is set.

{
  const shim = `:k-left 00 00 00 00\n:k-stay 00 00 00 00
:k-alloc
   li \`k-left ri c1 sb du li \`k-left wi
   du c0 eq sw c0 lt li \`k-stay ri an or .i zp c0 rt .t
   mm-alloc rt\n`
  const swap = f => read(f).replace(/\bmm-alloc\b/g, 'k-alloc')
  const imp = path.join(tmp, 'b4k-oom-imp.b4a'), k = path.join(tmp, 'b4k-oom.b4a')
  writeFileSync(imp, shim + swap(path.join(root, 'b4', 'imp.b4a')))
  writeFileSync(k, swap(path.join(here, 'b4k.b4a')))
  const off = '/b4 7FFFFFFF `k-left wi 0 `k-stay wi'
  const before = ['x: 7 8', 'y: 1 2 , + 5', 'z: {x , y}', 'w: + 1', 'f: {x}', 'g: {x , y}', 'h: {x , y , z}', 'k: {+ 1}', 'e: {y: x ; nope}']
  const vars = ['x', 'y', 'z', 'w', 'f', 'g', 'h']
  const lines = ['1 + 2 * 3', '1 2 3', 'rev 1 2 3 + 10 20 30', 'rev y', 'y , y', ', y', '1 , 2', '1 2 , y', ', , 5',
    'f 1', 'f y', '1 g 2', 'y g y', 'h 1', 'r: h 1 ; r: r 2 ; r 3', 'k , k', 'w 5', 'w', '+ w', '+', '1 +', 'z',
    '{x ; y | {z , 1}}', 'x: 1', 'x: y', 'y: 1 , + x', 'newname: 1 2', 'a: b: 5', 'g: 1 , {x}', '1 g 2 g 3', 'x g f 2 ^ ! 4', 'e 1',
    'rev rev y , 1', '1 rev 2', '1 zork', '2 {x - y} 5', '{x + y + z} 1', '1 , 2 ; 3 , 4']
  const { B4I } = vms[0][2]
  const env = { B4I, IMP_B4_RAW: '1', IMP_B4A: imp, B4K_B4A: k }
  // the values that the line gives when nothing fails, and the variables before and after it
  const block = (line, n, stay) => ['/reset', off, ...before, `/b4 ${n.toString(16).toUpperCase()} \`k-left wi ${stay} \`k-stay wi`, '555', line, off, '556', ...vars]
  const parts = s => { const [, a, b] = /^[^]*?555\n([^]*?)556\n([^]*)$/.exec(s) ?? []; return { result: a, state: b } }
  const MAX = 90
  const start = repl(b4k, ['/reset', off, ...before, '556', ...vars], env).out.split('556\n')[1]
  // the line '555' allocates too, so set the counter past what it takes
  const probe = repl(b4k, lines.flatMap(l => block(l, 0x7FFFFFF, 0)), env)
  const good = probe.out.split(/^Ready\.\n/m).slice(1).map(parts)
  const results = [[!probe.problem, probe.problem]]
  let points = 0
  lines.forEach((line, j) => {
    // 12 counts at a time, until the line gets all the memory it asks for
    let done = false
    for (let first = 1; !done && first < 200; first += 12) {
      const at = []
      for (let n = first; n < first + 12; n++) for (const stay of [0, 1]) at.push([n, stay])
      const { out, problem } = repl(b4k, at.flatMap(([n, stay]) => block(line, n, stay)), env)
      if (problem) { results.push([false, `${line}: ${problem}`]); return }
      out.split(/^Ready\.\n/m).slice(1).forEach((s, i) => {
        if (!/^555$/m.test(s)) return            // the counter ran out in the line 555
        const { result, state } = parts(s)
        if (result === good[j].result && state === good[j].state) { done = true; return }
        points++
        // a line of two or more assignments may have made the first ones
        results.push([result === 'Error: out of memory\n' && (state === start || state === good[j].state),
          `${line} with allocation ${at[i][0]} failing: ${result}${state}`])
      })
    }
    results.push([done, `${line}: it never got all its memory`])
  })
  results.push([points > 300, `only ${points} failed allocations seen`])
  section(`memory (${points} failed allocations)`, results)
}

// ---- 6. implish

{
  const { out, problem } = repl(path.join(root, 'b4', 'imp-b4'), ['1 + 2 * 3', 'rev 1 2 3 + 10 20 30'], { B4I: RUST })
  section('implish on b4 is left to right', [[out === '9\n13 22 31\n' && !problem, out + problem]])
}

console.log(`summary:\n${totals.join('\n')}`)
process.exit(failed ? 1 : 0)
