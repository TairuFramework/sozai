# @sozai/http-util

## 0.1.1

### Patch Changes

- Use the shared error codes from `@sozai/error`.
  Map HTTP statuses to error categories in `@sozai/http-util`.
  Move the former `HTTPClientError.code` values to `kind` and the former `PatchError.code` values to `reason`.
  Both classes now expose shared error codes.
