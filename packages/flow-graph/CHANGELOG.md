# @sozai/flow-graph

## 0.4.0

### Minor Changes

- Move to the breaking `@sozai/otel` 0.5.0. Packages that depend on `@sozai/otel` take a minor version with it, so that an update does not install a second copy of `@sozai/otel`.

### Patch Changes

- Updated dependencies:
  - @sozai/otel@0.5.0

## 0.3.3

### Patch Changes

- Recognise validation failures from an injected `validators` cache by their `issues` instead of by class. When the cache came from another installed copy of `@sozai/schema`, invalid flow input, callee input, resume values, event values and suspend events were accepted, and `move` did not refuse input that no longer matched.

## 0.3.2

### Patch Changes

- Use `@sozai/cache` for bounded LRU caching.

- Add a built-in `wait` step that pauses for one of several named events, with optional per-event schemas, resolved prompt and data, and a timeout route. Waits support persistent resume, distinct invocation identities for repeated rounds, and local cycles through a wait. Invalid resume events are refused synchronously without changing run state.

  Count `maxSteps` per suspend resume while preserving cumulative steps and the persisted `resumedAtStep` baseline across recovery and retry resumes. Add `recursion: 'reject'` to refuse recursive flow sets; the default remains `'warn'`. Give the wait node schema the same description and examples as other built-in kinds.

  Add synchronous `graph.move({ runState, definition })` to re-pin a paused top-level wait to an edited definition, with ordered host-facing refusal reasons and no resolver or argument mutation. Preserve execution progress and pending prompt/data, refresh event schemas, and remove obsolete deadlines without creating or recomputing them. Moved states resume and recover against the edited definition.

## 0.3.1

### Patch Changes

- Updated dependencies:
  - @sozai/json@0.4.0

## 0.3.0

### Minor Changes

- Depend on `@sozai/otel` ^0.4.0, which requires `@opentelemetry/api` ^1.10.0. Align a directly-installed `@sozai/otel` to ^0.4.0 to avoid duplicate copies.

### Patch Changes

- Updated dependencies:
  - @sozai/otel@0.4.0

## 0.2.3

### Patch Changes

- Updated dependencies:
  - @sozai/async@0.4.0
  - @sozai/json@0.3.0
  - @sozai/log@0.4.0

## 0.2.1

### Patch Changes

- Add an opt-in validators option to createFlowGraph that shares a host ValidatorCache for definition input, input-node, suspend and pending schemas. When set, internal loose compiles use a private bounded cache, createFlowGraph throws TypeError for non-JSON kind schemas, and a disposed host cache raises FlowGraphValidatorsError. FlowRun.next() after a finished run, including one ended by a rejected step, now resolves done with the current state instead of an undefined value.

## 0.2.0

### Minor Changes

- Add flow references (call, goto, loop flow bodies) with a resolver (which receives the run's abort signal) and frame stack, an input decline edge, unconstrained result paths, checkFlows, and FlowRun.return(). The authoring schema compiles under Ajv strict mode. Breaking: resume/recover take no definition, storageSchema removed, and check/checkFlows return a Standard Schema result (`{ value, warnings }` or `{ issues }`) instead of `{ ok, issues }`.

## 0.1.0

### Patch Changes

- Updated dependencies:
  - @sozai/async@0.3.0
  - @sozai/json@0.2.0
