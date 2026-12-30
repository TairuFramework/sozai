import {
  Environment,
  ParseError,
  type ParseResult,
  TypeError as TypeCheckError,
} from '@marcbachmann/cel-js'

import { createInvalidError, ExpressionErrors, type ExpressionRule } from './error-registry.js'
import { registerFunctions } from './functions.js'
import { checkRules, MAX_LEVELS } from './rules.js'
import { sortKeys } from './values.js'

export type Expression = { evaluate(variables: Record<string, unknown>): unknown }

export type CompileExpressionParams = {
  source: string
  variables: ReadonlyArray<string>
  maxCharacters?: number
}

const baseEnvironment = new Environment({
  homogeneousAggregateLiterals: false,
  limits: { maxDepth: MAX_LEVELS + 1 },
})
registerFunctions(baseEnvironment)

export function compileExpression(params: CompileExpressionParams): Expression {
  const { source, variables, maxCharacters } = params
  if (maxCharacters !== undefined && source.length > maxCharacters) {
    throw createInvalidError('length')
  }
  if (!source.isWellFormed()) {
    throw createInvalidError('syntax')
  }
  const evaluateParsed = parseExpression(source, variables)

  return {
    evaluate(values) {
      const declared = new Map<string, unknown>()
      for (const name of variables) {
        if (Object.hasOwn(values, name)) {
          declared.set(name, values[name])
        }
      }
      try {
        return sortKeys(evaluateParsed(declared))
      } catch {
        // biome-ignore lint/style/useErrorCause: CEL errors quote the source and the data
        throw ExpressionErrors.create('EXPRESSION_FAILED')
      }
    },
  }
}

function parseExpression(source: string, variables: ReadonlyArray<string>): ParseResult {
  const environment = declareVariables(variables)
  let parsed: ParseResult
  try {
    parsed = environment.parse(source)
  } catch (error) {
    throw createInvalidError(findSyntaxRule(error))
  }
  checkRules({ ast: parsed.ast, isBuiltInName: (name) => baseEnvironment.hasVariable(name) })
  const { valid, error } = parsed.check()
  if (!valid) {
    throw createInvalidError(isUnknownName(error) ? 'name' : 'type')
  }
  return parsed
}

function declareVariables(names: ReadonlyArray<string>): Environment {
  const environment = baseEnvironment.clone()
  try {
    for (const name of names) {
      environment.registerVariable(name, 'dyn')
    }
  } catch {
    // biome-ignore lint/style/useErrorCause: CEL errors quote the name
    throw createInvalidError('name')
  }
  return environment
}

function findSyntaxRule(error: unknown): ExpressionRule {
  if (!(error instanceof ParseError)) {
    return 'syntax'
  }
  switch (error.code) {
    case 'limit_exceeded':
      return error.summary.includes('maxDepth') ? 'levels' : 'items'
    case 'reserved_identifier':
      return 'name'
    default:
      return 'syntax'
  }
}

function isUnknownName(error: unknown): boolean {
  return error instanceof TypeCheckError && error.code === 'unknown_variable'
}
