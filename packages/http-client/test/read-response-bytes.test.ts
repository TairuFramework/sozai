import { expect, test, vi } from 'vitest'

import { HTTPClientError, type ReadResponseBytesParams, readResponseBytes } from '../src/index.js'

async function promptly<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('response reader did not settle promptly')), 200)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function expectLimit(params: ReadResponseBytesParams): Promise<void> {
  const error = await promptly(readResponseBytes(params).catch((cause: unknown) => cause))
  expect(error).toBeInstanceOf(HTTPClientError)
  expect(error).toMatchObject({ code: 'RESPONSE_TOO_LARGE', sent: true, status: 201 })
  if (params.response.body) expect(params.response.body.locked).toBe(false)
}

test('public reader refuses content-length before pulling with never-settling cancel', async () => {
  const pull = vi.fn()
  const cancel = vi.fn(() => new Promise<void>(() => {}))
  const response = new Response(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), {
    status: 201,
    headers: { 'content-length': '6' },
  })
  await expectLimit({ response, maxBytes: 5 })
  expect(pull).not.toHaveBeenCalled()
  expect(cancel).toHaveBeenCalledOnce()
})

test.each([undefined, '1'])(
  'public reader counts cumulative bytes with content-length %s and never-settling cancel',
  async (length) => {
    const chunks = [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5, 6)]
    const cancel = vi.fn(() => new Promise<void>(() => {}))
    const response = new Response(
      new ReadableStream({
        pull(controller) {
          const chunk = chunks.shift()
          if (chunk) controller.enqueue(chunk)
          else controller.close()
        },
        cancel,
      }),
      { status: 201, headers: length ? { 'content-length': length } : {} },
    )
    await expectLimit({ response, maxBytes: 5 })
    expect(cancel).toHaveBeenCalledOnce()
  },
)

test.each([undefined, '5'])(
  'public reader preserves raw bytes at the exact limit: %s',
  async (length) => {
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(Uint8Array.of(255, 0))
          controller.enqueue(Uint8Array.of(128, 3, 4))
          controller.close()
        },
      }),
      { headers: length ? { 'content-length': length } : {} },
    )
    expect(await readResponseBytes({ response, maxBytes: 5 })).toEqual(
      Uint8Array.of(255, 0, 128, 3, 4),
    )
    expect(response.body?.locked).toBe(false)
  },
)

class BufferedResponse extends Response {
  arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.resolve(Uint8Array.of(255, 2, 3).buffer)
  }
}

test('public reader handles null bodies and bounds the arrayBuffer fallback', async () => {
  expect(await readResponseBytes({ response: new Response(null), maxBytes: 1 })).toEqual(
    new Uint8Array(),
  )
  expect(await readResponseBytes({ response: new BufferedResponse(null), maxBytes: 3 })).toEqual(
    Uint8Array.of(255, 2, 3),
  )
  await expectLimit({ response: new BufferedResponse(null, { status: 201 }), maxBytes: 2 })
})

test.each([false, true])(
  'public reader aborts promptly, already aborted: %s',
  async (alreadyAborted) => {
    const controller = new AbortController()
    const reason = new Error('stop reading')
    const cancel = vi.fn(() => new Promise<void>(() => {}))
    const response = new Response(new ReadableStream({ cancel }))
    if (alreadyAborted) controller.abort(reason)
    const result = readResponseBytes({ response, maxBytes: 5, signal: controller.signal })
    if (!alreadyAborted) controller.abort(reason)
    await expect(promptly(result)).rejects.toBe(reason)
    expect(cancel).toHaveBeenCalledOnce()
    expect(response.body?.locked).toBe(false)
  },
)

test('public reader aborts a pending null-body fallback', async () => {
  class PendingResponse extends Response {
    arrayBuffer(): Promise<ArrayBuffer> {
      return new Promise(() => {})
    }
  }
  const controller = new AbortController()
  const reason = new Error('stop buffering')
  const result = readResponseBytes({
    response: new PendingResponse(null),
    maxBytes: 5,
    signal: controller.signal,
  })
  controller.abort(reason)
  await expect(promptly(result)).rejects.toBe(reason)
})

test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
  'public reader rejects invalid maxBytes %s before consuming the body',
  async (maxBytes) => {
    const response = new Response('data')
    await expect(readResponseBytes({ response, maxBytes })).rejects.toBeInstanceOf(TypeError)
    expect(response.bodyUsed).toBe(false)
  },
)

test('public reader accepts the maximum safe integer', async () => {
  expect(
    await readResponseBytes({ response: new Response('a'), maxBytes: Number.MAX_SAFE_INTEGER }),
  ).toEqual(Uint8Array.of(97))
})
