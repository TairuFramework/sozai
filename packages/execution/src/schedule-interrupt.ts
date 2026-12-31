import { MAX_DELAY_MS } from '@sozai/async'
import type { Runtime } from '@sozai/runtime'

export function getDeadline(runtime: Runtime, timeout: number): number {
  if (Number.isNaN(timeout)) {
    throw new RangeError('The timeout of an execution must not be NaN')
  }
  return runtime.monotonicNow() + timeout
}

export function isDue(runtime: Runtime, deadline: number): boolean {
  return runtime.monotonicNow() >= deadline
}

export type ScheduleInterruptParams = {
  runtime: Runtime
  deadline: number
  interrupt: () => void
}

export function scheduleInterrupt({
  runtime,
  deadline,
  interrupt,
}: ScheduleInterruptParams): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const wait = () => {
    const left = deadline - runtime.monotonicNow()
    if (left > 0) {
      timer = setTimeout(wait, Math.min(Math.ceil(left), MAX_DELAY_MS))
    } else {
      interrupt()
    }
  }
  wait()
  return () => clearTimeout(timer)
}
