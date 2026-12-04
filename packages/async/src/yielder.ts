export const DEFAULT_YIELD_BUDGET_MS = 8

export type YielderOptions = {
  budgetMs?: number
  now?: () => number
  schedule?: (callback: () => void) => void
}

export type Yielder = {
  maybeYield: () => Promise<void>
}

function scheduleOnTimeout(timeout: typeof setTimeout): (callback: () => void) => void {
  return (callback) => {
    timeout.call(globalThis, callback, 0)
  }
}

export function createYielder(options: YielderOptions = {}): Yielder {
  const budgetMs = options.budgetMs ?? DEFAULT_YIELD_BUDGET_MS
  const now = options.now ?? Date.now
  const schedule = options.schedule ?? scheduleOnTimeout(globalThis.setTimeout)

  const waiters: Array<() => void> = []
  let lastTurn = now()
  let marking = false
  let pumping = false

  const mark = (): void => {
    lastTurn = now()
    marking = false
  }

  const pump = (): void => {
    lastTurn = now()
    const turnStart = lastTurn
    let remaining = waiters.length
    let resumed = false

    const resumeNext = (): void => {
      if (remaining === 0 || (resumed && now() - turnStart >= budgetMs)) {
        if (waiters.length > 0) {
          schedule(pump)
        } else {
          pumping = false
        }
        return
      }

      remaining--
      resumed = true
      waiters.shift()?.()
      queueMicrotask(resumeNext)
    }

    resumeNext()
  }

  function maybeYield(): Promise<void> {
    if (!marking) {
      marking = true
      schedule(mark)
    }
    if (waiters.length === 0 && now() - lastTurn < budgetMs) {
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      waiters.push(resolve)
      if (!pumping) {
        pumping = true
        schedule(pump)
      }
    })
  }

  return { maybeYield }
}

export const defaultYielder: Yielder = createYielder()

export function maybeYield(): Promise<void> {
  return defaultYielder.maybeYield()
}
