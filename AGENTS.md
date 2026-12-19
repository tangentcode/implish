# AGENTS.md

Rules for agents (and people) working on implish. Project details are
in [CLAUDE.md](CLAUDE.md) and [README.md](README.md).

## Root-cause rule

For every review finding (automated or human):

- Fix the **root cause**, not the instance.
- List the **neighboring cases** of the same class in the PR body.
- **Add tests** for them before you push.
- Never push red.

## Branches and pull requests

- Cut each branch from the latest `main`. PRs target `main`.
- Open a **draft** PR early, as soon as there is a first commit,
  with `Fixes #N` in the body for the issue it closes.
- Use the PR template: report the test command and pass counts.

## Who does what

- Workers don't merge, don't deploy, and don't resolve review threads.
- The swarm manages the implish board. Impbot merges a PR into `main`
  after it passes the Codex and MinBot checks, unless the issue has the
  `human-review` label.

## Deploy

Local host scripts on `tcode` deploy the browser site:

- `/home/michal/ver/implish-redeploy` builds `origin/main` and serves it
  at https://implish.org/ (production).
- `/home/michal/ver/implish-work-redeploy` builds `origin/work` and
  serves it at https://work.implish.org/ (staging).

Each script fetches the branch into a separate worktree and runs
`npx vite build` into a new release directory. If the build fails or
gives no `index.html`, it stops and the live site does not change. It
points the live symlink at the new release with one atomic rename
(`mv -T`), and keeps the last 3 releases as backups. To roll back,
point the live symlink at an older release. The production script also
stops if the disk has less than 150 MB free.

The swarm starts the deploy when a PR merges. Until that trigger is
live, run the host script by hand on `tcode`.

Do not deploy through GitHub Actions. Do not add a GitHub Actions
workflow for deploys.

`package-lock.json` is committed. Use `npm ci` so each build installs
the same dependency versions.
