import { defer } from './defer.js'
import { onAbort } from './on-abort.js'

export function whenAborted(signal: AbortSignal): Promise<void> {
  const deferred = defer<void>()
  const unsubscribe = onAbort(signal, () => deferred.resolve())
  return deferred.promise.finally(unsubscribe)
}
