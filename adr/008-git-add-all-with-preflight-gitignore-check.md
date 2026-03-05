# ADR-008: git add -A with Pre-flight .gitignore Check

## Status

Accepted

## Context

When a phase passes verification, changes should be committed to git. Three approaches were considered:

1. **Before/after git status diff** — snapshot `git status --porcelain` before the agent runs, diff after, stage only new/changed files. Rejected: agents run subtools (e.g. `pnpm install`) that create files (e.g. `node_modules/`) not authored by the agent. These would appear in the diff and be staged regardless of intent.

2. **Configurable commit_include allowlist** — only stage files matching user-defined globs. Rejected: requires upfront configuration, can silently miss legitimate source files created in unexpected locations, and adds complexity without solving the root problem.

3. **git add -A with pre-flight .gitignore check** — stage everything git considers trackable (i.e. not gitignored), but warn before the loop starts if common artifact patterns are not covered by `.gitignore`.

Ralph (a comparable tool) was observed to commit unintended files (e.g. `node_modules/`) when `.gitignore` was incomplete. The correct solution is a well-maintained `.gitignore`, not a workaround in the tool.

## Decision

On phase pass, run `git add -A && git commit`. Before the loop starts, scan `.gitignore` and warn if common artifact patterns are not covered: `node_modules/`, `dist/`, `build/`, `.env`, `*.log`, coverage directories, and screenshot directories.

## Consequences

- Simple and predictable: what git tracks, gets committed
- Pre-flight warnings surface `.gitignore` gaps before a long unattended run, not after
- Users are responsible for `.gitignore` hygiene; the tool assists but does not enforce
- No risk of silently missing source files due to an incomplete allowlist
