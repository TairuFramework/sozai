import { MAX_DELAY_MS } from '@sozai/async'

import type { TimerHandle, Timers } from './types.js'

export type ArmTimerParams = {
  delayMs: number
  keepAlive: boolean
  monotonicNow: () => number
  timers?: Timers
  onDue: () => void
}

export type ArmedTimer = { clear(): void }

type StartedTimer = { handle: TimerHandle; clear(): void }

function startTimer(fn: () => void, delayMs: number, timers?: Timers): StartedTimer {
  if (timers === undefined) {
    const handle = globalThis.setTimeout(fn, delayMs)
    return { handle, clear: () => globalThis.clearTimeout(handle) }
  }
  const handle = timers.setTimeout(fn, delayMs)
  return { handle, clear: () => timers.clearTimeout(handle) }
}

function unrefTimer(handle: TimerHandle): void {
  if (
    typeof handle === 'object' &&
    handle !== null &&
    'unref' in handle &&
    typeof handle.unref === 'function'
  ) {
    handle.unref()
  }
}

export function assertDelay(delayMs: number, name = 'delayMs'): void {
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new RangeError(`${name} must be a finite number of at least 0`)
  }
}

export function armTimer(params: ArmTimerParams): ArmedTimer {
  const { delayMs, keepAlive, monotonicNow, timers, onDue } = params
  const dueAt = monotonicNow() + delayMs

  function startStep(remainingMs: number): StartedTimer {
    const isLast = remainingMs <= MAX_DELAY_MS
    const onStep = () => {
      if (isLast) {
        onDue()
      } else {
        current = startStep(Math.max(0, dueAt - monotonicNow()))
      }
    }
    const started = startTimer(onStep, isLast ? remainingMs : MAX_DELAY_MS, timers)
    if (!keepAlive) {
      unrefTimer(started.handle)
    }
    return started
  }

  let current = startStep(delayMs)
  return { clear: () => current.clear() }
}
