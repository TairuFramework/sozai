import { type ChannelOptions, createChannel } from './channel.js'

export type Pipe<T> = ReadableWritablePair<T, T> & {
  drain: (pipePromise: Promise<void>) => Promise<void>
}

export function createPipe<T>(options: ChannelOptions = {}): Pipe<T> {
  const { readable, writable, close } = createChannel<T>(options)

  async function drain(pipePromise: Promise<void>): Promise<void> {
    close()
    try {
      await pipePromise
    } catch {}
  }

  return { readable, writable, drain }
}
