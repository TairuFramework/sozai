import { describe, expect, test, vi } from 'vitest'

import { createMachine } from '../src/index.js'
import { createSync } from './fixtures.js'

type RunState = { status: 'idle' } | { status: 'running'; controller: AbortController }
type RunEdges = { idle: 'running'; running: 'idle' }

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createMachine', () => {
  test('applies an allowed transition and reports the change', () => {
    const { machine } = createSync()
    const changes: Array<unknown> = []
    machine.events.on('change', (change) => void changes.push(change))
    expect(machine.transition('idle', () => ({ status: 'syncing', count: 0 }))).toBe(true)
    expect(machine.getState()).toEqual({ status: 'syncing', count: 0 })
    expect(changes).toEqual([
      { state: { status: 'syncing', count: 0 }, previous: { status: 'idle' } },
    ])
  })

  test('refuses other statuses without calling next, and logs no state data', () => {
    const { machine, debug } = createSync({ status: 'syncing', count: 7 })
    const next = vi.fn(() => ({ status: 'closed' }) as const)
    const listener = vi.fn()
    machine.subscribe(listener)
    expect(machine.transition(['idle', 'failed'], next)).toBe(false)
    expect(machine.transition([], next)).toBe(false)
    expect(next).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
    expect(debug.mock.calls).toEqual([
      ['Transition refused', { status: 'syncing', from: ['idle', 'failed'] }],
      ['Transition refused', { status: 'syncing', from: [] }],
    ])
  })

  test('undefined or the same state changes nothing and logs nothing', () => {
    const { machine, debug } = createSync({ status: 'syncing', count: 1 })
    const listener = vi.fn()
    machine.subscribe(listener)
    expect(machine.transition('syncing', () => undefined)).toBe(false)
    expect(machine.transition('syncing', (state) => state)).toBe(false)
    expect(listener).not.toHaveBeenCalled()
    expect(debug).not.toHaveBeenCalled()
  })

  test('a throw in next reaches the caller, keeps the state and leaves the machine usable', () => {
    const { machine } = createSync()
    const failing = () => {
      throw new Error('compute failed')
    }
    expect(() => machine.transition('idle', failing)).toThrow('compute failed')
    expect(machine.getState()).toEqual({ status: 'idle' })
    expect(machine.transition('idle', () => ({ status: 'closed' }))).toBe(true)
  })

  test('a transition inside next throws and changes nothing', () => {
    const { machine } = createSync()
    expect(() =>
      machine.transition('idle', () => {
        machine.transition('idle', () => ({ status: 'closed' }))
        return { status: 'syncing', count: 0 }
      }),
    ).toThrow('Cannot change state while the next state is being computed')
    expect(machine.getState()).toEqual({ status: 'idle' })
  })

  test('ignores the completion of a run that was replaced', async () => {
    const machine = createMachine<RunState, RunEdges>({ state: { status: 'idle' } })
    const run = async (work: Promise<void>) => {
      const controller = new AbortController()
      machine.transition('idle', () => ({ status: 'running', controller }))
      await work
      return machine.transition('running', (state) =>
        state.controller === controller ? { status: 'idle' } : undefined,
      )
    }
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const firstRun = run(first.promise)
    machine.transition('running', () => ({ status: 'idle' }))
    const secondRun = run(second.promise)
    first.resolve()
    expect(await firstRun).toBe(false)
    expect(machine.getState().status).toBe('running')
    second.resolve()
    expect(await secondRun).toBe(true)
  })
})

describe('listeners', () => {
  test('a change made by a listener applies at once and is delivered in order', () => {
    const { machine } = createSync()
    const seen: Array<string> = []
    let appliedAtOnce = ''
    machine.events.on('change', ({ state }) => {
      seen.push(`a:${state.status}`)
      if (state.status === 'syncing') {
        machine.transition('syncing', () => ({ status: 'closed' }))
        appliedAtOnce = machine.getState().status
      }
    })
    machine.events.on('change', ({ state }) => void seen.push(`b:${state.status}`))
    machine.transition('idle', () => ({ status: 'syncing', count: 0 }))
    expect(appliedAtOnce).toBe('closed')
    expect(seen).toEqual(['a:syncing', 'b:syncing', 'a:closed', 'b:closed'])
  })

  test('listeners changed during delivery count from the next event', () => {
    const { machine } = createSync()
    const seen: Array<string> = []
    let offRemoved = () => {}
    machine.subscribe(() => {
      if (machine.getState().status !== 'syncing') return
      machine.transition('syncing', () => ({ status: 'closed' }))
      offRemoved()
      machine.events.on('change', ({ state }) => void seen.push(`added:${state.status}`))
    })
    offRemoved = machine.events.on('change', ({ state }) => {
      seen.push(`removed:${state.status}`)
    })
    machine.transition('idle', () => ({ status: 'syncing', count: 0 }))
    expect(seen).toEqual(['removed:syncing', 'added:closed'])
  })

  test('subscribing one function twice gives two independent subscriptions', () => {
    const { machine } = createSync()
    const listener = vi.fn()
    const off = machine.subscribe(listener)
    machine.subscribe(listener)
    machine.transition('idle', () => ({ status: 'syncing', count: 0 }))
    expect(listener).toHaveBeenCalledTimes(2)
    off()
    off()
    machine.transition('syncing', () => ({ status: 'closed' }))
    expect(listener).toHaveBeenCalledTimes(3)
  })

  test('failing listeners do not stop the others and are logged as errors', async () => {
    const { machine, error } = createSync()
    const thrown = new Error('thrown')
    const rejected = new Error('rejected')
    machine.subscribe(() => {
      throw thrown
    })
    machine.events.on('change', () => Promise.reject(rejected))
    const listener = vi.fn()
    machine.subscribe(listener)
    expect(machine.transition('idle', () => ({ status: 'closed' }))).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    await settle()
    expect(error).toHaveBeenCalledTimes(1)
    const [message, properties] = error.mock.calls[0] as [string, { error: AggregateError }]
    expect(message).toBe('State listener failed')
    expect(properties.error.errors).toEqual([thrown, rejected])
  })
})
