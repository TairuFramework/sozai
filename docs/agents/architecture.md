# Architecture

sozai (素材, "raw material") is the core utility layer of the stack: stable, low-altitude
packages with no upward dependencies.

## Packages

async, bytes, cache, codec, error, event, execution, expression, flow, flow-graph, generator, hlc, http-client, http-server, http-util, json, lock, log, otel, patch,
result, runtime, scheduler, schema, state, stream - the stable group. Every package versions independently, via pnpm's native
versioning (`pnpm change` / `pnpm version -r`); `versioning.fixed` in `pnpm-workspace.yaml` is
unset, so there is no lock between them and versions legitimately diverge. `runtime-expo` is bound
to the Expo SDK but is not otherwise a special case.

`bytes` provides dependency-free byte equality, concatenation and unsigned LEB128 varints.
`cache` provides a dependency-free bounded LRU cache with an optional weight budget.
`codec` provides dependency-free base64, base64url, base32 and UTF-8 encodings.
`error` defines shared error categories, typed registries, lookup and serialisation without dependencies.
`expression` evaluates CEL expressions over JSON values and wraps `@marcbachmann/cel-js`; it depends on `error`, `json`
and `schema`, and does not limit running time.
`json` provides canonical JSON and hardened parsing, including `canonicalStringify`,
`b64uFromJSON` and `b64uToJSON`, and `readJSON` and `checkInput`, which check outside data. It depends
downward on `codec` for base64url and UTF-8, on `error` for its typed failure and on `result`.

`http-client` provides environment-agnostic, policy-checked outbound HTTP for Node, Electron and React Native/Hermes.
`http-util` holds its shared helpers for other consumers: IP address parsing and classification, loopback hostnames and `Retry-After`.

Two packages are Node-only rather than environment-agnostic. `lock` is filesystem-based
(`node:fs`); it exists because kokuin's keystores need a cross-process mutex and may only depend
downward. `http-server` wraps Hono on `@hono/node-server` so that HTTP services in the stack share
one lifecycle (dependency-ordered setup, health checks, graceful shutdown) and one plugin contract.

`flow-graph` executes node kinds directly and uses `async` for attempt timeouts and retries.
It does not depend on `flow`, which provides a separate code-defined workflow runner.
`state` holds one typed state with compiler-checked transitions, and reports changes through `event`.
`scheduler` owns the timers of a module so that disposing it stops them all; it depends on `async`, `event`
and `log`, and `runtime` depends on it.

## Position in the stack

Bottom of the dependency graph - everything else depends downward on sozai; sozai depends on
nothing in the stack. See the stack overview: https://github.com/TairuFramework/kigu/blob/main/docs/stack.md

## Rust crates

The Rust workspace mirrors the ported TypeScript packages one to one.
All crates inherit edition 2024, the MIT licence and disabled publishing from the workspace.
Each forbids unsafe code.

| TypeScript package | Rust crate | Public paths | Production dependencies |
| --- | --- | --- | --- |
| `@sozai/json` | `sozai-json` | `json`, `canonical`, `compare_utf16` | `ryu-js`, `serde_json` |
| `@sozai/codec` | `sozai-codec` | `base64`, `base64url`, `base32` | None |
| `@sozai/bytes` | `sozai-bytes` | Byte functions at root and `bytes`, plus `varint` | None |
| `@sozai/hlc` | `sozai-hlc` | Clock types and functions at root | None |
| `@sozai/patch` | `sozai-patch` | Patch types and functions at root | `sozai-json`, `serde_json` |

Patch uses JSON's number conversion and documents its depth-checking precondition.
HLC keeps a private UTF-16 comparator to preserve its dependency-free boundary.
Each crate's golden tests consume only its corresponding package's vectors.
Workspace-wide CI checks formatting, tests and Clippy.
