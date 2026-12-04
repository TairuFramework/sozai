const schedule: (fn: () => void) => void =
  typeof queueMicrotask === 'function'
    ? queueMicrotask
    : (fn) => {
        void Promise.resolve().then(fn)
      }

export function scheduleMicrotask(fn: () => void): void {
  schedule(fn)
}
