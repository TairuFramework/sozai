import { defineErrors, type RegistryError } from '@sozai/error'

export const ExpressionErrors = defineErrors('SZ', {
  EXPRESSION_INVALID: 'invalid',
  EXPRESSION_FAILED: 'invalid',
  EXPRESSION_NUMBER_UNSAFE: 'invalid',
})

export type ExpressionRule =
  'function' | 'items' | 'key' | 'length' | 'levels' | 'name' | 'operators' | 'syntax' | 'type'

export type ExpressionInvalidError = RegistryError<typeof ExpressionErrors, 'EXPRESSION_INVALID'>

export function createInvalidError(rule: ExpressionRule): ExpressionInvalidError {
  return ExpressionErrors.create('EXPRESSION_INVALID', { data: { rule } })
}
