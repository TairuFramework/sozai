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

function runScript(body: string, flags: Array<string> = []): Promise<ScriptResult> {
  const script = `
    import { createScheduler } from ${JSON.stringify(LIB_URL)}
    const scheduler = createScheduler()
    ${body}
  `
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [...flags, '--input-type=module', '--eval', script],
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

  test(
    'a finished, cancelled or disposed task is not kept by a long-lived until',
    async () => {
      const result = await runScript(
        `
        globalThis.until = new Promise(() => {})
        const refs = []
        function start(owner, delayMs) {
          const captured = { data: new Array(1000).fill(0) }
          refs.push(new WeakRef(captured))
          return owner.after(delayMs, () => void captured.data, { until: globalThis.until })
        }
        const scope = scheduler.scope('scope')
        start(scheduler, 0)
        start(scheduler, 60_000).cancel()
        start(scope, 60_000)
        start(scheduler, 60_000)
        await scope.dispose()
        await scheduler.sleep(20)
        for (let i = 0; i < 3; i++) {
          gc()
          await scheduler.sleep(1)
        }
        console.log(refs.map((ref) => ref.deref() === undefined).join())
        await scheduler.dispose()
        `,
        ['--expose-gc'],
      )
      expect(result).toEqual({
        code: 0,
        signal: null,
        stdout: 'true,true,true,false\n',
        stderr: '',
      })
    },
    TEST_LIMIT_MS,
  )
})
