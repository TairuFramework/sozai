import type { JSONValue } from '@sozai/json'

import { top, topIndex } from './frames.js'
import type { FlowRunner } from './run.js'
import { clone, required } from './run-utils.js'
import { toTimestamp } from './time.js'
import type {
  ErrorMetadata,
  FlowDefinition,
  NodeAttempts,
  NodeKind,
  RunError,
  RunState,
} from './types.js'

export type RetryDecision = {
  delayMs: number
  retryAt: number
  terminalReason?: RunError['reason']
}

export type UnwoundState = {
  state: RunState
  definitions: Array<FlowDefinition>
}

export type ScheduleRetryParams = {
  runner: FlowRunner
  nodeID: string
  kind: NodeKind
  attempt: NodeAttempts
  meta: ErrorMetadata
  decision: RetryDecision
  unwound?: UnwoundState
}

export type RouteToOnErrorParams = {
  runner: FlowRunner
  nodeID: string
  kind: NodeKind
  reason: RunError['reason']
  meta: ErrorMetadata
  count: number
  target: string
  handled?: Record<string, JSONValue>
  unwound?: UnwoundState
}

export type RetryTimingParams = {
  deadline?: string
  now: number
  delayMs?: number
}

export function retryTiming(params: RetryTimingParams): { retryAt: number; expired: boolean } {
  const { deadline, now, delayMs = 0 } = params
  const retryAt = now + delayMs

  return {
    retryAt,
    expired: deadline !== undefined && retryAt >= new Date(deadline).getTime(),
  }
}

export const callError = (params: {
  code: string
  reason?: RunError['reason']
  attempts: number
}): Record<string, JSONValue> => ({
  type: 'FlowCallError',
  code: params.code,
  ...(params.reason ? { reason: params.reason } : {}),
  attempts: params.attempts,
})

export function routeToOnError(params: RouteToOnErrorParams): RunState {
  const { runner, nodeID, kind, reason, meta, count, target, handled, unwound } = params
  const next = unwound?.state ?? clone(runner.state)
  const frame = top(next)

  frame.results[nodeID] = {
    error: handled ?? {
      type: meta.type,
      ...(meta.code ? { code: meta.code } : {}),
      ...(meta.status !== undefined ? { status: meta.status } : {}),
      reason: required(reason, ['error', 'reason']),
      attempts: count,
    },
  }
  frame.node = target
  delete frame.attempts[nodeID]

  delete next.inFlight
  delete next.pending
  next.status = 'running'

  if (unwound) {
    runner.replaceDefinitions(unwound.definitions)
  }

  const saved = runner.commit(next)

  runner.closeFailedSpan((span) => {
    span?.addEvent('flow.error.handled', { 'error.type': meta.type })

    runner.warn('Flow node failure handled', {
      'flow.id': frame.flow.id,
      runID: runner.state.runID,
      node: nodeID,
      kind: kind.kind,
      attempt: count,
      reason,
      ...meta,
    })
  })

  runner.events.fire('node:exit', { node: nodeID, runState: saved })

  return saved
}

export function scheduleRetry(params: ScheduleRetryParams): RunState {
  const { runner, nodeID, kind, attempt, meta, decision, unwound } = params
  const { delayMs, retryAt } = decision
  const suspended =
    attempt.policy.suspendAfterMs !== undefined && delayMs > attempt.policy.suspendAfterMs

  const next = unwound?.state ?? clone(runner.state)

  const updated = required(top(next).attempts[nodeID], [
    'frames',
    topIndex(next),
    'attempts',
    nodeID,
  ])

  updated.lastFailure = meta
  updated.retryAt = toTimestamp(retryAt)

  delete next.inFlight
  delete next.pending
  next.status = suspended ? 'suspended' : 'running'

  if (suspended) {
    next.pending = { node: nodeID, reason: 'retry', resumeAt: updated.retryAt }
  }

  if (unwound) {
    runner.replaceDefinitions(unwound.definitions)
  }

  const saved = runner.commit(next, false)

  runner.closeFailedSpan((span) => {
    span?.addEvent('flow.retry', {
      'flow.retry.delay_ms': delayMs,
      'flow.retry.suspended': suspended,
      'error.type': meta.type,
    })

    runner.warn('Flow node retry scheduled', {
      'flow.id': top(next).flow.id,
      runID: saved.runID,
      node: nodeID,
      kind: kind.kind,
      attempt: attempt.count,
      delayMs,
      suspended,
      ...meta,
    })
  })

  runner.events.fire('retry', { node: nodeID, delayMs, runState: saved })

  if (suspended) {
    runner.events.fire('suspend', { node: nodeID, runState: saved })

    runner.status(saved)
  }

  return saved
}
