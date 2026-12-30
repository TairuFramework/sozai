import { fromUTF, toB64 } from '@sozai/codec'

import type { APIKeyAuthParams, AuthApplier, BasicAuthParams, BearerToken } from './types.js'

export function bearerAuth(token: BearerToken): AuthApplier {
  return async ({ headers }) => {
    const value = typeof token === 'function' ? await token() : token
    headers.set('authorization', `Bearer ${value}`)
  }
}

export function apiKeyAuth(params: APIKeyAuthParams): AuthApplier {
  const { in: location, name, value } = params
  if (name === '') throw new TypeError('API key name must not be empty')
  return ({ url, headers }) => {
    if (location === 'header') {
      headers.set(name, value)
    } else {
      setQueryParameter({ url, name, value })
    }
  }
}

type SetQueryParameterParams = { url: URL; name: string; value: string }

function setQueryParameter({ url, name, value }: SetQueryParameterParams): void {
  const added = new URLSearchParams([[name, value]]).toString()
  const query = url.search.slice(1)
  const parts = query === '' ? [] : query.split('&')
  const index = parts.findIndex((part) => hasName(part, name))
  const kept = parts.filter((part) => !hasName(part, name))
  const position = index === -1 ? kept.length : index
  url.search = `?${kept.toSpliced(position, 0, added).join('&')}`
}

function hasName(part: string, name: string): boolean {
  return new URLSearchParams(`&${part}`).has(name)
}

const controlCharacter = /\p{Cc}/u

export function basicAuth(params: BasicAuthParams): AuthApplier {
  const { username, password } = params
  if (username === '' || username.includes(':') || controlCharacter.test(username)) {
    throw new TypeError(
      'Basic auth username must be non-empty, without colons or control characters',
    )
  }
  if (controlCharacter.test(password)) {
    throw new TypeError('Basic auth password must not contain control characters')
  }
  const value = `Basic ${toB64(fromUTF(`${username}:${password}`))}`
  return ({ headers }) => {
    headers.set('authorization', value)
  }
}

export const noAuth: AuthApplier = () => {}
