# verify-loop

**Agentic dev loop with first-class external verification.** A TypeScript CLI that runs a multi-phase development workflow: for each phase it runs a configurable dev agent, then a verifier. On verification failure it runs a repair agent with a structured failure bundle and re-verifies. The cycle repeats until the verifier passes or retries are exhausted. The verifier is the ground truth—agent exit codes are ignored.

## How it works

1. You define **phases** in `plan.toml` (name + prompt per phase, optional overrides).
2. Global defaults (which agent/verifier commands to run, timeouts, retries) live in `verify-loop.config.toml`.
3. For each phase in order:
   - Run the **dev agent** with the phase prompt.
   - If the phase has verification enabled: run the **verifier**. Exit **0** → commit and move on. Exit **1** → run the **repair agent** with a failure bundle, then re-run the verifier (repeat up to `max_repair_retries`). Exit **2** → abort (non-retriable).
   - If verification is skipped (`verify = false`), the phase completes after the dev agent and a commit is made.
4. State is written to `.verify-loop/state.json` so you can **resume** after a crash or interrupt.

## Quick start

**Requirements:** Node.js 20+

```bash
# Install (from repo)
npm install
npm run build

# Or link globally
npm link
```

Create a **plan** and **config** in your project:

- **`plan.toml`** — at least one `[[phase]]` with `name` and `prompt`. Use `verify = false` for phases where you don’t have a verifier yet. See [PLAN_FORMAT.md](./PLAN_FORMAT.md) for the full schema and examples.
- **`verify-loop.config.toml`** — `dev_cmd`, `repair_cmd`, `verify_cmd` (with a `{prompt}` placeholder where the prompt file path is injected), plus optional `max_repair_retries`, `idle_timeout`, `max_timeout`. Overridable by env vars (`VERIFY_LOOP_DEV_CMD`, etc.) and per-phase in `plan.toml`.

Then:

```bash
verify-loop run              # run from the start (fails if an incomplete run exists)
verify-loop run --reset      # discard state and run from scratch
verify-loop resume           # continue from last completed phase
verify-loop status           # show phase statuses and repair counts
```

## Commands and options

| Command   | Description                                              |
|----------|----------------------------------------------------------|
| `run`    | Run from the start                                       |
| `resume` | Continue from last completed phase                       |
| `status` | Print current state (phases, status)                     |
| `monitor`| Stream live status changes (for a second terminal pane)  |

Common options (for `run` / `resume`):

- `--plan <path>` — plan file (default: `plan.toml`)
- `--config <path>` — config file (default: `verify-loop.config.toml`)
- `--reset` — discard existing state and start over (run) or handle plan drift by resetting (resume)
- `--smart-resume` — on plan drift, reconcile by phase names (resume, non-interactive)
- `--interactive-repair` — review repair bundle before passing it to the repair agent

## Verification contract

The verifier command must use these exit codes (e.g. compatible with [gate](https://github.com/jhuilla/gate)):

- **0** — all checks passed
- **1** — one or more checks failed (retriable; triggers repair loop)
- **2** — configuration or runtime error (non-retriable; loop aborts)

## Documentation

- **[PLAN_FORMAT.md](./PLAN_FORMAT.md)** — Authoring `plan.toml` (phase fields, examples, rules).
- **[docs/plans/2026-03-05-verify-loop-design.md](./docs/plans/2026-03-05-verify-loop-design.md)** — Full design: architecture, data flow, file formats, timeouts, pre-flight checks, git behaviour, error handling, security.
- **[adr/](./adr/)** — Architecture decision records (CLI format, TOML, verification contract, etc.).

## Development

```bash
npm install
npm test          # unit + integration tests (Vitest)
npm run build     # output: dist/cli.js
npm run dev       # run CLI via tsx without building
```

## License

MIT — see [LICENSE](./LICENSE).
