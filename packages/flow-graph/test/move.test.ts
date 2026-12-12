import type { Schema } from '@sozai/schema'
import { expect, test } from 'vitest'

import type { FlowDefinition, FlowRun, RunState, WaitNode } from '../src/index.js'
import {
  createFlowGraph,
  createMapResolver,
  defineNodeKind,
  FlowDefinitionError,
  FlowResumeError,
  FlowStateError,
  FlowVersionMismatchError,
} from '../src/index.js'

const schema: Schema = {
  type: 'object',
  required: ['text'],
  properties: { text: { type: 'string' } },
}
const wait: WaitNode = {
  kind: 'wait',
  prompt: { value: 'Review?' },
  data: { value: { round: 'open' } },
  on: { approved: { to: 'done' }, changes: { to: 'building', schema } },
  timeout: { afterMs: 60_000, to: 'building' },
}
const review: FlowDefinition = {
  id: 'review',
  name: 'Review',
  version: 1,
  start: 'building',
  nodes: {
    building: { kind: 'wait', on: { reported: { to: 'review' } } },
    review: wait,
    done: { kind: 'end' },
  },
}
const edited: FlowDefinition = {
  ...review,
  version: 2,
  nodes: {
    ...review.nodes,
    review: { ...wait, on: { ...wait.on, approved: { to: 'record' }, rejected: { to: 'done' } } },
    record: {
      kind: 'set',
      assign: [{ path: ['state', 'approved'], value: { value: true } }],
      next: 'done',
    },
    done: { kind: 'end', output: { approved: { ref: ['state', 'approved'] } } },
  },
}
async function drain(run: FlowRun) {
  for await (const _state of run) {
  }
  return run.getState()
}
async function openReview(definition = review) {
  const graph = createFlowGraph({ now: () => 1000, resolver: createMapResolver([definition]) })
  const first = await graph.run({ definition })
  return drain(
    graph.resume({ runState: first.runState, event: { type: 'event', name: 'reported' } }),
  )
}
function moved(runState: RunState, definition = edited) {
  const result = createFlowGraph().move({ runState, definition })
  expect(result.moved).toBe(true)
  if (!result.moved) throw new Error(result.reason)
  return result.runState
}
function refused(runState: RunState, definition: FlowDefinition, reason: string) {
  const before = structuredClone(runState)
  const beforeDefinition = structuredClone(definition)
  expect(createFlowGraph().move({ runState, definition })).toEqual({ moved: false, reason })
  expect(runState).toEqual(before)
  expect(definition).toEqual(beforeDefinition)
}

test('moves the pin and events, preserves progress, resumes and recovers on the edited path', async () => {
  const open = await openReview()
  const before = structuredClone(open)
  const beforeDefinition = structuredClone(edited)
  const state = moved(open)
  expect(state).toEqual({
    ...open,
    revision: open.revision + 1,
    frames: [
      {
        ...open.frames[0],
        flow: expect.objectContaining({ id: 'review', version: 2, digest: expect.any(String) }),
      },
    ],
    pending: { ...open.pending, events: { approved: {}, changes: { schema }, rejected: {} } },
  })
  expect(state.frames[0]?.flow.digest).not.toBe(open.frames[0]?.flow.digest)
  expect(open).toEqual(before)
  expect(edited).toEqual(beforeDefinition)
  const graph = createFlowGraph({ now: () => 1000, resolver: createMapResolver([edited]) })
  const changedPin = createFlowGraph({ now: () => 1000, resolver: { resolve: () => edited } })
  await expect(
    drain(changedPin.resume({ runState: open, event: { type: 'event', name: 'approved' } })),
  ).rejects.toThrow(FlowVersionMismatchError)
  const run = graph.resume({ runState: state, event: { type: 'event', name: 'approved' } })
  const checkpoint = (await run.next()).value
  await run.return()
  expect(checkpoint.status).toBe('running')
  const recovered = await drain(graph.recover({ runState: checkpoint }))
  expect(recovered.status).toBe('ended')
  expect(recovered.output).toEqual({ approved: true })
  const resumed = await drain(
    graph.resume({ runState: state, event: { type: 'event', name: 'approved' } }),
  )
  expect(resumed.output).toEqual({ approved: true })
})

test('moving to the same definition only increments revision', async () => {
  const open = await openReview()
  expect(moved(open, review)).toEqual({ ...open, revision: open.revision + 1 })
})

test('refuses a run that is not suspended', async () => {
  const run = createFlowGraph().start({ definition: review })
  refused(run.getState(), review, 'not_waiting')
  await run.return()
})

test('refuses a suspended input', async () => {
  const definition = {
    ...review,
    start: 'review',
    nodes: { ...review.nodes, review: { kind: 'input', next: 'done' } },
  }
  refused((await createFlowGraph().run({ definition })).runState, review, 'not_waiting')
})

test('refuses a retry-capable custom event suspension replaced with a wait', async () => {
  const custom = defineNodeKind({
    kind: 'custom',
    schema: {
      type: 'object',
      required: ['kind'],
      additionalProperties: false,
      properties: { kind: { const: 'custom' } },
    },
    targets: () => [],
    terminal: true,
    retries: true,
    execute: () => ({ suspend: { events: { go: {} } } }),
    resume: () => ({ end: {} }),
  })
  const definition: FlowDefinition = {
    id: 'custom',
    name: 'Custom',
    version: 1,
    start: 'pause',
    nodes: { pause: { kind: 'custom' } },
  }
  const open = (await createFlowGraph({ kinds: [custom] }).run({ definition })).runState
  expect(open.status).toBe('suspended')
  expect(open.pending?.events).toEqual({ go: {} })
  expect(open.frames[0]?.attempts).toHaveProperty('pause')
  refused(
    open,
    {
      ...definition,
      version: 2,
      nodes: {
        pause: { kind: 'wait', on: { go: { to: 'done' } } },
        done: { kind: 'end' },
      },
    },
    'not_waiting',
  )
})

test('refuses a wait paused in a callee', async () => {
  const caller: FlowDefinition = {
    ...review,
    id: 'caller',
    start: 'call',
    nodes: { call: { kind: 'call', flow: 'review', next: 'done' }, done: { kind: 'end' } },
  }
  const graph = createFlowGraph({ resolver: createMapResolver([caller, review]) })
  const first = await graph.run({ definition: caller })
  const open = await drain(
    graph.resume({ runState: first.runState, event: { type: 'event', name: 'reported' } }),
  )
  const editedCaller: FlowDefinition = {
    ...caller,
    version: 2,
    start: 'call',
    nodes: {
      call: { kind: 'wait', on: { go: { to: 'done' } } },
      done: { kind: 'end' },
    },
  }
  refused(open, editedCaller, 'nested')
})

const loop = {
  kind: 'loop',
  maxIterations: 3,
  while: { path: ['input', 'go'], is: { equalTo: true } },
  body: 'review',
  exit: 'done',
}
test('refuses a local loop recorded in the run even if removed from the edit', async () => {
  const definition = { ...review, start: 'loop', nodes: { ...review.nodes, loop } }
  const open = (await createFlowGraph().run({ definition, input: { go: true } })).runState
  expect(open.frames).toHaveLength(1)
  expect(open.frames[0]?.loops).toEqual({ loop: 1 })
  refused(open, review, 'in_loop')
})

test('refuses an edited local loop body that reaches the wait indirectly', async () => {
  const definition = { ...review, nodes: { ...review.nodes, loop: { ...loop, body: 'building' } } }
  refused(await openReview(), definition, 'in_loop')
})

test('allows the wait after a loop exits and traversal stops at that loop', async () => {
  const definition = {
    ...review,
    start: 'loop',
    nodes: {
      ...review.nodes,
      loop: { ...loop, body: 'body', exit: 'review' },
      body: { kind: 'set', assign: [{ path: ['state', 'n'], value: { value: 1 } }], next: 'loop' },
    },
  }
  const open = (await createFlowGraph().run({ definition })).runState
  expect(open.frames[0]?.loops).toEqual({})
  expect(moved(open, definition)).toEqual({ ...open, revision: open.revision + 1 })
})

test('refuses another flow ID', async () => {
  refused(await openReview(), { ...review, id: 'another' }, 'different_flow')
})

test.each([undefined, { kind: 'input', next: 'done' }])(
  'refuses a missing or replaced wait: %j',
  async (replacement) => {
    const definition = {
      ...review,
      nodes: {
        building: { kind: 'wait', on: { reported: { to: 'done' } } },
        done: { kind: 'end' },
        ...(replacement ? { review: replacement } : {}),
      },
    }
    refused(await openReview(), definition, 'step_missing')
  },
)

test('refuses input that does not satisfy the edited schema', async () => {
  refused(await openReview(), { ...review, input: { type: 'string' } }, 'invalid_input')
})

test('removes an obsolete deadline and refuses timeout without mutation', async () => {
  const { timeout: _timeout, ...withoutTimeout } = wait
  const definition = { ...review, nodes: { ...review.nodes, review: withoutTimeout } }
  const state = moved(await openReview(), definition)
  expect(state.pending).not.toHaveProperty('deadline')
  const before = structuredClone(state)
  const graph = createFlowGraph({ now: () => 100_000, resolver: createMapResolver([definition]) })
  expect(() => graph.resume({ runState: state, event: { type: 'timeout' } })).toThrow(
    FlowResumeError,
  )
  expect(state).toEqual(before)
  expect(
    (await drain(graph.resume({ runState: state, event: { type: 'event', name: 'approved' } })))
      .status,
  ).toBe('ended')
})

test('adding a timeout never adds a deadline', async () => {
  const { timeout: _timeout, ...withoutTimeout } = wait
  const definition = { ...review, nodes: { ...review.nodes, review: withoutTimeout } }
  expect(moved(await openReview(definition), review).pending).not.toHaveProperty('deadline')
})

test('throws for an invalid edited definition without mutation', async () => {
  const open = await openReview()
  const before = structuredClone(open)
  expect(() =>
    createFlowGraph().move({
      runState: open,
      definition: {
        ...review,
        nodes: { ...review.nodes, review: { ...wait, on: { approved: { to: 'missing' } } } },
      },
    }),
  ).toThrow(FlowDefinitionError)
  expect(open).toEqual(before)
})

test('throws for an invalid run state without mutation', async () => {
  const open = { ...(await openReview()), revision: -1 }
  const before = structuredClone(open)
  expect(() => createFlowGraph().move({ runState: open, definition: review })).toThrow(
    FlowStateError,
  )
  expect(open).toEqual(before)
})
