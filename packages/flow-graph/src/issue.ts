import type { FlowCheckResult, FlowDefinition, FlowIssue, IssueParams } from './types.js'

export const issue = (params: IssueParams): FlowIssue => ({
  severity: params.severity ?? 'error',
  path: params.path,
  code: params.code,
  message: params.message,
  hint: params.hint,
})

export function checkResult(
  definition: unknown,
  issues: ReadonlyArray<FlowIssue>,
): FlowCheckResult {
  if (issues.some((item) => item.severity === 'error')) {
    return { issues: [...issues] }
  }

  return { value: definition as FlowDefinition, warnings: [...issues] }
}
