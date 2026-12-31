import { context, type Span, SpanStatusCode, trace } from '@opentelemetry/api'
import { describe, expect, test, vi } from 'vitest'

import {
  createTracerFactory,
  getActiveBaggage,
  getActiveSpan,
  getActiveTraceContext,
  withActiveBaggage,
  withSpan,
  withSyncSpan,
} from '../src/tracers.js'
import { useTestContextManager } from './helpers/context-manager.js'

useTestContextManager()

const createTracer = createTracerFactory('test')

describe('createTracerFactory', () => {
  test('returns a factory that produces a Tracer from the global TracerProvider', () => {
    const tracer = createTracerFactory('sozai')('test-module')
    expect(tracer).toBeDefined()
    expect(typeof tracer.startSpan).toBe('function')
    expect(typeof tracer.startActiveSpan).toBe('function')
  })

  test('forwards version and schemaUrl through the global TracerProvider', () => {
    const noop = trace.getTracer('unused')
    const getTracer = vi.fn(() => noop)
    trace.setGlobalTracerProvider({ getTracer })
    try {
      createTracerFactory('sozai', '1.2.3', { schemaUrl: 'https://example.test/schema' })('mod')
      expect(getTracer).toHaveBeenCalledWith('sozai.mod', '1.2.3', {
        schemaUrl: 'https://example.test/schema',
      })
    } finally {
      trace.disable()
    }
  })
})

describe('getActiveTraceContext', () => {
  test('returns undefined when no span is active', () => {
    expect(getActiveTraceContext()).toBeUndefined()
  })

  test('returns undefined for a malformed but non-zero trace ID', () => {
    const fakeSpan = {
      spanContext: () => ({
        traceId: 'not-a-valid-trace-id',
        spanId: '0000000000000001',
        traceFlags: 1,
      }),
    } as unknown as Span
    context.with(trace.setSpan(context.active(), fakeSpan), () => {
      expect(trace.getSpan(context.active())).toBe(fakeSpan)
      expect(getActiveTraceContext()).toBeUndefined()
    })
  })

  test('returns undefined for a valid trace ID paired with an all-zero span ID', () => {
    const fakeSpan = {
      spanContext: () => ({
        traceId: '0af7651916cd43dd8448eb211c80319c',
        spanId: '0000000000000000',
        traceFlags: 1,
      }),
    } as unknown as Span
    context.with(trace.setSpan(context.active(), fakeSpan), () => {
      expect(trace.getSpan(context.active())).toBe(fakeSpan)
      expect(getActiveTraceContext()).toBeUndefined()
    })
  })
})

describe('withSpan', () => {
  test('executes the function and returns its result', async () => {
    const tracer = createTracer('test')
    const result = await withSpan({
      tracer,
      name: 'test-span',
      options: {},
      fn: async () => {
        return 42
      },
    })
    expect(result).toBe(42)
  })

  test('propagates errors from the function', async () => {
    const tracer = createTracer('test')
    await expect(
      withSpan({
        tracer,
        name: 'test-span',
        options: {},
        fn: async () => {
          throw new Error('test error')
        },
      }),
    ).rejects.toThrow('test error')
  })

  test('passes the span to the function', async () => {
    const tracer = createTracer('test')
    await withSpan({
      tracer,
      name: 'test-span',
      options: {},
      fn: async (span) => {
        expect(span).toBeDefined()
        expect(typeof span.setAttribute).toBe('function')
        expect(typeof span.setStatus).toBe('function')
        expect(typeof span.end).toBe('function')
      },
    })
  })
})

describe('getActiveSpan', () => {
  test('returns undefined when no span is active', () => {
    expect(getActiveSpan()).toBeUndefined()
  })
})

describe('getActiveBaggage', () => {
  test('returns undefined when no baggage is active', () => {
    expect(getActiveBaggage()).toBeUndefined()
  })
})

describe('withSyncSpan', () => {
  test('executes the function and returns its result', () => {
    const tracer = createTracer('test')
    const result = withSyncSpan({ tracer, name: 'test-span', options: {}, fn: () => 42 })
    expect(result).toBe(42)
  })

  test('propagates errors from the function', () => {
    const tracer = createTracer('test')
    expect(() =>
      withSyncSpan({
        tracer,
        name: 'test-span',
        options: {},
        fn: () => {
          throw new Error('test error')
        },
      }),
    ).toThrow('test error')
  })

  test('passes the span to the function', () => {
    const tracer = createTracer('test')
    withSyncSpan({
      tracer,
      name: 'test-span',
      options: {},
      fn: (span) => {
        expect(span).toBeDefined()
        expect(typeof span.setAttribute).toBe('function')
      },
    })
  })
})

describe('withActiveBaggage', () => {
  test('executes the function and returns its result', () => {
    const result = withActiveBaggage([{ key: 'userId', value: 'alice' }], () => 42)
    expect(result).toBe(42)
  })

  test('accepts empty entries', () => {
    expect(withActiveBaggage([], () => 'ok')).toBe('ok')
  })

  test('actually activates the given baggage for the duration of fn', () => {
    const observed = withActiveBaggage([{ key: 'userId', value: 'alice' }], () =>
      getActiveBaggage(),
    )
    expect(observed).toEqual([{ key: 'userId', value: 'alice' }])
    expect(getActiveBaggage()).toBeUndefined()
  })
})

describe('createTracerFactory version', () => {
  test('accepts a caller-supplied version', () => {
    const tracer = createTracerFactory('enkaku', '1.2.3')('client')
    expect(tracer).toBeDefined()
    expect(typeof tracer.startSpan).toBe('function')
  })

  test('works without a version', () => {
    const tracer = createTracerFactory('enkaku')('client')
    expect(tracer).toBeDefined()
    expect(typeof tracer.startSpan).toBe('function')
  })
})

describe('span status', () => {
  test('leaves status UNSET on success rather than setting OK', () => {
    const tracer = createTracer('test')
    const statuses: Array<unknown> = []
    withSyncSpan({
      tracer,
      name: 'test',
      options: {},
      fn: (span) => {
        const original = span.setStatus.bind(span)
        span.setStatus = (status) => {
          statuses.push(status)
          return original(status)
        }
        return 'ok'
      },
    })
    expect(statuses).toEqual([])
  })

  test('still sets ERROR status when the callback throws', () => {
    const tracer = createTracer('test')
    const statuses: Array<{ code: number }> = []
    expect(() =>
      withSyncSpan({
        tracer,
        name: 'test',
        options: {},
        fn: (span) => {
          const original = span.setStatus.bind(span)
          span.setStatus = (status) => {
            statuses.push(status as { code: number })
            return original(status)
          }
          throw new Error('boom')
        },
      }),
    ).toThrow('boom')
    expect(statuses).toHaveLength(1)
    expect(statuses[0]?.code).toBe(SpanStatusCode.ERROR)
  })

  test('withSpan leaves status UNSET on success rather than setting OK', async () => {
    const tracer = createTracer('test')
    const statuses: Array<unknown> = []
    const result = await withSpan({
      tracer,
      name: 'test',
      options: {},
      fn: async (span) => {
        const original = span.setStatus.bind(span)
        span.setStatus = (status) => {
          statuses.push(status)
          return original(status)
        }
        return 'ok'
      },
    })
    expect(result).toBe('ok')
    expect(statuses).toEqual([])
  })

  test('withSpan still sets ERROR status when the callback rejects', async () => {
    const tracer = createTracer('test')
    const statuses: Array<{ code: number }> = []
    await expect(
      withSpan({
        tracer,
        name: 'test',
        options: {},
        fn: async (span) => {
          const original = span.setStatus.bind(span)
          span.setStatus = (status) => {
            statuses.push(status as { code: number })
            return original(status)
          }
          throw new Error('boom')
        },
      }),
    ).rejects.toThrow('boom')
    expect(statuses).toHaveLength(1)
    expect(statuses[0]?.code).toBe(SpanStatusCode.ERROR)
  })
})
