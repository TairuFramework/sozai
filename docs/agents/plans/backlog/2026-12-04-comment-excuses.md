# sozai — hacks surfaced by the comment cleanup

This backlog records unresolved shortcuts and gaps exposed by the comment audit, using paths and lines before stripping.

Line numbers point to `6f9b98b`, the commit before the comment cleanup.

## execution

- `packages/execution/src/execution.ts:284` — generate lets callers assert arbitrary value and error types over an erased execution chain without validation. — Carry the chain element type into the iterator or expose unknown values that callers must narrow.
- `packages/execution/test/execution.test.ts:1364` — Tests substitute null for undefined to avoid a signal issue, leaving the undefined path unverified. — Add explicit undefined regression cases and either support that return value or reject it in the public contract.

## flow-graph

- `packages/flow-graph/src/reference-kinds.ts:57` — Built-in stack transitions cross the NodeResult boundary through an unknown double assertion. — Give the internal executor a result union containing push and replace while preserving the public custom-kind boundary.

## lock

- `packages/lock/src/file.ts:164`, `packages/lock/src/lock.ts:59`, `packages/lock/test/lock.test.ts:160` — Stale-lock reaping checks identity and unlinks in separate syscalls, so concurrent reapers can delete a fresh lock despite jitter. — Replace probabilistic reaping with an ownership protocol or native lock primitive that serialises stale-lock takeover.
- `packages/lock/src/liveness.ts:11`, `packages/lock/src/record.ts:21`, `packages/lock/test/liveness.test.ts:199` — The no-boot-ID fallback can reap a live holder after a clock or hostname change once its hold exceeds the TTL. — Implement clock-independent platform identity sources and fail closed or explicitly reject acquisition when identity cannot be established.

## otel

- `packages/otel/test/helpers/context-manager.ts:25` — The test context manager silently returns an unbound target from bind, leaving callers with incorrect context if they begin using it. — Implement binding with AsyncLocalStorage or throw on unsupported binding so new tests cannot pass with a false context assumption.

## patch

- `packages/patch/src/apply.ts:3` — The patch module obtains structuredClone through an unchecked global cast because its type environment omits the host declaration. — Use the shared runtime abstraction or a scoped host declaration that preserves the consumer declaration boundary without asserting global availability.

## runtime-expo

- `packages/runtime-expo/test/index.test.ts:162` — The React Native fetch overload compatibility path has no type regression test because the peer types are absent from this test program. — Add a dedicated consumer type fixture containing the React Native overload and verify URL inputs against it.

## schema

- `packages/schema/test/rebase-definition-references.test.ts:7` — A generic test wrapper asserts arbitrary input shapes to Schema and asserts the transformed result back to the original type. — Use an unknown-in/unknown-out test helper or valid schema fixtures so assertions cannot mask an invalid transformation type.
