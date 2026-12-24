import { describe, expect, test, vi } from 'vitest'

import { createStore } from '../src/index.js'
import { createList, type ListAction, type ListState } from './store-fixtures.js'

const add = (item: string): ListAction => ({ type: 'add', item })

const streamOf = (actions: Array<ListAction>): ReadableStream<ListAction> => {
  return new ReadableStream({
    start(controller) {
      for (const action of actions) controller.enqueue(action)
      controller.close()
    },
  })
}

describe('createStore', () => {
  test('applies an action and reports the change with the action', () => {
    const { store } = createList()
    const changes: Array<unknown> = []
    store.events.on('change', (change) => void changes.push(change))
    const action = add('a')
    expect(store.dispatch(action)).toBe(true)
    expect(store.getState()).toEqual({ items: ['a'] })
    expect(changes).toEqual([{ state: { items: ['a'] }, previous: { items: [] }, action }])
  })

  test('returning the same state changes nothing', () => {
    const { store } = createList()
    const listener = vi.fn()
    store.subscribe(listener)
    const state = store.getState()
    expect(store.dispatch({ type: 'clear' })).toBe(false)
    expect(store.getState()).toBe(state)
    expect(listener).not.toHaveBeenCalled()
  })

  test('holds a state that is not an object', () => {
    const store = createStore({
      state: undefined as number | undefined,
      reducer: (_state: number | undefined, action: number | undefined) => action,
    })
    const seen: Array<unknown> = []
    store.events.on('change', (change) => void seen.push(change))
    expect(store.dispatch(0)).toBe(true)
    expect(store.dispatch(0)).toBe(false)
    expect(store.dispatch(undefined)).toBe(true)
    expect(seen).toEqual([
      { state: 0, previous: undefined, action: 0 },
      { state: undefined, previous: 0, action: undefined },
    ])
  })

  test('a throw in the reducer reaches the caller, keeps the state and the store usable', () => {
    const { store } = createList((_state, action) => {
      if (action.type === 'clear') throw new Error('reducer failed')
      return { items: [action.item] }
    })
    const state = store.getState()
    expect(() => store.dispatch({ type: 'clear' })).toThrow('reducer failed')
    expect(store.getState()).toBe(state)
    expect(store.dispatch(add('a'))).toBe(true)
  })

  test('dispatching inside the reducer throws and changes nothing', () => {
    const { store } = createList((state, action) => {
      if (action.type === 'add') store.dispatch({ type: 'clear' })
      return { items: [...state.items, 'x'] }
    })
    expect(() => store.dispatch(add('a'))).toThrow(
      'Cannot change state while the next state is being computed',
    )
    expect(store.getState()).toEqual({ items: [] })
  })

  test('an action dispatched by a listener applies at once and is delivered in order', () => {
    const { store } = createList()
    const seen: Array<string> = []
    let appliedAtOnce: ReadonlyArray<string> = []
    store.events.on('change', ({ action }) => {
      seen.push(`first:${action.type}`)
      if (action.type === 'add') {
        store.dispatch({ type: 'clear' })
        appliedAtOnce = store.getState().items
      }
    })
    store.events.on('change', ({ action, state }) => {
      seen.push(`second:${action.type}:${state.items.length}`)
    })
    store.dispatch(add('a'))
    expect(appliedAtOnce).toEqual([])
    expect(seen).toEqual(['first:add', 'second:add:1', 'first:clear', 'second:clear:0'])
  })

  test('failing listeners do not stop the others and are logged as errors', async () => {
    const { store, error } = createList()
    const thrown = new Error('thrown')
    store.subscribe(() => {
      throw thrown
    })
    const listener = vi.fn()
    store.subscribe(listener)
    expect(store.dispatch(add('a'))).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1))
    expect(error).toHaveBeenCalledWith('State listener failed', { error: thrown })
  })

  test('readable gives the latest state', async () => {
    const { store } = createList()
    const reader = store.readable().getReader()
    expect((await reader.read()).value).toEqual({ items: [] })
    store.dispatch(add('a'))
    store.dispatch(add('b'))
    expect((await reader.read()).value).toEqual({ items: ['a', 'b'] })
    await reader.cancel()
  })
})

describe('writable()', () => {
  test('dispatches every action in order and leaves the store usable once closed', async () => {
    const { store } = createList()
    const states: Array<ListState> = []
    store.events.on('change', ({ state }) => void states.push(state))
    await streamOf([add('a'), add('b'), add('c')]).pipeTo(store.writable())
    expect(states.map(({ items }) => items)).toEqual([['a'], ['a', 'b'], ['a', 'b', 'c']])
    await streamOf([add('d')]).pipeTo(store.writable())
    expect(store.getState().items).toEqual(['a', 'b', 'c', 'd'])
  })

  test('does not wait for listeners', async () => {
    const { store } = createList()
    store.events.on('change', () => new Promise<void>(() => {}))
    const writer = store.writable().getWriter()
    await writer.write(add('a'))
    await writer.write(add('b'))
    expect(store.getState().items).toEqual(['a', 'b'])
  })

  test('a throw in the reducer fails that stream only', async () => {
    const failure = new Error('reducer failed')
    const { store } = createList((state, action) => {
      if (action.type === 'clear') throw failure
      return { items: [...state.items, action.item] }
    })
    const other = store.writable().getWriter()
    const actions = streamOf([add('a'), { type: 'clear' }, add('b')])
    await expect(actions.pipeTo(store.writable())).rejects.toBe(failure)
    expect(store.getState().items).toEqual(['a'])
    await other.write(add('c'))
    expect(store.getState().items).toEqual(['a', 'c'])
  })
})
