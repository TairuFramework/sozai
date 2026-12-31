import { onAbort, TimeoutInterruption } from '@sozai/async'

import type { Entry, SchedulerNode } from './node.js'
import { assertDelay } from './timer.js'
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
  let ended = false
  let unlisten = () => {}

  const end = (settle?: () => void) => {
    if (!ended) {
      ended = true
      unlisten()
      node.untrack(entry)
      timer.clear()
      settle?.()
    }
  }
  const stop = (reason: unknown) => {
    end(() => onStop(signal?.aborted ? signal.reason : reason))
  }

  const timer = node.startTimer({ delayMs, keepAlive, onDue: () => end(onDue), onFailed: stop })
  const entry: Entry = {
    name,
    kind,
    state: 'waiting',
    dueAt: timer.dueAt,
    clear: timer.clear,
    close: stop,
  }
  if (node.closed) {
    stop(node.disposeReason)
  } else {
    node.track(entry)
    unlisten = onAbort(signal, () => stop(signal?.reason))
  }
  return () => {
    if (!node.closed) {
      end()
    }
  }
}

export type CreateSleepParams = {
  node: SchedulerNode
  delayMs: number
  options?: SleepOptions
}

export async function createSleep({
  node,
  delayMs,
  options = {},
}: CreateSleepParams): Promise<void> {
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

export type CreateDeadlineParams = {
  node: SchedulerNode
  delayMs: number
  options?: DeadlineOptions
}

export function createDeadline({ node, delayMs, options = {} }: CreateDeadlineParams): Deadline {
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
