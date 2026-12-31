import type { Context, SpanOptions, Tracer, TracerOptions } from '@opentelemetry/api'
import { context, propagation, type Span, SpanStatusCode, trace } from '@opentelemetry/api'

import { type BaggageEntry, baggageToEntries, entriesToBaggage } from './baggage.js'
import { isValidSpanContext } from './span-context.js'

export function createTracerFactory(
  prefix: string,
  version?: string,
  options?: TracerOptions,
): (name: string) => Tracer {
  return (name: string): Tracer => {
    return trace.getTracerProvider().getTracer(`${prefix}.${name}`, version, options)
  }
}

export type TraceContext = {
  traceID: string
  spanID: string
  traceFlags: number
}

export function getActiveSpan(): Span | undefined {
  return trace.getSpan(context.active()) ?? undefined
}

export function getActiveTraceContext(): TraceContext | undefined {
  const span = trace.getSpan(context.active())
  if (span == null) {
    return undefined
  }
  const ctx = span.spanContext()
  if (!isValidSpanContext(ctx)) {
    return undefined
  }
  return {
    traceID: ctx.traceId,
    spanID: ctx.spanId,
    traceFlags: ctx.traceFlags,
  }
}

export function getActiveBaggage(): Array<BaggageEntry> | undefined {
  const baggage = propagation.getActiveBaggage()
  if (baggage == null) {
    return undefined
  }
  const entries = baggageToEntries(baggage)
  return entries.length === 0 ? undefined : entries
}

export type WithSyncSpanParams<T> = {
  tracer: Tracer
  name: string
  options: SpanOptions
  fn: (span: Span) => T
  parentContext?: Context
}

export function withSyncSpan<T>({
  tracer,
  name,
  options,
  fn,
  parentContext,
}: WithSyncSpanParams<T>): T {
  const ctx = parentContext ?? context.active()
  const span = tracer.startSpan(name, options, ctx)
  const spanCtx = trace.setSpan(ctx, span)
  try {
    return context.with(spanCtx, () => fn(span))
  } catch (error) {
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error instanceof Error ? error.message : String(error),
    })
    span.recordException(error instanceof Error ? error : new Error(String(error)))
    throw error
  } finally {
    span.end()
  }
}

export type WithSpanParams<T> = {
  tracer: Tracer
  name: string
  options: SpanOptions
  fn: (span: Span) => Promise<T>
  parentContext?: Context
}

export async function withSpan<T>({
  tracer,
  name,
  options,
  fn,
  parentContext,
}: WithSpanParams<T>): Promise<T> {
  const ctx = parentContext ?? context.active()
  return tracer.startActiveSpan(name, options, ctx, async (span) => {
    try {
      return await fn(span)
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      })
      span.recordException(error instanceof Error ? error : new Error(String(error)))
      throw error
    } finally {
      span.end()
    }
  })
}

export function withActiveBaggage<T>(entries: Array<BaggageEntry>, fn: () => T): T {
  const baggage = entriesToBaggage(entries)
  return context.with(propagation.setBaggage(context.active(), baggage), fn)
}
