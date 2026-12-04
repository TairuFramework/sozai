import type { PatchOperation } from './schemas.js'

function escapeKey(key: string): string {
  return key.replace(/~/g, '~0').replace(/\//g, '~1')
}

function sameValueZero(a: unknown, b: unknown): boolean {
  return a === b || Object.is(a, b)
}

export function createPatches(
  to: Record<string, unknown>,
  from: Record<string, unknown> = {},
): Array<PatchOperation> {
  const patches: Array<PatchOperation> = []

  function compareObjects(
    toObj: Record<string, unknown>,
    fromObj: Record<string, unknown>,
    path: string,
  ): void {
    const fromKeys = Object.keys(fromObj)
    const toKeys = Object.keys(toObj)
    const additionalKeys = toKeys.filter((key) => !fromKeys.includes(key))

    for (const key of fromKeys) {
      const toValue = toObj[key]
      const fromValue = fromObj[key]

      if (!(key in toObj) || toObj[key] === undefined) {
        patches.push({ op: 'remove', path: `${path}/${escapeKey(key)}` })
        continue
      }

      const currentPath = `${path}/${escapeKey(key)}`

      if (!sameValueZero(toValue, fromValue)) {
        if (toValue === null) {
          patches.push({ op: 'replace', path: currentPath, value: null })
        } else if (fromValue === null) {
          patches.push({ op: 'replace', path: currentPath, value: toValue })
        } else if (Array.isArray(toValue) !== Array.isArray(fromValue)) {
          patches.push({ op: 'replace', path: currentPath, value: toValue })
        } else if (Array.isArray(toValue) && Array.isArray(fromValue)) {
          compareArrays(toValue, fromValue, currentPath)
        } else if (
          typeof toValue === 'object' &&
          toValue !== null &&
          typeof fromValue === 'object' &&
          fromValue !== null
        ) {
          compareObjects(
            toValue as Record<string, unknown>,
            fromValue as Record<string, unknown>,
            currentPath,
          )
        } else {
          patches.push({ op: 'replace', path: currentPath, value: toValue })
        }
      }
    }

    for (const key of additionalKeys) {
      const toValue = toObj[key]
      if (toValue === undefined) {
        continue
      }
      const currentPath = `${path}/${escapeKey(key)}`
      patches.push({ op: 'add', path: currentPath, value: toValue })
    }
  }

  function compareArrays(toArr: Array<unknown>, fromArr: Array<unknown>, path: string): void {
    const minLength = Math.min(toArr.length, fromArr.length)

    for (let i = 0; i < minLength; i++) {
      const currentPath = `${path}/${i}`
      const toValue = toArr[i]
      const fromValue = fromArr[i]

      if (!sameValueZero(toValue, fromValue)) {
        if (toValue === null) {
          patches.push({ op: 'replace', path: currentPath, value: null })
        } else if (fromValue === null) {
          patches.push({ op: 'replace', path: currentPath, value: toValue })
        } else if (Array.isArray(toValue) !== Array.isArray(fromValue)) {
          patches.push({ op: 'replace', path: currentPath, value: toValue })
        } else if (Array.isArray(toValue) && Array.isArray(fromValue)) {
          compareArrays(toValue, fromValue, currentPath)
        } else if (
          typeof toValue === 'object' &&
          toValue !== null &&
          typeof fromValue === 'object' &&
          fromValue !== null
        ) {
          compareObjects(
            toValue as Record<string, unknown>,
            fromValue as Record<string, unknown>,
            currentPath,
          )
        } else {
          patches.push({ op: 'replace', path: currentPath, value: toValue })
        }
      }
    }

    for (let i = fromArr.length; i < toArr.length; i++) {
      const currentPath = `${path}/${i}`
      patches.push({ op: 'add', path: currentPath, value: toArr[i] })
    }

    for (let i = toArr.length; i < fromArr.length; i++) {
      const currentPath = `${path}/${toArr.length}`
      patches.push({ op: 'remove', path: currentPath })
    }
  }

  compareObjects(to, from, '')

  return patches
}
