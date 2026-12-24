import { onAbort } from '@sozai/async'
import { EventEmitter, type EventsSource } from '@sozai/event'
import type { Logger } from '@sozai/log'

export type StateChange<State> = {
  readonly state: Readonly<State>
  readonly previous: Readonly<State>
}

export type StateSource<State, Change extends StateChange<State> = StateChange<State>> = {
  getState(): Readonly<State>
  subscribe(listener: () => void): () => void
  events: EventsSource<{ change: Change }>
  readable(options?: { signal?: AbortSignal }): ReadableStream<Readonly<State>>
}

export type StateHolder<State, Details extends object> = {
  source: StateSource<State, StateChange<State> & Details>
  update(compute: (state: Readonly<State>) => Readonly<State>, details: Details): boolean
}

export function createStateHolder<State, Details extends object>(params: {
  state: State
  logger: Logger
}): StateHolder<State, Details> {
  const { logger } = params
  const events = new EventEmitter<{ change: StateChange<State> & Details }>()
  const queue: Array<StateChange<State> & Details> = []
  let state: Readonly<State> = params.state
  let revision = 0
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

  const readable = (options: { signal?: AbortSignal } = {}): ReadableStream<Readonly<State>> => {
    let seen = -1
    let ended = false
    let wake = () => {}
    let offChange = () => {}
    let offAbort = () => {}
    const end = () => {
      ended = true
      offChange()
      offAbort()
      wake()
    }
    return new ReadableStream<Readonly<State>>(
      {
        start(controller) {
          offChange = events.on('change', () => wake())
          offAbort = onAbort(options.signal, () => {
            end()
            controller.close()
          })
        },
        async pull(controller) {
          while (!ended && seen === revision) {
            await new Promise<void>((resolve) => {
              wake = resolve
            })
          }
          if (ended) return
          seen = revision
          controller.enqueue(state)
        },
        cancel: end,
      },
      { highWaterMark: 0 },
    )
  }

  return {
    source: {
      getState: () => state,
      subscribe: (listener) => events.on('change', () => listener()),
      events,
      readable,
    },
    update(compute, details) {
      if (computing) throw new Error('Cannot change state while the next state is being computed')
      const previous = state
      computing = true
      try {
        state = compute(previous)
      } finally {
        computing = false
      }
      if (Object.is(state, previous)) return false
      revision += 1
      queue.push({ ...details, state, previous })
      deliver()
      return true
    },
  }
}
