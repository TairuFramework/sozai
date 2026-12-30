import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec'
import { Ajv } from 'ajv'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import type { FromSchema } from 'json-schema-to-ts'

import { ValidationError } from './errors.js'
import type { Schema } from './types.js'

export type ValidatorOptions = {
  draft?: '07' | '2020-12'
  strict?: boolean | 'log'
  allErrors?: boolean
}

export type ValidatorLogger = {
  log: (...args: Array<unknown>) => unknown
  warn: (...args: Array<unknown>) => unknown
  error: (...args: Array<unknown>) => unknown
}

export type CreateRegExp = (pattern: string) => RegExp

export type ValidatorFactoryOptions = ValidatorOptions & {
  logger?: ValidatorLogger | false
  createRegExp?: CreateRegExp
}

export type ValidatorFactory = {
  createValidator: <S extends Schema, T = FromSchema<S>>(schema: S) => Validator<T>
  readonly compiled: number
  dispose: () => void
}

export const DEFAULT_MAX_COMPILES = 256

const SCHEMA_PATH = Symbol.for('@sozai/schema:schemaPath')

const instances = new Map<string, SharedAjvContext>()

const validators = new WeakMap<Schema, Map<string, Validator<unknown>>>()

type AjvInstance = Ajv | Ajv2020

type AjvContext = { ajv: AjvInstance; baseline: ReadonlySet<string> }

type SharedAjvContext = AjvContext & { compiles: number }

type SharedAjvParams = {
  draft: '07' | '2020-12'
  strict?: boolean | 'log'
  allErrors: boolean
}

type CreateAjvParams = SharedAjvParams & Pick<ValidatorFactoryOptions, 'logger' | 'createRegExp'>

function createAjv(params: CreateAjvParams): AjvContext {
  const { draft, strict, allErrors, logger, createRegExp } = params
  const options = {
    allErrors,
    useDefaults: false,
    allowUnionTypes: true,
    ...(strict !== undefined && { strict }),
    ...(logger !== undefined && { logger }),
    ...(createRegExp !== undefined && {
      code: {
        regExp: Object.assign((pattern: string) => createRegExp(pattern), { code: 'createRegExp' }),
      },
    }),
  }
  const instance = draft === '2020-12' ? new Ajv2020(options) : new Ajv(options)
  // @ts-expect-error missing type definition
  addFormats(instance)
  const baseline = new Set([...Object.keys(instance.schemas), ...Object.keys(instance.refs)])
  return { ajv: instance, baseline }
}

function getAjv(params: SharedAjvParams): AjvContext {
  const { draft, strict, allErrors } = params
  const key = `${draft}:${strict ?? 'default'}:${allErrors}`
  let context = instances.get(key)
  if (context == null || context.compiles >= DEFAULT_MAX_COMPILES) {
    context = { ...createAjv(params), compiles: 0 }
    instances.set(key, context)
  }
  context.compiles++
  return context
}

function compileValidator<T>(context: AjvContext, schema: Schema): Validator<T> {
  const { ajv, baseline } = context
  if (typeof schema === 'object' && typeof schema.$id === 'string') {
    if (baseline.has(schema.$id.replace(/#\/?$/, ''))) {
      throw new Error(`Schema $id ${schema.$id} is reserved`)
    }
  }

  let check: ReturnType<AjvInstance['compile']>
  try {
    check = ajv.compile(schema)
  } finally {
    if (typeof schema === 'object') {
      ajv.removeSchema(schema)
    }
    const added = [...Object.keys(ajv.schemas), ...Object.keys(ajv.refs)].filter(
      (key) => !baseline.has(key),
    )
    for (const key of added) {
      ajv.removeSchema(key)
    }
  }

  if ('$async' in check && check.$async === true) {
    throw new Error('Async schemas are not supported')
  }

  return (value: unknown) => {
    if (check(value)) {
      return { value: value as T }
    }
    const error = new ValidationError(schema, value, check.errors)
    markSchemaPaths(error)
    emptyErrorList(check)
    return error
  }
}

function markSchemaPaths(error: ValidationError): void {
  for (const issue of error.issues) {
    Object.defineProperty(issue, SCHEMA_PATH, { value: issue.details.schemaPath })
  }
}

function emptyErrorList(check: ReturnType<AjvInstance['compile']>): void {
  if (check.errors != null) {
    check.errors.length = 0
    check.errors = null
  }
}

export type Validator<T> = (value: unknown) => StandardSchemaV1.Result<T>

function readOptions(options?: ValidatorOptions): ValidatorOptions {
  return { draft: options?.draft, strict: options?.strict, allErrors: options?.allErrors }
}

export function createValidator<S extends Schema, T = FromSchema<S>>(
  schema: S,
  options?: ValidatorOptions,
): Validator<T> {
  const read = readOptions(options)
  const draft = read.draft ?? '07'
  const allErrors = read.allErrors ?? true
  const cacheKey = `${draft}:${read.strict ?? 'default'}:${allErrors}`
  const ajvParams = { draft, strict: read.strict, allErrors }

  if (typeof schema !== 'object') {
    return compileValidator<T>(getAjv(ajvParams), schema)
  }

  let byOptions = validators.get(schema)
  if (byOptions == null) {
    byOptions = new Map()
    validators.set(schema, byOptions)
  }
  const cached = byOptions.get(cacheKey)
  if (cached != null) {
    return cached as Validator<T>
  }

  const validator = compileValidator<T>(getAjv(ajvParams), schema)
  byOptions.set(cacheKey, validator as Validator<unknown>)
  return validator
}

type LazyValidator<S extends Schema> = Validator<S extends Schema ? FromSchema<S> : never>

export function createLazyValidator<const S extends Schema>(
  schema: S,
  options?: ValidatorOptions & { draft?: '07' },
): LazyValidator<S>
export function createLazyValidator<const S extends Schema>(
  schema: S,
  options: ValidatorOptions | undefined,
): Validator<unknown>
export function createLazyValidator(
  schema: Schema,
  options?: ValidatorOptions,
): Validator<unknown> {
  const read = readOptions(options)
  const kept = { ...read, allErrors: read.allErrors ?? false }
  let compiled: Validator<unknown> | undefined

  return (value: unknown) => {
    compiled ??= createValidator<Schema, unknown>(schema, kept)
    return compiled(value)
  }
}

export function createValidatorFactory(options?: ValidatorFactoryOptions): ValidatorFactory {
  let context: AjvContext | null = createAjv({
    draft: options?.draft ?? '07',
    strict: options?.strict,
    allErrors: options?.allErrors ?? true,
    logger: options?.logger,
    createRegExp: options?.createRegExp,
  })
  let validators = new WeakMap<Schema, Validator<unknown>>()
  let compiled = 0

  return {
    createValidator<S extends Schema, T = FromSchema<S>>(schema: S): Validator<T> {
      if (context == null) {
        throw new Error('Validator factory is disposed')
      }
      if (typeof schema !== 'object') {
        compiled++
        return compileValidator<T>(context, schema)
      }

      const cached = validators.get(schema)
      if (cached != null) {
        return cached as Validator<T>
      }
      const validator = compileValidator<T>(context, schema)
      compiled++
      validators.set(schema, validator as Validator<unknown>)
      return validator
    },
    get compiled() {
      return compiled
    },
    dispose() {
      context = null
      validators = new WeakMap()
    },
  }
}

export function assertType<T>(validator: Validator<T>, value: unknown): asserts value is T {
  const result = validator(value)
  if (result.issues) {
    if (result instanceof Error) {
      throw result
    }
    throw new Error(`Validation failed: ${result.issues[0]?.message ?? 'unknown issue'}`, {
      cause: result,
    })
  }
}

export function asType<T>(validator: Validator<T>, value: unknown): T {
  assertType(validator, value)
  return value
}

export function isType<T>(validator: Validator<T>, value: unknown): value is T {
  return !validator(value).issues
}

function createJSONSchemaConverter(
  schema: Schema,
  draft: '07' | '2020-12',
): StandardJSONSchemaV1.Converter {
  const sourceTarget = draft === '2020-12' ? 'draft-2020-12' : 'draft-07'
  const convert = (options: StandardJSONSchemaV1.Options): Record<string, unknown> => {
    if (options.target !== sourceTarget) {
      throw new Error(`Unsupported JSON Schema target: ${options.target}`)
    }
    return schema as Record<string, unknown>
  }
  return { input: convert, output: convert }
}

export function toStandardValidator<T>(validator: Validator<T>): StandardSchemaV1<T>
export function toStandardValidator<T>(
  validator: Validator<T>,
  schema: Schema,
  options?: ValidatorOptions,
): StandardSchemaV1<T> & StandardJSONSchemaV1<T>
export function toStandardValidator<T>(
  validator: Validator<T>,
  schema?: Schema,
  options?: ValidatorOptions,
): StandardSchemaV1<T> {
  if (schema == null) {
    return {
      '~standard': {
        version: 1,
        vendor: 'sozai',
        validate: validator,
      },
    }
  }
  const result: StandardSchemaV1<T> & StandardJSONSchemaV1<T> = {
    '~standard': {
      version: 1,
      vendor: 'sozai',
      validate: validator,
      jsonSchema: createJSONSchemaConverter(schema, options?.draft ?? '07'),
    },
  }
  return result
}

export function createStandardValidator<S extends Schema, T = FromSchema<S>>(
  schema: S,
  options?: ValidatorOptions,
): StandardSchemaV1<T> & StandardJSONSchemaV1<T> {
  const read = readOptions(options)
  return toStandardValidator(createValidator<S, T>(schema, read), schema, read)
}
