import { getEventListeners } from 'node:events'
import { AbortInterruption, CancelInterruption } from '@sozai/async'
import { Result } from '@sozai/result'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { type ExecuteFn, Execution, type ExecutionRetry } from '../src/index.js'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
})

afterEach(() => {
  vi.restoreAllMocks()
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
})

const reason = new Error('stop')

function createSilencedController(): AbortController {
  const controller = new AbortController()
  controller.signal.addEventListener('abort', (event) => event.stopImmediatePropagation())
  return controller
}

function anyWithListeners(signals: Iterable<AbortSignal>): AbortSignal {
  const controller = new AbortController()
  for (const signal of signals) {
    if (signal.aborted) controller.abort(signal.reason)
    signal.addEventListener('abort', () => controller.abort(signal.reason))
  }
  return controller.signal
}

type Source = 'step' | 'chain' | 'chain, with an any that listens'

function create<V, E>(params: {
  source: Source
  signal: AbortSignal
  execute: ExecuteFn<V, E>
  retry?: ExecutionRetry<E>
  cleanup?: () => void
  timeout?: { step?: number; chain?: number }
}): Execution<V, E> {
  const { source, signal, timeout, ...rest } = params
  const step = { ...rest, timeout: timeout?.step }
  const options = { timeout: timeout?.chain }
  if (source === 'step') return new Execution<V, E>({ ...step, signal }, options)
  if (source !== 'chain') vi.spyOn(AbortSignal, 'any').mockImplementation(anyWithListeners)
  return new Execution<V, E>(step, { ...options, signal })
}

const sources: Array<Source> = ['step', 'chain', 'chain, with an any that listens']

test.each(sources)(
  'no attempt starts after a missed abort between two attempts: %s',
  async (source) => {
    const controller = createSilencedController()
    const execute = vi.fn<ExecuteFn<number, 'busy'>>(() => Result.error('busy'))
    const cleanup = vi.fn()
    const execution = create({
      source,
      signal: controller.signal,
      execute,
      cleanup,
      retry: { policy: { maxAttempts: 3, backoff: { initialMs: 100 } }, retryable: () => true },
    })
    const pending = execution.execute()
    await vi.advanceTimersByTimeAsync(50)
    controller.abort(reason)
    await vi.runAllTimersAsync()

    expect(await pending).toEqual(Result.error(expect.any(AbortInterruption)))
    expect(await pending).toHaveProperty('error.cause', reason)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(execution.isAborted).toBe(true)
    expect(execution.signal.reason).toBe(reason)
    expect(getEventListeners(execution.signal, 'abort')).toHaveLength(0)
  },
)

const ends: Array<[string, () => Result<number, 'busy'>]> = [
  ['succeeds', () => Result.ok(1)],
  ['fails', () => Result.error('busy')],
  [
    'throws',
    () => {
      throw new Error('late')
    },
  ],
]

test.each(
  sources.flatMap((source) => {
    return ends.flatMap(([name, end]) => {
      return [false, true].map((retried) => ({ source, name, end, retried }))
    })
  }),
)(
  'a missed abort wins over a step that $name afterwards: $source, retry $retried',
  async ({ source, end, retried }) => {
    const retryable = vi.fn(() => true)
    const steps: Array<(abort: () => void) => ReturnType<ExecuteFn<number, 'busy'>>> = [
      (abort) => {
        abort()
        return end()
      },
      async (abort) => {
        await Promise.resolve()
        abort()
        return end()
      },
    ]
    for (const step of steps) {
      const controller = createSilencedController()
      const execute = vi.fn<ExecuteFn<number, 'busy'>>(() => step(() => controller.abort(reason)))
      const execution = create({
        source,
        signal: controller.signal,
        execute,
        retry: retried ? { policy: { maxAttempts: 3 }, retryable } : undefined,
      })
      expect(await execution).toHaveProperty('error.cause', reason)
      expect(execute).toHaveBeenCalledTimes(1)
    }
    expect(retryable).not.toHaveBeenCalled()
  },
)

test('an attempt that times out after a missed abort is not retried', async () => {
  const controller = createSilencedController()
  const interruption = new CancelInterruption()
  const execute = vi.fn<ExecuteFn<number>>(() => new Promise(() => {}))
  const retryable = vi.fn(() => true)
  const pending = create({
    source: 'step',
    signal: controller.signal,
    execute,
    retry: { policy: { maxAttempts: 3, attemptTimeoutMs: 100 }, retryable },
  }).execute()
  await vi.advanceTimersByTimeAsync(50)
  controller.abort(interruption)
  await vi.runAllTimersAsync()
  expect(await pending).toHaveProperty('error', interruption)
  expect(execute).toHaveBeenCalledTimes(1)
  expect(retryable).not.toHaveBeenCalled()
})

test('a listener on the signal of the execution cannot hide an abort', async () => {
  const execute = vi.fn(async () => {
    execution.abort(reason)
    return Result.ok(1)
  })
  const execution: Execution<number> = new Execution(execute)
  execution.signal.addEventListener('abort', (event) => event.stopImmediatePropagation())
  expect(await execution).toHaveProperty('error.cause', reason)
})

test.each(
  sources.flatMap((source) => {
    return (['step', 'chain'] as const).map((timed) => ({ source, timed }))
  }),
)(
  'a timeout of the $timed after a missed abort gives the reason of the abort: $source',
  async ({ source, timed }) => {
    const controller = createSilencedController()
    const execution = create<never, never>({
      source,
      signal: controller.signal,
      execute: () => new Promise(() => {}),
      timeout: { [timed]: 100 },
    })
    const pending = execution.execute()
    await vi.advanceTimersByTimeAsync(50)
    controller.abort(reason)
    await vi.runAllTimersAsync()
    expect(await pending).toHaveProperty('error.cause', reason)
    expect(execution.signal.reason).toBe(reason)
    expect(execution.isTimedOut).toBe(false)
  },
)
