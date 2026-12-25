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

### Write a subclass

Pass the parameters to `super` whole, not as a spread or a copy of some fields.
A copy loses the local mark, so `match` and `isLocalError` no longer recognise the error.

If the class must never show its message and data to a peer, pass `{ public: false }` as the second argument.
The error stays local, but it is not public, even if the registry defines the reason as public:

```ts
import { CodedError, type CodedErrorParams, isPublicError } from '@sozai/error'

class RequestError extends CodedError {
  constructor(params: CodedErrorParams) {
    super(params, { public: false })
    this.name = 'RequestError'
  }
}

const error = new RequestError(Errors.params('VERSION_STALE'))
Errors.match(error, 'VERSION_STALE') // error
isPublicError(error) // false
```

The option must reach the constructor of `CodedError` itself. A class between must accept it and pass it on.
The option cannot make an error public. Only the registry can.

### Write a generic subclass

A subclass with its own type parameters needs one more step.
After `error instanceof HTTPRequestError`, TypeScript fills the parameters of a plain generic class with `any`, so `error.reason` is no longer checked.
Export a constructor type with a `prototype` instead, as `CodedError` does:

```ts
// http-request-error-class.ts
import { CodedError, type CodedErrorParams } from '@sozai/error'

export class HTTPRequestErrorClass<Reason extends string = string> extends CodedError<Reason> {
  #status: number | undefined

  constructor(params: CodedErrorParams<Reason>, status?: number) {
    super(params)
    this.name = 'HTTPRequestError'
    this.#status = status
  }

  get status(): number | undefined {
    return this.#status
  }
}
```

```ts
// http-request-error.ts
import type { CodedErrorParams } from '@sozai/error'

import { HTTPRequestErrorClass } from './http-request-error-class.js'

type HTTPRequestErrorConstructor = {
  new <Reason extends string = string>(
    params: CodedErrorParams<Reason>,
    status?: number,
  ): HTTPRequestError<Reason>
  readonly prototype: HTTPRequestError
}

export type HTTPRequestError<Reason extends string = string> = HTTPRequestErrorClass<Reason>
export const HTTPRequestError: HTTPRequestErrorConstructor = HTTPRequestErrorClass
```

Export every type that the constructor names, so that other packages can emit declarations.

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

## Handle errors by type

`RegistryError` is the error type of one or more reasons of a registry.
Use it to name the failures of a function, and `match` to get a typed error from an unknown value:

```ts
import type { RegistryError } from '@sozai/error'

type SyncError = RegistryError<typeof Errors, 'INDEX_BUSY' | 'VERSION_STALE'>

function shouldRetry(error: SyncError): boolean {
  switch (error.reason) {
    case 'INDEX_BUSY':
      return true
    case 'VERSION_STALE':
      return false
  }
}

const error = Errors.match(cause, 'INDEX_BUSY', 'VERSION_STALE')
if (error) shouldRetry(error)
```

- `Errors.match(error, ...reasons)` returns the error itself if it was made in this process from the registry's `create` or `params`, or `undefined`.
- `Errors.matchAny(error, ...reasons)` also returns errors received from elsewhere, such as those from `fromErrorObject`.
- Both need at least one reason. Without one they would never match.
- `isLocalError(error)` tells whether an error was made from registry parameters in this process. It ignores the cause.

`match` and `matchAny` accept only an `Error` that carries the code and reason itself, with the category that the registry defines.
They ignore wrapped errors and plain objects. Rebuild a plain object with `fromErrorObject` first.
Spreading or serialising an error or its parameters drops the local mark, so the result counts as received.
Replacing `code` in a spread also drops the category and the namespace from the type, so the new error is not accepted as a `RegistryError`.
The mark says where an error was made, not whether to trust it.

Do not add a `default` to a `switch` on `reason` or `category` of a typed error.
It counts as covering the rest, so TypeScript no longer reports a case that is added later.
This applies only to typed errors, including those from `match` and `matchAny`.
A raw payload, a value from another device or a parsed document can hold unknown values: add a `default`, or map the value with a parser first.

Name error types with `RegistryError`, not `CodedError<'VERSION_STALE'>`, which accepts that reason from any registry.
Only registry parameters can claim a category or namespace. A `CodedError` built from other parameters can have any.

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
