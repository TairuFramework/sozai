---
"@sozai/schema": patch
---

Add `createLazyValidator`, a validator that compiles its schema on the first call. It takes the same options as `createValidator`.

Validators take an `allErrors` option. It is `true` by default, except in `createLazyValidator`, which stops at the first broken rule. A compound rule such as `anyOf` can still give several issues.

The value type of a draft 2020-12 schema is `unknown`, unless given as a type argument.
