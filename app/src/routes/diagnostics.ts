import type { FastifyInstance } from 'fastify'
import { query } from '../db/client.js'

export async function diagnosticsRoutes(app: FastifyInstance) {
  app.get('/health', async () => ({ ok: true, ts: new Date().toISOString() }))

  app.get('/diagnostics', async () => {
    const sessions = await query(
      `select s.id, s.name, s.status, s.current_epoch, s.applied_frontier,
              s.state_hash, s.last_error, s.updated_at, d.name as document_name
       from sessions s join documents d on d.id = s.document_id
       order by s.name`
    )
    const timelines = await query(
      `select t.id, t.name, u.username as owner,
              coalesce(max(te.seq), -1) as head_seq,
              count(te.seq) as entry_count
       from timelines t
       join users u on u.id = t.owner_user_id
       left join timeline_entries te on te.timeline_id = t.id
       group by t.id, u.username
       order by t.name`
    )
    return { sessions: sessions.rows, timelines: timelines.rows }
  })
}
