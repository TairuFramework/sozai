# @sozai/event

## 0.1.8

### Patch Changes

- Stop `readable()` from reporting an error when its signal is aborted while an event is being delivered.

## 0.1.7

### Patch Changes

- `EventEmitter` drops an event name's listener set once its last listener unsubscribes, so emitters used with many short-lived event names no longer grow without bound. Delivery and `listenerCount` are unchanged.

## 0.1.6

### Patch Changes

- `EventEmitter.listenerCount(name)` returns how many listeners an event has, so a producer can skip building a payload nobody will receive. It is also part of the `EventsSink` type.

## 0.1.5

### Patch Changes

- Updated dependencies:
  - @sozai/async@0.4.0
  - @sozai/log@0.4.0

## 0.1.4

### Patch Changes

- Updated dependencies:
  - @sozai/async@0.3.0

## 0.1.3

### Patch Changes

- Updated dependencies [916f48c]
  - @sozai/log@0.3.0

## 0.1.2

### Patch Changes

- 3140d78: Add `EventsSource` and `EventsSink` view types.

  `EventsSource<Events>` is the listen-only surface (`on`, `once`, `readable`); `EventsSink<Events>`
  is the write-only surface (`emit`, `fire`, `writable`). `EventEmitter` implements both, so a
  holder can be narrowed by annotation to expose only one side — e.g. hand `EventsSource` to a
  consumer that may subscribe but must not emit. Purely additive: no runtime or signature change.

## 0.1.1

### Patch Changes

- Fix the abort-listener leaks found in the 2026-07-02 audit. `on`, `once` and `readable` now subscribe through `@sozai/async`'s new `onAbort` primitive, so an already-aborted signal unsubscribes synchronously instead of hanging, and `readable()` removes its abort listener when the stream is cancelled — previously that listener was never removed. Adds a `@sozai/async` dependency; no public API change.
- Updated dependencies
  - @sozai/async@0.2.0
