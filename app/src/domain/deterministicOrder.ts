/**
 * Deterministic multi-timeline ordering.
 *
 * Three-tier sort:
 *   1. Causal: topological sort respecting per-timeline seq edges + explicit observed_heads
 *   2. channel_priority ASC (from document channel bindings)
 *   3. Stable tiebreaker: timeline_id ASC, seq ASC, entry_hash ASC
 */

export interface OrderableEntry {
  timeline_id:      string
  seq:              number
  entry_hash:       string
  channel_id:       string
  channel_priority: number
  dependencies: {
    observed_heads?: Record<string, number>
  }
}

interface Edge {
  from: string  // entry_hash
  to:   string  // entry_hash
}

function entryKey(e: OrderableEntry): string {
  return `${e.timeline_id}:${e.seq}`
}

export function deterministicSort(entries: OrderableEntry[]): OrderableEntry[] {
  if (entries.length === 0) return []

  const byKey = new Map<string, OrderableEntry>()
  const byHash = new Map<string, OrderableEntry>()
  for (const e of entries) {
    byKey.set(entryKey(e), e)
    byHash.set(e.entry_hash, e)
  }

  // Build dependency graph
  const deps = new Map<string, Set<string>>() // hash → set of hashes it depends on
  const rdeps = new Map<string, Set<string>>() // hash → set of hashes that depend on it
  for (const e of entries) {
    deps.set(e.entry_hash, new Set())
    rdeps.set(e.entry_hash, new Set())
  }

  for (const e of entries) {
    // Per-timeline sequential dependency: seq N depends on seq N-1 if in our set
    const prevKey = `${e.timeline_id}:${e.seq - 1}`
    if (byKey.has(prevKey)) {
      const prev = byKey.get(prevKey)!
      deps.get(e.entry_hash)!.add(prev.entry_hash)
      rdeps.get(prev.entry_hash)!.add(e.entry_hash)
    }
    // Explicit cross-timeline causal dependencies
    for (const [tlId, depSeq] of Object.entries(e.dependencies.observed_heads ?? {})) {
      const depKey = `${tlId}:${depSeq}`
      if (byKey.has(depKey)) {
        const dep = byKey.get(depKey)!
        deps.get(e.entry_hash)!.add(dep.entry_hash)
        rdeps.get(dep.entry_hash)!.add(e.entry_hash)
      }
    }
  }

  // Kahn's algorithm — topological sort with stable tiebreaker within each tier
  const inDegree = new Map<string, number>()
  for (const [hash, d] of deps) inDegree.set(hash, d.size)

  const result: OrderableEntry[] = []
  const emitted = new Set<string>()

  let ready = entries
    .filter(e => inDegree.get(e.entry_hash) === 0)
    .sort(stableTiebreaker)

  if (ready.length === 0 && entries.length > 0) {
    throw new Error('Dependency cycle detected — cannot topologically sort entries')
  }

  while (ready.length > 0) {
    // Snapshot the current tier, reset ready to collect the next tier
    const tier = ready.slice().sort(stableTiebreaker)
    ready = []
    for (const e of tier) {
      result.push(e)
      emitted.add(e.entry_hash)
      for (const depHash of rdeps.get(e.entry_hash) ?? []) {
        const newDeg = inDegree.get(depHash)! - 1
        inDegree.set(depHash, newDeg)
        if (newDeg === 0) {
          const newEntry = byHash.get(depHash)
          if (newEntry && !emitted.has(depHash)) ready.push(newEntry)
        }
      }
    }
  }

  if (result.length !== entries.length) {
    throw new Error('Dependency cycle detected — not all entries could be ordered')
  }

  return result
}

function stableTiebreaker(a: OrderableEntry, b: OrderableEntry): number {
  if (a.channel_priority !== b.channel_priority) return a.channel_priority - b.channel_priority
  if (a.timeline_id !== b.timeline_id) return a.timeline_id < b.timeline_id ? -1 : 1
  if (a.seq !== b.seq) return a.seq - b.seq
  return a.entry_hash < b.entry_hash ? -1 : 1
}
