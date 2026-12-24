import { MAX_DELAY_MS } from '@sozai/async'

export function getDeadline(timeout: number): number {
  if (Number.isNaN(timeout)) {
    throw new RangeError('The timeout of an execution must not be NaN')
  }
  return performance.now() + timeout
}

export function isDue(deadline: number): boolean {
  return performance.now() >= deadline
}

export function scheduleInterrupt(deadline: number, interrupt: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const wait = () => {
    const left = deadline - performance.now()
    if (left > 0) {
      timer = setTimeout(wait, Math.min(Math.ceil(left), MAX_DELAY_MS))
    } else {
      interrupt()
    }
  }
  wait()
  return () => clearTimeout(timer)
}
