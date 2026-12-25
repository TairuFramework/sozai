import { execFile } from 'node:child_process'
import { describe, expect, test } from 'vitest'

const LIB_URL = new URL('../lib/index.js', import.meta.url).href

const CHILD_LIMIT_MS = 5000

const TEST_LIMIT_MS = 10_000

type ScriptResult = {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

function runScript(body: string): Promise<ScriptResult> {
  const script = `
    import { createScheduler } from ${JSON.stringify(LIB_URL)}
    const scheduler = createScheduler()
    ${body}
  `
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      ['--input-type=module', '--eval', script],
      { timeout: CHILD_LIMIT_MS, killSignal: 'SIGKILL' },
      (_error, stdout, stderr) => {
        resolve({ code: child.exitCode, signal: child.signalCode, stdout, stderr })
      },
    )
  })
}

describe.concurrent('real timers', () => {
  test(
    'after() keeps the process alive until it has run',
    async () => {
      const result = await runScript(`scheduler.after(50, () => console.log('ran'))`)
      expect(result).toEqual({ code: 0, signal: null, stdout: 'ran\n', stderr: '' })
    },
    TEST_LIMIT_MS,
  )

  test(
    'every() does not keep the process alive',
    async () => {
      const result = await runScript(`scheduler.every(50, () => console.log('ran'))`)
      expect(result).toEqual({ code: 0, signal: null, stdout: '', stderr: '' })
    },
    TEST_LIMIT_MS,
  )

  test(
    'every() with keepAlive runs until the scheduler is disposed',
    async () => {
      const result = await runScript(`
        let runs = 0
        scheduler.every(
          50,
          () => {
            runs++
            console.log('ran')
            if (runs === 2) {
              void scheduler.dispose()
            }
          },
          { keepAlive: true },
        )
      `)
      expect(result).toEqual({ code: 0, signal: null, stdout: 'ran\nran\n', stderr: '' })
    },
    TEST_LIMIT_MS,
  )
})
