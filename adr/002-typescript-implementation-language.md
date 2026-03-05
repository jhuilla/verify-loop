# ADR-002: TypeScript as Implementation Language

## Status

Accepted

## Context

verify-loop is a CLI tool that needs to:

- Spawn and manage subprocesses reliably
- Parse TOML files
- Read/write JSON state files
- Handle shell command templating
- Run on macOS and Linux

Candidate languages included TypeScript/Node.js, Python, Go, and POSIX shell (as used by claudeloop).

## Decision

Implement verify-loop in TypeScript targeting Node.js.

## Consequences

- Strong typing reduces bugs in config parsing and state management
- Rich npm ecosystem for TOML parsing, CLI arg parsing (commander), and subprocess handling
- Familiar to most developers working in modern JS/TS codebases
- POSIX shell (claudeloop's approach) was rejected: portable but brittle for structured data handling and error management
- Go was considered but TypeScript is faster to iterate on for this use case
- Requires Node.js to be installed; not a single compiled binary
