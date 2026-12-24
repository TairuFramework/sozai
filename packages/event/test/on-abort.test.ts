import { describe, expect, test, vi } from 'vitest'

import { EventEmitter } from '../src/index.js'

describe('EventEmitter abort integration', () => {
  test('on() with an already-aborted signal never subscribes', async () => {
    const controller = new AbortController()
    controller.abort()
    const emitter = new EventEmitter<{ ping: number }>()
    const listener = vi.fn()
    emitter.on('ping', listener, { signal: controller.signal })
    await emitter.emit('ping', 1)
    expect(listener).not.toHaveBeenCalled()
  })

  test('once() rejects when its signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort(new Error('gone'))
    const emitter = new EventEmitter<{ ping: number }>()
    await expect(emitter.once('ping', { signal: controller.signal })).rejects.toThrow('gone')
  })

  test('readable() does not run its filter when its signal aborts during delivery', async () => {
    const controller = new AbortController()
    const emitter = new EventEmitter<{ ping: number }>()
    emitter.on('ping', () => controller.abort())
    const filter = vi.fn(() => true)
    emitter.readable('ping', { signal: controller.signal, filter })
    await emitter.emit('ping', 1)
    expect(filter).not.toHaveBeenCalled()
  })

  test('readable() skips an event when its signal aborts during delivery', async () => {
    const controller = new AbortController()
    const emitter = new EventEmitter<{ ping: number }>()
    emitter.on('ping', () => controller.abort())
    const reader = emitter.readable('ping', { signal: controller.signal }).getReader()
    await expect(emitter.emit('ping', 1)).resolves.toBeUndefined()
    expect(await reader.read()).toEqual({ done: true, value: undefined })
  })
})
