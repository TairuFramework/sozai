import type { SpanContext, TraceState } from '@opentelemetry/api'

import { ZERO_SPAN_ID, ZERO_TRACE_ID } from './semantic.js'
import type { TraceparentData } from './traceparent.js'

const TRACE_ID_REGEX = /^[\da-f]{32}$/
const SPAN_ID_REGEX = /^[\da-f]{16}$/

export function isValidTraceID(value: string): boolean {
  return TRACE_ID_REGEX.test(value) && value !== ZERO_TRACE_ID
}

export function isValidSpanID(value: string): boolean {
  return SPAN_ID_REGEX.test(value) && value !== ZERO_SPAN_ID
}

export function isValidSpanContext(ctx: SpanContext): boolean {
  return isValidTraceID(ctx.traceId) && isValidSpanID(ctx.spanId)
}

export function toRemoteSpanContext(
  data: TraceparentData,
  traceState?: TraceState,
): SpanContext | undefined {
  if (!isValidTraceID(data.traceID) || !isValidSpanID(data.spanID)) {
    return undefined
  }
  const spanContext: SpanContext = {
    traceId: data.traceID,
    spanId: data.spanID,
    traceFlags: data.traceFlags,
    isRemote: true,
  }
  if (traceState != null) {
    spanContext.traceState = traceState
  }
  return spanContext
}
