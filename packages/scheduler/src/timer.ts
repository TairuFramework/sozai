import { MAX_DELAY_MS } from '@sozai/async'

import type { TimerHandle, Timers } from './types.js'

export type TimerSettings = {
  monotonicNow: () => number
  timers?: Timers
  onClearFailed: (error: unknown) => void
}

export type ArmTimerParams = {
  delayMs: number
  keepAlive: boolean
  onDue: () => void
  onFailed: (error: unknown) => void
}

export type ArmedTimer = { dueAt: number; clear(): void }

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

export function armTimer(settings: TimerSettings, params: ArmTimerParams): ArmedTimer {
  const { monotonicNow, timers = globalThis as Timers, onClearFailed } = settings
  const { delayMs, keepAlive, onDue, onFailed } = params
  const dueAt = monotonicNow() + delayMs
  let active = true
  let handle: TimerHandle

  function clearNative(): void {
    try {
      timers.clearTimeout(handle)
    } catch (error) {
      onClearFailed(error)
    }
  }

  function startStep(remainingMs: number): void {
    const isLast = remainingMs <= MAX_DELAY_MS
    const onStep = () => {
      if (!active) {
        return
      }
      if (isLast) {
        active = false
        onDue()
        return
      }
      try {
        startStep(Math.max(0, dueAt - monotonicNow()))
      } catch (error) {
        if (active) {
          active = false
          onFailed(error)
        }
      }
    }
    handle = timers.setTimeout(onStep, isLast ? Math.ceil(remainingMs) : MAX_DELAY_MS)
    if (!active) {
      clearNative()
    } else if (!keepAlive) {
      unrefTimer(handle)
    }
  }

  startStep(delayMs)
  return {
    dueAt,
    clear: () => {
      if (active) {
        active = false
        clearNative()
      }
    },
  }
}
