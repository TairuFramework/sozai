import { assertRetryBackoff, type RetryBackoff } from '@sozai/async'

import type { ConditionsSource, Lane, LaneSettings, SchedulerParams } from './types.js'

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
  order: number
  begin: (giveBack: () => void) => void
}

type Watcher = { held: LaneConditions; met: boolean; onMet: () => void }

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

function createLaneSettings(lane: Lane, settings: Partial<LaneSettings> = {}): LaneSettings {
  const defaults = DEFAULT_LANES[lane]
  const {
    backoff = defaults.backoff,
    limit = defaults.limit,
    requires = defaults.requires,
  } = settings
  assertRetryBackoff(backoff)
  if (limit !== false && (!Number.isInteger(limit) || limit < 1)) {
    throw new RangeError('limit must be false or an integer of at least 1')
  }
  return { backoff, limit, requires: [...requires] }
}

export class RootGate {
  #blocked = new Set<BlockedRun>()
  #conditions: ConditionsSource | undefined
  #lanes: Record<Lane, LaneSettings>
  #running: Record<Lane, number> = { urgent: 0, default: 0, background: 0 }
  #unlisten: (() => void) | undefined
  #watchers = new Set<Watcher>()

  constructor({ conditions, lanes = {} }: Pick<SchedulerParams, 'conditions' | 'lanes'> = {}) {
    this.#conditions = conditions
    this.#lanes = {
      urgent: createLaneSettings('urgent', lanes.urgent),
      default: createLaneSettings('default', lanes.default),
      background: createLaneSettings('background', lanes.background),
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
    const releases = this.#listNames(conditions).map((name) => source.hold(name))
    return () => {
      for (const release of releases) {
        release()
      }
    }
  }

  areMet(held: LaneConditions): boolean {
    const source = this.#conditions
    return source === undefined || this.#listNames(held).every((name) => source.get(name) === true)
  }

  addRun(run: BlockedRun): void {
    this.#blocked.add(run)
    this.#startRuns()
  }

  addWatcher(watcher: Watcher): void {
    this.#watchers.add(watcher)
    this.#updateListener()
  }

  adopt(runs: Array<BlockedRun>, watchers: Array<Watcher>): void {
    this.#blocked = new Set([...this.#blocked, ...runs].sort((a, b) => a.order - b.order))
    for (const watcher of watchers) {
      this.#watchers.add(watcher)
    }
    this.#update()
  }

  remove(runs: Iterable<BlockedRun>, watchers: Iterable<Watcher> = []): void {
    for (const run of runs) {
      this.#blocked.delete(run)
    }
    for (const watcher of watchers) {
      this.#watchers.delete(watcher)
    }
    this.#updateListener()
  }

  #listNames({ lane, requires }: LaneConditions): Array<string> {
    return [...this.#lanes[lane].requires, ...requires]
  }

  #update(): void {
    for (const watcher of Array.from(this.#watchers)) {
      if (this.#watchers.has(watcher)) {
        const wasMet = watcher.met
        watcher.met = this.areMet(watcher.held)
        if (watcher.met && !wasMet) {
          watcher.onMet()
        }
      }
    }
    this.#startRuns()
  }

  #startRuns(): void {
    for (let run = this.#findNext(); run !== undefined; run = this.#findNext()) {
      const { lane } = run.held
      this.#blocked.delete(run)
      this.#running[lane]++
      run.begin(() => {
        this.#running[lane]--
        this.#startRuns()
      })
    }
    this.#updateListener()
  }

  #findNext(): BlockedRun | undefined {
    for (const run of this.#blocked) {
      const { limit } = this.#lanes[run.held.lane]
      if ((limit === false || this.#running[run.held.lane] < limit) && this.areMet(run.held)) {
        return run
      }
    }
  }

  #updateListener(): void {
    const isNeeded =
      this.#watchers.size > 0 || Array.from(this.#blocked).some(({ held }) => !this.areMet(held))
    if (!isNeeded) {
      this.#unlisten?.()
      this.#unlisten = undefined
    } else if (this.#unlisten === undefined) {
      this.#unlisten = this.#conditions?.events.on('changed', () => this.#update())
    }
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
    this.#renew(hold)
    return () => this.#end(hold)
  }

  watch(held: LaneConditions, onMet: () => void): () => void {
    if (this.#closed) {
      return () => {}
    }
    const watcher: Watcher = { held, met: this.#root.areMet(held), onMet }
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
    for (const hold of this.#holds) {
      this.#end(hold)
    }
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
