import { UnsignedInt } from '@marcbachmann/cel-js/evaluator'
import type { JSONValue } from '@sozai/json'
import type { Schema } from '@sozai/schema'

import { ExpressionErrors } from './error-registry.js'

export type ToExpressionValueParams = { value: JSONValue; schema: Schema }

type SubSchema = Schema | boolean | undefined

export function toExpressionValue(params: ToExpressionValueParams): unknown {
  return convert(() => toValue(params.value, params.schema))
}

export function fromExpressionValue(value: unknown): JSONValue {
  return convert(() => fromValue(value))
}

function convert<T>(run: () => T): T {
  try {
    return run()
  } catch (error) {
    const isUnsafe = ExpressionErrors.isDirect(error, 'EXPRESSION_NUMBER_UNSAFE')
    throw ExpressionErrors.create(isUnsafe ? 'EXPRESSION_NUMBER_UNSAFE' : 'EXPRESSION_FAILED')
  }
}

function toValue(value: JSONValue, schema: SubSchema): unknown {
  if (typeof value === 'number') {
    return isIntegerSchema(schema) ? toInteger(value) : toFinite(value)
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => toValue(item, getItemSchema(schema, index)))
  }
  if (typeof value === 'object' && value !== null) {
    return new Map(
      Object.entries(value).map(([name, item]) => [
        name,
        toValue(item, getPropertySchema(schema, name)),
      ]),
    )
  }
  return value
}

function isIntegerSchema(schema: SubSchema): boolean {
  if (typeof schema !== 'object') {
    return false
  }
  const { type } = schema
  return Array.isArray(type)
    ? type.includes('integer') && !type.includes('number')
    : type === 'integer'
}

function getItemSchema(schema: SubSchema, index: number): SubSchema {
  const items = typeof schema === 'object' ? schema.items : undefined
  return isSchemaList(items) ? items[index] : items
}

function isSchemaList(items: Schema['items']): items is ReadonlyArray<Schema | boolean> {
  return Array.isArray(items)
}

function getPropertySchema(schema: SubSchema, name: string): SubSchema {
  if (typeof schema !== 'object') {
    return undefined
  }
  const { properties, additionalProperties } = schema
  return properties !== undefined && Object.hasOwn(properties, name)
    ? properties[name]
    : additionalProperties
}

function toInteger(value: number): bigint {
  if (!Number.isSafeInteger(value)) {
    throw ExpressionErrors.create('EXPRESSION_NUMBER_UNSAFE')
  }
  return BigInt(value)
}

function toFinite(value: number): number {
  if (!Number.isFinite(value)) {
    throw ExpressionErrors.create('EXPRESSION_FAILED')
  }
  return value
}

function fromValue(value: unknown): JSONValue {
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value
    case 'number':
      return toFinite(value)
    case 'bigint':
      return fromInteger(value)
    case 'object':
      return value === null ? null : fromObject(value)
    default:
      throw ExpressionErrors.create('EXPRESSION_FAILED')
  }
}

function fromInteger(value: bigint): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) {
    throw ExpressionErrors.create('EXPRESSION_NUMBER_UNSAFE')
  }
  return number
}

function fromObject(value: object): JSONValue {
  if (value instanceof UnsignedInt) {
    return fromInteger(value.value)
  }
  if (Array.isArray(value)) {
    return Array.from(value, fromValue)
  }
  if (value instanceof Map) {
    return fromEntries(value)
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  if (prototype === Object.prototype || prototype === null) {
    return fromEntries(Object.entries(value))
  }
  throw ExpressionErrors.create('EXPRESSION_FAILED')
}

function fromEntries(entries: Iterable<[unknown, unknown]>): JSONValue {
  return Object.fromEntries(
    Array.from(entries, ([name, item]) => {
      if (typeof name !== 'string') {
        throw ExpressionErrors.create('EXPRESSION_FAILED')
      }
      return [name, fromValue(item)]
    }),
  )
}
