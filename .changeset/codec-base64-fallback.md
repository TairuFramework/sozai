---
"@sozai/codec": patch
---

Speed up the base64 fallback used on runtimes without native `Uint8Array` base64 methods, such as React Native's Hermes: decode with an index loop over the `atob` output and encode in chunks with `String.fromCharCode`, instead of per-byte iterators and callbacks. Output and accepted inputs are unchanged.
