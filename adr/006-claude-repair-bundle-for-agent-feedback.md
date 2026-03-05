# ADR-006: Claude Repair Bundle Format for Agent Feedback

## Status

Accepted

## Context

When the verifier exits 1 (failure), the repair agent needs context about what failed. Two output formats from gate were considered:

1. **JSON output** (`--format json`) — structured payload with gate results, highlights, log tails. verify-loop would parse this and construct its own repair prompt.

2. **Claude repair bundle** (`egate claude bundle <phase>`) — a human-readable text bundle already formatted for Claude: failed gate name, rerun instruction, structured highlights, log tail, and fixed repair rules. Emits nothing on success (exits 0); emits the bundle on failure (exits 1).

Parsing JSON and constructing repair prompts adds complexity and requires verify-loop to understand gate's schema. The repair bundle is purpose-built for passing to a Claude-compatible agent and requires no parsing.

## Decision

Use the Claude repair bundle format. On verifier exit 1, verify-loop runs `egate claude bundle <phase>` (or the equivalent configured bundle command), captures stdout, and prepends it to the repair agent's prompt.

## Consequences

- Repair prompts are immediately actionable without verify-loop needing to understand gate internals
- The bundle format is controlled by gate's authors; verify-loop is a consumer, not a parser
- Works naturally with any repair agent that reads a prompt (since the bundle is plain text)
- Non-gate verifiers that follow only the exit code contract (ADR-005) but do not produce a repair bundle will receive a minimal fallback prompt instead
- Tightly coupled to gate's bundle command for the full repair experience; degraded (but functional) for other verifiers
