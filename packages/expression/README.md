# @sozai/expression

Compile and evaluate [CEL](https://github.com/google/cel-spec) expressions over JSON values.

It does not limit running time. Run untrusted expressions in a child process that you can stop. A worker thread's memory limit does not protect the process from a single large allocation.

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

`compileExpression` refuses functions that are not listed below and variables that are not in `variables`. The fields of a variable are not checked until the expression runs. A variable cannot have a name that CEL uses, such as `type`, `list`, `map`, `string` or `cel`, and neither can the variable of a loop. `maxCharacters` has no default.

`evaluate` returns a CEL value, in which objects are `Map`s with sorted keys. Pass it to `fromExpressionValue` to get JSON, or to another expression as a variable.

## Numbers

CEL separates whole numbers from decimals, and JSON does not: `n + 1` fails if `n` is a decimal. `toExpressionValue` uses a JSON Schema to tell them apart. Validate the value against the schema first.

- A number becomes a whole number if its schema has the type `integer`, or a list of types with `integer` and without `number`, such as `['integer', 'null']`. Every other number becomes a decimal.
- `properties`, `items` and `additionalProperties` are followed, at any depth. `additionalProperties` applies to the fields that `properties` does not name. References and combinators are not followed.
- `fromExpressionValue` turns whole numbers back into JavaScript numbers.
- A whole number outside the safe range of JavaScript is refused both ways.

Objects are converted to `Map`, so that a field can have any name, `constructor` included. Do not read the converted value directly.

`fromExpressionValue` refuses everything that is not JSON: other classes, functions, `NaN` and infinities.

## Functions

An expression can use the operators of CEL, `in`, `a ? b : c`, `value.field`, `value[index]` and these functions, in the forms shown. Everything else is refused, whether the library has it or not.

| Function | Result |
| --- | --- |
| `size(value)`, `value.size()` | The number of characters, items or fields |
| `has(value.field)` | Whether the field exists |
| `list.all(x, test)`, `list.exists(x, test)`, `list.exists_one(x, test)` | Whether the test is true for all items, at least one, or exactly one |
| `list.map(x, result)`, `list.map(x, test, result)` | The result for each item, or for each that passes the test |
| `list.filter(x, test)` | The items that pass the test |
| `text.contains(part)`, `text.startsWith(part)`, `text.endsWith(part)` | Whether the text has the part |
| `text.substring(start)`, `text.substring(start, end)` | The text from `start` to before `end`. An index outside the text is an error |
| `text.indexOf(part)`, `text.indexOf(part, start)` | The first index of the part, or -1 |
| `text.trim()` | The text without spaces around it |
| `list.join()`, `list.join(separator)` | The texts of the list as one text |
| `string(value)` | A text, boolean or number as text |
| `int(value)` | A text or number as a whole number. The fraction of a decimal is dropped |
| `double(value)` | A text or number as a decimal |
| `range(n)` | The whole numbers from 0 to `n - 1`. `n` is at most 10,000 |
| `least(list)`, `greatest(list)` | The smallest or largest item. The list must hold only numbers or only strings, and cannot be empty |
| `flatten(list)` | The list with the items of its inner lists, one level deep |
| `cleanText(value, max)` | The text without tags, with each run of spaces and control characters replaced by one space, trimmed, then cut to `max` |
| `truncate(value, max)` | The text cut to `max`, without cleaning |
| `localMinutes(text)` | The whole minutes from 1970-01-01T00:00 to a local `YYYY-MM-DDTHH:MM`. An impossible date is an error |
| `isTimestamp(text)` | Whether the text is a real date and time with seconds, such as `2026-11-06T08:32:00`, with an optional fraction and offset |
| `isTimeZone(text)` | Whether the platform accepts the time zone: a name such as `Europe/London`, or an offset such as `+01:00` |

`all`, `exists`, `exists_one`, `map` and `filter` also loop over the keys of a map.

`size` counts characters, but `substring`, `indexOf`, `truncate` and `cleanText` count UTF-16 code units, as `length` does in JavaScript. An emoji is one character and at least two units: for `"a😀b"`, `size` is 3 and so is `indexOf("b")`. Do not use `size` to compute an index. `<`, `>`, `least` and `greatest` compare text by the same units, while keys are sorted by code point: `"😀" < "\uFFEE"` is true, but the key `"😀"` comes last. `truncate` and `cleanText` never split a character. `substring` can, see below.

## Rules

These keep the results the same for every implementation of this package.

- **Types:** there are no literals for bytes (`b"a"`) or unsigned numbers (`1u`), and names of types, such as `int`, are not values.
- **Map literals:** every key is a text literal, such as `{"a": 1}`. The same key twice, `constructor`, `__proto__` and `prototype` are refused.
- **Levels:** at most 64. The whole expression is at level 0. What is inside `(…)`, `[…]`, `{…}` or the arguments of a function is one level deeper than what is around it, and so are both branches of `a ? b : c`. In a row such as `a.b[c].d(e)`, each `.name`, `[…]` and `.name(…)` is one level deeper than the one before it, and an index or an argument is one level deeper than its own step. There, `.b` is at level 1, `[c]` at 2, `c` at 3, `.d` at 3 and `e` at 4.
- **Operators:** at most 64 in a chain. A chain follows an operator to one of its operands, as long as that is an operator too; the longest way counts. Parentheses do not end a chain, but a call, a field, an index, a list and a map do. `a ? b : c` is one operator with three operands. `1 + 2 + 3` is a chain of 2, `a * b + c * d` too, and `!!a` too.
- **Literals:** a list or a map literal holds at most 1,000 items, and a call at most 32 arguments.
- **Order of keys:** loops over a variable from `toExpressionValue` or over a result of `evaluate` see the keys sorted by Unicode code point, at every depth. The order in a map that is made and looped over inside one expression is undefined.
- **Text:** half of a surrogate pair is an error in the source, in a value and in a result. An expression that splits a character with `substring` and uses the halves without returning them has an undefined result.

[`test/contract.json`](./test/contract.json) holds expressions with their results, for a second implementation to pass. Each case has `source`, `variables` and one of `expected` and `error`.

- `schema`, if present, describes the object of all variables. Convert each variable as `toExpressionValue` does with its schema in `properties`.
- `steps`, if present, are evaluated in order before `source`. Each has a `name` and a `source`, sees the variables and the earlier steps, and its result becomes a variable, as `evaluate` returned it.
- `expected` is the result as JSON. Numbers are compared by value: `2` stands for the whole number and for the decimal.
- `error` is always `true`. The case must fail while compiling, converting or evaluating; which one, and with which reason, is not part of the contract.
- Expressions that are refused only because their types do not fit, such as `1 == 1.0`, are not included.

## Errors

Errors are made from `ExpressionErrors`. They hold neither the source nor the data, in the message, the cause or the stack.

| Reason | When |
| --- | --- |
| `EXPRESSION_INVALID` | The expression is too long, does not compile or breaks a rule, or a variable name is not allowed |
| `EXPRESSION_FAILED` | The evaluation failed, or a value is not JSON or holds half of a surrogate pair |
| `EXPRESSION_NUMBER_UNSAFE` | A whole number is outside the safe range, or a number with the type `integer` is not whole |

`data.rule` of `EXPRESSION_INVALID` is the first broken rule that was found:

| Rule | When |
| --- | --- |
| `length` | Longer than `maxCharacters` |
| `syntax` | Not a complete expression, or half of a surrogate pair |
| `levels`, `operators` | Over 64 levels, or over 64 operators in a chain |
| `items` | A literal holds too many items, or a call too many arguments |
| `function` | A function that is not listed, or in another form |
| `key` | A key of a map literal is repeated, refused or not a text literal |
| `name` | An unknown name, or a variable name that is not allowed |
| `type` | A function or operator does not take these types, or a literal has a type that JSON does not have |
