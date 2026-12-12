import { top } from './frames.js'
import type { PreparedFlow } from './resolver.js'
import { required } from './run-utils.js'
import type { FlowNode, MoveResult, NodeKind, RunState, WaitNode } from './types.js'

export type MoveCheckedParams = PreparedFlow & {
  runState: RunState
  kinds: Map<string, NodeKind>
  validInput: () => boolean
}

function isWait(node: FlowNode | undefined): node is WaitNode {
  return node?.kind === 'wait'
}

function inLocalLoop(params: MoveCheckedParams, waitID: string): boolean {
  const { definition, kinds } = params

  for (const [loopID, loop] of Object.entries(definition.nodes)) {
    if (loop.kind !== 'loop' || typeof loop.body !== 'string') continue

    const visited = new Set([loopID])
    const remaining = [loop.body]

    while (remaining.length > 0) {
      const nodeID = remaining.pop()
      if (nodeID === undefined || visited.has(nodeID)) continue
      if (nodeID === waitID) return true
      visited.add(nodeID)
      const node = definition.nodes[nodeID]
      if (node) {
        for (const target of kinds.get(node.kind)?.targets(node) ?? []) {
          remaining.push(target.id)
        }
      }
    }
  }

  return false
}

export function moveChecked(params: MoveCheckedParams): MoveResult {
  const { runState, definition, pin, validInput } = params
  const frame = required(runState.frames[0], ['frames', 0])
  const pending = runState.pending
  const active = top(runState)

  if (
    runState.status !== 'suspended' ||
    pending?.reason !== 'suspend' ||
    !pending.events ||
    Object.hasOwn(active.attempts, active.node)
  ) {
    return { moved: false, reason: 'not_waiting' }
  }
  if (runState.frames.length > 1) return { moved: false, reason: 'nested' }
  if (Object.keys(frame.loops).length > 0 || inLocalLoop(params, frame.node)) {
    return { moved: false, reason: 'in_loop' }
  }
  if (frame.flow.id !== definition.id) return { moved: false, reason: 'different_flow' }
  const node = Object.hasOwn(definition.nodes, frame.node)
    ? definition.nodes[frame.node]
    : undefined
  if (!isWait(node)) return { moved: false, reason: 'step_missing' }
  if (!validInput()) return { moved: false, reason: 'invalid_input' }

  const moved = structuredClone(runState)
  required(moved.frames[0], ['frames', 0]).flow = pin
  const movedPending = required(moved.pending, ['pending'])
  movedPending.events = Object.fromEntries(
    Object.entries(node.on).map(([name, event]) => [
      name,
      event.schema ? { schema: structuredClone(event.schema) } : {},
    ]),
  )
  if (!node.timeout) delete movedPending.deadline
  moved.revision++

  return { moved: true, runState: moved }
}
