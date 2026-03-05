# ADR-003: TOML for Plan File Format

## Status

Accepted

## Context

The plan file needs to express:

- A sequence of named phases
- Per-phase inline prompts (potentially multi-paragraph)
- Per-phase overrides for verifier, agent commands, and retry limits
- Global loop defaults

Formats considered: TOML, YAML, JSON, Markdown.

YAML supports all requirements but has indentation sensitivity, subtle parsing gotchas (Norway problem, implicit type coercion), and ugly escaping of shell command strings with nested quotes.

JSON has no comment support and is hostile to hand-editing long multiline strings.

Markdown (as used by claudeloop) requires a custom parser and has no clean home for structured metadata like per-phase command overrides.

TOML has first-class array-of-tables (`[[phase]]`) for clean repeated sections, multiline string literals (`"""..."""`) for inline prompts, comment support, and no indentation sensitivity.

## Decision

Use TOML as the plan file format.

## Consequences

- `[[phase]]` blocks are self-contained and unambiguous
- Long prompts are written inline using TOML multiline strings without escaping
- Per-phase overrides sit naturally inside their `[[phase]]` block
- Users unfamiliar with TOML have a small learning curve, but the format is simple enough that a one-page reference resolves it
- A TOML parser dependency is required (e.g. `@iarna/toml` or `smol-toml`)
