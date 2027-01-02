# @sozai/schema

## 0.1.13

### Patch Changes

- Preserve empty property names in validation issue paths.

## 0.1.12

### Patch Changes

- Let a validator factory compile patterns with `createRegExp`.

## 0.1.11

### Patch Changes

- A union type such as `{ type: ['string', 'integer'] }` compiles without a strict mode message, or an error under `strict: true`.

- Add `createLazyValidator`, a validator that compiles its schema on the first call. It takes the same options as `createValidator`.

  Validators take an `allErrors` option. It is `true` by default, except in `createLazyValidator`, which stops at the first broken rule. A compound rule such as `anyOf` can still give several issues.

  Under draft 2020-12, `createLazyValidator` gives the value type `unknown`. The other validators keep their inference.

- Validators are synchronous: compiling an async schema throws. The message is `Async schemas are not supported`, unless the schema is refused for another reason first.

  Issues carry their schema path for `@sozai/json`.

## 0.1.10

### Patch Changes

- Recognise validation failures by their `issues` instead of by class in `isType`, `assertType`, `asType` and the flow `stateValidator` checks. A validator from another installed copy of `@sozai/schema` had its failures ignored, so invalid values were accepted. A failure that is not an `Error` is reported as one, with the original result as its `cause`.

## 0.1.9

### Patch Changes

- `createValidator` no longer keeps every compiled schema in memory for the life of the process. The shared Ajv instance is replaced after 256 compilations.

## 0.1.8

### Patch Changes

- Use `@sozai/cache` for bounded LRU caching.

## 0.1.7

### Patch Changes

- Updated dependencies:
  - @sozai/json@0.4.0

## 0.1.6

### Patch Changes

- Updated dependencies:
  - @sozai/json@0.3.0

## 0.1.4

### Patch Changes

- Add createValidatorCache, a bounded LRU of validators over recycled isolated factories. A failed compile or a nested $id no longer blocks a later schema with the same $id (createValidator and createValidatorFactory). A root $id equal to a meta-schema id now throws "Schema $id <id> is reserved" instead of AJV "already exists". Boolean schemas no longer throw "Invalid value used as weak map key". ValidatorCache.disposed reports whether dispose() has been called.

## 0.1.3

### Patch Changes

- Add createValidatorFactory: an isolated, disposable AJV instance for schemas that arrive at runtime, with a compile count and an optional logger (false silences AJV warnings).

## 0.1.1

### Patch Changes

- 29345c8: Fix Ajv instance bugs found in the 2026-07-02 audit:
  - Guard `removeSchema` against an undefined `$id`, which previously wiped every schema, ref, and compile-cache entry on the shared per-`(draft, strict)` Ajv instance.
  - Memoize compiled validators per schema object and options (skips redundant Ajv codegen; also fixes a latent nested-`$id` recompile error).
  - Decode JSON Pointer escapes (`~0`/`~1`) in validation error `path` arrays.
  - Resolve `$ref` traversal via an `Object.hasOwn` own-property guard (rejects prototype-pollution segments while allowing legitimate keys like `toString`), with `~0`/`~1` and percent decoding of `$ref` segments.
