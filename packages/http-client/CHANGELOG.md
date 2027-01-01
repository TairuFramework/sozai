# @sozai/http-client

## 0.2.1

### Patch Changes

- Keep the caller's encoding of the query when `apiKeyAuth` adds a query key.

## 0.2.0

### Minor Changes

- Use the shared error codes from `@sozai/error`.
  Map HTTP statuses to error categories in `@sozai/http-util`.
  Move the former `HTTPClientError.code` values to `kind` and the former `PatchError.code` values to `reason`.
  Both classes now expose shared error codes.

## 0.1.3

### Patch Changes

- Updated dependencies:
  - @sozai/codec@0.5.0

## 0.1.2

### Patch Changes

- Rebuild the per-host rate limiter on `createTokenBucket` from `@sozai/async`: waiters are served one after another, so an injected `sleep` sees one wait per waiter, and an aborted wait moves later waiters up at once.

## 0.1.1

### Patch Changes

- Export readResponseBytes and ReadResponseBytesParams for bounded raw response reads with positive safe-integer limits and prompt cancellation on refusal.
