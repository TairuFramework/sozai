import {
  type ActionChange,
  createStore,
  type Dispatch,
  type Reducer,
  type StateSource,
  type Store,
} from '../src/index.js'
import type { ListAction, ListState } from './store-fixtures.js'

declare const reducer: Reducer<ListState, ListAction>
declare const store: Store<ListState, ListAction>

const inferred = createStore({ state: { items: [] }, reducer })
export const exact: Store<ListState, ListAction> = inferred
const counter = createStore({ state: 0, reducer: (state: number, by: number) => state + by })
export const count: number = counter.getState()

type LoadState = { status: 'idle' } | { status: 'loading'; id: string }
declare const load: Reducer<LoadState, string>
export const union: Store<LoadState, string> = createStore({
  state: { status: 'idle' },
  reducer: load,
})

type Tabs = { open: ReadonlyArray<string>; active: string | null }
type TabsAction = { type: 'close'; id: string }
export const inline: Store<Tabs, TabsAction> = createStore({
  state: { open: [], active: null },
  reducer: (state: Readonly<Tabs>, action: TabsAction): Tabs => ({ ...state, active: action.id }),
})
export const mutableParameter: Store<Tabs, TabsAction> = createStore({
  state: { open: [], active: null },
  reducer: (state: Tabs, _action: TabsAction) => state,
})
export const list: Store<ReadonlyArray<string>, string> = createStore({
  state: [],
  reducer: (state: ReadonlyArray<string>, item: string) => [...state, item],
})
export const nullable: Store<Tabs | null, Tabs | null> = createStore({
  state: null,
  reducer: (_state: Tabs | null, tabs: Tabs | null) => tabs,
})

declare const nullableReducer: Reducer<Tabs | null, string>
export const nullableAlias: Store<Tabs | null, string> = createStore({
  state: null,
  reducer: nullableReducer,
})
createStore<LoadState, string>({
  state: { status: 'idle' },
  reducer: (state, id) => (state.status === 'loading' ? { ...state, id: state.id + id } : state),
})
createStore<Array<string>, string>({
  state: [],
  reducer: (state, item) => {
    // @ts-expect-error - the list passed to the reducer is readonly
    state.push(item)
    return state.filter((other) => other !== item)
  },
})
// @ts-expect-error - the initial state does not widen the state of the reducer
createStore({ state: { open: [], active: 1 }, reducer: (state: Tabs, _action: string) => state })

store.dispatch({ type: 'add', item: 'a' })
export const source: StateSource<ListState> = store
export const detailed: StateSource<ListState, ActionChange<ListState, ListAction>> = store
export const actions: WritableStream<ListAction> = store.writable()
export const send: (action: { type: 'clear' }) => boolean = store.dispatch
export const copy: Store<ListState, ListAction> = { ...store }

// @ts-expect-error - unknown action
store.dispatch({ type: 'remove' })
// @ts-expect-error - item is missing
store.dispatch({ type: 'add' })
// @ts-expect-error - the state does not match the reducer
createStore({ state: { items: 'a' }, reducer })
// @ts-expect-error - the reducer returns an incomplete state
createStore<ListState, ListAction>({ state: { items: [] }, reducer: () => ({}) })
createStore<ListState, ListAction>({
  state: { items: [] },
  reducer: (state) => {
    // @ts-expect-error - the state passed to the reducer is readonly
    state.items = []
    return state
  },
})
// @ts-expect-error - getState returns a readonly state
store.getState().items = []
store.events.on('change', (change) => {
  if (change.action.type === 'add') {
    change.action.item satisfies string
    // @ts-expect-error - later listeners receive the same action
    change.action.item = 'b'
  }
  // @ts-expect-error - later listeners receive the same change
  change.action = { type: 'clear' }
  // @ts-expect-error - later listeners receive the same change
  change.state = change.previous
})

type MoreActions = ListAction | { type: 'remove' }
type FewerActions = Extract<ListAction, { type: 'clear' }>
type MoreState = ListState & { selected: string }
// @ts-expect-error - a store cannot gain actions
export const more: Store<ListState, MoreActions> = store
// @ts-expect-error - its events may carry the actions left out
export const fewer: Store<ListState, FewerActions> = store
// @ts-expect-error - a store cannot gain state
export const wider: Store<MoreState, ListAction> = store
// @ts-expect-error - a copy cannot gain actions either
export const moreCopy: Store<ListState, MoreActions> = { ...store }
// @ts-expect-error - the events of a copy may carry the actions left out
export const fewerCopy: Store<ListState, FewerActions> = { ...store }
// @ts-expect-error - a copy cannot gain state either
export const widerCopy: Store<MoreState, ListAction> = { ...store }
// @ts-expect-error - the dispatch function alone cannot gain actions
export const dispatchMore: Dispatch<MoreActions> = store.dispatch
