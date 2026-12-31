import { EventEmitter } from '@sozai/event'
import { getSozaiLogger } from '@sozai/log'

import type {
  ConditionDefinition,
  ConditionEvents,
  Conditions,
  ConditionsParams,
  ConditionsSource,
} from './types.js'

type Check = { starting: boolean; stop?: () => void }

type Condition = {
  definition?: ConditionDefinition
  value?: boolean
  holds: number
  failed: boolean
  check?: Check
}

type ReportParams = { name: string; condition: Condition; value: boolean }

export function createConditions(
  definitions: Record<string, ConditionDefinition> = {},
  params: ConditionsParams = {},
): Conditions {
  const logger = params.logger ?? getSozaiLogger('scheduler')
  const events = new EventEmitter<ConditionEvents>({ logger })
  const conditions = new Map<string, Condition>(
    Object.entries(definitions).map(([name, definition]) => [
      name,
      { definition, value: definition.initial, holds: 0, failed: false },
    ]),
  )
  const unknownNames = new Set<string>()

  function find(name: string): Condition | undefined {
    const condition = conditions.get(name)
    if (condition === undefined && !unknownNames.has(name)) {
      unknownNames.add(name)
      logger.debug('Unknown scheduler condition counts as true', { name })
    }
    return condition
  }

  function report({ name, condition, value }: ReportParams): void {
    if (condition.value === value) {
      return
    }
    condition.value = value
    if (!condition.check?.starting) {
      events.fire('changed', { name, value })
    }
  }

  function startCheck(name: string, condition: Condition): void {
    const start = condition.definition?.start
    if (start === undefined) {
      return
    }
    condition.value ??= condition.definition?.initial
    const check: Check = { starting: true }
    const previous = condition.value
    condition.check = check
    condition.failed = false
    try {
      check.stop = start((value) => {
        if (condition.check === check) {
          report({ name, condition, value })
        }
      })
    } catch (error) {
      condition.check = undefined
      condition.value = undefined
      condition.failed = true
      logger.error('Scheduler condition not started', { name, error })
      return
    }
    check.starting = false
    const { value } = condition
    if (value !== undefined && value !== previous) {
      events.fire('changed', { name, value })
    }
  }

  function release(name: string, condition: Condition): void {
    condition.holds--
    if (condition.holds > 0 || condition.definition?.start === undefined) {
      return
    }
    const stop = condition.check?.stop
    condition.check = undefined
    condition.value = condition.failed ? undefined : condition.definition.initial
    try {
      stop?.()
    } catch (error) {
      logger.error('Scheduler condition not stopped', { name, error })
    }
  }

  const source: ConditionsSource = {
    events,
    get: (name) => {
      const condition = find(name)
      if (condition === undefined) {
        return true
      }
      return condition.failed ? (condition.value ?? true) : condition.value
    },
    hold: (name) => {
      const condition = find(name)
      if (condition === undefined) {
        return () => {}
      }
      let released = false
      condition.holds++
      if (condition.holds === 1) {
        startCheck(name, condition)
      }
      return () => {
        if (!released) {
          released = true
          release(name, condition)
        }
      }
    },
  }

  return {
    source,
    set: (name, value) => {
      let condition = conditions.get(name)
      if (condition === undefined) {
        condition = { holds: 0, failed: false }
        conditions.set(name, condition)
      }
      report({ name, condition, value })
    },
  }
}
