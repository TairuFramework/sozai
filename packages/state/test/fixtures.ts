import type { Logger } from '@sozai/log'
import { type Mock, vi } from 'vitest'

import { createMachine, type Machine } from '../src/index.js'

export type SyncState =
  | { status: 'idle' }
  | { status: 'syncing'; count: number }
  | { status: 'failed'; failure: 'refused' }
  | { status: 'closed' }

export type SyncEdges = {
  idle: 'syncing' | 'closed'
  syncing: 'idle' | 'failed' | 'closed'
  failed: 'syncing' | 'closed'
  closed: never
}

export type SyncFixture = {
  machine: Machine<SyncState, SyncEdges>
  debug: Mock
  error: Mock
}

export function createSync(state: SyncState = { status: 'idle' }): SyncFixture {
  const debug = vi.fn()
  const error = vi.fn()
  const logger = { debug, error } as unknown as Logger
  return { machine: createMachine<SyncState, SyncEdges>({ state, logger }), debug, error }
}
