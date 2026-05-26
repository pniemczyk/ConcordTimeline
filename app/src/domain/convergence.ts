import { query } from '../db/client.js'
import type { Frontier } from './sessionProcessor.js'

export interface SessionSummary {
  id:               string
  name:             string
  status:           string
  current_epoch:    number
  applied_frontier: Frontier
  state_hash:       string
  state_snapshot:   unknown
}

export interface ConvergenceGroup {
  frontier:   Frontier
  state_hash: string
  sessions:   Array<{ id: string; name: string; epoch: number }>
  converged:  boolean
}

export async function checkConvergence(documentId: string): Promise<{
  document_id:  string
  total:        number
  converged:    boolean
  groups:       ConvergenceGroup[]
  sessions:     SessionSummary[]
}> {
  const res = await query<SessionSummary>(
    `select id, name, status, current_epoch, applied_frontier, state_hash, state_snapshot
     from sessions
     where document_id = $1
     order by created_at`,
    [documentId]
  )
  const sessions = res.rows

  // Group by (frontier JSON + state_hash)
  const groupMap = new Map<string, ConvergenceGroup>()
  for (const s of sessions) {
    const frontierKey = JSON.stringify(
      Object.fromEntries(
        Object.entries(s.applied_frontier as Frontier).sort(([a], [b]) => a < b ? -1 : 1)
      )
    )
    const groupKey = `${frontierKey}::${s.state_hash}`
    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, {
        frontier:  s.applied_frontier as Frontier,
        state_hash: s.state_hash,
        sessions: [],
        converged: true,
      })
    }
    groupMap.get(groupKey)!.sessions.push({ id: s.id, name: s.name, epoch: s.current_epoch })
  }

  const groups = [...groupMap.values()]
  const allSameGroup = groups.length <= 1
  const allHaveWork  = sessions.every(s => s.current_epoch > 0)

  return {
    document_id: documentId,
    total:       sessions.length,
    converged:   allSameGroup && allHaveWork,
    groups,
    sessions,
  }
}
