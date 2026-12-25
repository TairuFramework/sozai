import { describe, expect, test, vi } from 'vitest'

import {
  type ConditionDefinition,
  type ConditionEvents,
  type Conditions,
  createConditions,
} from '../src/index.js'
import { createSilentLogger } from './fixtures.js'

function create(definitions?: Record<string, ConditionDefinition>) {
  const debug = vi.fn()
  const error = vi.fn()
  const conditions = createConditions(definitions, {
    logger: createSilentLogger({ debug, error }),
  })
  return { ...conditions, debug, error }
}

function recordChanges({ source }: Conditions): Array<ConditionEvents['changed']> {
  const changes: Array<ConditionEvents['changed']> = []
  source.events.on('changed', (change) => {
    changes.push(change)
  })
  return changes
}

function createCheck() {
  const setters: Array<(value: boolean) => void> = []
  const stop = vi.fn<() => void>()
  const start = vi.fn((set: (value: boolean) => void) => {
    setters.push(set)
    return stop
  })
  return { setters, start, stop }
}

describe('createConditions()', () => {
  test('an unknown name counts as true and is logged once', () => {
    const { source, debug } = create()
    expect(source.get('onlin')).toBe(true)
    expect(source.get('onlin')).toBe(true)
    expect(debug).toHaveBeenCalledTimes(1)
    expect(debug.mock.calls[0]?.[1]).toEqual({ name: 'onlin' })
  })

  test('an unknown name is logged once across get and hold', () => {
    const { source, debug } = create()
    source.hold('onlin')()
    source.get('onlin')
    source.hold('onlin')
    expect(debug).toHaveBeenCalledTimes(1)
  })

  test('a defined condition is unknown until it reports', () => {
    const { setters, start } = createCheck()
    const { source } = create({ online: { start }, active: { initial: true } })
    expect(source.get('active')).toBe(true)
    expect(source.get('online')).toBeUndefined()
    source.hold('online')
    expect(source.get('online')).toBeUndefined()
    setters[0]?.(false)
    expect(source.get('online')).toBe(false)
  })

  test('a value reported during start is visible once hold returns', () => {
    const conditions = create({
      online: {
        start: (set) => {
          set(false)
          return undefined
        },
      },
    })
    const changes = recordChanges(conditions)
    conditions.source.hold('online')
    expect(conditions.source.get('online')).toBe(false)
    expect(changes).toEqual([{ name: 'online', value: false }])
  })

  test('the host can set a condition that was not defined', () => {
    const { source, set, debug } = create()
    set('active', false)
    expect(source.get('active')).toBe(false)
    expect(debug).not.toHaveBeenCalled()
  })

  test('the source cannot set a value', () => {
    const { source } = create()
    expect('set' in source).toBe(false)
  })

  test('one check runs while anyone holds the condition', () => {
    const { start, stop } = createCheck()
    const { source } = create({ online: { start } })
    const first = source.hold('online')
    const second = source.hold('online')
    expect(start).toHaveBeenCalledTimes(1)
    first()
    first()
    expect(stop).not.toHaveBeenCalled()
    second()
    expect(stop).toHaveBeenCalledTimes(1)
    second()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  test('a check starts again as unknown', () => {
    const { setters, start } = createCheck()
    const { source } = create({ online: { start }, active: { initial: true, start } })
    const releaseOnline = source.hold('online')
    const releaseActive = source.hold('active')
    setters[0]?.(true)
    setters[1]?.(false)
    releaseOnline()
    releaseActive()
    expect(source.get('online')).toBeUndefined()
    expect(source.get('active')).toBe(true)
    source.hold('online')
    expect(source.get('online')).toBeUndefined()
  })

  test('a check that throws counts as not set up', () => {
    const failure = new Error('no network API')
    const start = vi.fn(() => {
      throw failure
    })
    const { source, error } = create({ online: { initial: false, start } })
    const release = source.hold('online')
    expect(source.get('online')).toBe(true)
    expect(error).toHaveBeenCalledTimes(1)
    expect(error.mock.calls[0]?.[1]).toEqual({ name: 'online', error: failure })
    release()
    expect(source.get('online')).toBe(true)
    source.hold('online')
    expect(start).toHaveBeenCalledTimes(2)
  })

  test('a retried check starts from initial again', () => {
    let attempts = 0
    const conditions = create({
      online: {
        initial: true,
        start: () => {
          if (++attempts === 1) throw new Error('not ready')
          return undefined
        },
      },
    })
    const changes = recordChanges(conditions)
    conditions.source.hold('online')()
    conditions.source.hold('online')
    expect(attempts).toBe(2)
    expect(conditions.source.get('online')).toBe(true)
    expect(changes).toEqual([])
  })

  test('a check that reports and then throws counts as not set up', () => {
    let kept: ((value: boolean) => void) | undefined
    const conditions = create({
      online: {
        start: (set) => {
          kept = set
          set(false)
          throw new Error('failed late')
        },
      },
    })
    const changes = recordChanges(conditions)
    conditions.source.hold('online')
    kept?.(false)
    expect(conditions.source.get('online')).toBe(true)
    expect(changes).toEqual([])
  })

  test('a stopped check cannot report', () => {
    const { setters, start } = createCheck()
    const { source } = create({ online: { start } })
    source.hold('online')()
    setters[0]?.(false)
    expect(source.get('online')).toBeUndefined()
    source.hold('online')
    setters[0]?.(false)
    expect(source.get('online')).toBeUndefined()
  })

  test('a stop function that throws is logged', () => {
    const failure = new Error('stop failed')
    const start = vi.fn(() => () => {
      throw failure
    })
    const { source, error } = create({ online: { start } })
    source.hold('online')()
    expect(error.mock.calls[0]?.[1]).toEqual({ name: 'online', error: failure })
    source.hold('online')
    expect(start).toHaveBeenCalledTimes(2)
  })

  test('changed fires only for a new value', () => {
    const conditions = create({ online: {}, active: { initial: true } })
    const changes = recordChanges(conditions)
    conditions.set('online', false)
    conditions.set('online', false)
    conditions.set('active', true)
    conditions.set('online', true)
    conditions.set('online', true)
    expect(changes).toEqual([
      { name: 'online', value: false },
      { name: 'online', value: true },
    ])
  })

  test('a value set by the host survives the last release', () => {
    const { source, set } = create({ active: { initial: true } })
    const release = source.hold('active')
    set('active', false)
    release()
    expect(source.get('active')).toBe(false)
  })

  test('a listener can hold and release during the first report', () => {
    const { start, stop } = createCheck()
    const conditions = create({
      online: {
        start: (set) => {
          set(true)
          return start(set)
        },
      },
    })
    conditions.source.events.on('changed', () => {
      conditions.source.hold('online')()
    })
    const release = conditions.source.hold('online')
    expect(start).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
    release()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  test('a listener can release the last hold', () => {
    const { setters, start, stop } = createCheck()
    const { source } = create({ online: { start } })
    const release = source.hold('online')
    source.events.on('changed', release)
    setters[0]?.(true)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(source.get('online')).toBeUndefined()
  })

  test('a listener can set the value again', () => {
    const conditions = create()
    conditions.source.events.on('changed', ({ value }) => {
      if (value) conditions.set('active', false)
    })
    const changes = recordChanges(conditions)
    conditions.set('active', true)
    expect(conditions.source.get('active')).toBe(false)
    expect(changes).toContainEqual({ name: 'active', value: false })
    expect(changes).toHaveLength(2)
  })

  test('a stop function can hold the condition again', () => {
    const stops: Array<number> = []
    let held: (() => void) | undefined
    let starts = 0
    const { source } = create({
      online: {
        start: () => {
          const run = ++starts
          return () => {
            stops.push(run)
            held ??= source.hold('online')
          }
        },
      },
    })
    source.hold('online')()
    expect(starts).toBe(2)
    expect(stops).toEqual([1])
    held?.()
    expect(stops).toEqual([1, 2])
  })

  test('object property names are ordinary condition names', () => {
    const { setters, start } = createCheck()
    const { source } = create(Object.fromEntries([['__proto__', { start }]]))
    expect(source.get('constructor')).toBe(true)
    source.hold('toString')()
    expect(source.get('__proto__')).toBeUndefined()
    source.hold('__proto__')
    setters[0]?.(false)
    expect(source.get('__proto__')).toBe(false)
  })
})
