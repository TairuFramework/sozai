import { expect, test } from 'vitest'

import type { FlowDefinition, FlowNode, FlowRun, ResumeParams } from '../src/index.js'
import { createFlowGraph, createMapResolver, FlowResumeError } from '../src/index.js'

const schema = { type: 'object', required: ['text'], properties: { text: { type: 'string' } } }
const review: FlowDefinition = {
  id: 'review',
  name: 'Review',
  version: 1,
  start: 'building',
  nodes: {
    building: { kind: 'wait', on: { reported: { to: 'review' } } },
    review: {
      kind: 'wait',
      data: { value: { round: 'open' } },
      on: { approved: { to: 'done' }, changes: { to: 'building', schema } },
      timeout: { afterMs: 60_000, to: 'building' },
    },
    done: { kind: 'end' },
  },
}
async function drain(run: FlowRun) {
  for await (const _state of run) {
  }
  return run.getState()
}
function setup() {
  let clock = 1000
  const graph = createFlowGraph({ now: () => clock, resolver: createMapResolver([review]) })
  return {
    graph,
    advance: () => {
      clock += 60_000
    },
  }
}
async function openReview(graph = setup().graph) {
  const first = await graph.run({ definition: review })
  expect(first.status).toBe('suspended')
  expect(first.pending?.events).toEqual({ reported: {} })
  return drain(
    graph.resume({ runState: first.runState, event: { type: 'event', name: 'reported' } }),
  )
}
test('checks review locally and across flows', async () => {
  const { graph } = setup()
  expect(graph.check(review).issues).toBeUndefined()
  expect((await graph.checkFlows(review)).issues).toBeUndefined()
})
test('waits across distinct rounds then ends on approval', async () => {
  const { graph } = setup()
  const open = await openReview(graph)
  expect(open.status).toBe('suspended')
  expect(open.pending).toMatchObject({
    node: 'review',
    events: { approved: {}, changes: { schema } },
    data: { round: 'open' },
    deadline: '1970-01-01T00:01:01.000Z',
  })
  const changed = await drain(
    graph.resume({
      runState: open,
      event: { type: 'event', name: 'changes', value: { text: 'rename it' } },
    }),
  )
  expect(changed.pending?.node).toBe('building')
  expect(changed.frames[0]?.results.review).toEqual({
    event: 'changes',
    value: { text: 'rename it' },
  })
  const reopened = await drain(
    graph.resume({ runState: changed, event: { type: 'event', name: 'reported' } }),
  )
  expect(reopened.invocation).not.toBe(open.invocation)
  const ended = await drain(
    graph.resume({ runState: reopened, event: { type: 'event', name: 'approved' } }),
  )
  expect(ended.status).toBe('ended')
  expect(ended.frames[0]?.results.review).toEqual({ event: 'approved' })
})
test('timeout replaces an earlier result', async () => {
  const { graph, advance } = setup()
  const open = await openReview(graph)
  const changed = await drain(
    graph.resume({
      runState: open,
      event: { type: 'event', name: 'changes', value: { text: 'rename it' } },
    }),
  )
  const reopened = await drain(
    graph.resume({ runState: changed, event: { type: 'event', name: 'reported' } }),
  )
  advance()
  const timed = await drain(graph.resume({ runState: reopened, event: { type: 'timeout' } }))
  expect(timed.pending?.node).toBe('building')
  expect(timed.frames[0]?.results.review).toEqual({ timeout: true })
})
const refused: Array<ResumeParams['event']> = [
  { type: 'event', name: 'unknown' },
  { type: 'event', name: 'changes' },
  { type: 'event', name: 'changes', value: {} },
  { type: 'value', value: 'answer' },
  { type: 'decline' },
  { type: 'timeout' },
]
test.each(refused)('refuses %j synchronously without mutation', async (event) => {
  const { graph } = setup()
  const open = await openReview(graph)
  const before = structuredClone(open)
  expect(() => graph.resume({ runState: open, event })).toThrow(FlowResumeError)
  expect(open).toEqual(before)
  if (event.type === 'event' && event.name === 'unknown') {
    try {
      graph.resume({ runState: open, event })
    } catch (error) {
      if (error instanceof FlowResumeError) expect(error.issues[0]?.path).toEqual(['event', 'name'])
    }
  }
})
test('refuses named events on input', async () => {
  const definition: FlowDefinition = {
    ...review,
    start: 'ask',
    nodes: { ask: { kind: 'input', next: 'done' }, done: { kind: 'end' } },
  }
  const graph = createFlowGraph({ resolver: createMapResolver([definition]) })
  const first = await graph.run({ definition })
  const before = structuredClone(first.runState)
  expect(() =>
    graph.resume({ runState: first.runState, event: { type: 'event', name: 'reported' } }),
  ).toThrow(FlowResumeError)
  expect(first.runState).toEqual(before)
})
test('resumes persisted waits in a fresh graph and accepts schema-free JSON values', async () => {
  const first = await setup().graph.run({ definition: review })
  const open = await drain(
    setup().graph.resume({
      runState: JSON.parse(JSON.stringify(first.runState)),
      event: { type: 'event', name: 'reported', value: null },
    }),
  )
  expect(open.pending?.node).toBe('review')
  expect(open.frames[0]?.results.building).toEqual({ event: 'reported', value: null })
})
test('checker preserves unrelated cycle and target checks', () => {
  const { graph } = setup()
  expect(
    graph.check({
      ...review,
      nodes: {
        ...review.nodes,
        a: { kind: 'set', assign: [{ path: ['state', 'x'], value: { value: 1 } }], next: 'b' },
        b: { kind: 'set', assign: [{ path: ['state', 'x'], value: { value: 2 } }], next: 'a' },
      },
    }).issues,
  ).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'unbounded_cycle' })]))
  const badInput = graph.check({
    ...review,
    nodes: { ...review.nodes, building: { kind: 'input', next: 'missing' } },
  })
  const issue = badInput.issues?.find((item) => item.path.includes('next'))
  expect(issue).toBeDefined()
  expect(
    graph.check({
      ...review,
      nodes: { ...review.nodes, building: { kind: 'wait', on: { reported: { to: 'missing' } } } },
    }).issues,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: issue?.code,
        path: ['nodes', 'building', 'on', 'reported', 'to'],
      }),
    ]),
  )
})
const invalidNodes: Array<FlowNode> = [
  { kind: 'wait', on: {} },
  { kind: 'wait', on: { ok: { to: 'done' } }, timeout: { afterMs: 999, to: 'done' } },
  { kind: 'wait', on: { constructor: { to: 'done' } } },
]
test.each(invalidNodes)('checker rejects invalid wait %j', (node) => {
  expect(
    setup().graph.check({ ...review, nodes: { ...review.nodes, review: node } }).issues,
  ).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'schema' })]))
})
test('checker reports event schema compilation errors at their path', () => {
  expect(
    setup().graph.check({
      ...review,
      nodes: {
        ...review.nodes,
        review: { kind: 'wait', on: { changes: { to: 'done', schema: { type: 'invalid' } } } },
      },
    }).issues,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: 'invalid_schema',
        path: ['nodes', 'review', 'on', 'changes', 'schema'],
      }),
    ]),
  )
})
test('resumes within a called flow and continues the caller', async () => {
  const caller: FlowDefinition = {
    id: 'caller',
    name: 'Caller',
    version: 1,
    start: 'call',
    nodes: {
      call: { kind: 'call', flow: 'review', next: 'done' },
      done: { kind: 'end', outcome: 'returned' },
    },
  }
  const graph = createFlowGraph({ resolver: createMapResolver([caller, review]) })
  const first = await graph.run({ definition: caller })
  expect(first.runState.frames).toHaveLength(2)
  const open = await drain(
    graph.resume({ runState: first.runState, event: { type: 'event', name: 'reported' } }),
  )
  expect(open.frames[1]?.node).toBe('review')
  const ended = await drain(
    graph.resume({ runState: open, event: { type: 'event', name: 'approved' } }),
  )
  expect(ended.status).toBe('ended')
  expect(ended.outcome).toBe('returned')
  expect(ended.frames).toHaveLength(1)
})
