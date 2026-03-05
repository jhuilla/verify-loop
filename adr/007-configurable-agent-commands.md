# ADR-007: Configurable Agent Commands with {prompt} Placeholder

## Status

Accepted

## Context

The loop requires two agent invocations per phase: one for development and one for repair. Different users prefer different agents (Claude CLI, Codex, OpenCode, Droid, custom scripts). Hardcoding any agent would make the tool unusable for anyone not using that agent.

Agents also differ in how they receive prompts:

- Some read from stdin: `codex exec --yolo -`
- Some take a file path flag: `droid exec --skip-permissions-unsafe -f {prompt}`
- Some inline the content via shell substitution: `claude -p "$(cat {prompt})"`

A single template placeholder `{prompt}` that resolves to a temporary file path containing the prompt covers all three patterns via shell expansion.

Two separate commands are needed because the development prompt (task description) and repair prompt (repair bundle + task context) are structurally different, and some workflows may prefer different agents for each role.

## Decision

Agent commands are shell template strings with a `{prompt}` placeholder:

- `DEV_CMD` — runs the development agent
- `REPAIR_CMD` — runs the repair agent
- Both configurable globally in `verify-loop.config.toml` and overridable per phase in `plan.toml`

verify-loop writes the prompt to a temp file, substitutes its path for `{prompt}`, and executes the result via the shell.

## Consequences

- Compatible with any agent that can read a prompt from a file or stdin
- Per-phase overrides allow mixing agents within a single plan
- Shell expansion enables `$(cat {prompt})` patterns for agents that require inline prompt strings
- Users are responsible for correct shell quoting in their command templates
- The temp file is cleaned up after each agent invocation
