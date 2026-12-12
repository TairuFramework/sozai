---
"@sozai/flow-graph": minor
---

Add a built-in `wait` step that pauses for one of several named events, with optional per-event schemas, resolved prompt and data, and a timeout route. Waits support persistent resume, distinct invocation identities for repeated rounds, and local cycles through a wait. Invalid resume events are refused synchronously without changing run state.
