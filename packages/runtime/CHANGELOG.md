# @sozai/runtime

## 0.1.3

### Patch Changes

- Add named conditions with `createConditions`, three priority lanes, `job` for work that is run on request and repeated after a failure, and `wake` to try waiting jobs again at once. `every` accepts a lane and conditions. The runtime packages are released too, so that the scheduler they create is a version that has jobs.

## 0.1.2

### Patch Changes

- Add a shared scheduler to the runtime.

## 0.1.1

### Patch Changes

- Add injectable wall and monotonic runtime clocks and an optional physical clock for HLC.
