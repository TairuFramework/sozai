---
"@sozai/stream": patch
---

The default `onInvalidJSON` handler of `fromJSONLines` logs the length of the dropped line, not its text. A handler given by the caller receives the text.
