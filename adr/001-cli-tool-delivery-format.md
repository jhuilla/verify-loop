# ADR-001: CLI Tool as Delivery Format

## Status

Accepted

## Context

verify-loop needs to orchestrate a multi-phase agentic development loop. The possible delivery formats considered were:

- **CLI tool** — invoked directly from a terminal or CI, orchestrates subprocesses
- **Library** — imported by other programs that embed the loop
- **MCP server** — exposes loop control as tools to an MCP-compatible agent host
- **Framework/scaffold** — a project template with conventions baked in

The primary use case is a developer running long unattended loops from the command line or CI, with full control over agents and verifiers as external commands.

## Decision

Deliver verify-loop as a CLI tool.

## Consequences

- Users invoke it directly: `verify-loop run`, `verify-loop resume`, etc.
- All agent and verifier integration is via subprocess execution, not in-process APIs
- CI integration is straightforward (just run the command)
- MCP server exposure is a viable future addition but not required for v1
