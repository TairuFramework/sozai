export function createReadable<T>(
  cancel?: (reason?: unknown) => void,
): [ReadableStream<T>, ReadableStreamDefaultController<T>] {
  let controller: ReadableStreamDefaultController<T> | undefined
  const stream = new ReadableStream<T>({
    start(ctrl) {
      controller = ctrl
    },
    cancel,
  })
  return [stream, controller as ReadableStreamDefaultController<T>]
}
