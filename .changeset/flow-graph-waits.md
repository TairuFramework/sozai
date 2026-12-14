---
"@sozai/flow-graph": minor
---

Add a built-in `wait` step that pauses for one of several named events, with optional per-event schemas, resolved prompt and data, and a timeout route. Waits support persistent resume, distinct invocation identities for repeated rounds, and local cycles through a wait. Invalid resume events are refused synchronously without changing run state.

Count `maxSteps` per suspend resume while preserving cumulative steps and the persisted `resumedAtStep` baseline across recovery and retry resumes. Add `recursion: 'reject'` to refuse recursive flow sets; the default remains `'warn'`. Give the wait node schema the same description and examples as other built-in kinds.

Add synchronous `graph.move({ runState, definition })` to re-pin a paused top-level wait to an edited definition, with ordered host-facing refusal reasons and no resolver or argument mutation. Preserve execution progress and pending prompt/data, refresh event schemas, and remove obsolete deadlines without creating or recomputing them. Moved states resume and recover against the edited definition.
