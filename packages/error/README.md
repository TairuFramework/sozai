# @sozai/error

A code combines a two-letter uppercase namespace with a two-digit category.
The category tells callers how to respond.
The reason in `data.reason` identifies the exact case within the namespace.

## Declare errors

Call `defineErrors` in `error-registry.ts` with a literal namespace and a literal object of reasons.
Give each reason a unique `UPPER_SNAKE` name within the namespace.
Start with a letter and limit the name to 59 characters.

```ts
import { defineErrors } from '@sozai/error'

export const Errors = defineErrors('EX', {
  INDEX_BUSY: 'unavailable',
  VERSION_STALE: { category: 'conflict', public: true },
})
```

`Errors.create('INDEX_BUSY', { cause })` derives the code and defaults the message to the reason.
Subclasses of `CodedError` can pass `Errors.params(reason, options)` directly to `super` to preserve visibility.
Spreading or serialising the parameters drops the non-enumerable symbol, and the constructor ignores a `public` field.
The constructor freezes its shallow copy of `data`.

## Check errors

- Use `hasCategory(error, 'unavailable')` across namespaces.
- Use `Errors.hasCategory(error, 'conflict')` within one namespace.
- Use `Errors.is(error, 'VERSION_STALE')` for one reason within that namespace.
- Pass several categories or reasons as separate arguments to match any of them.

Each check matches the outermost coded error on any branch.
`findCodedErrors` checks the value itself first.
It then visits `extensions`, `originalError`, `cause`, entries in `errors` and entries in `graphQLErrors`, in that order.
It visits each uncoded container once and lists direct references to coded errors on each branch.

Use `Errors.isDirect(error, 'VERSION_STALE')` when only the error itself should match.
Use `getErrorDetails(error)` to read its details or get `undefined` for an uncoded value.
Both accept plain coded objects and skip nested errors.

WARNING -- never branch on message text, raw codes, class identity or the namespace alone.
Messages can change and class identity can differ between package copies.
A namespace identifies the owner and a code covers multiple reasons.

## Share and store errors

Errors stay internal by default.
WARNING -- keep private details in `cause` or separate class fields.
Peers can see the code, message and all data of a public error.

Check `isPublicError(error)` before sending `toErrorObject(error)` to a peer.
The check considers only the error itself.
Serialisation omits the cause and the public marker.
Validate incoming objects with `isErrorObject`.
`fromErrorObject` always reconstructs an internal error.

`formatErrorCode` combines the code and a valid reason in at most 64 characters, as in `EX06:VERSION_STALE`.
It throws `TypeError` for an invalid code.
If the reason fails the registry pattern, it returns the bare code.
`parseErrorCode` returns the code, namespace, category and optional reason, or `undefined` for invalid input.
