import { describe, expect, test } from 'vitest'

import { createMutex, defer } from '../src/index.js'

describe('createMutex()', () => {
  test('runs callers one at a time in call order', async () => {
    const mutex = createMutex()
    const gate = defer<void>()
    const order: Array<string> = []
    const first = mutex.run(async () => {
      order.push('first:start')
      await gate.promise
      order.push('first:end')
      return 1
    })
    const second = mutex.run(async () => {
      order.push('second')
      return 2
    })
    const third = mutex.run(() => {
      order.push('third')
      return 3
    })
    await Promise.resolve()
    expect(order).toEqual(['first:start'])
    gate.resolve()
    await expect(Promise.all([first, second, third])).resolves.toEqual([1, 2, 3])
    expect(order).toEqual(['first:start', 'first:end', 'second', 'third'])
  })

  test('a rejection reaches only its caller', async () => {
    const mutex = createMutex()
    const error = new Error('failed')
    const failed = mutex.run(() => Promise.reject(error))
    const next = mutex.run(() => 'next')
    await expect(failed).rejects.toBe(error)
    await expect(next).resolves.toBe('next')
  })

  test('a synchronous throw rejects its caller only', async () => {
    const mutex = createMutex()
    const error = new Error('thrown')
    const failed = mutex.run(() => {
      throw error
    })
    const next = mutex.run(() => 'next')
    await expect(failed).rejects.toBe(error)
    await expect(next).resolves.toBe('next')
  })

  test('a waiter aborted before its turn rejects, never runs, and passes the slot on', async () => {
    const mutex = createMutex()
    const gate = defer<void>()
    const controller = new AbortController()
    const reason = new Error('gave up')
    let ran = false
    const holder = mutex.run(() => gate.promise)
    const waiter = mutex.run(
      () => {
        ran = true
      },
      { signal: controller.signal },
    )
    const next = mutex.run(() => 'next')
    controller.abort(reason)
    // Rejects at abort time, while the holder still runs.
    await expect(waiter).rejects.toBe(reason)
    gate.resolve()
    await holder
    await expect(next).resolves.toBe('next')
    expect(ran).toBe(false)
  })

  test('an already-aborted signal rejects without running', async () => {
    const mutex = createMutex()
    const reason = new Error('aborted')
    let ran = false
    const run = mutex.run(
      () => {
        ran = true
      },
      { signal: AbortSignal.abort(reason) },
    )
    await expect(run).rejects.toBe(reason)
    await expect(mutex.run(() => 'next')).resolves.toBe('next')
    expect(ran).toBe(false)
  })

  test('an abort after the callback started is ignored', async () => {
    const mutex = createMutex()
    const gate = defer<void>()
    const started = defer<void>()
    const controller = new AbortController()
    const run = mutex.run(
      async () => {
        started.resolve()
        await gate.promise
        return 'done'
      },
      { signal: controller.signal },
    )
    await started.promise
    controller.abort(new Error('late'))
    gate.resolve()
    await expect(run).resolves.toBe('done')
  })

  test.each([
    ['without', undefined],
    ['with', new AbortController().signal],
  ])(
    '%s a signal, the next callback starts two microtasks after the holder returns',
    async (_, signal) => {
      const mutex = createMutex()
      let ticks = 0
      const tick = (): void => {
        ticks += 1
        if (ticks < 10) {
          queueMicrotask(tick)
        }
      }
      const holder = mutex.run(() => {
        // Counts hops from here: one releases the slot, one starts the next callback.
        queueMicrotask(tick)
        return 'held'
      })
      const observed = mutex.run(() => ticks, { signal })
      await holder
      await expect(observed).resolves.toBe(2)
    },
  )

  test('the no-signal path keeps parity with a bare promise chain', async () => {
    // Reference: the pre-extraction kumiai serializer, whose hop count MLS ordering relies on.
    let chain: Promise<unknown> = Promise.resolve()
    const reference = <T>(fn: () => T | PromiseLike<T>): Promise<T> => {
      const result = chain.then(fn)
      chain = result.then(
        () => {},
        () => {},
      )
      return result
    }
    const order = async (run: typeof reference): Promise<Array<string>> => {
      const marks: Array<string> = []
      const gate = defer<void>()
      let ticks = 0
      const tick = (): void => {
        ticks += 1
        if (ticks < 20) {
          queueMicrotask(tick)
        }
      }
      const a = run(async () => {
        await gate.promise
        queueMicrotask(tick)
        return 'a'
      })
      void a.then(() => marks.push(`a-settled@${ticks}`))
      const b = run(() => {
        marks.push(`b@${ticks}`)
        return 'b'
      })
      void b.then(() => marks.push(`b-settled@${ticks}`))
      gate.resolve()
      await Promise.all([a, b])
      await new Promise((resolve) => setTimeout(resolve, 0))
      return marks
    }
    const mutex = createMutex()
    expect(await order((fn) => mutex.run(fn))).toEqual(await order(reference))
  })
})
