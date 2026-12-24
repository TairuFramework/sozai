import type { EventEmitter } from '@sozai/event'
import { describe, expect, test, vi } from 'vitest'

import type { StateChange } from '../src/index.js'
import { createSync, type SyncFixture, type SyncState } from './fixtures.js'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const countListeners = ({ machine }: SyncFixture) => {
  const emitter = machine.events as EventEmitter<{ change: StateChange<SyncState> }>
  return emitter.listenerCount('change')
}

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
    const fixture = createSync()
    const reader = fixture.machine.readable({ signal: AbortSignal.abort() }).getReader()
    expect(await reader.read()).toEqual({ done: true, value: undefined })
    expect(countListeners(fixture)).toBe(0)
  })

  test.each([
    { end: 'cancel', change: false },
    { end: 'cancel', change: true },
    { end: 'abort', change: false },
    { end: 'abort', change: true },
  ])('$end during a pending read (change first: $change) stops cleanly', async (params) => {
    const enqueue = vi.spyOn(ReadableStreamDefaultController.prototype, 'enqueue')
    try {
      const fixture = createSync()
      const { machine } = fixture
      const controller = new AbortController()
      const removeAbortListener = vi.spyOn(controller.signal, 'removeEventListener')
      const reader = machine.readable({ signal: controller.signal }).getReader()
      await reader.read()
      const pending = reader.read()
      await settle()
      expect(countListeners(fixture)).toBe(1)
      if (params.change) machine.transition('idle', () => ({ status: 'syncing', count: 0 }))
      if (params.end === 'cancel') await reader.cancel()
      else controller.abort()
      expect(await pending).toEqual({ done: true, value: undefined })
      expect(countListeners(fixture)).toBe(0)
      expect(removeAbortListener).toHaveBeenCalledWith('abort', expect.any(Function))
      machine.transition(['idle', 'syncing'], () => ({ status: 'closed' }))
      await settle()
      expect(enqueue).toHaveBeenCalledTimes(1)
    } finally {
      enqueue.mockRestore()
    }
  })
})
