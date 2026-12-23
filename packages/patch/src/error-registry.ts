import { defineErrors } from '@sozai/error'

export const PatchErrors = defineErrors('SZ', {
  INVALID_PATH: 'invalid',
  PATH_NOT_FOUND: 'invalid',
  INVALID_INDEX: 'invalid',
  TEST_FAILED: 'invalid',
  INVALID_OPERATION: 'invalid',
  INVALID_TARGET: 'invalid',
})

export type PatchErrorReason = keyof typeof PatchErrors.definitions
