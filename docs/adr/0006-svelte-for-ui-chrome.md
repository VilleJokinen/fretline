# ADR-0006 — Svelte 5 for UI chrome

- **Status:** accepted
- **Date:** 2026-12-04

## Context

The UI framework only handles chrome: library list, panels, dialogs, settings, transport buttons. All hot paths (score, cursor, fretboard, highway) bypass the framework.

## Decision

Use **Svelte 5** (runes) with Vite.

## Alternatives considered

| Option       | Pros                                                                            | Cons                                                            |
| ------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| React        | Largest ecosystem, familiar                                                     | More runtime and boilerplate; re-render pitfalls near hot paths |
| SolidJS      | Fine-grained, fast                                                              | Smaller ecosystem                                               |
| Vanilla TS   | Zero overhead                                                                   | Slow to build settings/library UIs                              |
| **Svelte 5** | Small output, fine-grained reactivity, little boilerplate, good Tauri templates | Smaller ecosystem than React                                    |

## Consequences

- Framework choice has low performance impact by design. It can be swapped without touching player or view code.
- Rule: no per-frame state in Svelte stores. Per-frame code reads the clock directly.
