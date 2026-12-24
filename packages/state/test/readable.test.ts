import { describe, expect, test, vi } from 'vitest'

import { createSync } from './fixtures.js'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('readable()', () => {
  test('starts with the state at the first read and skips intermediate states', async () => {
    const { machine } = createSync()
    const reader = machine.readable().getReader()
    machine.transition('idle', () => ({ status: 'syncing', count: 0 }))
    expect((await reader.read()).value).toEqual({ status: 'syncing', count: 0 })
    machine.transition('syncing', () => ({ status: 'syncing', count: 1 }))
    machine.transition('syncing', () => ({ status: 'syncing', count: 2 }))
    expect((await reader.read()).value).toEqual({ status: 'syncing', count: 2 })
  })

  test('a pending read ends on a change back to the same state object', async () => {
    const idle = { status: 'idle' } as const
    const { machine } = createSync(idle)
    const reader = machine.readable().getReader()
    await reader.read()
    const pending = reader.read()
    machine.transition('idle', () => ({ status: 'syncing', count: 0 }))
    machine.transition('syncing', () => idle)
    expect((await pending).value).toBe(idle)
  })

  test('each stream keeps its own position', async () => {
    const { machine } = createSync()
    const first = machine.readable().getReader()
    const second = machine.readable().getReader()
    await first.read()
    machine.transition('idle', () => ({ status: 'closed' }))
    expect((await first.read()).value).toEqual({ status: 'closed' })
    expect((await second.read()).value).toEqual({ status: 'closed' })
  })

  test('an already aborted signal gives a closed stream', async () => {
    const { machine } = createSync()
    const reader = machine.readable({ signal: AbortSignal.abort() }).getReader()
    expect(await reader.read()).toEqual({ done: true, value: undefined })
  })

  test.each([
    { end: 'cancel', change: false },
    { end: 'cancel', change: true },
    { end: 'abort', change: false },
    { end: 'abort', change: true },
  ])('$end during a pending read (change first: $change) stops cleanly', async (params) => {
    const enqueue = vi.spyOn(ReadableStreamDefaultController.prototype, 'enqueue')
    try {
      const { machine } = createSync()
      const controller = new AbortController()
      const reader = machine.readable({ signal: controller.signal }).getReader()
      await reader.read()
      const pending = reader.read()
      await settle()
      if (params.change) machine.transition('idle', () => ({ status: 'syncing', count: 0 }))
      if (params.end === 'cancel') await reader.cancel()
      else controller.abort()
      expect(await pending).toEqual({ done: true, value: undefined })
      machine.transition(['idle', 'syncing'], () => ({ status: 'closed' }))
      await settle()
      expect(enqueue).toHaveBeenCalledTimes(1)
    } finally {
      enqueue.mockRestore()
    }
  })
})
