import type { EventsSource } from '@sozai/event'
import { getSozaiLogger, type Logger } from '@sozai/log'

import { createStateHolder, type StateChange } from './source.js'

export type Reducer<State, Action> = (
  state: State | Readonly<State>,
  action: Action,
) => Readonly<State>

export type ActionChange<State, Action> = StateChange<State> & { readonly action: Readonly<Action> }

export type Dispatch<Action> = (action: Action) => boolean

export type Store<in out State, in out Action> = {
  getState(): Readonly<State>
  subscribe(listener: () => void): () => void
  events: EventsSource<{ change: ActionChange<State, Action> }>
  readable(options?: { signal?: AbortSignal }): ReadableStream<Readonly<State>>
  dispatch: Dispatch<Action>
  writable(): WritableStream<Action>
}

export type StoreParams<State, Action> = {
  state: NoInfer<State>
  reducer: Reducer<State, Action>
  logger?: Logger
}

export function createStore<State, Action>(
  params: StoreParams<State, Action>,
): Store<State, Action> {
  const { state, reducer, logger = getSozaiLogger('state') } = params
  const { source, update } = createStateHolder<State, { readonly action: Readonly<Action> }>({
    state,
    logger,
  })
  const dispatch = (action: Action): boolean => {
    return update((current) => reducer(current, action), { action })
  }
  return {
    ...source,
    dispatch,
    writable: () => {
      return new WritableStream<Action>({
        write: (action) => {
          dispatch(action)
        },
      })
    },
  }
}
