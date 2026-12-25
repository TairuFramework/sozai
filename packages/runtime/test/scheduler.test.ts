import { describe, expect, test, vi } from 'vitest'

import { createRuntime, getScheduler, type Runtime } from '../src/index.js'

function createManualRuntime(overrides?: Partial<Runtime>): Runtime {
  const { fetch, getRandomID, getRandomValues, now, monotonicNow } = createRuntime(overrides)
  return { fetch, getRandomID, getRandomValues, now, monotonicNow }
}

describe('runtime.scheduler', () => {
  test('creates one scheduler on first use, with the clocks of the runtime', () => {
    const runtime = createRuntime({ now: () => 5, monotonicNow: () => 7 })
    const { scheduler } = runtime
    expect(runtime.scheduler).toBe(scheduler)
    expect(scheduler?.name).toBe('runtime')
    const task = scheduler?.after(10, () => {})
    expect(scheduler?.pending()[0]?.dueAt).toBe(17)
    task?.cancel()
  })

  test.each(['outer', 'inner'])(
    'a wrapped runtime shares the scheduler, %s used first',
    (first) => {
      const inner = createRuntime()
      const outer = createRuntime(createRuntime(inner))
      const [a, b] = first === 'outer' ? [outer, inner] : [inner, outer]
      expect(a.scheduler).toBeDefined()
      expect(a.scheduler).toBe(b.scheduler)
    },
  )

  test('a copy made before the first use shares the scheduler', () => {
    const runtime = createRuntime()
    const copy = { ...runtime, fetch: vi.fn() }
    expect(copy.scheduler).toBe(runtime.scheduler)
    expect(createRuntime(copy).scheduler).toBe(runtime.scheduler)
  })

  test('settings without a scheduler get their own each time', () => {
    const settings = { now: () => 1 }
    expect(createRuntime(settings).scheduler).not.toBe(createRuntime(settings).scheduler)
  })

  test('an undefined scheduler setting counts as not set', () => {
    expect(createRuntime({ scheduler: undefined }).scheduler).toBeDefined()
  })

  test('overriding a clock while wrapping keeps the shared scheduler and its clock', () => {
    const inner = createRuntime({ monotonicNow: () => 7 })
    const outer = createRuntime({ ...inner, monotonicNow: () => 100 })
    expect(outer.scheduler).toBe(inner.scheduler)
    const task = outer.scheduler?.after(10, () => {})
    expect(outer.scheduler?.pending()[0]?.dueAt).toBe(17)
    task?.cancel()
  })

  test('a disposed scheduler is not replaced', async () => {
    const runtime = createRuntime()
    const wrapped = createRuntime(runtime)
    const { scheduler } = runtime
    await scheduler?.dispose()
    expect(runtime.scheduler).toBe(scheduler)
    expect(wrapped.scheduler).toBe(scheduler)
    expect(createRuntime(runtime).scheduler).toBe(scheduler)
  })
})

describe('getScheduler', () => {
  test('remembers the scheduler of an object built by hand', () => {
    const manual = createManualRuntime()
    expect(getScheduler(manual)).toBe(getScheduler(manual))
    expect(getScheduler(createManualRuntime())).not.toBe(getScheduler(manual))
    const runtime = createRuntime()
    expect(getScheduler(runtime)).toBe(runtime.scheduler)
  })

  test('uses the clocks of an object built by hand', () => {
    const scheduler = getScheduler(createManualRuntime({ monotonicNow: () => 7 }))
    expect(scheduler.name).toBe('runtime')
    const task = scheduler.after(10, () => {})
    expect(scheduler.pending()[0]?.dueAt).toBe(17)
    task.cancel()
  })

  test('calls a clock that uses this on the hand-built runtime', () => {
    const manual = {
      ...createManualRuntime(),
      time: 7,
      monotonicNow() {
        return this.time
      },
    }
    const scheduler = getScheduler(manual)
    const task = scheduler.after(10, () => {})
    expect(scheduler.pending()[0]?.dueAt).toBe(17)
    task.cancel()
  })

  test('wrapping an object built by hand does not take over its remembered scheduler', () => {
    const manual = createManualRuntime()
    const remembered = getScheduler(manual)
    const wrapped = createRuntime(manual).scheduler
    expect(wrapped).toBeDefined()
    expect(wrapped).not.toBe(remembered)
  })
})
