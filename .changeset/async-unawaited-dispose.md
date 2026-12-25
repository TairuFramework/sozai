---
"@sozai/async": patch
---

Handle a `dispose` callback of `Disposer` that throws before it returns a promise. The error now goes to `onDisposeError`, or to `console.warn` without it, as for a rejected callback, and `dispose()` settles. Before, the error was uncaught and `dispose()` never settled.
