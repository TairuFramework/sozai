import { Environment, type ParseResult } from '@marcbachmann/cel-js'

import { ExpressionErrors } from './error-registry.js'
import { registerFunctions } from './functions.js'

export type Expression = { evaluate(variables: Record<string, unknown>): unknown }

export type CompileExpressionParams = {
  source: string
  variables: ReadonlyArray<string>
  maxCharacters?: number
}

const baseEnvironment = new Environment({ homogeneousAggregateLiterals: false })
registerFunctions(baseEnvironment)

export function compileExpression(params: CompileExpressionParams): Expression {
  const { source, variables, maxCharacters } = params
  if (maxCharacters !== undefined && source.length > maxCharacters) {
    throw ExpressionErrors.create('EXPRESSION_INVALID')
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
        return evaluateParsed(declared)
      } catch {
        // biome-ignore lint/style/useErrorCause: CEL errors quote the source and the data
        throw ExpressionErrors.create('EXPRESSION_FAILED')
      }
    },
  }
}

function parseExpression(source: string, variables: ReadonlyArray<string>): ParseResult {
  let parsed: ParseResult
  try {
    const environment = baseEnvironment.clone()
    for (const name of variables) {
      environment.registerVariable(name, 'dyn')
    }
    parsed = environment.parse(source)
  } catch {
    // biome-ignore lint/style/useErrorCause: CEL errors quote the source
    throw ExpressionErrors.create('EXPRESSION_INVALID')
  }
  if (!parsed.check().valid) {
    throw ExpressionErrors.create('EXPRESSION_INVALID')
  }
  return parsed
}
