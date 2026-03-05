# ADR-011: Temp File and Config File Security

## Status

Accepted

## Context

verify-loop writes agent prompts to temp files and executes shell commands constructed from user-defined templates. Two concrete risks were identified:

1. **Temp file exposure** — prompt content may include sensitive context (codebase details, credentials in prompts). A predictable temp path or loose permissions allows other processes to read or race-condition-replace the file.

2. **Config file as executable** — `verify-loop.config.toml` contains shell command templates that are executed directly. A world-writable config file is equivalent to a world-writable script.

3. **Shell injection via {prompt}** — `{prompt}` must always resolve to a file path, never inline content. If the path is not quoted in the shell expansion, a path containing spaces or metacharacters can break the command.

## Decision

- Temp files are created with `fs.mkdtemp()` in the system temp directory, producing an unpredictable path with no user-controlled characters
- Temp files are created with `0600` permissions (owner read/write only)
- Temp files are cleaned up in a `process.on('exit')` handler and on SIGINT/SIGTERM, ensuring cleanup on crash
- `{prompt}` substitution always produces a single-quoted shell path; verify-loop wraps the resolved path before substitution rather than relying on the user to quote it in the template
- On startup, verify-loop checks the permissions of `verify-loop.config.toml` and refuses to run if the file is group-writable or world-writable, printing a clear error

## Consequences

- Prompt content is not readable by other users on the same machine
- A compromised or misconfigured config file is caught before any agent runs
- Shell injection via a malformed temp path is prevented by construction
- Users on single-user machines may find the config permission check unnecessary but harmless
