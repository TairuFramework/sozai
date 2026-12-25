---
"@sozai/scheduler": patch
---

Add named conditions with `createConditions`, three priority lanes, `job` for work that is run on request and repeated after a failure, and `wake` to try waiting jobs again at once. `every` accepts a lane and conditions.
