const DEFAULT_MAX_DEPTH = 128

const PROTO_KEYS = new Set(['__proto__', 'constructor'])

export type ProtoKeysMode = 'allow' | 'strip' | 'reject'

export type ParseOptions = {
  maxDepth?: number
  protoKeys?: ProtoKeysMode
}

type Reviver = (key: string, value: unknown) => unknown

export function resolveMaxDepth(maxDepth: number | undefined): number {
  return Number.isFinite(maxDepth) ? Math.floor(maxDepth as number) : DEFAULT_MAX_DEPTH
}

export function createReviver(protoKeys: ProtoKeysMode, reviver?: Reviver): Reviver | undefined {
  if (protoKeys === 'allow') {
    return reviver && ((key, value) => reviver(key, value))
  }
  return (key, value) => {
    if (PROTO_KEYS.has(key)) {
      if (protoKeys === 'reject') {
        throw new TypeError(`Forbidden key: ${key}`)
      }

      return undefined
    }
    return reviver ? reviver(key, value) : value
  }
}

export function checkDepth(json: string, maxDepth: number): void {
  let depth = 0
  let inString = false
  let isEscaped = false
  for (let i = 0; i < json.length; i++) {
    const char = json[i]
    if (isEscaped) {
      isEscaped = false
      continue
    }
    if (inString) {
      if (char === '\\') isEscaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
    } else if (char === '{' || char === '[') {
      depth++
      if (depth > maxDepth) {
        throw new Error(`JSON exceeds maximum nesting depth of ${maxDepth}`)
      }
    } else if (char === '}' || char === ']') {
      depth--
    }
  }
}
