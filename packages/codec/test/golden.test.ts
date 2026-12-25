import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkGolden, type GoldenCase } from '@sozai/golden-testing'
import { expect, test, vi } from 'vitest'

import { fromB32, fromB64, fromB64U, toB32, toB64, toB64U } from '../src/index.js'

const dir = dirname(fileURLToPath(import.meta.url))

function codecCases(): Array<GoldenCase> {
  const cases: Array<GoldenCase> = []
  for (const length of [0, 1, 31, 32, 33]) {
    const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 251) % 256)
    const hex = Buffer.from(bytes).toString('hex')
    const b64 = toB64(bytes)
    const b64u = toB64U(bytes)
    const b32 = toB32(bytes)
    cases.push({
      name: `bytes-${length}`,
      input: { hex },
      expected: {
        b64,
        b64u,
        b32,
        fromB64: Buffer.from(fromB64(b64)).toString('hex'),
        fromB64U: Buffer.from(fromB64U(b64u)).toString('hex'),
        fromB32: Buffer.from(fromB32(b32)).toString('hex'),
      },
    })
  }
  return cases
}

test('golden: codecs', () => checkGolden(join(dir, 'golden/codecs.json'), codecCases()))
test('golden: does not write without UPDATE_GOLDEN', () => {
  if (process.env.UPDATE_GOLDEN === '1') return
  for (const [name, cases] of [['codecs', codecCases()]] as const) {
    const file = join(dir, `golden/${name}.json`)
    const before = statSync(file).mtimeMs
    checkGolden(file, cases)
    expect(statSync(file).mtimeMs).toBe(before)
  }
})

test('golden helper compares by name and rejects changed, missing and duplicate cases without writing', () => {
  const temporary = mkdtempSync(join(dir, '.golden-helper-'))
  const file = join(temporary, 'nested/cases.json')
  const cases: Array<GoldenCase> = [
    { name: 'first', input: { value: 1 }, expected: '1' },
    { name: 'second', input: { value: 2 }, expected: '2' },
  ]
  try {
    vi.stubEnv('UPDATE_GOLDEN', '0')
    expect(() => checkGolden(file, cases)).toThrow(/ENOENT/)
    vi.stubEnv('UPDATE_GOLDEN', '1')
    checkGolden(file, cases)
    const saved = readFileSync(file, 'utf8')
    expect(saved).toBe(`${JSON.stringify({ version: 1, cases }, null, 2)}\n`)
    vi.stubEnv('UPDATE_GOLDEN', '0')
    const before = statSync(file).mtimeMs
    checkGolden(file, [...cases].reverse())
    expect(() =>
      checkGolden(file, [
        { name: 'first', input: { value: 1 }, expected: 'changed' },
        cases[1] as GoldenCase,
      ]),
    ).toThrow()
    expect(() => checkGolden(file, cases.slice(0, 1))).toThrow()
    expect(() =>
      checkGolden(file, [...cases, { name: 'extra', input: null, expected: null }]),
    ).toThrow()
    expect(() => checkGolden(file, [cases[0] as GoldenCase, cases[0] as GoldenCase])).toThrow()
    expect(readFileSync(file, 'utf8')).toBe(saved)
    expect(statSync(file).mtimeMs).toBe(before)
  } finally {
    vi.unstubAllEnvs()
    rmSync(temporary, { recursive: true, force: true })
  }
})

test('golden helper refuses a file without cases', () => {
  const temporary = mkdtempSync(join(dir, '.golden-helper-'))
  const file = join(temporary, 'cases.json')
  try {
    vi.stubEnv('UPDATE_GOLDEN', '0')
    writeFileSync(file, JSON.stringify({ version: 1 }))
    expect(() => checkGolden(file, [])).toThrow('Not a golden file')
  } finally {
    vi.unstubAllEnvs()
    rmSync(temporary, { recursive: true, force: true })
  }
})
