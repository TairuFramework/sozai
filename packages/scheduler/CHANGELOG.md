# @sozai/scheduler

## 0.1.2

### Patch Changes

- Take parameter objects in internal functions, and narrow machine states without casts.

## 0.1.1

### Patch Changes

- Add named conditions with `createConditions`, three priority lanes, `job` for work that is run on request and repeated after a failure, and `wake` to try waiting jobs again at once. `every` accepts a lane and conditions. The runtime packages are released too, so that the scheduler they create is a version that has jobs.

## 0.1.0

### Patch Changes

- Add timers with one owner, scopes and a test clock.
