import { createMachine, type Machine, type StateSource } from '../src/index.js'
import type { SyncEdges, SyncState } from './fixtures.js'

declare const machine: Machine<SyncState, SyncEdges>
declare const either: 'idle' | 'syncing'

machine.transition('idle', () => ({ status: 'syncing', count: 0 }))
machine.transition('syncing', (state) => ({ ...state, count: state.count + 1 }))
machine.transition('syncing', (state) => (state.count > 0 ? { status: 'idle' } : undefined))
machine.transition(['idle', 'syncing', 'failed'], () => ({ status: 'closed' }))
machine.transition(['idle', 'failed'], () => ({ status: 'syncing', count: 0 }))
const source: StateSource<SyncState> = machine
void source
export function closeFrom(from: 'idle' | 'failed') {
  return machine.transition(from, () => ({ status: 'closed' }))
}

// @ts-expect-error - idle has no edge to failed
machine.transition('idle', () => ({ status: 'failed', failure: 'refused' }))
// @ts-expect-error - only syncing may fail
machine.transition(['idle', 'syncing'], () => ({ status: 'failed', failure: 'refused' }))
// @ts-expect-error - only syncing may fail, and either may be idle
machine.transition(either, () => ({ status: 'failed', failure: 'refused' }))
// @ts-expect-error - failed may stay failed, but idle may not fail
machine.transition(['idle', 'failed'], () => ({ status: 'failed', failure: 'refused' }))
// @ts-expect-error - closed is final
machine.transition('closed', () => ({ status: 'idle' }))
// @ts-expect-error - unknown status
machine.transition('paused', () => ({ status: 'idle' }))
// @ts-expect-error - count is missing
machine.transition('idle', () => ({ status: 'syncing' }))
// @ts-expect-error - failure is missing
machine.transition('syncing', () => ({ status: 'failed' }))
// @ts-expect-error - idle has no count
machine.transition('idle', (state) => ({ status: 'syncing', count: state.count }))
machine.transition('syncing', (state) => {
  // @ts-expect-error - the state passed to next is readonly
  state.count = 2
  return undefined
})
// @ts-expect-error - getState returns a readonly state
machine.getState().status = 'failed'
machine.events.on('change', (change) => {
  // @ts-expect-error - event states are readonly
  change.state.status = 'idle'
  // @ts-expect-error - later listeners receive the same change
  change.state = change.previous
})

// @ts-expect-error - type arguments are required
createMachine({ state: { status: 'idle' } })
// @ts-expect-error - Edges is required
createMachine<SyncState>({ state: { status: 'idle' } })
// @ts-expect-error - status must be a union of literals
createMachine<{ status: string }, Record<string, string>>({ state: { status: 'idle' } })
// @ts-expect-error - Edges has no row for closed
createMachine<SyncState, Omit<SyncEdges, 'closed'>>({ state: { status: 'idle' } })

type ReopenEdges = Omit<SyncEdges, 'closed'> & { closed: 'idle' }
// @ts-expect-error - a machine cannot gain edges
export const reopenable: Machine<SyncState, ReopenEdges> = machine
type LooseState = Exclude<SyncState, { status: 'failed' }> | { status: 'failed' }
// @ts-expect-error - a machine cannot lose required data
export const loose: Machine<LooseState, SyncEdges> = machine
// @ts-expect-error - a copy cannot gain edges either
export const reopenableCopy: Machine<SyncState, ReopenEdges> = { ...machine }
// @ts-expect-error - a copy cannot lose required data either
export const looseCopy: Machine<LooseState, SyncEdges> = { ...machine }
// @ts-expect-error - the transition function alone cannot gain edges
export const reopen: Machine<SyncState, ReopenEdges>['transition'] = machine.transition
export const copy: Machine<SyncState, SyncEdges> = { ...machine }

type DraftState = { status: 'empty' } | { status: 'waiting' | 'editing'; text: string }
type DraftEdges = { empty: 'waiting'; waiting: 'editing'; editing: 'empty' }
declare const draft: Machine<DraftState, DraftEdges>
draft.transition('empty', () => ({ status: 'waiting', text: '' }))
draft.transition('waiting', (state) => ({ ...state, status: 'editing' }))
// @ts-expect-error - empty may move to waiting, not to its sibling editing
draft.transition('empty', () => ({ status: 'editing', text: '' }))
