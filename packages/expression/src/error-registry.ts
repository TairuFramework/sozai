import { defineErrors } from '@sozai/error'

export const ExpressionErrors = defineErrors('SZ', {
  EXPRESSION_INVALID: 'invalid',
  EXPRESSION_FAILED: 'invalid',
  EXPRESSION_NUMBER_UNSAFE: 'invalid',
})
