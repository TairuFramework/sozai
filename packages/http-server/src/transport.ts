import type { Context } from 'hono'

export type TransportInfo = {
  secure: boolean
  localAddress: string | null
  remoteAddress: string | null
}

type TransportEnv = {
  incoming?: {
    socket?: {
      encrypted?: boolean
      localAddress?: string
      remoteAddress?: string
    }
  }
}

export function transportInfo(c: Context): TransportInfo | undefined {
  const socket = (c.env as TransportEnv | undefined)?.incoming?.socket
  if (socket == null) return undefined
  return {
    secure: socket.encrypted === true,
    localAddress: socket.localAddress ?? null,
    remoteAddress: socket.remoteAddress ?? null,
  }
}

export function isLoopbackAddress(address: string | null): boolean {
  if (address == null) return false
  if (address === 'localhost') return true
  if (/^127(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(address)) {
    return address.split('.').every((part) => Number(part) <= 255)
  }
  try {
    const host = new URL(`http://[${address}]`).hostname
    return host === '[::1]' || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host)
  } catch {
    return false
  }
}

export function isSecureTransport(info: TransportInfo | undefined): boolean {
  return (
    info !== undefined &&
    (info.secure === true ||
      (isLoopbackAddress(info.localAddress) && isLoopbackAddress(info.remoteAddress)))
  )
}
