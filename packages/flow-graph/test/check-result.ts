import { expect } from 'vitest'

import type { FlowCheckResult, FlowIssue } from '../src/index.js'

export function reportedIssues(result: FlowCheckResult): ReadonlyArray<FlowIssue> {
  return result.issues ?? result.warnings
}

export function failedIssues(result: FlowCheckResult): ReadonlyArray<FlowIssue> {
  expect(result.issues).toBeDefined()

  return result.issues ?? []
}

export function passedWarnings(result: FlowCheckResult): Array<FlowIssue> {
  expect(result.issues).toBeUndefined()

  return result.issues ? [] : result.warnings
}
