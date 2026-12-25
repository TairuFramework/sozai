# @sozai/runtime

Environment-agnostic `fetch`, randomness, clocks and a shared scheduler. `createRuntime()` fills in `globalThis` defaults so
consumers always get a fully resolved `Runtime` — no optional checks needed downstream, except for
`scheduler`: it is optional in the type, so read it with `getScheduler(runtime)`.

### Exports

| Export                 | Kind     | Description                                                                   |
| ---------------------- | -------- | ----------------------------------------------------------------------------- |
| `Fetch`                | type     | Type alias for `globalThis.fetch`                                             |
| `GetRandomID`          | type     | `() => string` — synchronous UUID generator                                   |
| `GetRandomValues`      | type     | `<T extends ArrayBufferView>(array: T) => T` — fills array with random bytes  |
| `Now`                  | type     | `() => number` — a clock in milliseconds                                      |
| `Runtime`              | type     | Object with the fields below                                                  |
| `Scheduler`            | type     | The scheduler type of `@sozai/scheduler`, exported again                      |
| `createRuntime`        | function | Returns a `Runtime` with globalThis defaults; accepts partial overrides       |
| `getScheduler`         | function | `(runtime) => Scheduler` — the scheduler of a runtime, also one built by hand |
| `createRuntimeFactory` | function | `(defaults) => createRuntime`, for packages with other defaults               |

### Runtime shape

```typescript
type Runtime = {
  fetch: Fetch
  getRandomID: GetRandomID
  getRandomValues: GetRandomValues
  now: Now
  monotonicNow: Now
  readonly scheduler?: Scheduler
}
```

`createRuntime()` creates `scheduler` on first use, from `@sozai/scheduler`. A wrapped or copied runtime
(`createRuntime(runtime)`, `{ ...runtime, fetch }`) shares it. A package calls
`getScheduler(runtime).scope('<name>')` and disposes that scope, never the scheduler it was given.
Only the code that created the first runtime, one not made from another runtime, disposes its scheduler. Disposing is permanent for everyone who shares it.

A shared scheduler keeps the clocks of the runtime that created it: a clock given while wrapping does not reach it. A test gives a runtime a test clock together with a scheduler that uses it:

```ts
import { createRuntime } from '@sozai/runtime'
import { createScheduler, createTestClock } from '@sozai/scheduler'

const clock = createTestClock()
const runtime = createRuntime({ ...clock, scheduler: createScheduler(clock) })
```

Default implementations delegate to `globalThis` at call time (not bind time), so test spies and
mocks on `globalThis.fetch`, `globalThis.crypto.*` remain effective.

### Example

```typescript
import type { Runtime } from '@sozai/runtime'
import { createRuntime } from '@sozai/runtime'

// Create with globalThis defaults
const runtime: Runtime = createRuntime()

// Generate a random UUID
const id = runtime.getRandomID()

// Fill a buffer with cryptographically random bytes
const nonce = runtime.getRandomValues(new Uint8Array(16))

// Fetch a resource using the environment's fetch
const response = await runtime.fetch('https://example.com/api/data')
const data = await response.json()

// Override a single method (e.g. in tests)
const testRuntime = createRuntime({
  getRandomID: () => 'fixed-id-for-tests',
})
```

### Example: deterministic runtime for tests

```typescript
import type { Runtime } from '@sozai/runtime'
import { createRuntime } from '@sozai/runtime'

// No real network and no random noise. The clocks keep their defaults
const testRuntime: Runtime = createRuntime({
  getRandomID: () => 'test-id-001',
  getRandomValues: <T extends ArrayBufferView>(array: T): T => {
    // ArrayBufferView has no .fill — view it as bytes to zero it
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(0)
    return array
  },
  fetch: async (_input, _init) => new Response(JSON.stringify({ ok: true }), { status: 200 }),
})
```

Each unoverridden method still delegates to `globalThis`, so a partial override like this is safe.
