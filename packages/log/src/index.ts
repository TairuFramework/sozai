import type { Config, ConsoleSinkOptions, Logger, LogLevel, LogRecord } from '@logtape/logtape'
import {
  configureSync,
  getConfig,
  getConsoleSink,
  getLogger as logtape,
  resetSync,
} from '@logtape/logtape'

export type { Config, ConsoleSinkOptions, Logger, LogLevel, LogRecord }
export { getConsoleSink }

export function getLogger(
  name: string | Array<string> | ReadonlyArray<string>,
  properties?: Record<string, unknown>,
): Logger {
  const logger = logtape(name)
  return properties ? logger.with(properties) : logger
}

export function getSozaiLogger(namespace: string, properties?: Record<string, unknown>): Logger {
  return getLogger(['sozai', namespace], properties)
}

export type Reporter = (message: string, error?: unknown) => void

export function getReporter(
  category: string | Array<string> | ReadonlyArray<string>,
  packageName: string,
): Reporter {
  const logger = getLogger(category)
  return (message, error) => {
    if (isSetup()) {
      logger.error(message, error === undefined ? undefined : { error })
      return
    }
    if (error === undefined) {
      console.error(`[${packageName}] ${message}`)
      return
    }
    console.error(`[${packageName}] ${message}`, error)
  }
}

export function getDefaultConfig(options?: ConsoleSinkOptions): Config<'console', never> {
  return {
    sinks: { console: getConsoleSink(options) },
    loggers: [
      { category: [], lowestLevel: 'error', sinks: ['console'] },
      { category: ['logtape', 'meta'], lowestLevel: 'error', sinks: [] },
    ],
  }
}

export function setup(maybeConfig?: Config<string, string>): void {
  if (isSetup()) {
    getSozaiLogger('log').error('Logging already configured, setup() call ignored')
    return
  }
  configureSync(maybeConfig ?? getDefaultConfig())
}

export function reset(): void {
  resetSync()
}

export function isSetup(): boolean {
  return getConfig() != null
}

export function renderLogMessage(record: Pick<LogRecord, 'rawMessage' | 'message'>): string {
  try {
    const rawMessage = record.rawMessage
    return typeof rawMessage === 'string'
      ? rawMessage
      : record.message.map(renderMessagePart).join('')
  } catch {
    return '[unrenderable]'
  }
}

function renderMessagePart(part: unknown, index: number): string {
  if (typeof part === 'string') {
    return part
  }
  let rendered: string | undefined
  if (index % 2 !== 0) {
    try {
      rendered = JSON.stringify(part)
    } catch {
      rendered = undefined
    }
  }
  if (rendered !== undefined) {
    return rendered
  }
  try {
    return String(part)
  } catch {
    return '[unrenderable]'
  }
}
