import {
  AbortInterruption,
  CancelInterruption,
  DisposeInterruption,
  defer,
  Interruption,
  lazy,
  onAbort,
  TimeoutInterruption,
} from '@sozai/async'
import { AsyncResult, Result } from '@sozai/result'

import type { Execution as PublicExecution } from './execution.js'
import { runWithRetry } from './retry.js'
import { getDeadline, scheduleInterrupt } from './schedule-interrupt.js'
import type { Executable, ExecutionOptions, NextFn } from './types.js'

function noop() {}

function toInterruption(reason: unknown): Interruption {
  return reason instanceof Interruption ? reason : new AbortInterruption({ cause: reason })
}

type Chain = ExecutionOptions & { deadline?: number }

type RunStep = <V, E>(executable: Executable<V, E>) => Promise<Result<V, E | Interruption>>

type Following<V, E> = {
  prior: Result<V, E | Interruption>
  start: ((runStep: RunStep) => Promise<Result<V, E | Interruption>>) | null
}

class Link<V, E> {
  #chain: Chain
  #follow: () => Promise<Following<V, E>>
  #previous: Execution<unknown, unknown>

  constructor(
    previous: Execution<unknown, unknown>,
    chain: Chain,
    follow: () => Promise<Following<V, E>>,
  ) {
    this.#previous = previous
    this.#chain = chain
    this.#follow = follow
  }

  get chain(): Chain {
    return this.#chain
  }

  get previous(): Execution<unknown, unknown> {
    return this.#previous
  }

  follow(): Promise<Following<V, E>> {
    return this.#follow()
  }
}

export class Execution<V, E = never>
  extends AsyncResult<V, E | Interruption>
  implements AbortController, AsyncDisposable, AsyncIterable<Result<unknown, unknown>>
{
  #chain: Chain
  #controller = new AbortController()
  #previous?: Execution<unknown, unknown>
  #settled = false
  #signal: AbortSignal
  #started = false

  constructor(source: Executable<V, E> | Link<V, E>, options: ExecutionOptions = {}) {
    super(
      lazy(() => this.#start(source)),
      { lazy: true },
    )
    if (source instanceof Link) {
      this.#chain = source.chain
      this.#previous = source.previous
    } else {
      this.#chain = { signal: options.signal, timeout: options.timeout }
    }
    this.#signal = this.#chain.signal
      ? AbortSignal.any([this.#chain.signal, this.#controller.signal])
      : this.#controller.signal
  }

  async #start<StepV, StepE>(
    source: Executable<StepV, StepE> | Link<StepV, StepE>,
  ): Promise<Result<StepV, StepE | Interruption>> {
    this.#started = true
    if (!(source instanceof Link)) {
      return await this.#runStep(source)
    }
    try {
      const { prior, start } = await source.follow()
      if (start !== null) {
        return await start((executable) => this.#runStep(executable))
      }
      if (!prior.ok && prior.error instanceof Interruption) {
        if (source.previous.isAborted) {
          this.#controller.abort(source.previous.signal.reason)
        }
        return prior
      }
      return this.#signal.aborted ? Result.error(toInterruption(this.#signal.reason)) : prior
    } finally {
      this.#settled = true
    }
  }

  #runStep<StepV, StepE>(
    executable: Executable<StepV, StepE>,
  ): Promise<Result<StepV, StepE | Interruption>> {
    const chain = this.#chain
    const signal = this.#signal
    const { promise, resolve, reject } = defer<Result<StepV, StepE | Interruption>>()
    const releases: Array<() => void> = []
    let cleanup: () => void = noop

    const release = () => {
      if (this.#settled) return
      this.#settled = true
      for (const fn of releases) {
        fn()
      }
      try {
        cleanup()
      } catch (error) {
        reject(error)
      }
    }
    const succeed = (result: Result<StepV, StepE | Interruption>) => {
      release()
      resolve(result)
    }
    const fail = (error: unknown) => {
      reject(error)
      release()
    }
    const interruptAt = (deadline: number, message: string) => {
      const interrupt = () => this.#controller.abort(new TimeoutInterruption({ message }))
      releases.push(scheduleInterrupt(deadline, interrupt))
    }

    const run = async (): Promise<Result<StepV, StepE | Interruption>> => {
      const resolved = await executable
      if (this.#settled) return promise
      const step = typeof resolved === 'function' ? { execute: resolved } : resolved
      if (typeof step?.execute !== 'function') {
        throw new TypeError(
          'The setup of an execution step must resolve to a function or an object with execute',
        )
      }

      const stepSignal = step.signal
      releases.push(onAbort(stepSignal, () => this.#controller.abort(stepSignal?.reason)))
      if (!this.#settled && step.timeout !== undefined) {
        interruptAt(getDeadline(step.timeout), 'Execution timed out')
      }
      if (this.#settled) return promise

      cleanup = () => step.cleanup?.()
      const attempt = async (attemptSignal: AbortSignal) => {
        const result = await step.execute(attemptSignal)
        if (!Result.is(result)) {
          throw new TypeError('An execution step must return a Result')
        }
        return result
      }
      return step.retry ? runWithRetry(attempt, step.retry, signal) : attempt(signal)
    }

    releases.push(onAbort(signal, () => succeed(Result.error(toInterruption(signal.reason)))))
    if (chain.timeout !== undefined) {
      chain.deadline ??= getDeadline(chain.timeout)
      if (!this.#settled) {
        interruptAt(chain.deadline, 'Execution chain timed out')
      }
    }
    run().then(succeed, fail)
    return promise
  }

  [Symbol.asyncDispose](): Promise<void> {
    this.abort(new DisposeInterruption())
    return this.#started ? this.then(noop, noop) : Promise.resolve()
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Result<unknown, unknown>, void> {
    const chain: Array<Execution<unknown, unknown>> = []
    let current: Execution<unknown, unknown> | undefined = this
    while (current) {
      chain.push(current)
      current = current.#previous
    }
    chain.reverse()

    let previous: Result<unknown, unknown> | undefined
    for (const execution of chain) {
      const result = await execution.execute()
      if (result !== previous) {
        previous = result
        yield result
      }
    }
  }

  get isAborted(): boolean {
    return this.#signal.aborted
  }

  get isInterrupted(): boolean {
    return this.#signal.reason instanceof Interruption
  }

  get isCanceled(): boolean {
    return this.#signal.reason instanceof CancelInterruption
  }

  get isDisposed(): boolean {
    return this.#signal.reason instanceof DisposeInterruption
  }

  get isTimedOut(): boolean {
    return this.#signal.reason instanceof TimeoutInterruption
  }

  get signal(): AbortSignal {
    return this.#signal
  }

  abort(reason?: unknown): void {
    if (this.#settled) {
      return
    }
    const abortReason = reason ?? new AbortInterruption()
    this.#previous?.abort(abortReason)
    this.#controller.abort(abortReason)
  }

  cancel(cause?: unknown): void {
    this.abort(new CancelInterruption({ cause }))
  }

  next<OutV = never, OutE = never>(
    fn: (result: Result<V, E | Interruption>) => Executable<OutV, OutE>,
  ): PublicExecution<OutV, OutE>
  next<OutV = never, OutE = never>(
    fn: NextFn<V, OutV, E, OutE>,
  ): PublicExecution<V | OutV, E | OutE>
  next<OutV = never, OutE = never>(
    fn: NextFn<V, OutV, E, OutE>,
  ): PublicExecution<V | OutV, E | OutE> {
    return new Execution<V | OutV, E | OutE>(
      new Link<V | OutV, E | OutE>(this, this.#chain, async () => {
        const prior = await this.execute()
        const executable = fn(prior)
        return { prior, start: executable == null ? null : (runStep) => runStep(executable) }
      }),
    )
  }

  ifError<OutV = never, OutE = never>(
    fn: (error: E | Interruption) => Executable<OutV, OutE>,
  ): PublicExecution<V | OutV, OutE>
  ifError<OutV = never, OutE = never>(
    fn: (error: E | Interruption) => Executable<OutV, OutE> | null,
  ): PublicExecution<V | OutV, E | OutE>
  ifError<OutV = never, OutE = never>(
    fn: (error: E | Interruption) => Executable<OutV, OutE> | null,
  ): PublicExecution<V | OutV, E | OutE> {
    return this.next<OutV, OutE>((result) => (result.ok ? null : fn(result.error)))
  }

  ifOK<OutV = never, OutE = never>(
    fn: (value: V) => Executable<OutV, OutE>,
  ): PublicExecution<OutV, E | OutE>
  ifOK<OutV = never, OutE = never>(
    fn: (value: V) => Executable<OutV, OutE> | null,
  ): PublicExecution<V | OutV, E | OutE>
  ifOK<OutV = never, OutE = never>(
    fn: (value: V) => Executable<OutV, OutE> | null,
  ): PublicExecution<V | OutV, E | OutE> {
    return this.next<OutV, OutE>((result) => (result.ok ? fn(result.value) : null))
  }

  execute(): Promise<Result<V, E | Interruption>> {
    return this.then()
  }
}
