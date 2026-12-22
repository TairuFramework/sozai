const CATEGORY_NUMBERS = {
  internal: '01',
  invalid: '02',
  unauthenticated: '03',
  denied: '04',
  notFound: '05',
  conflict: '06',
  limited: '07',
  unavailable: '08',
  outcomeUnknown: '09',
  cancelled: '10',
  unsupported: '11',
}

export type ErrorCategory = keyof typeof CATEGORY_NUMBERS
export type ErrorCodeParts = {
  code: string
  namespace: string
  category: ErrorCategory
  reason: string
}

export const REASON_PATTERN = /^[A-Z][A-Z0-9_]{0,58}$/

const CATEGORIES = new Map(
  Object.entries(CATEGORY_NUMBERS).map(([category, number]) => [number, category as ErrorCategory]),
)

export function codeFor(namespace: string, category: ErrorCategory): string {
  return `${namespace}${CATEGORY_NUMBERS[category]}`
}

export function codeParts(code: unknown, reason: unknown): ErrorCodeParts | undefined {
  if (typeof code !== 'string' || typeof reason !== 'string' || !/^[A-Z]{2}\d{2}$/.test(code)) {
    return
  }

  const category = CATEGORIES.get(code.slice(2))
  if (category) {
    return { code, namespace: code.slice(0, 2), category, reason }
  }
}
