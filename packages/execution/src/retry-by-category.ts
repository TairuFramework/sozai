import { type RetryDecision, TimeoutInterruption } from '@sozai/async'
import { type CodedError, isLocalError } from '@sozai/error'

export type CategoryDecision<E> = RetryDecision | ((error: E) => RetryDecision)

export type DecisionByOrigin<E> = { local: CategoryDecision<E>; received: CategoryDecision<E> }

export type CategoryDecisions<E extends CodedError> = {
  [Category in E['category']]: Category extends 'unavailable'
    ? false | DecisionByOrigin<E & { category: Category }>
    : CategoryDecision<E & { category: Category }> | DecisionByOrigin<E & { category: Category }>
} & { attemptTimeout: RetryDecision }

export function retryByCategory<E extends CodedError>(
  decisions: CategoryDecisions<E>,
): (error: E | TimeoutInterruption) => RetryDecision {
  const entries: Partial<Record<string, CategoryDecision<E> | DecisionByOrigin<E>>> = decisions
  return (error) => {
    if (error instanceof TimeoutInterruption) return decisions.attemptTimeout
    const entry = entries[error.category]
    const decision =
      typeof entry === 'object' && 'local' in entry
        ? entry[isLocalError(error) ? 'local' : 'received']
        : entry
    return (typeof decision === 'function' ? decision(error) : decision) ?? false
  }
}
