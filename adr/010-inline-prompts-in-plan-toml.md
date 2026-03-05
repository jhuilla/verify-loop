# ADR-010: Inline Prompts in plan.toml

## Status

Accepted

## Context

Each phase requires a prompt passed to the development agent. Two approaches were considered:

1. **External prompt files** — each phase references a path (e.g. `prompt = "prompts/01-scaffold.md"`). The plan file stays compact; prompts live in separate files.

2. **Inline prompts** — prompt content is written directly in `plan.toml` using TOML multiline strings (`"""`).

External files require switching between files when authoring or reviewing a plan, create a secondary artifact to manage alongside `plan.toml`, and add friction when iterating on prompt content during development.

TOML multiline strings (`"""..."""`) are clean, support arbitrary whitespace and line breaks without escaping, and keep the plan self-contained.

## Decision

Prompts are written inline in `plan.toml` using TOML multiline strings:

```toml
[[phase]]
name = "scaffold"
prompt = """
Your task is to scaffold a new Express service under packages/api...
"""
```

## Consequences

- The plan is fully self-contained: one file describes the entire loop
- Easier to read, edit, and review phases alongside their prompts
- `plan.toml` may become long for projects with many phases and detailed prompts; this is acceptable
- External file references remain possible as an override for users who prefer them, but inline is the default and recommended approach
