import { type LogRecord, reset, setup as setupLog } from '@sozai/log'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { createScheduler, createTestClock } from '../src/index.js'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  reset()
  vi.restoreAllMocks()
})

function setupScope() {
  const clock = createTestClock()
  const scope = createScheduler({ ...clock, name: 'app' })
    .scope('x')
    .scope('y')
  return { clock, scope }
}

test('a failed task is visible when logging is not configured', async () => {
  const { clock, scope } = setupScope()
  const failure = new Error('failed')
  scope.after(1, () => Promise.reject(failure), { name: 'ping' })
  await clock.advance(1)
  expect(console.error).toHaveBeenCalledExactlyOnceWith(
    '[@sozai/scheduler] Scheduled task failed: "ping" in app/x/y',
    failure,
  )
})

test('a dispose timeout is visible when logging is not configured', async () => {
  const { clock, scope } = setupScope()
  scope.scope('z').after(1, () => new Promise(() => {}), { name: 'stuck' })
  scope.after(1, () => new Promise(() => {}))
  await clock.advance(1)
  const disposed = scope.dispose()
  await clock.advance(5000)
  await disposed
  expect(console.error).toHaveBeenCalledWith(
    '[@sozai/scheduler] Scheduler dispose timed out: app/x/y still runs "stuck" in y/z, "after" in y',
  )
})

test('a failed task goes to configured logging instead of the console', async () => {
  const records: Array<LogRecord> = []
  setupLog({
    sinks: { records: (record) => records.push(record) },
    loggers: [
      { category: 'sozai', lowestLevel: 'error', sinks: ['records'] },
      { category: ['logtape', 'meta'], lowestLevel: 'error', sinks: [] },
    ],
  })
  const { clock, scope } = setupScope()
  const failure = new Error('failed')
  scope.after(1, () => Promise.reject(failure), { name: 'ping' })
  await clock.advance(1)
  expect(records).toMatchObject([
    {
      category: ['sozai', 'scheduler'],
      rawMessage: 'Scheduled task failed: "ping" in app/x/y',
      properties: { error: failure },
    },
  ])
  expect(console.error).not.toHaveBeenCalled()
})
