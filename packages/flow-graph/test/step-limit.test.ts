import { expect, test } from 'vitest'

import type { FlowDefinition, FlowRun, RunState } from '../src/index.js'
import {
  createFlowGraph,
  createMapResolver,
  FlowRetryableError,
  FlowStateError,
} from '../src/index.js'

async function drain(run: FlowRun) {
  const commits: Array<RunState> = []
  for await (const state of run) commits.push(state)
  return { state: run.getState(), commits }
}

const cycle: FlowDefinition = {
  id: 'cycle',
  name: 'Cycle',
  version: 1,
  start: 'wait',
  nodes: {
    wait: { kind: 'wait', on: { go: { to: 'a' }, stop: { to: 'done' } } },
    a: { kind: 'set', assign: [{ path: ['state', 'a'], value: { value: 1 } }], next: 'b' },
    b: { kind: 'set', assign: [{ path: ['state', 'b'], value: { value: 2 } }], next: 'wait' },
    done: { kind: 'end' },
  },
}

test('ten wait rounds each receive a five-step budget while steps remain cumulative', async () => {
  const graph = createFlowGraph({ maxSteps: 5, resolver: createMapResolver([cycle]) })
  let state = (await graph.run({ definition: cycle })).runState
  for (let round = 0; round < 10; round++) {
    const previousSteps = state.steps
    const resumed = await drain(
      graph.resume({ runState: state, event: { type: 'event', name: 'go' } }),
    )
    state = resumed.state
    expect(state.error).toBeUndefined()
    expect(state.status).toBe('suspended')
    expect(resumed.commits[0]).toHaveProperty('resumedAtStep', previousSteps)
    expect(state.steps).toBe(previousSteps + 3)
  }
  expect(state.steps).toBeGreaterThan(5)
})

test('recovering after every commit preserves the wake-up budget and failure commit', async () => {
  const definition: FlowDefinition = {
    id: 'loop',
    name: 'Loop',
    version: 1,
    start: 'wait',
    nodes: {
      wait: { kind: 'wait', on: { go: { to: 'loop' } } },
      loop: {
        kind: 'loop',
        maxIterations: 100,
        while: { path: ['input', 'go'], is: { equalTo: true } },
        body: 'set',
        exit: 'done',
      },
      set: { kind: 'set', assign: [{ path: ['state', 'n'], value: { value: 1 } }], next: 'loop' },
      done: { kind: 'end' },
    },
  }
  const graph = createFlowGraph({ maxSteps: 5, resolver: createMapResolver([definition]) })
  const initial = (await graph.run({ definition, input: { go: true } })).runState
  const uninterrupted = await drain(
    graph.resume({ runState: initial, event: { type: 'event', name: 'go' } }),
  )
  let run = graph.resume({ runState: initial, event: { type: 'event', name: 'go' } })
  const commits: Array<RunState> = []
  for (let guard = 0; guard < 20; guard++) {
    const result = await run.next()
    await run.return()
    expect(result.done).toBe(false)
    const saved: RunState = JSON.parse(JSON.stringify(result.value))
    commits.push(saved)
    if (saved.status !== 'running') break
    run = graph.recover({ runState: saved })
  }
  expect(commits[0]).toHaveProperty('resumedAtStep', initial.steps)
  expect(commits.at(-1)).toMatchObject({
    status: 'error',
    steps: initial.steps + 5,
    error: { code: 'max_steps' },
  })
  expect(commits).toEqual(uninterrupted.commits)
})

test('retry resume preserves an existing wake-up baseline', async () => {
  const definition: FlowDefinition = {
    id: 'retry',
    name: 'Retry',
    version: 1,
    start: 'wait',
    nodes: {
      wait: { kind: 'wait', on: { go: { to: 'work' } } },
      work: {
        kind: 'action',
        name: 'work',
        retry: { maxAttempts: 2, backoff: { initialMs: 100 }, suspendAfterMs: 0 },
        next: 'done',
      },
      done: { kind: 'end' },
    },
  }
  let now = 1000
  let calls = 0
  const graph = createFlowGraph({
    resolver: createMapResolver([definition]),
    now: () => now,
    actions: {
      work: () => {
        if (++calls === 1) throw new FlowRetryableError({ message: 'retry' })
        return 1
      },
    },
  })
  const initial = await graph.run({ definition })
  const retry = await drain(
    graph.resume({ runState: initial.runState, event: { type: 'event', name: 'go' } }),
  )
  expect(retry.state.pending?.reason).toBe('retry')
  expect(retry.state).toHaveProperty('resumedAtStep', initial.runState.steps)
  now += 100
  const resumed = await drain(graph.resume({ runState: retry.state, event: { type: 'retry' } }))
  expect(resumed.state.status).toBe('ended')
  for (const state of resumed.commits)
    expect(state).toHaveProperty('resumedAtStep', initial.runState.steps)
})

test('recover refuses a wake-up baseline greater than total steps', async () => {
  const graph = createFlowGraph({ resolver: createMapResolver([cycle]) })
  const run = graph.start({ definition: cycle })
  const state = { ...run.getState(), resumedAtStep: 3, steps: 2 }
  await run.return()
  const valid = graph.recover({ runState: { ...state, resumedAtStep: 2 } })
  await valid.return()
  expect(() => graph.recover({ runState: state })).toThrow(FlowStateError)
})
