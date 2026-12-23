---
"@sozai/patch": patch
---

Keep document values out of patch errors. Setting or removing a member of a value that is not an object or array now throws a PatchError with the code INVALID_TARGET instead of a TypeError, and a failed test operation reports only its path.
