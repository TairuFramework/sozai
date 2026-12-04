import type { JSONValue } from '@sozai/json'
import type { Schema } from '@sozai/schema'

import { FlowNodeFailure } from './errors.js'
import type { PreparedFlow } from './resolver.js'
import { builtinSchemas } from './schemas.js'
import type {
  ExecuteContext,
  FlowRetryPolicy,
  Frame,
  NodeKind,
  NodeResult,
  RegisteredNodeKind,
} from './types.js'
import type { Value } from './value.js'

export type FlowReference = { flow: string; version?: number; input?: Record<string, Value> }

export type CallNode = FlowReference & {
  kind: 'call'
  next: string
  onError?: string
  retry?: FlowRetryPolicy
}

export type GotoNode = FlowReference & { kind: 'goto' }

export type ReferenceService = {
  prepare(
    ref: { flow: string; version?: number },
    input: JSONValue,
    options?: { signal?: AbortSignal },
  ): Promise<PreparedFlow>
}

export type PushResult = {
  push: {
    ref: { flow: string; version?: number }
    input: JSONValue
    continuation: NonNullable<Frame['continuation']>
  }
}

export type ReplaceResult = {
  replace: { ref: { flow: string; version?: number }; input: JSONValue }
}

export type InternalNodeResult = NodeResult | PushResult | ReplaceResult

export const internalResult = (result: PushResult | ReplaceResult): NodeResult =>
  result as unknown as NodeResult

export const referenceTarget = (reference: FlowReference): PushResult['push']['ref'] => ({
  flow: reference.flow,
  ...(reference.version !== undefined ? { version: reference.version } : {}),
})

export type ReferenceKindsParams = { references: ReferenceService }

export const referenceResultSchema: Schema = {
  type: 'object',
  properties: { outcome: { type: 'string' }, output: {} },
  additionalProperties: false,
}

export const unavailableReferences: ReferenceService = {
  prepare: () => Promise.reject(new FlowNodeFailure({ code: 'missing_flow' })),
}

const target = (path: string, id: string) => ({ path: [path], id })

export const resolveReferenceInput = (
  reference: FlowReference,
  ctx: ExecuteContext,
): Record<string, JSONValue> =>
  Object.fromEntries(
    Object.entries(reference.input ?? {}).map(([key, value]) => [key, ctx.resolve(value)]),
  )

export function referenceKinds(_params: ReferenceKindsParams): Array<RegisteredNodeKind> {
  const call: NodeKind<CallNode> = {
    kind: 'call',
    schema: builtinSchemas.call,
    retries: true,
    targets: (node) => [
      target('next', node.next),
      ...(node.onError ? [target('onError', node.onError)] : []),
    ],
    resultSchema: () => referenceResultSchema,
    execute: (node, ctx) => {
      return internalResult({
        push: {
          ref: referenceTarget(node),
          input: resolveReferenceInput(node, ctx),
          continuation: {
            kind: 'call',
            callerNode: ctx.nodeID,
            returnTo: node.next,
            ...(node.onError ? { onError: node.onError } : {}),
          },
        },
      })
    },
  }

  const goto: NodeKind<GotoNode> = {
    kind: 'goto',
    schema: builtinSchemas.goto,
    targets: () => [],
    execute: (node, ctx) => {
      return internalResult({
        replace: { ref: referenceTarget(node), input: resolveReferenceInput(node, ctx) },
      })
    },
  }

  return [call, goto] as Array<RegisteredNodeKind>
}
