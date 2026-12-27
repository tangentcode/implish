#!/usr/bin/env node
// Self-test for check-repo-rules.mjs: each rule must fail on a repo copy
// that breaks it. Uses temporary directories only. No network.

import { spawnSync } from 'child_process'
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { fileURLToPath } from 'url'
import * as path from 'path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const checker = path.join(here, 'check-repo-rules.mjs')
const FILES = ['.gitignore', 'package.json', 'package-lock.json', 'AGENTS.md', 'CLAUDE.md']

function run(dir) {
  return spawnSync(process.execPath, [checker, dir], {encoding: 'utf-8', timeout: 30000})
}
function withCopy(mutate) {
  const dir = mkdtempSync(path.join(tmpdir(), 'imp-rules-'))
  try {
    for (const f of FILES) cpSync(path.join(root, f), path.join(dir, f))
    mutate(dir)
    return run(dir)
  } finally { rmSync(dir, {recursive: true, force: true}) }
}
const edit = (dir, f, fn) => writeFileSync(path.join(dir, f), fn(readFileSync(path.join(dir, f), 'utf-8')))

const cases = [
  ['clean copy passes', () => {}, 0, null],
  ['ignored lockfile', d => edit(d, '.gitignore', s => s + 'package-lock.json\n'), 1, 'lockfile-not-ignored'],
  ['missing lockfile', d => rmSync(path.join(d, 'package-lock.json')), 1, 'lockfile-exists'],
  ['stale lockfile', d => edit(d, 'package.json', s => s.replace('"vite": "', '"vite": "~')), 1, 'lockfile-devDependencies-vite'],
  ['deploy workflow', d => { mkdirSync(path.join(d, '.github', 'workflows'), {recursive: true})
      writeFileSync(path.join(d, '.github', 'workflows', 'site.yml'), 'jobs:\n  deploy:\n    steps:\n      - run: npx vite build\n') },
    1, 'no-deploy-workflow-site.yml'],
  ['non-deploy workflow passes', d => { mkdirSync(path.join(d, '.github', 'workflows'), {recursive: true})
      writeFileSync(path.join(d, '.github', 'workflows', 'lint.yml'), 'jobs:\n  lint:\n    steps:\n      - run: npm test\n') },
    0, null],
  ['manual deploy text', d => edit(d, 'AGENTS.md', s => s + '\nimplish.org is deployed by hand.\n'), 1, 'AGENTS.md-no-manual-deploy'],
  ['only Michal merges', d => edit(d, 'CLAUDE.md', s => s + '\nOnly Michal merges to `main`.\n'), 1, 'CLAUDE.md-no-only-michal-merges'],
  ['no swarm board', d => edit(d, 'AGENTS.md', s => s.replace(/Impbot merges/g, 'Someone merges')), 1, 'AGENTS.md-swarm-board'],
  ['no local deploy', d => edit(d, 'CLAUDE.md', s => s.replace(/implish-work-redeploy/g, 'x')), 1, 'CLAUDE.md-local-deploy'],
  ['no Actions ban', d => edit(d, 'AGENTS.md', s => s.replace(/Do not deploy through GitHub Actions/g, 'x')), 1, 'AGENTS.md-no-actions-deploy'],
]

let passed = 0
for (const [name, mutate, wantCode, wantFail] of cases) {
  const r = withCopy(mutate)
  const ok = r.status === wantCode && (wantFail === null || r.stdout.includes(`FAIL ${wantFail}:`))
  if (ok) passed++
  else console.log(`FAIL selftest ${name}: exit ${r.status}\n${r.stdout}${r.stderr}`)
}
console.log(`repo rules selftest: ${passed}/${cases.length} passed`)
process.exit(passed === cases.length ? 0 : 1)
