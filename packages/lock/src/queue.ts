import { resolve } from 'node:path'
import type { QueueSlot } from '@sozai/async'
import { createKeyedQueue } from '@sozai/async'

export type { QueueSlot } from '@sozai/async'

const queue = createKeyedQueue<string>()

export function enterQueue(lockPath: string): QueueSlot {
  return queue.enter(resolve(lockPath))
}

export function getQueueSize(): number {
  return queue.size
}
