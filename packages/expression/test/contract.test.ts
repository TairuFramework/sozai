import { readFileSync } from 'node:fs'
import type { JSONValue } from '@sozai/json'
import type { Schema } from '@sozai/schema'
import { expect, test } from 'vitest'

import { compileExpression, fromExpressionValue, toExpressionValue } from '../src/index.js'

type ContractCase = {
  source: string
  variables: Record<string, JSONValue>
  steps?: Array<{ name: string; source: string }>
  schema?: { type: 'object'; properties: Record<string, Schema> }
} & ({ expected: JSONValue; error?: never } | { error: true })

const cases: Array<ContractCase> = JSON.parse(
  readFileSync(new URL('./contract.json', import.meta.url), 'utf8'),
)

function run({ source, variables, schema, steps = [] }: ContractCase): JSONValue {
  const values: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(variables)) {
    values[name] = toExpressionValue({ value, schema: schema?.properties[name] ?? {} })
  }
  const evaluate = (text: string) =>
    compileExpression({ source: text, variables: Object.keys(values) }).evaluate(values)
  for (const step of steps) {
    values[step.name] = evaluate(step.source)
  }
  return fromExpressionValue(evaluate(source))
}

test.each(cases.map((item, index) => ({ item, name: `${index} ${item.source.slice(0, 80)}` })))(
  'contract $name',
  ({ item }) => {
    if (item.error) {
      expect(() => run(item)).toThrow(
        expect.objectContaining({ reason: expect.stringMatching(/^EXPRESSION_/) }),
      )
    } else {
      expect(run(item)).toEqual(item.expected)
    }
  },
)
