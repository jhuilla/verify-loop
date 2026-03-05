# ADR-005: External Verification via Exit Code Contract

## Status

Accepted

## Context

The loop needs a way to determine whether each phase passes or fails after the agent runs. Two approaches were considered:

1. **LLM-based verification** — spawn a read-only Claude instance (as claudeloop does) to inspect the output and judge pass/fail
2. **External tool via exit code contract** — run a configurable command; interpret exit codes as pass (0), fail (1), or error (2)

LLM-based verification is non-deterministic, expensive, slow, and conflates the "build" concern with the "verify" concern. It also creates a circular dependency: using an LLM to verify LLM output with no ground truth.

The gate tool (and compatible tools) provide a well-defined three-tier exit code contract that is deterministic, fast, and composable with any CI tooling.

## Decision

Verification is performed by a configurable external command (`VERIFY_CMD`) that must honour the following exit code contract:

- **0** — all checks passed
- **1** — one or more checks failed (retriable)
- **2** — configuration error, missing command, or runtime error (non-retriable; abort the loop)

## Consequences

- verify-loop is compatible with gate and any tool that follows this exit code contract
- Verification is deterministic and fast
- LLM costs are not incurred for verification
- Users are responsible for configuring a verifier that adequately covers their quality bar
- Exit code 2 aborts the loop immediately without retry, preventing infinite loops on misconfiguration
