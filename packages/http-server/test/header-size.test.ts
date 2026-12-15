import { expect, onTestFinished, test } from 'vitest'

import { createServer, definePlugin } from '../src/index.js'

test.each([
  [undefined, 431],
  [65536, 200],
])('header budget %s returns %s for a 30 KB header', async (maxHeaderSize, status) => {
  const server = await createServer({
    port: 0,
    hostname: '127.0.0.1',
    maxHeaderSize,
    plugins: [
      definePlugin({
        name: 'test:headers',
        setup(ctx) {
          ctx.route('get', '/', (c) => c.text('ok'))
        },
      }),
    ],
  })
  onTestFinished(() => server.dispose())
  await server.listen()
  const response = await fetch(server.url, { headers: { 'X-Large': 'a'.repeat(30 * 1024) } })
  expect(response.status).toBe(status)
})
