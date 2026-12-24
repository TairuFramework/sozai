import { EventEmitter, type EventsSource } from '@sozai/event'
import type { Logger } from '@sozai/log'

export type StateChange<State> = { state: Readonly<State>; previous: Readonly<State> }

export type StateSource<State, Change extends StateChange<State> = StateChange<State>> = {
  getState(): Readonly<State>
  subscribe(listener: () => void): () => void
  events: EventsSource<{ change: Change }>
  readable(options?: { signal?: AbortSignal }): ReadableStream<Readonly<State>>
}

export type StateHolder<State> = {
  source: StateSource<State>
  update(compute: (state: Readonly<State>) => Readonly<State>): boolean
}

export function createStateHolder<State>(params: {
  state: State
  logger: Logger
}): StateHolder<State> {
  const { logger } = params
  const events = new EventEmitter<{ change: StateChange<State> }>()
  const queue: Array<StateChange<State>> = []
  let state: Readonly<State> = params.state
  let computing = false
  let delivering = false

  const deliver = () => {
    if (delivering) return
    delivering = true
    for (let change = queue.shift(); change != null; change = queue.shift()) {
      events.emit('change', change).catch((error: unknown) => {
        logger.error('State listener failed', { error })
      })
    }
    delivering = false
  }

  return {
    source: {
      getState: () => state,
      subscribe: (listener) => events.on('change', () => listener()),
      events,
      readable() {
        throw new Error('Not implemented')
      },
    },
    update(compute) {
      if (computing) throw new Error('Cannot change state while the next state is being computed')
      const previous = state
      computing = true
      try {
        state = compute(previous)
      } finally {
        computing = false
      }
      if (Object.is(state, previous)) return false
      queue.push({ state, previous })
      deliver()
      return true
    },
  }
}
