#!/usr/bin/env node
// Checks the repo rules for deterministic builds and the local deploy (#6).
// No network, no dependencies. Exits 1 if a rule fails.
//
// usage: node test/check-repo-rules.mjs [repo-root]   (default: this repo)

import { existsSync, readFileSync, readdirSync } from 'fs'
import { fileURLToPath } from 'url'
import * as path from 'path'

const root = process.argv[2] ? path.resolve(process.argv[2])
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = f => readFileSync(path.join(root, f), 'utf-8')
let passed = 0, failures = []
function check(name, ok, why) {
  if (ok) passed++
  else failures.push(`FAIL ${name}: ${why}`)
}

// 1. package-lock.json is committed and not ignored, so `npm ci` is deterministic.
const ignored = read('.gitignore').split('\n').map(l => l.trim())
check('lockfile-not-ignored', !ignored.some(l => /^\/?package-lock\.json$/.test(l)),
  '.gitignore lists package-lock.json')
check('lockfile-exists', existsSync(path.join(root, 'package-lock.json')),
  'package-lock.json is missing')

// 2. The lockfile matches package.json, or `npm ci` refuses to install.
if (existsSync(path.join(root, 'package-lock.json'))) {
  const pkg = JSON.parse(read('package.json'))
  const lock = JSON.parse(read('package-lock.json'))
  const top = lock.packages?.[''] ?? {}
  for (const kind of ['dependencies', 'devDependencies']) {
    const want = pkg[kind] ?? {}, got = top[kind] ?? {}
    const keys = new Set([...Object.keys(want), ...Object.keys(got)])
    for (const k of keys) check(`lockfile-${kind}-${k}`, want[k] === got[k],
      `package.json has ${want[k]}, package-lock.json has ${got[k]}`)
  }
  check('lockfile-name', lock.name === pkg.name, `lockfile name is ${lock.name}`)
}

// 3. No GitHub Actions deploy workflow.
const wfDir = path.join(root, '.github', 'workflows')
const workflows = existsSync(wfDir) ? readdirSync(wfDir).filter(f => /\.ya?ml$/.test(f)) : []
for (const f of workflows) {
  const text = read(path.join('.github', 'workflows', f))
  check(`no-deploy-workflow-${f}`, !/deploy|pages|vite build|rsync|scp /i.test(f + '\n' + text),
    'GitHub Actions workflow looks like a deploy')
}

// 4. The docs describe the swarm board and the local deploy, not a manual one.
for (const f of ['AGENTS.md', 'CLAUDE.md']) {
  const text = read(f)
  check(`${f}-no-manual-deploy`, !/deployed by hand/i.test(text),
    'still says implish.org is deployed by hand')
  check(`${f}-no-only-michal-merges`, !/Only Michal merges/i.test(text),
    'still says only Michal merges to main')
  check(`${f}-swarm-board`, /swarm manages the implish board/i.test(text) && /Impbot merges/.test(text)
    && /human-review/.test(text), 'does not describe the swarm-managed board')
  check(`${f}-local-deploy`, /implish-redeploy/.test(text) && /implish-work-redeploy/.test(text)
    && /tcode/.test(text), 'does not name the host deploy scripts on tcode')
  check(`${f}-no-actions-deploy`, /Do not deploy through GitHub Actions/i.test(text),
    'does not forbid deploys through GitHub Actions')
}

for (const f of failures) console.log(f)
console.log(`repo rules: ${passed}/${passed + failures.length} passed`)
process.exit(failures.length ? 1 : 0)
