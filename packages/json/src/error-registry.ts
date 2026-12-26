import { defineErrors, type RegistryError } from '@sozai/error'

export const JSONErrors = defineErrors('SZ', {
  INVALID_INPUT: 'invalid',
})

export type InvalidInputError = RegistryError<typeof JSONErrors, 'INVALID_INPUT'>
