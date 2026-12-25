import { onAbort, TimeoutInterruption } from '@sozai/async'

import type { Entry, SchedulerNode } from './node.js'
import { armTimer, assertDelay } from './timer.js'
import type { Deadline, DeadlineOptions, SleepOptions } from './types.js'

type StartWaitParams = {
  node: SchedulerNode
  kind: 'sleep' | 'deadline'
  name?: string
  delayMs: number
  keepAlive: boolean
  signal?: AbortSignal
  onDue: () => void
  onStop: (reason: unknown) => void
}

function startWait(params: StartWaitParams): () => void {
  const { node, kind, name = kind, delayMs, keepAlive, signal, onDue, onStop } = params
  const { monotonicNow, timers } = node
  let ended = false

  const timer = armTimer({
    delayMs,
    keepAlive,
    monotonicNow,
    timers,
    onDue: () => {
      end()
      onDue()
    },
  })
  const entry: Entry = {
    name,
    kind,
    state: 'waiting',
    dueAt: monotonicNow() + delayMs,
    clear: () => timer.clear(),
    close: (reason) => stop(reason),
  }
  let unlisten = () => {}
  node.track(entry)
  unlisten = onAbort(signal, () => stop(signal?.reason))

  function end(): void {
    if (ended) {
      return
    }
    ended = true
    unlisten()
    node.untrack(entry)
    timer.clear()
  }

  function stop(reason: unknown): void {
    if (ended) {
      return
    }
    try {
      end()
    } finally {
      onStop(reason)
    }
  }

  return end
}

export async function createSleep(
  node: SchedulerNode,
  delayMs: number,
  options: SleepOptions = {},
): Promise<void> {
  const { name, keepAlive = true, signal } = options
  assertDelay(delayMs)
  if (node.closed) {
    throw node.disposeReason
  }
  signal?.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    startWait({
      node,
      kind: 'sleep',
      name,
      delayMs,
      keepAlive,
      signal,
      onDue: resolve,
      onStop: reject,
    })
  })
}

export function createDeadline(
  node: SchedulerNode,
  delayMs: number,
  options: DeadlineOptions = {},
): Deadline {
  const { name, keepAlive = false, signal, message } = options
  assertDelay(delayMs)
  if (node.closed) {
    return { signal: AbortSignal.abort(node.disposeReason), cancel: () => {} }
  }
  if (signal?.aborted) {
    return { signal: AbortSignal.abort(signal.reason), cancel: () => {} }
  }
  const controller = new AbortController()
  const cancel = startWait({
    node,
    kind: 'deadline',
    name,
    delayMs,
    keepAlive,
    signal,
    onDue: () => controller.abort(new TimeoutInterruption({ message })),
    onStop: (reason) => controller.abort(reason),
  })
  return { signal: controller.signal, cancel }
}
