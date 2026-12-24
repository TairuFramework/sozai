import type { Logger } from '@sozai/log'
import { type Mock, vi } from 'vitest'

import { createStore, type Reducer, type Store } from '../src/index.js'

export type ListState = { items: ReadonlyArray<string> }
export type ListAction = { type: 'add'; item: string } | { type: 'clear' }

const reduceList: Reducer<ListState, ListAction> = (state, action) => {
  switch (action.type) {
    case 'add':
      return { items: [...state.items, action.item] }
    case 'clear':
      return state.items.length === 0 ? state : { items: [] }
  }
}

export type ListFixture = { store: Store<ListState, ListAction>; error: Mock }

export function createList(reducer: Reducer<ListState, ListAction> = reduceList): ListFixture {
  const error = vi.fn()
  const logger = { error } as unknown as Logger
  return { store: createStore({ state: { items: [] }, reducer, logger }), error }
}
