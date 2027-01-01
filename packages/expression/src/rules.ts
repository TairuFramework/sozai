import type { ASTNode } from '@marcbachmann/cel-js'

import { createInvalidError, type ExpressionRule } from './error-registry.js'

export const MAX_LEVELS = 64
const MAX_CHAINED_OPERATORS = 64

const FUNCTIONS: ReadonlySet<string> = new Set([
  'cleanText',
  'double',
  'flatten',
  'greatest',
  'has',
  'int',
  'isTimeZone',
  'isTimestamp',
  'least',
  'localMinutes',
  'range',
  'size',
  'string',
  'truncate',
])

const METHODS: ReadonlySet<string> = new Set([
  'all',
  'contains',
  'endsWith',
  'exists',
  'exists_one',
  'filter',
  'indexOf',
  'join',
  'map',
  'size',
  'startsWith',
  'substring',
  'trim',
])

const REFUSED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

export type CheckRulesParams = {
  ast: ASTNode
  isBuiltInName: (name: string) => boolean
}

type Visit = { node: ASTNode; operators: number }

export function checkRules(params: CheckRulesParams): void {
  const pending: Array<Visit> = [{ node: params.ast, operators: 0 }]
  const visit = (nodes: ReadonlyArray<ASTNode>, operators = 0) => {
    for (const node of nodes) {
      pending.push({ node, operators })
    }
  }

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next
    switch (node.op) {
      case 'value':
        assertRule('type', typeof node.args !== 'object' || node.args === null)
        break
      case 'id':
        assertRule('name', !params.isBuiltInName(node.args))
        break
      case '.':
        visit([node.args[0]])
        break
      case '[]':
      case 'list':
        visit(node.args)
        break
      case 'map':
        checkKeys(node.args.map(([key]) => key))
        visit(node.args.map(([, value]) => value))
        break
      case 'call':
        assertRule('function', FUNCTIONS.has(node.args[0]))
        visit(node.args[1])
        break
      case 'rcall':
        assertRule('function', METHODS.has(node.args[0]))
        visit([node.args[1], ...node.args[2]])
        break
      case '.?':
      case '[?]':
        throw createInvalidError('syntax')
      case '!_':
      case '-_':
        visit([node.args], countOperator(next))
        break
      default:
        visit(node.args, countOperator(next))
    }
  }
}

function countOperator({ operators }: Visit): number {
  assertRule('operators', operators < MAX_CHAINED_OPERATORS)
  return operators + 1
}

function checkKeys(keys: ReadonlyArray<ASTNode>): void {
  const names = new Set<string>()
  for (const { op, args } of keys) {
    assertRule('key', op === 'value' && typeof args === 'string' && !REFUSED_KEYS.has(args))
    names.add(args)
  }
  assertRule('key', names.size === keys.length)
}

function assertRule(rule: ExpressionRule, isKept: boolean): asserts isKept {
  if (!isKept) {
    throw createInvalidError(rule)
  }
}
