# @sozai/expression

Compile and evaluate [CEL](https://github.com/google/cel-spec) expressions over JSON values.

It does not limit running time. Run untrusted expressions where they can be stopped, such as a worker thread.

## Installation

```sh
pnpm add @sozai/expression
```

## Usage

```ts
import { compileExpression, fromExpressionValue, toExpressionValue } from '@sozai/expression'

const expression = compileExpression({
  source: 'input.rows.map(row, row.count + 1)',
  variables: ['input'],
  maxCharacters: 4_000,
})

const input = toExpressionValue({
  value: { rows: [{ count: 1 }, { count: 2 }] },
  schema: {
    type: 'object',
    properties: {
      rows: {
        type: 'array',
        items: { type: 'object', properties: { count: { type: 'integer' } } },
      },
    },
  },
})

fromExpressionValue(expression.evaluate({ input })) // [2, 3]
```

`compileExpression` refuses unknown functions and variables that are not in `variables`. The fields of a variable are not checked until the expression runs. A variable cannot have a name that CEL uses, such as `type`, `list`, `map`, `string` or `cel`. `maxCharacters` has no default.

`evaluate` returns a CEL value. Pass it to `fromExpressionValue` to get JSON, or to another expression as a variable.

## Numbers

CEL separates whole numbers from decimals, and JSON does not: `n + 1` fails if `n` is a decimal. `toExpressionValue` uses a JSON Schema to tell them apart. Validate the value against the schema first.

- A number becomes a whole number if its schema has the type `integer`, or a list of types with `integer` and without `number`, such as `['integer', 'null']`. Every other number becomes a decimal.
- `properties`, `items` and `additionalProperties` are followed, at any depth. `additionalProperties` applies to the fields that `properties` does not name. References and combinators are not followed.
- `fromExpressionValue` turns whole numbers, signed or unsigned, back into JavaScript numbers.
- A whole number outside the safe range of JavaScript is refused both ways.

Objects are converted to `Map`, so that a field can have any name, `constructor` included. Do not read the converted value directly.

`fromExpressionValue` refuses everything that is not JSON: bytes, timestamps, durations, types, `NaN` and infinities.

## Functions

These are available beside standard CEL and the `join`, `substring` and `indexOf` functions of [`@marcbachmann/cel-js`](https://github.com/marcbachmann/cel-js):

| Function | Result |
| --- | --- |
| `range(n)` | The whole numbers from 0 to `n - 1`. `n` is at most 10,000 |
| `least(list)`, `greatest(list)` | The smallest or largest item. The list must hold only numbers or only strings, and cannot be empty |
| `flatten(list)` | The list with the items of its inner lists, one level deep |
| `cleanText(value, max)` | The text without tags, with each run of spaces and control characters replaced by one space, trimmed, then cut to `max` |
| `truncate(value, max)` | The text cut to `max`, without cleaning |
| `localMinutes(text)` | The whole minutes from 1970-01-01T00:00 to a local `YYYY-MM-DDTHH:MM`. An impossible date is an error |
| `isTimestamp(text)` | Whether the text is a real date and time with seconds, such as `2026-11-06T08:32:00`, with an optional fraction and offset |
| `isTimeZone(text)` | Whether the platform accepts the time zone: a name such as `Europe/London`, or an offset such as `+01:00` |

`max` counts UTF-16 code units, as `length` does in JavaScript. A character made of two units is never split.

The library drops the keys `constructor`, `__proto__` and `prototype` from map literals without an error, so an expression cannot create fields with these names.

## Errors

Errors are made from `ExpressionErrors`. They hold neither the source nor the data, in the message, the cause or the stack.

| Reason | When |
| --- | --- |
| `EXPRESSION_INVALID` | The expression is too long or does not compile, or a variable name is not allowed |
| `EXPRESSION_FAILED` | The evaluation failed, or a value is not JSON |
| `EXPRESSION_NUMBER_UNSAFE` | A whole number is outside the safe range, or a number with the type `integer` is not whole |
