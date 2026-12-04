import { type ChannelOptions, createChannel } from './channel.js'

export function createConnection<AtoB, BtoA = AtoB>(
  options: ChannelOptions = {},
): [ReadableWritablePair<BtoA, AtoB>, ReadableWritablePair<AtoB, BtoA>] {
  const toA = createChannel<BtoA>(options)
  const toB = createChannel<AtoB>(options)

  return [
    { readable: toA.readable, writable: toB.writable },
    { readable: toB.readable, writable: toA.writable },
  ]
}
