import type { EventsSource } from '@sozai/event'
import { getSozaiLogger, type Logger } from '@sozai/log'

import { createStateHolder, type StateChange } from './source.js'

export type AnyState = { status: string }

export type StateIn<State extends AnyState, Status extends State['status']> = State extends AnyState
  ? [Extract<State['status'], Status>] extends [never]
    ? never
    : State & { status: Extract<State['status'], Status> }
  : never

export type SharedTarget<
  Status extends string,
  Edges extends Record<string, string>,
  From extends string,
> = {
  [Target in Status]: [From] extends [
    { [Key in Status]: Key extends Target ? Key : Target extends Edges[Key] ? Key : never }[Status],
  ]
    ? Target
    : never
}[Status]

export type NextState<
  State extends AnyState,
  Edges extends Record<State['status'], State['status']>,
  From extends State['status'],
> = Readonly<StateIn<State, SharedTarget<State['status'], Edges, From>>>

export type Transition<
  in out State extends AnyState,
  in out Edges extends Record<State['status'], State['status']>,
> = <From extends State['status']>(
  from: From | ReadonlyArray<From>,
  next: (state: Readonly<StateIn<State, From>>) => NextState<State, Edges, From> | undefined,
) => boolean

export type Machine<
  in out State extends AnyState,
  in out Edges extends Record<State['status'], State['status']>,
> = {
  getState(): Readonly<State>
  subscribe(listener: () => void): () => void
  events: EventsSource<{ change: StateChange<State> }>
  readable(options?: { signal?: AbortSignal }): ReadableStream<Readonly<State>>
  transition: Transition<State, Edges>
}

export type MachineParams<State extends AnyState, Edges> = [Edges] extends [never]
  ? never
  : string extends State['status']
    ? never
    : { state: State; logger?: Logger }

function isIn<State extends AnyState, From extends State['status']>(
  state: Readonly<State>,
  statuses: ReadonlyArray<string>,
): state is Readonly<State> & Readonly<StateIn<State, From>> {
  return statuses.includes(state.status)
}

export function createMachine<
  State extends AnyState,
  Edges extends Record<State['status'], State['status']> = never,
>(params: MachineParams<State, Edges>): Machine<State, Edges> {
  const { state, logger = getSozaiLogger('state') } = params as { state: State; logger?: Logger }
  const { source, update } = createStateHolder<State, object>({ state, logger })
  return {
    ...source,
    transition<From extends State['status']>(
      from: From | ReadonlyArray<From>,
      next: (state: Readonly<StateIn<State, From>>) => NextState<State, Edges, From> | undefined,
    ) {
      return update((current) => {
        const statuses: ReadonlyArray<string> = typeof from === 'string' ? [from] : from
        if (!isIn<State, From>(current, statuses)) {
          logger.debug('Transition refused', { status: current.status, from: statuses })
          return current
        }
        return next(current) ?? current
      }, {})
    },
  }
}
