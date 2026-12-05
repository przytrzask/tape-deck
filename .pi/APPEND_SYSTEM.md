# Project context

Pi appends this file to its system prompt for sessions in this repo.

- Tape Deck is a live VHS effects rack for holiday films. One host process (`tapedeck serve`) serves the browser UI, `/rpc`, `/api/*` and MCP at `/mcp`. The user (browser) and agents (MCP) use the same contracts.
- `typecheck` and `check` run `effect-tsrs diagnostics --strict --type-check`, so TypeScript errors and Effect errors and warnings fail. `AGENTS.md` owns every version number; read it there, not here.
- Agent edit loop: `pnpm typecheck:fast` runs plain tsrs for fast feedback. It has no Effect diagnostics; use `typecheck` or `check` for those.
- Validation gate: `pnpm turbo run check test build`. Lefthook runs it on the staged tree at commit.
- Domain terms: a **contract** (`defineContract`, in `packages/domain`) bound to a handler with `implement` (in `packages/core`) is a **capability**; a **projection** (`packages/capability`) turns capabilities into a CLI command, an HTTP API, RPC, or an MCP toolkit; the **fence** is the type-aware lint, Effect language-service diagnostics, and hooks that make bypasses fail loudly.
- Planning documents live outside this repo, in the owner's `vhs-memories/.agents/artifacts/tape-deck/` task folder (PRD, TDD, structure outline).
