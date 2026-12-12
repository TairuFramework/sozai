# @sozai/flow-graph

Use `createFlowGraph()` for JSON flow definitions that can be checked, persisted, and resumed. Node kinds execute directly. Use `@sozai/flow` for code-defined state machines.

| Export                                           | Purpose                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `createFlowGraph`                                | Register built-in and custom kinds, actions, retry defaults, resolver, `maxDepth`, shared `validators` cache, clock and runtime |
| `createMapResolver`                              | In-memory `FlowResolver`; unversioned lookup returns the highest version                                                        |
| `graph.authoringSchema`                          | Definition shape for editors and model generation                                                                               |
| `graph.check` / `formatIssues`                   | Validate local static graph rules and produce repair hints; returns a `FlowCheckResult`                                         |
| `graph.checkFlows`                               | Async cross-flow check: resolves `call`/`goto`/loop body references; returns a `FlowCheckResult`                                |
| `graph.start` / `graph.resume` / `graph.recover` | Yield durable `RunState` commits; `FlowRun.return()` ends a segment without committing                                          |
| `graph.move` | Synchronously re-pin a paused wait to an edited definition; returns a moved state or a refusal reason |
| `graph.run`                                      | Consume a new run to suspension or completion                                                                                   |
| `defineNodeKind`                                 | Preserve type inference for an extension kind                                                                                   |
| `evaluateFilter` / `resolveValue`                | Evaluate the JSON filter and value languages                                                                                    |
| `runStateSchema` / `assertRunState`              | Validate persisted run state                                                                                                    |

See [the package README](../../../../../packages/flow-graph/README.md) for a run/resume example and persistence rules. Persist every yielded revision with optimistic concurrency. Execution is at least once.

`call`, `goto` and `loop.body: { flow }` reference other flows through a resolver, which receives the run's abort `signal`; `resume`/`recover` take no `definition` and resolve every pinned frame. `input` accepts a `decline` edge.

`wait` has `{ kind: 'wait', on: Record<string, { to: string; schema?: Schema }>, prompt?: Value, data?: Value, timeout?: { afterMs: number; to: string } }`. `on` needs at least one safe path-segment event name; `afterMs` is an integer from 1000 to 2147483647. It suspends with `pending.events`, resolved `prompt`/`data` and an optional canonical UTC deadline. Resume with `{ type: 'event', name, value? }`; the result is `{ event: name }` plus `value` when supplied. A declared schema requires a matching value; otherwise any JSON value or none is accepted. `{ type: 'timeout' }` at or after the deadline routes to the timeout target and replaces the result with `{ timeout: true }`.

Unknown names, invalid or missing schema-bound values, `value`/`decline` on waits, early timeouts, and named events on inputs throw `FlowResumeError` synchronously without state changes. `${runID}:${invocation}` names one round of a wait: hosts must reject answers for earlier rounds before calling `resume`, and persist with optimistic concurrency. Local cycles may traverse waits or loop body edges; cross-flow `goto` cycles remain refused.

`FlowCheckResult` is a Standard Schema result: `{ value, warnings }` when no issue is an error, else `{ issues }` with every issue, warnings included. Test `result.issues`; there is no `ok`.

`FlowDefinitionError`, `FlowInputError`, `FlowStateError`, and `FlowResumeError` expose Standard Schema compatible `issues` with paths. `FlowReferenceError` is a resolver miss and `FlowVersionMismatchError` a changed pinned definition. Custom kinds raise engine failure codes with `FlowNodeFailure`. `FlowGraphValidatorsError` means the injected `validators` cache was disposed. State invariant issues use fixed messages without payload values.

`validators` takes a `@sozai/schema` `createValidatorCache()` shared with the host's other schemas, bounding compiles for runtime definitions. It compiles the definition `input`, input-node, suspend and pending schemas with the cache's draft and strictness; kind, authoring and result schemas use a private bounded loose cache. Issues then follow sorted key order, and kind schemas must be plain JSON (`TypeError` at `createFlowGraph`). The graph never clears or disposes the cache; after the host disposes it, entry points throw `FlowGraphValidatorsError` and a run in progress rejects with it, committing nothing: continue a `running` state with `recover`, or a `suspended` one with `resume` and the same event.

`maxSteps` (default `1000`) limits steps since the last suspend resume. `steps` remains the run's cumulative total; `resumedAtStep?: number` records that resume's current total in its first committed state. The limit is `steps - (resumedAtStep ?? 0) >= maxSteps`. `recover` and `{ type: 'retry' }` resumes preserve the baseline, so saving and recovering after every commit cannot refresh the budget. States with `resumedAtStep > steps` are refused with `FlowStateError`.

`recursion: 'warn' | 'reject'` defaults to `'warn'`. With `'reject'`, `checkFlows` reports `recursive_call` as an error and `start` refuses the flow set with `FlowDefinitionError` before committing. The diagnostic code, path and message remain the same.

`graph.move({ runState, definition })` needs neither a resolver nor the old definition and mutates neither argument. It returns `{ moved: true, runState }` or `{ moved: false, reason }`. Refusals in order: `not_waiting` (not suspended at a wait), `nested` (multiple frames), `in_loop` (a frame loop entry, or the edited wait is reachable from a local loop body without passing through its loop node), `different_flow` (another flow ID), `step_missing` (no wait with the same step ID), `invalid_input` (frame input fails the edited input schema). Invalid state throws `FlowStateError`; an invalid edited definition throws `FlowDefinitionError`.

Like `check`, `move` checks the edited definition alone. Before approving a move, the host must run `checkFlows` on the edited definition to catch missing or mismatched flow references and, with `recursion: 'reject'`, recursive flow references.

Move replaces the pin and increments revision, preserving run and invocation identities, step counters including `resumedAtStep`, input, state, historical results, prompt and data. Pending events come from the edited wait. A deadline is retained only if the edited wait still has a timeout; it is never added or recomputed. Moving to the same definition only increments revision. Persist with optimistic concurrency, update host event registrations and timeout scheduling, and resume with a resolver containing the edited definition; recover later running commits against that definition.
