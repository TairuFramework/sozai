import {
  CancelInterruption,
  type Deferred,
  defer,
  getBackoffDelay,
  type RetryBackoff,
} from '@sozai/async'

import { copyBackoff, createLaneConditions, type GateRequest, type LaneConditions } from './gate.js'
import type { Entry, SchedulerNode } from './node.js'
import { assertDelay } from './timer.js'
import type { Job, JobDecision, JobParams, JobRunParams } from './types.js'

const FORCED_INTERVAL_MS = 5_000

type Outcome = 'done' | Exclude<JobDecision, 'stop'>

type Retry = { dueAt: number; firm: boolean }

type Start = number | 'now'

type RetryTimer = { at: number; clear?: () => void }

function readDecision(decision: JobDecision): JobDecision {
  if (decision === 'stop' || decision === 'retry') {
    return decision
  }
  if (typeof decision !== 'object' || decision === null) {
    throw new RangeError("classify must return 'stop', 'retry' or { afterMs }")
  }
  const { afterMs } = decision
  assertDelay(afterMs, 'afterMs')
  return { afterMs }
}

class ScheduledJob implements Job {
  #asked = false
  #attempts = 0
  #backoff: RetryBackoff | undefined
  #classify: JobParams['classify']
  #ended = false
  #entry: Entry
  #forceWanted = false
  #held: LaneConditions
  #idle: Deferred<void> | undefined
  #keepAlive: boolean
  #lastForcedAt = Number.NEGATIVE_INFINITY
  #name: string
  #node: SchedulerNode
  #releaseHold: (() => void) | undefined
  #request: GateRequest | undefined
  #retry: Retry | undefined
  #runFn: JobParams['run']
  #scheduled = false
  #settled: Deferred<void> | undefined
  #step = 0
  #timer: RetryTimer | undefined
  #unwatch: (() => void) | undefined

  constructor(node: SchedulerNode, params: JobParams) {
    const { name = 'job', backoff, keepAlive = false, classify, run } = params
    if (backoff !== undefined) {
      this.#backoff = copyBackoff(backoff)
    }
    this.#held = createLaneConditions(params)
    this.#node = node
    this.#name = name
    this.#keepAlive = keepAlive
    this.#classify = classify
    this.#runFn = run
    this.#entry = this.#createEntry()
  }

  get state(): Job['state'] {
    if (this.#entry.state === 'running') {
      return 'running'
    }
    if (this.#ended) {
      return 'idle'
    }
    return this.#asked || this.#retry !== undefined ? 'waiting' : 'idle'
  }

  get cancelled(): boolean {
    return this.#ended || this.#node.closed
  }

  trigger(): void {
    if (this.cancelled || this.#asked) {
      return
    }
    this.#asked = true
    if (this.#entry.state === 'running') {
      return
    }
    this.#node.track(this.#entry)
    this.#schedulePlan()
    try {
      this.#hold()
    } catch (error) {
      this.#asked = false
      this.#node.untrack(this.#entry)
      this.#resolveWaits()
      throw error
    }
  }

  idle(): Promise<void> {
    if (!this.#isBusy) {
      return Promise.resolve()
    }
    this.#idle ??= defer<void>()
    return this.#idle.promise
  }

  settled(): Promise<void> {
    if (this.#isSettled) {
      return Promise.resolve()
    }
    this.#settled ??= defer<void>()
    return this.#settled.promise
  }

  cancel(): void {
    if (this.cancelled) {
      return
    }
    this.#end()
    this.#entry.close?.(new CancelInterruption({ message: 'Job cancelled' }))
    this.#release()
  }

  [Symbol.dispose](): void {
    this.cancel()
  }

  get #isBusy(): boolean {
    return !this.#ended && (this.#asked || this.#entry.state === 'running')
  }

  get #isSettled(): boolean {
    return this.#ended || this.state === 'idle'
  }

  #createEntry(): Entry {
    return {
      name: this.#name,
      kind: 'job',
      state: 'waiting',
      clear: () => this.#end(),
      wake: () => this.#force(),
    }
  }

  #hold(): void {
    if (this.#releaseHold !== undefined) {
      return
    }
    const release = this.#node.gate.hold(this.#held)
    if (this.#ended) {
      release()
    } else {
      this.#releaseHold = release
    }
  }

  #release(): void {
    const release = this.#releaseHold
    this.#releaseHold = undefined
    release?.()
  }

  #force(): void {
    if (this.#retry === undefined && this.#entry.state !== 'running') {
      return
    }
    this.#forceWanted = true
    if (this.#request === undefined) {
      this.#schedulePlan()
    }
  }

  #schedulePlan(): void {
    if (!this.#scheduled) {
      this.#scheduled = true
      void Promise.resolve().then(() => this.#plan())
    }
  }

  #plan(): void {
    this.#scheduled = false
    if (this.#ended || this.#request !== undefined || this.#entry.state === 'running') {
      return
    }
    try {
      if (this.state === 'idle') {
        this.#release()
        return
      }
      const start = this.#findStart()
      if (start === 'now') {
        this.#requestRun()
      } else if (start !== this.#timer?.at) {
        this.#startTimer(start)
      }
    } catch (error) {
      this.#fail(error)
    }
  }

  #findStart(): Start {
    const retry = this.#retry
    if (retry === undefined || (this.#asked && !retry.firm)) {
      return 'now'
    }
    if (this.#forceWanted) {
      const now = this.#node.monotonicNow()
      const forcedAt = this.#lastForcedAt + FORCED_INTERVAL_MS
      if (now >= retry.dueAt && (now >= forcedAt || this.#timer !== undefined)) {
        return 'now'
      }
      if (now < retry.dueAt && !retry.firm && forcedAt < retry.dueAt) {
        return forcedAt <= now ? 'now' : forcedAt
      }
    }
    this.#forceWanted = false
    return retry.dueAt
  }

  #startTimer(at: number): void {
    this.#clearTimer()
    if (this.#ended) {
      return
    }
    const timer: RetryTimer = { at }
    this.#timer = timer
    const { clear } = this.#node.startTimer({
      delayMs: Math.max(0, at - this.#node.monotonicNow()),
      keepAlive: this.#keepAlive,
      onDue: () => {
        if (this.#timer === timer) {
          this.#onDue(at)
        }
      },
      onFailed: (error) => this.#fail(error),
    })
    if (this.#timer !== timer) {
      clear()
      return
    }
    timer.clear = clear
    this.#entry.dueAt = at
  }

  #onDue(at: number): void {
    try {
      if (this.#node.monotonicNow() < at) {
        this.#startTimer(at)
      } else {
        this.#requestRun()
      }
    } catch (error) {
      this.#fail(error)
    }
  }

  #clearTimer(): void {
    const timer = this.#timer
    this.#timer = undefined
    this.#entry.dueAt = undefined
    timer?.clear?.()
  }

  #startWatch(): void {
    const unwatch = this.#node.gate.watch(this.#held, () => this.#force())
    if (this.#ended) {
      unwatch()
    } else {
      this.#unwatch = unwatch
    }
  }

  #endWatch(): void {
    this.#unwatch?.()
    this.#unwatch = undefined
  }

  #requestRun(): void {
    this.#clearTimer()
    if (this.#ended) {
      return
    }
    const { gate } = this.#node
    const request: GateRequest = {
      held: this.#held,
      start: () => {
        this.#request = undefined
        void this.#run().finally(() => gate.release(request))
      },
    }
    this.#request = request
    gate.request(request)
  }

  async #run(): Promise<void> {
    try {
      this.#countForced()
      this.#endWatch()
      this.#startWatch()
    } catch (error) {
      this.#fail(error)
    }
    if (this.#ended) {
      return
    }
    this.#asked = false
    this.#retry = undefined
    this.#forceWanted = false
    const attempt = ++this.#attempts
    let outcome: Outcome = 'done'
    await this.#node.run({
      entry: this.#entry,
      fn: async (signal) => {
        outcome = await this.#attempt({ signal, attempt })
      },
      onEnd: () => this.#onRunEnd(outcome),
    })
  }

  #countForced(): void {
    if (this.#asked || !this.#forceWanted) {
      return
    }
    const now = this.#node.monotonicNow()
    if (now >= this.#lastForcedAt + FORCED_INTERVAL_MS) {
      this.#lastForcedAt = now
      this.#step = 0
    }
  }

  async #attempt(params: JobRunParams): Promise<Outcome> {
    const run = this.#runFn
    try {
      await run(params)
      return 'done'
    } catch (error) {
      if (this.#ended) {
        throw error
      }
      return this.#decide(error)
    }
  }

  #decide(error: unknown): Outcome {
    const classify = this.#classify
    try {
      const decision = readDecision(classify(error))
      if (decision !== 'stop') {
        return decision
      }
      this.#node.reportFailure(this.#entry, error)
    } catch (classifyError) {
      this.#node.reportFailure(this.#entry, error)
      this.#node.reportFailure(this.#entry, classifyError)
    }
    return 'done'
  }

  #onRunEnd(outcome: Outcome): void {
    this.#entry = this.#createEntry()
    if (this.#ended) {
      return
    }
    if (outcome === 'done') {
      this.#attempts = 0
      this.#step = 0
      this.#endWatch()
    } else {
      try {
        this.#retry = this.#createRetry(outcome)
      } catch (error) {
        this.#fail(error)
      }
      if (this.#ended) {
        return
      }
    }
    if (this.state === 'waiting') {
      this.#node.track(this.#entry)
    }
    this.#schedulePlan()
    this.#resolveWaits()
  }

  #createRetry(decision: Exclude<Outcome, 'done'>): Retry {
    this.#step++
    const firm = decision !== 'retry'
    const delayMs = firm ? decision.afterMs : this.#getBackoffDelay()
    return { dueAt: this.#node.monotonicNow() + delayMs, firm }
  }

  #getBackoffDelay(): number {
    const { gate, random } = this.#node
    return getBackoffDelay(this.#backoff ?? gate.getBackoff(this.#held.lane), this.#step, {
      random,
    })
  }

  #resolveWaits(): void {
    if (!this.#isBusy) {
      this.#idle?.resolve()
      this.#idle = undefined
    }
    if (this.#isSettled) {
      this.#settled?.resolve()
      this.#settled = undefined
    }
  }

  #fail(error: unknown): void {
    if (this.#ended) {
      return
    }
    this.#end()
    this.#node.reportFailure(this.#entry, error)
    this.#release()
  }

  #end(): void {
    this.#ended = true
    this.#asked = false
    this.#retry = undefined
    if (this.#request !== undefined) {
      this.#node.gate.withdraw(this.#request)
      this.#request = undefined
    }
    this.#endWatch()
    if (this.#entry.state === 'waiting') {
      this.#node.untrack(this.#entry)
    }
    this.#clearTimer()
    this.#resolveWaits()
  }
}

export function createJob(node: SchedulerNode, params: JobParams): Job {
  return new ScheduledJob(node, params)
}
