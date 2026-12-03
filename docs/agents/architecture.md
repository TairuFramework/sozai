# Architecture

sozai (素材, "raw material") is the core utility layer of the stack: stable, low-altitude
packages with no upward dependencies.

## Packages

async, bytes, codec, event, execution, flow, flow-graph, generator, hlc, http-client, http-server, http-util, json, lock, log, otel, patch,
result, runtime, schema, stream -- the stable group. Every package versions independently, via pnpm's native
versioning (`pnpm change` / `pnpm version -r`); `versioning.fixed` in `pnpm-workspace.yaml` is
unset, so there is no lock between them and versions legitimately diverge. `runtime-expo` is bound
to the Expo SDK but is not otherwise a special case.

`bytes` provides dependency-free byte equality, concatenation and unsigned LEB128 varints.
`codec` provides dependency-free base64, base64url, base32 and UTF-8 encodings.
`json` provides canonical JSON and hardened parsing, including `canonicalStringify`,
`b64uFromJSON` and `b64uToJSON`; it depends downward on `codec` for base64url and UTF-8.

`http-client` provides environment-agnostic, policy-checked outbound HTTP for Node, Electron and React Native/Hermes.
`http-util` holds its dependency-free helpers for other consumers: IP address parsing and classification, loopback hostnames and `Retry-After`.

Two packages are Node-only rather than environment-agnostic. `lock` is filesystem-based
(`node:fs`); it exists because kokuin's keystores need a cross-process mutex and may only depend
downward. `http-server` wraps Hono on `@hono/node-server` so that HTTP services in the stack share
one lifecycle (dependency-ordered setup, health checks, graceful shutdown) and one plugin contract.

`flow-graph` executes node kinds directly and uses `async` for attempt timeouts and retries.
It does not depend on `flow`, which provides a separate code-defined state machine.

## Position in the stack

Bottom of the dependency graph -- everything else depends downward on sozai; sozai depends on
nothing in the stack. See the stack overview: https://github.com/TairuFramework/kigu/blob/main/docs/stack.md
