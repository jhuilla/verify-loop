# ADR-012: Prompt Injection via Repair Bundle — Risk Acceptance and Mitigation

## Status

Accepted

## Context

The repair bundle fed to the repair agent is constructed from verifier output: compiler errors, test failure messages, linter output, and log tails. All of these can contain attacker-controlled strings. Examples:

- A test fixture file containing injected instructions picked up by a log tail
- A malicious npm package whose install error message contains injected instructions
- Network responses captured during integration tests

Because the repair agent typically runs with elevated permissions (e.g. `--dangerously-skip-permissions`), a successful prompt injection has a wide blast radius: arbitrary file modification, deletion, or exfiltration within the working directory.

This risk cannot be fully eliminated without sanitising the bundle in ways that would corrupt legitimate error messages. Full sanitisation is therefore not attempted.

## Decision

The risk is accepted with the following mitigations:

1. **`--interactive` flag** — when passed, verify-loop prints the repair bundle to the terminal and requires explicit user confirmation before passing it to the repair agent. Recommended for any workflow where verifier output may include externally controlled content.

2. **Documentation** — the README notes that repair bundle content is passed unsanitized to the agent and that users running with elevated agent permissions should be aware of this. No prominent warning beyond a brief mention; the behaviour is intentional.

3. **No `{prompt_content}` placeholder** — inline content substitution is explicitly not supported (see ADR-011), limiting injection surface to the bundle file contents rather than the shell command itself.

## Consequences

- Unattended runs (no `--interactive`) accept the prompt injection risk in exchange for automation
- Users who are security-conscious or working with untrusted input can use `--interactive` to review bundles
- The tool does not attempt to sanitise error messages, preserving their usefulness to the repair agent
