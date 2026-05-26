import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { pool, withTransaction, query } from '../db/client.js'
import { computeEntryHash, canonicalizeEntry } from '../domain/canonical.js'
import { v4 as uuidv4 } from '../domain/uuid.js'

const AppendEntryBody = z.object({
  username:          z.string().min(1),
  operation_id:      z.string().uuid().optional(),
  channel_id:        z.string().min(1),
  operation_request: z.record(z.unknown()),
  dependencies:      z.object({ observed_heads: z.record(z.number()).optional() }).optional(),
})

export async function timelineRoutes(app: FastifyInstance) {
  // List all timelines
  app.get('/timelines', async () => {
    const res = await query(
      `select t.id, t.name, u.username as owner,
              coalesce((select max(seq) from timeline_entries where timeline_id = t.id), -1) as head_seq,
              (select count(*) from timeline_entries where timeline_id = t.id) as entry_count,
              (select dc.document_id from document_channels dc where dc.timeline_id = t.id limit 1) as document_id,
              coalesce(
                (select json_agg(json_build_object('id', dc.channel_id, 'name', dc.channel_id)
                                 order by dc.channel_priority)
                 from document_channels dc where dc.timeline_id = t.id),
                '[]'::json
              ) as document_channels
       from timelines t
       join users u on u.id = t.owner_user_id
       order by t.name`
    )
    return res.rows
  })

  // Get single timeline with entries
  app.get<{ Params: { timelineId: string } }>('/timelines/:timelineId', async (req, reply) => {
    const { timelineId } = req.params
    const tlRes = await query(
      `select t.id, t.name, u.username as owner, t.created_at
       from timelines t join users u on u.id = t.owner_user_id
       where t.id = $1`, [timelineId]
    )
    if (tlRes.rowCount === 0) return reply.code(404).send({ error: 'Timeline not found' })

    const entriesRes = await query(
      `select seq, entry_hash, channel_id, operation_request, dependencies, created_by_username, appended_at
       from timeline_entries where timeline_id = $1 order by seq`,
      [timelineId]
    )
    return { ...tlRes.rows[0], entries: entriesRes.rows }
  })

  // Append entry to timeline
  app.post<{ Params: { timelineId: string } }>('/timelines/:timelineId/entries', async (req, reply) => {
    const parsed = AppendEntryBody.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.format() })
    const body = parsed.data

    try {
      const result = await withTransaction(async client => {
        // Verify ownership
        const ownerRes = await client.query<{ owner: boolean }>(
          `select (u.username = $1) as owner
           from timelines t join users u on u.id = t.owner_user_id
           where t.id = $2`,
          [body.username, req.params.timelineId]
        )
        if (ownerRes.rowCount === 0) throw Object.assign(new Error('Timeline not found'), { code: 404 })
        if (!ownerRes.rows[0]!.owner)  throw Object.assign(new Error('Forbidden: only the timeline owner can append'), { code: 403 })

        const operationId = body.operation_id ?? uuidv4()

        // Idempotency: return existing if same operation_id
        const existingRes = await client.query(
          `select seq, entry_hash from timeline_entries
           where timeline_id=$1 and operation_id=$2`,
          [req.params.timelineId, operationId]
        )
        if (existingRes.rowCount! > 0) {
          return { existing: true, ...existingRes.rows[0] }
        }

        // Compute next seq
        const headRes = await client.query<{ max_seq: number | null }>(
          `select max(seq) as max_seq from timeline_entries where timeline_id=$1`,
          [req.params.timelineId]
        )
        const lastSeq  = headRes.rows[0]!.max_seq ?? -1
        const seq      = lastSeq + 1

        // Get prev_hash
        const prevHashRes = await client.query<{ entry_hash: string }>(
          `select entry_hash from timeline_entries where timeline_id=$1 and seq=$2`,
          [req.params.timelineId, lastSeq]
        )
        const prevHash = prevHashRes.rows[0]?.entry_hash ?? null

        const deps = body.dependencies ?? { observed_heads: {} }
        const entryHash = computeEntryHash({
          timeline_id:       req.params.timelineId,
          seq,
          prev_hash:         prevHash,
          operation_id:      operationId,
          channel_id:        body.channel_id,
          operation_request: body.operation_request,
          dependencies:      deps,
        })
        const canonJson = canonicalizeEntry({
          timeline_id:       req.params.timelineId,
          seq,
          prev_hash:         prevHash,
          operation_id:      operationId,
          channel_id:        body.channel_id,
          operation_request: body.operation_request,
          dependencies:      deps,
        })

        await client.query(
          `insert into timeline_entries
             (timeline_id, seq, prev_hash, entry_hash, operation_id, channel_id,
              operation_request, dependencies, canonical_json, created_by_username)
           values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            req.params.timelineId, seq, prevHash, entryHash, operationId,
            body.channel_id, JSON.stringify(body.operation_request),
            JSON.stringify(deps), canonJson, body.username,
          ]
        )

        return { existing: false, seq, entry_hash: entryHash }
      })

      const code = result.existing ? 200 : 201
      return reply.code(code).send(result)
    } catch (err: unknown) {
      const e = err as Error & { code?: number }
      if (e.code === 404) return reply.code(404).send({ error: e.message })
      if (e.code === 403) return reply.code(403).send({ error: e.message })
      app.log.error(err)
      return reply.code(500).send({ error: (err as Error).message })
    }
  })
}
