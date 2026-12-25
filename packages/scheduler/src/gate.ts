import { assertRetryBackoff, type RetryBackoff } from '@sozai/async'

import type {
  ConditionEvents,
  ConditionsSource,
  Lane,
  LaneOptions,
  LaneSettings,
  SchedulerParams,
} from './types.js'

export type LaneConditions = { lane: Lane; requires: Array<string> }

export type GateRequest = { held: LaneConditions; start: () => void }

export type Gate = {
  request(request: GateRequest): void
  withdraw(request: GateRequest): void
  release(request: GateRequest): void
  hold(conditions: LaneConditions): () => void
  watch(held: LaneConditions, onMet: () => void): () => void
  getBackoff(lane: Lane): RetryBackoff
}

type BlockedRun = {
  held: LaneConditions
  key: string
  order: number
  begin: (giveBack: () => void) => void
}

type RunGroup = { names: Array<string>; runs: Set<BlockedRun> }

type LaneQueue = LaneSettings & { running: number; groups: Map<string, RunGroup> }

type Watcher = { held: LaneConditions; met: boolean; due: boolean; onMet: () => void }

type Hold = { conditions: LaneConditions; release: () => void }

const DEFAULT_LANES: Record<Lane, LaneSettings> = {
  urgent: {
    backoff: { initialMs: 250, maxMs: 5_000, jitter: true },
    limit: false,
    requires: [],
  },
  default: {
    backoff: { initialMs: 1_000, maxMs: 60_000, jitter: true },
    limit: false,
    requires: [],
  },
  background: {
    backoff: { initialMs: 5_000, maxMs: 300_000, jitter: true },
    limit: 4,
    requires: [],
  },
}

let requestCount = 0

function callAll(fns: Array<() => void>): void {
  const errors: Array<unknown> = []
  for (const fn of fns) {
    try {
      fn()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 0) {
    throw errors[0]
  }
}

function assertLane(lane: string): void {
  if (!Object.hasOwn(DEFAULT_LANES, lane)) {
    throw new RangeError(`Unknown lane: ${lane}`)
  }
}

export function createLaneConditions(options: LaneOptions): LaneConditions {
  const { lane = 'default', requires = [] } = options
  assertLane(lane)
  return { lane, requires: [...requires] }
}

export function copyBackoff(backoff: RetryBackoff): RetryBackoff {
  assertRetryBackoff(backoff)
  const { jitter } = backoff
  return { ...backoff, jitter: typeof jitter === 'object' ? { ...jitter } : jitter }
}

function createLaneQueue(lane: Lane, settings: Partial<LaneSettings> = {}): LaneQueue {
  const defaults = DEFAULT_LANES[lane]
  const {
    backoff = defaults.backoff,
    limit = defaults.limit,
    requires = defaults.requires,
  } = settings
  if (limit !== false && (!Number.isInteger(limit) || limit < 1)) {
    throw new RangeError('limit must be false or an integer of at least 1')
  }
  return {
    backoff: copyBackoff(backoff),
    limit,
    requires: [...requires],
    running: 0,
    groups: new Map(),
  }
}

function hasPlace({ limit, running }: LaneQueue): boolean {
  return limit === false || running < limit
}

export class RootGate {
  #conditions: ConditionsSource | undefined
  #hasDueWatcher = false
  #lanes: Record<Lane, LaneQueue>
  #scheduled = false
  #unlisten: (() => void) | undefined
  #watchers = new Set<Watcher>()

  constructor({ conditions, lanes = {} }: Pick<SchedulerParams, 'conditions' | 'lanes'> = {}) {
    for (const lane of Object.keys(lanes)) {
      assertLane(lane)
    }
    this.#conditions = conditions
    this.#lanes = {
      urgent: createLaneQueue('urgent', lanes.urgent),
      default: createLaneQueue('default', lanes.default),
      background: createLaneQueue('background', lanes.background),
    }
  }

  getBackoff(lane: Lane): RetryBackoff {
    return this.#lanes[lane].backoff
  }

  hold(conditions: LaneConditions): () => void {
    const source = this.#conditions
    if (source === undefined) {
      return () => {}
    }
    const releases: Array<() => void> = []
    try {
      for (const name of this.#listNames(conditions)) {
        releases.push(source.hold(name))
      }
    } catch (error) {
      try {
        callAll(releases)
      } catch {}
      throw error
    }
    return () => callAll(releases)
  }

  areMet(held: LaneConditions): boolean {
    return this.#areTrue(this.#listNames(held))
  }

  addRun(run: BlockedRun): void {
    this.#enqueue(run)
    if (hasPlace(this.#lanes[run.held.lane]) && this.areMet(run.held)) {
      this.#startRuns()
    } else {
      this.#updateListener()
    }
  }

  addWatcher(watcher: Watcher): void {
    this.#watchers.add(watcher)
    watcher.met = this.areMet(watcher.held)
    this.#updateListener()
  }

  adopt(runs: Array<BlockedRun>, watchers: Array<Watcher>): void {
    const queued = Object.values(this.#lanes).flatMap(({ groups }) =>
      Array.from(groups.values()).flatMap((group) => Array.from(group.runs)),
    )
    for (const { groups } of Object.values(this.#lanes)) {
      groups.clear()
    }
    for (const run of [...queued, ...runs].sort((a, b) => a.order - b.order)) {
      this.#enqueue(run)
    }
    for (const watcher of watchers) {
      this.#watchers.add(watcher)
    }
    this.#updateListener()
    this.#onChanged()
  }

  remove(runs: Iterable<BlockedRun>, watchers: Iterable<Watcher> = []): void {
    for (const run of runs) {
      this.#dequeue(run)
    }
    for (const watcher of watchers) {
      this.#watchers.delete(watcher)
    }
    this.#updateListener()
  }

  #listNames({ lane, requires }: LaneConditions): Array<string> {
    return [...this.#lanes[lane].requires, ...requires]
  }

  #areTrue(names: Array<string>): boolean {
    const source = this.#conditions
    return source === undefined || names.every((name) => source.get(name) === true)
  }

  #enqueue(run: BlockedRun): void {
    const { groups } = this.#lanes[run.held.lane]
    const group = groups.get(run.key)
    if (group === undefined) {
      groups.set(run.key, { names: this.#listNames(run.held), runs: new Set([run]) })
    } else {
      group.runs.add(run)
    }
  }

  #dequeue(run: BlockedRun): void {
    const { groups } = this.#lanes[run.held.lane]
    const group = groups.get(run.key)
    if (group?.runs.delete(run) && group.runs.size === 0) {
      groups.delete(run.key)
    }
  }

  #isQueued(run: BlockedRun): boolean {
    return this.#lanes[run.held.lane].groups.get(run.key)?.runs.has(run) === true
  }

  #onChanged(change?: ConditionEvents['changed']): void {
    for (const watcher of this.#watchers) {
      const fell = change?.value === false && this.#listNames(watcher.held).includes(change.name)
      const wasMet = watcher.met && !fell
      watcher.met = this.areMet(watcher.held)
      watcher.due ||= watcher.met && !wasMet
      this.#hasDueWatcher ||= watcher.due
    }
    if (!this.#scheduled) {
      this.#scheduled = true
      void Promise.resolve().then(() => this.#runScheduled())
    }
  }

  #runScheduled(): void {
    this.#scheduled = false
    this.#startRuns()
  }

  #notifyWatchers(): void {
    if (!this.#hasDueWatcher) {
      return
    }
    this.#hasDueWatcher = false
    for (const watcher of Array.from(this.#watchers)) {
      if (!watcher.due || !this.#watchers.has(watcher)) {
        continue
      }
      const isMet = this.areMet(watcher.held)
      if (this.#watchers.has(watcher)) {
        watcher.due = false
        if (isMet) {
          watcher.onMet()
        }
      }
    }
  }

  #startRuns(): void {
    for (let run = this.#findNext(); run !== undefined; run = this.#findNext()) {
      const lane = this.#lanes[run.held.lane]
      this.#dequeue(run)
      lane.running++
      run.begin(() => {
        lane.running--
        this.#startRuns()
      })
    }
    this.#updateListener()
  }

  #findNext(): BlockedRun | undefined {
    this.#notifyWatchers()
    let next: BlockedRun | undefined
    for (const lane of Object.values(this.#lanes)) {
      if (!hasPlace(lane)) {
        continue
      }
      for (const { names, runs } of lane.groups.values()) {
        const [oldest] = runs
        if (
          oldest !== undefined &&
          (next === undefined || oldest.order < next.order) &&
          this.#areTrue(names)
        ) {
          next = oldest
        }
      }
    }
    return next === undefined || this.#isQueued(next) ? next : this.#findNext()
  }

  #updateListener(): void {
    if (this.#watchers.size === 0 && !this.#hasUnmetRun()) {
      this.#unlisten?.()
      this.#unlisten = undefined
    } else if (this.#unlisten === undefined) {
      this.#unlisten = this.#conditions?.events.on('changed', (change) => this.#onChanged(change))
    }
  }

  #hasUnmetRun(): boolean {
    return Object.values(this.#lanes).some((lane) => hasPlace(lane) && lane.groups.size > 0)
  }
}

export class NodeGate implements Gate {
  #blocked = new Map<GateRequest, BlockedRun>()
  #closed = false
  #holds = new Set<Hold>()
  #places = new Map<GateRequest, () => void>()
  #root: RootGate
  #watchers = new Set<Watcher>()

  constructor(root: RootGate) {
    this.#root = root
  }

  static move(gates: Array<NodeGate>, root: RootGate): void {
    const moving = gates.filter((gate) => !gate.#closed && gate.#root !== root)
    for (const gate of moving) {
      gate.#root.remove(gate.#blocked.values(), gate.#watchers)
      gate.#root = root
    }
    for (const gate of moving) {
      for (const hold of gate.#holds) {
        gate.#renew(hold)
      }
    }
    const moved = moving.filter((gate) => gate.#root === root)
    const runs = moved.flatMap((gate) => Array.from(gate.#blocked.values()))
    const watchers = moved.flatMap((gate) => Array.from(gate.#watchers))
    if (runs.length > 0 || watchers.length > 0) {
      root.adopt(runs, watchers)
    }
  }

  get root(): RootGate {
    return this.#root
  }

  request(request: GateRequest): void {
    if (this.#closed) {
      return
    }
    const run: BlockedRun = {
      held: request.held,
      key: JSON.stringify(request.held.requires),
      order: requestCount++,
      begin: (giveBack) => {
        this.#blocked.delete(request)
        this.#places.set(request, giveBack)
        request.start()
      },
    }
    this.#blocked.set(request, run)
    this.#root.addRun(run)
  }

  withdraw(request: GateRequest): void {
    const run = this.#blocked.get(request)
    if (run !== undefined) {
      this.#blocked.delete(request)
      this.#root.remove([run])
    }
  }

  release(request: GateRequest): void {
    const giveBack = this.#places.get(request)
    this.#places.delete(request)
    giveBack?.()
  }

  hold(conditions: LaneConditions): () => void {
    if (this.#closed) {
      return () => {}
    }
    const hold: Hold = { conditions, release: () => {} }
    this.#holds.add(hold)
    try {
      this.#renew(hold)
    } catch (error) {
      this.#holds.delete(hold)
      throw error
    }
    return () => this.#end(hold)
  }

  watch(held: LaneConditions, onMet: () => void): () => void {
    if (this.#closed) {
      return () => {}
    }
    const watcher: Watcher = { held, met: true, due: false, onMet }
    this.#watchers.add(watcher)
    this.#root.addWatcher(watcher)
    return () => {
      this.#watchers.delete(watcher)
      this.#root.remove([], [watcher])
    }
  }

  getBackoff(lane: Lane): RetryBackoff {
    return this.#root.getBackoff(lane)
  }

  close(): void {
    this.#closed = true
    this.#root.remove(this.#blocked.values(), this.#watchers)
    this.#blocked.clear()
    this.#watchers.clear()
  }

  releaseHolds(): void {
    callAll(Array.from(this.#holds, (hold) => () => this.#end(hold)))
  }

  #renew(hold: Hold): void {
    const root = this.#root
    const release = root.hold(hold.conditions)
    if (this.#root !== root || !this.#holds.has(hold)) {
      release()
      return
    }
    const previous = hold.release
    hold.release = release
    previous()
  }

  #end(hold: Hold): void {
    if (this.#holds.delete(hold)) {
      hold.release()
    }
  }
}
