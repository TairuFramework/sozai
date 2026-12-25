# @sozai/runtime

Platform-agnostic `Runtime` abstraction and `createRuntime` factory for `fetch`, crypto primitives, clocks and a shared scheduler.

## Installation

```sh
pnpm add @sozai/runtime
```

## Usage

```ts
import type { Runtime } from '@sozai/runtime'
import { createRuntime } from '@sozai/runtime'

// Resolve globalThis defaults for fetch and crypto
const runtime: Runtime = createRuntime()

const id = runtime.getRandomID()
const nonce = runtime.getRandomValues(new Uint8Array(16))
const response = await runtime.fetch('https://example.com/api')

// Override a single method (e.g. in tests)
const testRuntime = createRuntime({
  getRandomID: () => 'fixed-id-for-tests',
})
```

## Scheduler

`createRuntime()` offers a scheduler from [`@sozai/scheduler`](../scheduler/README.md), created on first use. A wrapped or copied runtime shares it.

Rule for packages: call `getScheduler(runtime).scope('<name>')` and dispose that scope. Never dispose the scheduler you were given. Only the code that created the runtime disposes its scheduler.

```ts
import { createRuntime, getScheduler, type Runtime } from '@sozai/runtime'

function createClient(runtime: Runtime) {
  const scheduler = getScheduler(runtime).scope('client')
  scheduler.every(10_000, () => console.log('ping'))
  return { dispose: () => scheduler.dispose() }
}

const runtime = createRuntime()
const client = createClient(runtime)

await client.dispose()
await runtime.scheduler?.dispose()
```

Hosts create their runtime with `createRuntime`, not by hand: an object without a `scheduler` field counts as settings, and each `createRuntime` call that receives it gets its own scheduler.

See [the runtime reference](../../plugins/sozai/skills/runtime/reference/runtime.md) (part of the `sozai:runtime` skill) for the full API.
