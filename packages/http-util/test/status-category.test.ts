import { expect, test } from 'vitest'

import { getHTTPStatusCategory } from '../src/index.js'

test.each([
  [401, 'unauthenticated'],
  [403, 'denied'],
  [404, 'notFound'],
  [429, 'limited'],
  [408, 'outcomeUnknown'],
  [500, 'outcomeUnknown'],
  [503, 'outcomeUnknown'],
  [204, 'outcomeUnknown'],
  [302, 'outcomeUnknown'],
  [400, 'invalid'],
  [409, 'invalid'],
  [413, 'invalid'],
])('HTTP %i is %s', (status, category) => {
  expect(getHTTPStatusCategory(status)).toBe(category)
})
