function noop() {}

export function onAbort(signal: AbortSignal | undefined, fn: () => void): () => void {
  if (signal == null) {
    return noop
  }
  if (signal.aborted) {
    fn()
    return noop
  }
  signal.addEventListener('abort', fn, { once: true })
  return () => signal.removeEventListener('abort', fn)
}
