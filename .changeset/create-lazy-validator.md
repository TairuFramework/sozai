---
"@sozai/schema": patch
---

Add `createLazyValidator`, a validator that compiles its schema on the first call. It takes the same options as `createValidator`.

Validators take an `allErrors` option. It is `true` by default, except in `createLazyValidator`, which stops at the first broken rule. A compound rule such as `anyOf` can still give several issues.

Under draft 2020-12, `createLazyValidator` gives the value type `unknown`. The other validators keep their inference.
