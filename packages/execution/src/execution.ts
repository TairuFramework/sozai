import { Execution as ExecutionClass } from './execution-class.js'
import type { Executable, ExecutionOptions } from './types.js'

type ExecutionConstructor = {
  new <V = never, E = never>(
    executable: Executable<V, E>,
    options?: ExecutionOptions,
  ): Execution<V, E>
  readonly prototype: Execution<unknown, unknown>
}

export type Execution<V, E = never> = ExecutionClass<V, E>

export const Execution: ExecutionConstructor = ExecutionClass
