---
"@sozai/otel": patch
"@sozai/patch": patch
---

BREAKING: `withSpan` and `withSyncSpan` take one parameters object. The types `WithSpanParams` and `WithSyncSpanParams` are exported.

Before: `withSpan(tracer, name, options, fn, parentContext)` and `withSyncSpan(tracer, name, options, fn, parentContext)`

After: `withSpan({ tracer, name, options, fn, parentContext })` and `withSyncSpan({ tracer, name, options, fn, parentContext })`

`@sozai/patch` takes a parameters object in an internal function only.
