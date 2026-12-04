# Contributing

Thanks for helping. Fretline is small and opinionated. Read [docs/01-vision.md](docs/01-vision.md) first so your idea fits the goals and non-goals.

## Workflow

1. Open an issue (bug or feature template) before large changes.
2. Branch from `main`: `feat/<short-name>` or `fix/<short-name>`.
3. Conventional Commit messages (`feat(player): add section loop`).
4. `bun run lint && bun run typecheck && bun run test` must pass.
5. Update `docs/` in the same PR if you change behaviour, formats or contracts.
6. Changing a dependency, file format or IPC contract? Add an ADR in `docs/adr/`.

## Areas and owners of truth

| Area | Source of truth |
|---|---|
| Song format | `docs/03-song-format.md` + `packages/song-core/src/schema.ts` (keep in sync) |
| Validation codes | `docs/04-validation.md` + fixtures in `packages/fixtures/invalid/` |
| MCP tool contracts | `docs/05-mcp-server.md` + tool-list snapshot test |
| Storage layout / IPC | `docs/09-storage.md` |

## Music content

Fixtures and examples must be **original** or public domain. Do not commit transcriptions of copyrighted songs, including in test fixtures.

## Performance

PRs touching the player, views or converter must include before/after numbers from `bun run bench` if they could affect a budget in [docs/07](docs/07-rendering-and-ui.md#performance-budgets).
