import {
  type Attributes,
  type Context,
  INVALID_SPAN_CONTEXT,
  type Span,
  type SpanOptions,
  type Tracer,
  trace,
} from '@opentelemetry/api'
import { getLogger, type Logger } from '@sozai/log'
import { createTracerFactory } from '@sozai/otel'
import type { Handler, Hono, MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { describe, expect, test, vi } from 'vitest'

import { assembleApp } from '../src/app.js'
import { createTrustMatcher } from '../src/client-ip.js'
import { HealthRoutes } from '../src/health.js'
import { createServer, definePlugin } from '../src/index.js'
import { LimitsTable } from '../src/limits.js'
import { PluginRegistrar } from '../src/registrar.js'
import type { TrustProxy } from '../src/types.js'

const logger = getLogger(['sozai', 'http-server', 'test'])
const tracer = createTracerFactory('sozai.test')('http-server')
const health = new HealthRoutes({ isShuttingDown: () => false })

type RegistrarOptions = {
  plugin?: string
  dependsOn?: Array<string>
  exports?: Map<string, unknown>
  reservedPaths?: Array<string>
  trustProxy?: TrustProxy
  limits?: LimitsTable
}

function createLimits(): LimitsTable {
  return new LimitsTable({ defaults: { bodyBytes: 1024, timeoutMs: false } })
}

function createRegistrar(options: RegistrarOptions = {}): PluginRegistrar {
  return new PluginRegistrar({
    plugin: options.plugin ?? 'test:plugin',
    logger,
    tracer,
    signal: new AbortController().signal,
    exports: options.exports ?? new Map(),
    dependsOn: options.dependsOn ?? [],
    limits: options.limits ?? createLimits(),
    reservedPaths: options.reservedPaths ?? [],
    trustMatcher: createTrustMatcher(options.trustProxy ?? false),
  })
}

function assemble(registrars: Array<PluginRegistrar>, trustProxy: TrustProxy = false): Hono {
  for (const registrar of registrars) {
    registrar.seal()
  }
  return assembleApp({
    registrars,
    health,
    trustMatcher: createTrustMatcher(trustProxy),
    limits: createLimits(),
    logger,
    tracer,
  })
}

function createRecordingTracer() {
  const spans: Array<{ name: string; attributes: Attributes; ended: boolean }> = []
  const recordingTracer: Tracer = {
    startSpan(name, options) {
      const recorded = { name, attributes: { ...options?.attributes }, ended: false }
      spans.push(recorded)
      const span: Span = trace.wrapSpanContext(INVALID_SPAN_CONTEXT)
      span.updateName = (name) => {
        recorded.name = name
        return span
      }
      span.setAttribute = (key, value) => {
        recorded.attributes[key] = value
        return span
      }
      span.setAttributes = (attributes) => {
        Object.assign(recorded.attributes, attributes)
        return span
      }
      span.end = () => {
        recorded.ended = true
      }
      return span
    },
    startActiveSpan<T>(
      name: string,
      optionsOrCallback: SpanOptions | ((span: Span) => T),
      contextOrCallback?: Context | ((span: Span) => T),
      callback?: (span: Span) => T,
    ): T {
      const run =
        typeof optionsOrCallback === 'function'
          ? optionsOrCallback
          : typeof contextOrCallback === 'function'
            ? contextOrCallback
            : callback
      if (!run) {
        throw new Error('Missing span callback')
      }
      const options = typeof optionsOrCallback === 'function' ? undefined : optionsOrCallback
      return run(recordingTracer.startSpan(name, options))
    },
  }
  return { spans, recordingTracer }
}

const ok: Handler = (c) => c.text('ok')

describe('public server app', () => {
  test('errorHandler returns 500 JSON with requestID when a handler throws a string', async () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const server = await createServer({
      port: 0,
      logger,
      plugins: [
        definePlugin({
          name: 'test:throw-string',
          setup(ctx) {
            ctx.route('get', '/boom', () => {
              throw 'kaput'
            })
          },
        }),
      ],
    })
    try {
      const response = await server.app.request('/boom')
      expect(response.status).toBe(500)
      const requestID = response.headers.get('X-Request-Id')
      expect(requestID).toBeTruthy()
      expect(await response.json()).toEqual({ error: 'Internal Server Error', requestID })
      expect(error).toHaveBeenCalledOnce()
      expect(error).toHaveBeenCalledWith(
        'Unhandled error in HTTP handler',
        expect.objectContaining({
          requestID,
          error: expect.any(Error),
        }),
      )
      expect(error).toHaveBeenCalledWith(
        'Unhandled error in HTTP handler',
        expect.objectContaining({
          error: expect.objectContaining({ cause: 'kaput' }),
        }),
      )
    } finally {
      await server.dispose()
      error.mockRestore()
    }
  })

  test('body limit passes the full raw body to a raw-request handler', async () => {
    const server = await createServer({
      port: 0,
      limits: { bodyBytes: 2048 },
      plugins: [
        definePlugin({
          name: 'test:raw-body',
          setup(ctx) {
            ctx.route('post', '/relay', async (c) => c.text(await c.req.raw.text()))
          },
        }),
      ],
    })
    try {
      const body = 'x'.repeat(1024)
      const response = await server.app.request('/relay', { method: 'POST', body })
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(body)
    } finally {
      await server.dispose()
    }
  })
})

describe('assembleApp', () => {
  test('registers original plugin middleware and route handlers', () => {
    const registrar = createRegistrar()
    const global: MiddlewareHandler = (_c, next) => next()
    const scoped: MiddlewareHandler = (_c, next) => next()
    const first: MiddlewareHandler = (_c, next) => next()
    const last: Handler = (c) => c.text('done')
    registrar.context.middleware(global)
    registrar.context.middleware(scoped, '/api')
    registrar.context.route('get', '/api/items/:id', first, last)

    const app = assemble([registrar])
    const handlers = (method: string, path: string) => {
      return app.routes
        .filter((route) => route.method === method && route.path === path)
        .map((route) => route.handler)
    }

    expect.soft(handlers('ALL', '/*')).toContain(global)
    expect.soft(handlers('ALL', '/api/*')).toContain(scoped)
    expect.soft(handlers('GET', '/api/items/:id')).toContain(first)
    expect.soft(handlers('GET', '/api/items/:id')).toContain(last)
  })

  test('request span is named after the matched route', async () => {
    const { spans, recordingTracer } = createRecordingTracer()
    const registrar = createRegistrar()
    registrar.context.middleware(async (_c, next) => {
      await next()
    })
    registrar.context.route('get', '/items/:id', ok)
    registrar.seal()
    const app = assembleApp({
      registrars: [registrar],
      health,
      trustMatcher: createTrustMatcher(false),
      limits: createLimits(),
      logger,
      tracer: recordingTracer,
    })

    expect((await app.request('/items/42')).status).toBe(200)
    expect(spans).toHaveLength(1)
    expect(spans[0]?.ended).toBe(true)
    expect.soft(spans[0]?.name).toBe('GET /items/:id')
    expect.soft(spans[0]?.attributes['http.route']).toBe('/items/:id')
  })

  test.each([
    { path: '/health/live', route: '/health/live', status: 200 },
    { path: '/blobs', route: '/blobs', status: 200 },
    { path: '/oauth/example/callback', route: '/oauth/*', status: 401 },
    { path: '/unknown', route: '/*', status: 404 },
  ])('records the entered route for $path', async ({ path, route, status }) => {
    const { spans, recordingTracer } = createRecordingTracer()
    const registrar = createRegistrar()
    registrar.context.middleware(async (_c, next) => {
      await next()
    })
    registrar.context.middleware(async (c) => c.text('denied', 401), '/oauth')
    registrar.context.route('get', '/blobs', ok)
    registrar.context.route('get', '/blobs/*', ok)
    registrar.context.route('get', '/oauth/:provider/callback', ok)
    registrar.seal()
    const app = assembleApp({
      registrars: [registrar],
      health,
      trustMatcher: createTrustMatcher(false),
      limits: createLimits(),
      logger,
      tracer: recordingTracer,
    })

    expect((await app.request(path)).status).toBe(status)
    expect(spans).toHaveLength(1)
    expect(spans[0]?.ended).toBe(true)
    expect.soft(spans[0]?.name).toBe(`GET ${route}`)
    expect.soft(spans[0]?.attributes['http.route']).toBe(route)
  })

  test('plugin route reader retains the responding route after next', async () => {
    const registrar = createRegistrar()
    let route: string | undefined
    registrar.context.middleware(async (c, next) => {
      await next()
      route = registrar.context.routePath(c)
    })
    registrar.context.route('get', '/items/:id', ok)
    expect((await assemble([registrar]).request('/items/42')).status).toBe(200)
    expect(route).toBe('/items/:id')
  })

  test('path-scoped middleware runs once per matching request', async () => {
    let runs = 0
    const a = createRegistrar({ plugin: 'a' })
    a.context.route('get', '/api', ok)
    a.context.route('get', '/api/x', ok)
    a.context.route('get', '/apix', ok)
    a.context.middleware(async (_c, next) => {
      runs++
      await next()
    }, '/api')

    const app = assemble([a])
    await app.request('/api')
    expect(runs).toBe(1)
    await app.request('/api/x')
    expect(runs).toBe(2)
    await app.request('/apix')
    expect(runs).toBe(2)
  })

  test('path-scoped middleware covers the path and its descendants but not siblings', async () => {
    const a = createRegistrar({ plugin: 'a' })
    a.context.route('get', '/api', ok)
    a.context.route('get', '/api/x', ok)
    a.context.route('get', '/apix', ok)
    a.context.middleware(async (c) => c.text('scoped', 418), '/api/')

    const app = assemble([a])
    expect((await app.request('/api')).status).toBe(418)
    expect((await app.request('/api/x')).status).toBe(418)
    expect((await app.request('/apix')).status).toBe(200)
  })

  test('middleware from a later plugin applies to routes of an earlier plugin', async () => {
    const a = createRegistrar({ plugin: 'a' })
    a.context.route('get', '/a', (c) => c.text('a'))
    const b = createRegistrar({ plugin: 'b' })
    b.context.middleware(async (c) => c.text('blocked', 429))

    const res = await assemble([a, b]).request('/a')
    expect(res.status).toBe(429)
  })

  test('route-scoped middleware does not gate sibling routes', async () => {
    const guard: MiddlewareHandler = (c) => Promise.resolve(c.text('denied', 401))
    const a = createRegistrar({ plugin: 'a' })
    a.context.route('get', '/a', guard, ok)
    const b = createRegistrar({ plugin: 'b' })
    b.context.route('get', '/b', ok)

    const app = assemble([a, b])
    expect((await app.request('/a')).status).toBe(401)
    expect((await app.request('/b')).status).toBe(200)
  })

  test('errors use the core envelope', async () => {
    const a = createRegistrar()
    a.context.route('get', '/boom', () => {
      throw new Error('boom')
    })

    const res = await assemble([a]).request('/boom')
    expect(res.status).toBe(500)
    const requestID = res.headers.get('X-Request-Id')
    expect(requestID).toBeTruthy()
    const body = await res.text()
    expect(body).not.toContain('boom')
    expect(JSON.parse(body)).toEqual({ error: 'Internal Server Error', requestID })
  })

  test('HTTPException passes through', async () => {
    const a = createRegistrar()
    a.context.route('get', '/tea', () => {
      throw new HTTPException(418, { message: 'tea' })
    })

    const res = await assemble([a]).request('/tea')
    expect(res.status).toBe(418)
  })

  test('unknown paths return the core 404', async () => {
    const res = await assemble([]).request('/nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Not Found' })
  })

  test('incoming request IDs are honoured only from trusted peers', async () => {
    const env = { incoming: { socket: { remoteAddress: '10.0.0.1' } } }
    const init = { headers: { 'X-Request-Id': 'abc' } }

    const untrusted = await assemble([], false).request('/', init, env)
    expect(untrusted.headers.get('X-Request-Id')).not.toBe('abc')

    const trusted = await assemble([], 1).request('/', init, env)
    expect(trusted.headers.get('X-Request-Id')).toBe('abc')

    const cidr = await assemble([], ['10.0.0.0/8']).request('/', init, env)
    expect(cidr.headers.get('X-Request-Id')).toBe('abc')

    const outside = await assemble([], ['192.168.0.0/16']).request('/', init, env)
    expect(outside.headers.get('X-Request-Id')).not.toBe('abc')
  })

  test('access log skips health paths unless enabled', async () => {
    const info = vi.fn()
    const spyLogger = { info, error: vi.fn() } as unknown as Logger
    const createApp = (log: boolean): Hono => {
      const a = createRegistrar()
      a.context.route('get', '/a', ok)
      a.seal()
      return assembleApp({
        registrars: [a],
        health: new HealthRoutes({ log, isShuttingDown: () => false }),
        trustMatcher: createTrustMatcher(false),
        limits: createLimits(),
        logger: spyLogger,
        tracer,
      })
    }

    const quiet = createApp(false)
    await quiet.request('/health/live')
    expect(info).not.toHaveBeenCalled()
    await quiet.request('/a')
    expect(info).toHaveBeenCalledWith(
      'HTTP request',
      expect.objectContaining({ method: 'GET', path: '/a', status: 200 }),
    )

    info.mockClear()
    await createApp(true).request('/health/live')
    expect(info).toHaveBeenCalledWith(
      'HTTP request',
      expect.objectContaining({ path: '/health/live', status: 200 }),
    )
  })

  test('malformed incoming request IDs are replaced', async () => {
    const env = { incoming: { socket: { remoteAddress: '10.0.0.1' } } }
    const res = await assemble([], 1).request('/', { headers: { 'X-Request-Id': 'a=b' } }, env)
    expect(res.headers.get('X-Request-Id')).not.toBe('a=b')
  })

  test('client IP comes from the socket peer and trusted forwarding headers', async () => {
    const env = { incoming: { socket: { remoteAddress: '10.0.0.1' } } }
    const init = { headers: { 'X-Forwarded-For': '1.2.3.4' } }

    const direct = createRegistrar({ trustProxy: false })
    direct.context.route('get', '/ip', (c) => c.text(direct.context.clientIP(c)))
    expect(await (await assemble([direct]).request('/ip', init, env)).text()).toBe('10.0.0.1')

    const proxied = createRegistrar({ trustProxy: ['10.0.0.0/8'] })
    proxied.context.route('get', '/ip', (c) => c.text(proxied.context.clientIP(c)))
    expect(await (await assemble([proxied]).request('/ip', init, env)).text()).toBe('1.2.3.4')
  })
})

describe('PluginRegistrar', () => {
  test('registration after setup throws', () => {
    const registrar = createRegistrar({ plugin: 'late' })
    registrar.seal()
    expect(() => registrar.context.route('get', '/x', ok)).toThrow(
      'Plugin "late" registered after setup',
    )
    expect(() => registrar.context.middleware((_c, next) => next())).toThrow('after setup')
    expect(() => registrar.context.onClose(() => {})).toThrow('after setup')
  })

  test('use rejects undeclared dependencies', () => {
    const registrar = createRegistrar({
      plugin: 'consumer',
      dependsOn: ['x'],
      exports: new Map<string, unknown>([
        ['x', 1],
        ['y', 2],
      ]),
    })
    expect(registrar.context.use('x')).toBe(1)
    expect(() => registrar.context.use('y')).toThrow(
      'Plugin "consumer" did not declare dependency "y"',
    )
  })

  test('routes colliding with health paths are rejected', () => {
    const registrar = createRegistrar({ plugin: 'p', reservedPaths: ['/health/ready'] })
    expect(() => registrar.context.route('get', '/health/ready/', ok)).toThrow(
      'Plugin "p" route "/health/ready/" collides with a reserved health path',
    )
    expect(() => registrar.context.route('get', '/health/ready', ok)).toThrow(
      'reserved health path',
    )
  })

  test('records hooks and limits', () => {
    const limits = createLimits()
    const registrar = createRegistrar({ limits })
    const check = () => true
    const shutdown = () => {}
    const close = () => {}
    registrar.context.addReadinessCheck(check)
    registrar.context.onShutdown(shutdown)
    registrar.context.onClose(close, { timeoutMs: 50 })
    registrar.context.limits('/upload', { bodyBytes: false })

    expect(registrar.readinessChecks).toEqual([check])
    expect(registrar.shutdownHooks).toEqual([shutdown])
    expect(registrar.closeHooks).toEqual([{ fn: close, timeoutMs: 50 }])
    expect(limits.resolve('/upload').bodyBytes).toBe(false)
  })
})

describe('createTrustMatcher', () => {
  test('rejects malformed entries when compiled', () => {
    expect(() => createTrustMatcher(['10.0.0.0/abc'])).toThrow(
      'Invalid trustProxy entry "10.0.0.0/abc"',
    )
    expect(() => createTrustMatcher(['10.0.0.0/33'])).toThrow('Invalid trustProxy entry')
    expect(() => createTrustMatcher(['not-an-ip'])).toThrow('Invalid trustProxy entry')
    expect(() => createTrustMatcher(['10.0.0.0/8/1'])).toThrow('Invalid trustProxy entry')
    expect(() => createTrustMatcher(-1)).toThrow('Invalid trustProxy entry "-1"')
  })

  test('accepts valid entries', () => {
    const matcher = createTrustMatcher(['10.0.0.0/8', 'fd00::/8', '127.0.0.1'])
    expect(matcher.isTrusted('10.1.2.3')).toBe(true)
    expect(matcher.isTrusted('::ffff:127.0.0.1')).toBe(true)
    expect(matcher.isTrusted('8.8.8.8')).toBe(false)
  })
})
