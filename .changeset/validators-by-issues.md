---
"@sozai/schema": patch
"@sozai/flow": patch
---

Recognise validation failures by their `issues` instead of by class in `isType`, `assertType`, `asType` and the flow `stateValidator` checks. A validator from another installed copy of `@sozai/schema` had its failures ignored, so invalid values were accepted. A failure that is not an `Error` is reported as one, with the original result as its `cause`.
