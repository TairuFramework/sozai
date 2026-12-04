import {
  type Context,
  context,
  createTraceState,
  ROOT_CONTEXT,
  type Span,
  trace,
} from '@opentelemetry/api'

import { toRemoteSpanContext } from './span-context.js'
import { formatTraceparent, parseTraceparent } from './traceparent.js'
import { formatTracestate, parseTracestate } from './tracestate.js'

export function injectW3CTraceContext<T extends Record<string, unknown>>(
  meta: T,
): T & { traceparent?: string; tracestate?: string } {
  const span = trace.getSpan(context.active())
  if (span == null) {
    return meta
  }
  const spanContext = span.spanContext()
  const traceparent = formatTraceparent(
    spanContext.traceId,
    spanContext.spanId,
    spanContext.traceFlags,
  )
  if (traceparent == null) {
    return meta
  }
  const serializedTraceState = spanContext.traceState?.serialize()
  const tracestate = serializedTraceState
    ? formatTracestate(parseTracestate(serializedTraceState))
    : undefined
  return tracestate ? { ...meta, traceparent, tracestate } : { ...meta, traceparent }
}

export function extractW3CTraceContext(meta: Record<string, unknown>): Context | undefined {
  const traceparent = meta.traceparent
  if (typeof traceparent !== 'string') {
    return undefined
  }
  const parsed = parseTraceparent(traceparent)
  if (parsed == null) {
    return undefined
  }
  let traceState: ReturnType<typeof createTraceState> | undefined
  if (typeof meta.tracestate === 'string') {
    const formatted = formatTracestate(parseTracestate(meta.tracestate))
    if (formatted !== '') {
      traceState = createTraceState(formatted)
    }
  }
  const spanContext = toRemoteSpanContext(parsed, traceState)
  if (spanContext == null) {
    return undefined
  }
  return trace.setSpanContext(ROOT_CONTEXT, spanContext)
}

export function withActiveContext<T>(parentContext: Context | undefined, fn: () => T): T {
  const ctx = parentContext ?? context.active()
  return context.with(ctx, fn)
}

export function setSpanOnContext(parentContext: Context | undefined, span: Span): Context {
  const ctx = parentContext ?? context.active()
  return trace.setSpan(ctx, span)
}
