import { expect, test } from 'vitest'

import { createScheduler, createTestClock, type Scheduler } from '../src/index.js'
import { type Entry, SchedulerNode } from '../src/node.js'
import { createSilentLogger, setup } from './fixtures.js'

function setupNode() {
  const clock = createTestClock()
  const { monotonicNow, timers } = clock
  const createNode = (name: string) => {
    return new SchedulerNode({ name, logger: createSilentLogger(), monotonicNow, timers })
  }
  return { clock, createNode, root: createNode('root') }
}

function createEntry(name: string): Entry {
  return { name, kind: 'after', state: 'waiting', clear: () => {} }
}

test('pending lists scoped and attached work with its path', () => {
  const clock = createTestClock()
  const root = createScheduler({ ...clock, name: 'root' })
  const own = createScheduler({ ...clock, name: 'own' })
  root.attach(own)
  root.scope('client').after(1, () => {}, { name: 'a' })
  own.after(1, () => {}, { name: 'b' })
  expect(root.pending().map(({ name, scope }) => [name, scope])).toEqual([
    ['a', ['root', 'client']],
    ['b', ['root', 'own']],
  ])
})

test('a path starts at the scheduler that was asked', () => {
  const { scheduler: root } = setup({ name: 'root' })
  const middle = root.scope('middle')
  middle.scope('leaf').after(1, () => {})
  expect(root.pending()[0]?.scope).toEqual(['root', 'middle', 'leaf'])
  expect(middle.pending()[0]?.scope).toEqual(['middle', 'leaf'])
})

test('refuses a second parent and a circle', () => {
  const [a, b, c] = [createScheduler(), createScheduler(), createScheduler()]
  a.attach(b)
  expect(() => c.attach(b)).toThrow('Scheduler is already attached')
  expect(() => b.attach(a)).toThrow('Scheduler cannot be attached to itself or its own child')
  expect(() => a.attach(a)).toThrow('Scheduler cannot be attached to itself or its own child')
})

test('treats a scope as attached to its parent', () => {
  const [a, b] = [createScheduler(), createScheduler()]
  const leaf = a.scope('middle').scope('leaf')
  expect(() => b.attach(leaf)).toThrow('Scheduler is already attached')
  expect(() => leaf.attach(a)).toThrow('Scheduler cannot be attached to itself or its own child')
})

test('refuses a scheduler that createScheduler did not make', () => {
  const copy: Scheduler = { ...createScheduler() }
  expect(() => createScheduler().attach(copy)).toThrow('Unknown scheduler')
})

test('a detached scheduler survives its former parent', async () => {
  const [parent, child] = [createScheduler(), createScheduler()]
  parent.attach(child)()
  await parent.dispose()
  expect(child.signal.aborted).toBe(false)
})

test('a detach function only ends its own attachment', () => {
  const { clock, scheduler: parent } = setup()
  const child = createScheduler({ ...clock })
  child.after(1, () => {})
  const detach = parent.attach(child)
  detach()
  expect(parent.pending()).toEqual([])
  parent.attach(child)
  detach()
  expect(parent.pending()).toHaveLength(1)
})

test('attaching to a disposed parent disposes the child', async () => {
  const [parent, child] = [createScheduler(), createScheduler()]
  await parent.dispose()
  parent.attach(child)
  expect(child.signal.aborted).toBe(true)
  expect(child.signal.reason).toBe(parent.signal.reason)
})

test('a disposed scope leaves its parent', async () => {
  const { root } = setupNode()
  for (let i = 0; i < 100; i++) {
    const scope = root.createScope(`s${i}`)
    expect(root.children.size).toBe(1)
    await scope.dispose()
  }
  expect(root.children.size).toBe(0)
})

test('a child disposed on its own leaves only when its last callback has settled', async () => {
  const { clock, root } = setupNode()
  const child = root.createScope('child', { disposeTimeoutMs: 10 })
  const [first, last] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  void child.run({ entry: createEntry('first'), fn: () => first.promise })
  void child.createScope('leaf').run({ entry: createEntry('last'), fn: () => last.promise })
  const disposed = child.dispose()
  first.resolve()
  await clock.advance(10)
  await disposed
  expect(root.children.size).toBe(1)
  expect(root.pending()).toMatchObject([
    { name: 'last', scope: ['root', 'child', 'leaf'], state: 'running' },
  ])
  last.resolve()
  await clock.advance(0)
  expect(root.children.size).toBe(0)
  expect(root.pending()).toEqual([])
})

test('attaching a disposed scheduler keeps it only while a callback runs', async () => {
  const { clock, createNode, root } = setupNode()
  const idle = createNode('idle')
  void idle.dispose()
  root.attach(idle)
  expect(root.children.size).toBe(0)

  const busy = createNode('busy')
  const gate = Promise.withResolvers<void>()
  void busy.run({ entry: createEntry('a'), fn: () => gate.promise })
  void busy.dispose()
  root.attach(busy)
  expect(root.pending()).toMatchObject([{ name: 'a', scope: ['root', 'busy'] }])
  gate.resolve()
  await clock.advance(0)
  expect(root.children.size).toBe(0)
})
