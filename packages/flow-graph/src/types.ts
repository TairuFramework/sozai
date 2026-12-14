import type { RetryDecision, RetryPolicy } from '@sozai/async'
import type { EventEmitter } from '@sozai/event'
import type { JSONValue } from '@sozai/json'
import type { Logger } from '@sozai/log'
import type { Context, Span } from '@sozai/otel'
import type { Runtime } from '@sozai/runtime'
import type { Schema, ValidatorCache } from '@sozai/schema'
import type { StandardSchemaV1 } from '@standard-schema/spec'

import type { Filter } from './filter.js'
import type { Scope, Value } from './value.js'

export type FlowRetryPolicy = RetryPolicy & { suspendAfterMs?: number; maxInterruptions?: number }

export type FlowDefinition = {
  id: string
  name: string
  version: number
  description?: string
  input?: Schema
  start: string
  nodes: Record<string, FlowNode>
}

export type FlowNode = { kind: string; description?: string; [key: string]: unknown }
export type FlowIssue = StandardSchemaV1.Issue & {
  severity: 'error' | 'warning'
  path: Array<string | number>
  code: string
  message: string
  hint: string
}

export type FlowCheckResult =
  | (StandardSchemaV1.SuccessResult<FlowDefinition> & { warnings: Array<FlowIssue> })
  | (Omit<StandardSchemaV1.FailureResult, 'issues'> & { readonly issues: ReadonlyArray<FlowIssue> })

export type IssueParams = {
  code: string
  path: Array<string | number>
  message: string
  hint: string
  severity?: 'error' | 'warning'
}

export type CheckContext = {
  definition: FlowDefinition
  nodeID: string
  issue: (params: IssueParams) => FlowIssue
}

export type ErrorMetadata = { type: string; code?: string; status?: number; retryAfterMs?: number }

export type WaitNode = {
  kind: 'wait'
  description?: string
  on: Record<string, { to: string; schema?: Schema }>
  prompt?: Value
  data?: Value
  timeout?: { afterMs: number; to: string }
}

export type PendingEvent = { schema?: Schema }

export type ResumeEvent =
  | { type: 'event'; name: string; value?: JSONValue }
  | { type: 'value'; value: JSONValue }
  | { type: 'timeout' }
  | { type: 'decline'; reason?: 'decline' | 'cancel' }

export type NodeResult =
  | { next: string; result?: JSONValue }
  | { end: { outcome?: string; output?: Record<string, JSONValue> } }
  | {
      suspend: {
        prompt?: JSONValue
        schema?: Schema
        events?: Record<string, PendingEvent>
        data?: JSONValue
        deadline?: string
      }
    }

export type ExecuteContext = {
  nodeID: string
  runID: string
  invocationID: string
  attempt: number
  pending?: { data?: JSONValue }
  scope: Readonly<Scope>
  resolve: (value: Value) => JSONValue
  evaluate: (filter: Filter) => boolean
  setResult: (value: JSONValue) => void
  signal: AbortSignal
  span: Span
  logger: Logger
  runtime: Runtime
}

export type NodeKind<Node extends { kind: string } = FlowNode> = {
  kind: Node['kind']
  schema: Schema
  targets: (node: Node) => Array<{ path: Array<string | number>; id: string }>
  resultSchema?: (node: Node) => Schema
  retries?: boolean
  terminal?: boolean
  describeError?: (error: unknown) => ErrorMetadata
  check?: (node: Node, ctx: CheckContext) => Array<FlowIssue>
  execute: (node: Node, ctx: ExecuteContext) => NodeResult | Promise<NodeResult>
  resume?: (node: Node, ctx: ExecuteContext, event: ResumeEvent) => NodeResult | Promise<NodeResult>
  retryable?: (error: unknown) => RetryDecision
}

export const defineNodeKind = <Node extends { kind: string }>(
  kind: NodeKind<Node>,
): NodeKind<Node> => kind

export type RegisteredNodeKind = Omit<NodeKind<never>, 'kind'> & { kind: string }

export type Action = (ctx: {
  args: Record<string, JSONValue>
  signal: AbortSignal
  runID: string
  nodeID: string
  invocationID: string
  attempt: number
}) => JSONValue | Promise<JSONValue>

export type Frame = {
  flow: { id: string; version: number; digest: string }
  node: string
  input: JSONValue
  state: Record<string, JSONValue>
  results: Record<string, JSONValue>
  loops: Record<string, number>
  attempts: Record<string, NodeAttempts>
  continuation?: {
    kind: 'call' | 'loopBody'
    callerNode: string
    returnTo: string
    onError?: string
  }
}

export type NodeAttempts = {
  invocationID: string
  policy: FlowRetryPolicy
  count: number
  interruptions: number
  deadline?: string
  retryAt?: string
  lastFailure?: ErrorMetadata
}

export type Pending = {
  node: string
  reason: 'suspend' | 'retry'
  prompt?: JSONValue
  schema?: Schema
  events?: Record<string, PendingEvent>
  data?: JSONValue
  deadline?: string
  resumeAt?: string
}

export type RunError = {
  code: string
  name: string
  node?: string
  reason?: 'attempts' | 'total_timeout' | 'non_retryable' | 'interrupted'
  attempts?: number
  lastFailure?: ErrorMetadata
  flow?: string
}

export type RunState = {
  runID: string
  revision: number
  status: 'running' | 'suspended' | 'ended' | 'error' | 'aborted'
  frames: Array<Frame>
  steps: number
  resumedAtStep?: number
  invocation: number
  inFlight?: { node: string; attempt: number; invocationID: string }
  origin?: { traceparent: string }
  pending?: Pending
  outcome?: string
  output?: Record<string, JSONValue>
  error?: RunError
}

export type FlowEvents = {
  'node:enter': { node: string; runState: RunState }
  'node:exit': { node: string; runState: RunState }
  retry: { node: string; delayMs: number; runState: RunState }
  suspend: { node: string; runState: RunState }
  end: { runState: RunState }
}

export type FlowRun = AsyncIterable<RunState> & {
  next(): Promise<IteratorResult<RunState, RunState>>
  return(): Promise<IteratorResult<RunState, RunState>>
  getState(): RunState
  events: EventEmitter<FlowEvents>
}

export type FlowResolver = {
  resolve(
    id: string,
    version?: number,
    options?: { signal?: AbortSignal },
  ): FlowDefinition | Promise<FlowDefinition>
}

export type FlowGraphOptions = {
  kinds?: Array<RegisteredNodeKind>
  actions?: Record<string, Action>
  retryDefaults?: Record<string, FlowRetryPolicy>
  maxSteps?: number
  recursion?: 'warn' | 'reject'
  runtime?: Runtime
  logger?: Logger
  recordErrorMessages?: boolean
  random?: () => number
  now?: () => number
  resolver?: FlowResolver
  maxDepth?: number
  validators?: ValidatorCache
}

export type StartParams = {
  definition: FlowDefinition
  input?: JSONValue
  runID?: string
  signal?: AbortSignal
  parentContext?: Context
}

export type ResumeParams = {
  runState: RunState
  event: ResumeEvent | { type: 'retry' }
  signal?: AbortSignal
  parentContext?: Context
}

export type MoveRefusal =
  | 'not_waiting'
  | 'nested'
  | 'in_loop'
  | 'different_flow'
  | 'step_missing'
  | 'invalid_input'

export type MoveParams = { runState: RunState; definition: FlowDefinition }

export type MoveResult = { moved: true; runState: RunState } | { moved: false; reason: MoveRefusal }

export type RecoverParams = {
  runState: RunState
  signal?: AbortSignal
  parentContext?: Context
}

export type FlowGraph = {
  authoringSchema: Schema
  runStateSchema: Schema
  check: (definition: unknown) => FlowCheckResult
  checkFlows: (definition: unknown) => Promise<FlowCheckResult>
  start: (params: StartParams) => FlowRun
  resume: (params: ResumeParams) => FlowRun
  recover: (params: RecoverParams) => FlowRun
  move: (params: MoveParams) => MoveResult
  run: (params: StartParams) => Promise<{
    status: RunState['status']
    outcome?: string
    output?: Record<string, JSONValue>
    pending?: Pending
    error?: RunError
    runState: RunState
  }>
}
