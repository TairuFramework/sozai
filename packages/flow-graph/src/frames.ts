import { FlowStateError } from './errors.js'
import type { Frame, RunState } from './types.js'

export function topIndex(state: RunState): number {
  return state.frames.length - 1
}

export function top(state: RunState): Frame {
  const frame = state.frames[topIndex(state)]

  if (!frame) {
    throw new FlowStateError({
      issues: [{ message: 'Run state requires an active frame.', path: ['frames'] }],
    })
  }

  return frame
}

export function nextInvocationID(state: RunState): string {
  state.invocation++

  return `${state.runID}:${state.invocation}`
}

export const defaultMaxDepth = 16
