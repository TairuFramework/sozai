import { isJSONValue, type JSONValue } from '@sozai/json'

import { digestDefinition } from './digest.js'
import { FlowReferenceError, FlowStateError, FlowVersionMismatchError } from './errors.js'
import type { FlowCheckResult, FlowDefinition, FlowIssue, FlowResolver, Frame } from './types.js'

export type DefinitionCheck = (definition: unknown) => FlowCheckResult

export type PreparedFlow = {
  definition: FlowDefinition
  pin: { id: string; version: number; digest: string }
}

export type PrepareDefinitionParams = { value: unknown; check: DefinitionCheck }

export type PreparePinnedParams = { value: unknown; pin: Frame['flow']; check: DefinitionCheck }

export function createMapResolver(definitions: Array<FlowDefinition>): FlowResolver {
  const byID = new Map<string, Map<number, FlowDefinition>>()

  for (const definition of definitions) {
    let versions = byID.get(definition.id)

    if (!versions) {
      versions = new Map()

      byID.set(definition.id, versions)
    }

    if (versions.has(definition.version)) {
      throw new TypeError(
        `Duplicate flow definition: ${definition.id} version ${definition.version}`,
      )
    }

    versions.set(definition.version, definition)
  }

  return {
    resolve(id, version) {
      const versions = byID.get(id)

      const definition = versions?.get(
        version === undefined ? Math.max(...versions.keys()) : version,
      )

      if (!definition) {
        throw new FlowReferenceError({ id, version })
      }

      return definition
    },
  }
}

export function prepareDefinition(
  params: PrepareDefinitionParams,
): { ok: true; flow: PreparedFlow } | { ok: false; issues: ReadonlyArray<FlowIssue> } {
  const { value, check } = params

  if (!isJSONValue(value)) {
    return { ok: false, issues: check(value).issues ?? [] }
  }

  const definition = structuredClone(value) as unknown as FlowDefinition
  const result = check(definition)

  if (result.issues) {
    return { ok: false, issues: result.issues }
  }

  return { ok: true, flow: { definition, pin: pinOf(definition) } }
}

export function preparePinned(params: PreparePinnedParams): PreparedFlow {
  const { value, pin, check } = params

  if (!isJSONValue(value) || typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new FlowVersionMismatchError()
  }

  const definition = structuredClone(value) as unknown as FlowDefinition
  const snapshot = pinOf(definition)

  if (
    snapshot.id !== pin.id ||
    snapshot.version !== pin.version ||
    snapshot.digest !== pin.digest
  ) {
    throw new FlowVersionMismatchError()
  }

  const result = check(definition)

  if (result.issues) {
    throw new FlowStateError({ issues: result.issues })
  }

  return { definition, pin: snapshot }
}

function pinOf(definition: FlowDefinition): PreparedFlow['pin'] {
  return {
    id: definition.id,
    version: definition.version,
    digest: digestDefinition(definition as unknown as JSONValue),
  }
}
