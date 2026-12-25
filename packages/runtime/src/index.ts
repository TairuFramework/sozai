import { createScheduler, type Scheduler } from '@sozai/scheduler'

export type { Scheduler } from '@sozai/scheduler'

export type Fetch = typeof globalThis.fetch

export type GetRandomID = () => string

export type GetRandomValues = <T extends ArrayBufferView>(array: T) => T

export type Now = () => number

export type Runtime = {
  fetch: Fetch
  getRandomID: GetRandomID
  getRandomValues: GetRandomValues
  now: Now
  monotonicNow: Now
  readonly scheduler?: Scheduler
}

function defaultFetch(...args: Parameters<Fetch>): ReturnType<Fetch> {
  return globalThis.fetch(...args)
}

function defaultGetRandomID(): string {
  return globalThis.crypto.randomUUID()
}

function defaultGetRandomValues<T extends ArrayBufferView>(array: T): T {
  return globalThis.crypto.getRandomValues(array as ArrayBufferView<ArrayBuffer>) as T
}

function defaultNow(): number {
  return Date.now()
}

function defaultMonotonicNow(): number {
  return performance.now()
}

function createRuntimeScheduler(runtime: Runtime): Scheduler {
  return createScheduler({
    name: 'runtime',
    now: () => runtime.now(),
    monotonicNow: () => runtime.monotonicNow(),
  })
}

export function createRuntimeFactory(
  defaults: Omit<Runtime, 'scheduler'>,
): (overrides?: Partial<Runtime>) => Runtime {
  return (overrides) => {
    let scheduler: Scheduler | undefined
    const runtime: Runtime = {
      fetch: overrides?.fetch ?? defaults.fetch,
      getRandomID: overrides?.getRandomID ?? defaults.getRandomID,
      getRandomValues: overrides?.getRandomValues ?? defaults.getRandomValues,
      now: overrides?.now ?? defaults.now,
      monotonicNow: overrides?.monotonicNow ?? defaults.monotonicNow,
      get scheduler(): Scheduler {
        scheduler ??= overrides?.scheduler ?? createRuntimeScheduler(runtime)
        return scheduler
      },
    }
    return runtime
  }
}

export const createRuntime = createRuntimeFactory({
  fetch: defaultFetch,
  getRandomID: defaultGetRandomID,
  getRandomValues: defaultGetRandomValues,
  now: defaultNow,
  monotonicNow: defaultMonotonicNow,
})

const schedulers = new WeakMap<Runtime, Scheduler>()

export function getScheduler(runtime: Runtime): Scheduler {
  let scheduler = runtime.scheduler ?? schedulers.get(runtime)
  if (scheduler === undefined) {
    scheduler = createRuntimeScheduler(runtime)
    schedulers.set(runtime, scheduler)
  }
  return scheduler
}
