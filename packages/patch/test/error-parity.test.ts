import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

import { PatchErrors } from '../src/index.js'

test('patch reasons match Rust', () => {
  const source = readFileSync(
    new URL('../../../crates/sozai-patch/src/lib.rs', import.meta.url),
    'utf8',
  )
  const reasons = Array.from(source.matchAll(/Self::\w+ => "([^"]+)"/g), (match) => match[1])
  expect(reasons.sort()).toEqual(Object.keys(PatchErrors.definitions).sort())
})
