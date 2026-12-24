---

name: primitives
description: Use when working with byte arrays, unsigned varints, coded errors, Option, Result, AsyncResult, or JSON patches in sozai.
---

# Sozai primitives

Typed wrappers and JSON patching. `Result` and `AsyncResult` declare the expected failures of a
function in its type, so TypeScript checks that callers handle them. Unexpected errors are still
thrown. `Option` holds a value that may be absent. `@sozai/patch` diffs and applies JSON patches.

## Packages

- **@sozai/bytes** - byte-array comparison, concatenation and unsigned varints. → `reference/bytes.md`
- **@sozai/error** - coded errors, reason registries and category checks. → `packages/error/README.md`
- **@sozai/result** - `Result` for a value or a declared failure. → `reference/result.md`
  - `Option` for present/absent. → `reference/result-option.md`
  - `AsyncResult` for a promise of a `Result`, with its methods. → `reference/result-async.md`
- **@sozai/patch** - JSON patch: `createPatches`, `applyPatches`. → `reference/patch.md`

## Pick this when

Use `@sozai/bytes` to compare or concatenate byte arrays, or encode and decode unsigned varints. → `reference/bytes.md`

Use `@sozai/error` when callers need to check a thrown error by category or reason.

Use `@sozai/result` when:
- A synchronous function can fail in expected ways and the caller should act on each failure → `Result`, `reference/result.md`
- A value may be absent, such as `Map.get` or nullable config → `Option`, `reference/result-option.md`
- An async operation can fail in expected ways → `AsyncResult`, `reference/result-async.md`

Keep throwing for bugs and unexpected failures, out of a transaction callback, and from an RPC handler.
For I/O that needs a retry, a timeout or cancellation, use `@sozai/execution` → `/sozai:dataflow`

Use `@sozai/patch` when diffing two JSON-serialisable objects or replaying a stored set of
operations onto one - optimistic state updates, event-sourcing deltas, syncing state across
process boundaries. → `reference/patch.md`

## Related

`/sozai:dataflow` - the steps of `@sozai/execution` return a `Result`, and `@sozai/result` builds on `@sozai/async`.
