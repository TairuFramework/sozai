import { isValidSpanID, isValidTraceID } from './span-context.js'

export type TraceparentData = {
  traceID: string
  spanID: string
  traceFlags: number
}

const TRACEPARENT_REGEX = /^([\da-f]{2})-([\da-f]{32})-([\da-f]{16})-([\da-f]{2})(-.+)?$/

const MAX_TRACE_FLAGS = 0xff

export function formatTraceparent(
  traceID: string,
  spanID: string,
  traceFlags: number,
): string | undefined {
  if (!isValidTraceID(traceID) || !isValidSpanID(spanID)) {
    return undefined
  }
  if (!Number.isInteger(traceFlags) || traceFlags < 0 || traceFlags > MAX_TRACE_FLAGS) {
    return undefined
  }
  return `00-${traceID}-${spanID}-${traceFlags.toString(16).padStart(2, '0')}`
}

export function parseTraceparent(header: string): TraceparentData | undefined {
  const match = TRACEPARENT_REGEX.exec(header)
  if (match == null) {
    return undefined
  }
  const [, version, traceID, spanID, flags, trailing] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
    string?,
  ]
  if (version === 'ff') {
    return undefined
  }
  if (version === '00' && trailing != null) {
    return undefined
  }
  if (!isValidTraceID(traceID) || !isValidSpanID(spanID)) {
    return undefined
  }
  return {
    traceID,
    spanID,
    traceFlags: Number.parseInt(flags, 16),
  }
}
