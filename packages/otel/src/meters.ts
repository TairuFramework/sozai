import { type Meter, type MeterOptions, metrics } from '@opentelemetry/api'

export function createMeterFactory(
  prefix: string,
  version?: string,
  options?: MeterOptions,
): (name: string) => Meter {
  return (name: string): Meter => {
    return metrics.getMeterProvider().getMeter(`${prefix}.${name}`, version, options)
  }
}
