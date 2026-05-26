import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { query, withTransaction } from '../db/client.js'
import { hashValue } from '../domain/canonical.js'
import { checkConvergence } from '../domain/convergence.js'

export async function documentRoutes(app: FastifyInstance) {
  // Create a new document
  app.post('/documents', async (req, reply) => {
    const parsed = z.object({
      name:          z.string().min(1).max(100),
      initial_title: z.string().max(200).optional(),
    }).safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.format() })

    const { name, initial_title } = parsed.data
    const initialState = { title: initial_title || name, counter: 0, notes: [] as string[] }
    const initialHash  = hashValue(initialState)

    const res = await query<{ id: string }>(
      `insert into documents(name, initial_document_hash, initial_state, processor_version)
       values($1,$2,$3,'1.0.0') returning id`,
      [name, initialHash, JSON.stringify(initialState)]
    )
    return reply.code(201).send({ id: res.rows[0]!.id, name })
  })

  // Join a document as a collaborator — creates user, timeline, channel binding, session
  app.post<{ Params: { documentId: string } }>('/documents/:documentId/join', async (req, reply) => {
    const parsed = z.object({ username: z.string().min(1).max(50).regex(/^[a-z0-9_-]+$/, 'lowercase alphanumeric, _ and - only') }).safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.format() })

    const { username } = parsed.data
    const { documentId } = req.params

    const docRes = await query<{ id: string; initial_state: unknown }>(
      `select id, initial_state from documents where id=$1`, [documentId]
    )
    if (docRes.rowCount === 0) return reply.code(404).send({ error: 'Document not found' })
    const doc = docRes.rows[0]!

    const result = await withTransaction(async client => {
      // Upsert user
      const userRes = await client.query<{ id: string }>(
        `insert into users(username) values($1)
         on conflict(username) do update set username=excluded.username returning id`,
        [username]
      )
      const userId = userRes.rows[0]!.id

      // Check if this user already has a channel binding on this document
      const existingRes = await client.query<{ timeline_id: string; channel_id: string; session_id: string | null }>(
        `select dc.timeline_id, dc.channel_id,
                (select id from sessions where document_id=$1 order by created_at desc limit 1) as session_id
         from document_channels dc
         join timelines t on t.id = dc.timeline_id
         where dc.document_id=$1 and t.owner_user_id=$2`,
        [documentId, userId]
      )
      if (existingRes.rowCount! > 0) {
        return { ...existingRes.rows[0]!, user_id: userId, already_joined: true }
      }

      // Create timeline
      const tlRes = await client.query<{ id: string }>(
        `insert into timelines(owner_user_id, name) values($1,$2) returning id`,
        [userId, `${username}-main`]
      )
      const timelineId = tlRes.rows[0]!.id

      // Next channel priority
      const maxPriRes = await client.query<{ mp: number | null }>(
        `select max(channel_priority) as mp from document_channels where document_id=$1`, [documentId]
      )
      const channelPriority = (maxPriRes.rows[0]!.mp ?? 0) + 10
      const channelId = `${username}-channel`

      await client.query(
        `insert into document_channels(document_id, channel_id, timeline_id, channel_priority)
         values($1,$2,$3,$4)`,
        [documentId, channelId, timelineId, channelPriority]
      )

      // Create session
      const stateHash = hashValue(doc.initial_state)
      const sessRes = await client.query<{ id: string }>(
        `insert into sessions(document_id, name, status, state_hash, state_snapshot, applied_frontier)
         values($1,$2,'idle',$3,$4,'{}') returning id`,
        [documentId, `${username}-session`, stateHash, JSON.stringify(doc.initial_state)]
      )

      return {
        user_id:      userId,
        timeline_id:  timelineId,
        channel_id:   channelId,
        session_id:   sessRes.rows[0]!.id,
        already_joined: false,
      }
    })

    return reply.code(result.already_joined ? 200 : 201).send(result)
  })

  app.get('/documents', async () => {
    const res = await query(
      `select d.id, d.name, d.processor_version, d.created_at,
              count(s.id) as session_count
       from documents d
       left join sessions s on s.document_id = d.id
       group by d.id order by d.created_at`
    )
    return res.rows
  })

  app.get<{ Params: { documentId: string } }>('/documents/:documentId', async (req, reply) => {
    const docRes = await query(
      `select id, name, initial_document_hash, initial_state, processor_version, created_at
       from documents where id=$1`, [req.params.documentId]
    )
    if (docRes.rowCount === 0) return reply.code(404).send({ error: 'Document not found' })

    const channelsRes = await query(
      `select dc.channel_id, dc.channel_priority, dc.timeline_id, t.name as timeline_name, u.username as owner
       from document_channels dc
       join timelines t on t.id = dc.timeline_id
       join users u on u.id = t.owner_user_id
       where dc.document_id=$1
       order by dc.channel_priority`, [req.params.documentId]
    )
    return { ...docRes.rows[0], channels: channelsRes.rows }
  })

  app.get<{ Params: { documentId: string } }>('/documents/:documentId/convergence', async (req, reply) => {
    const exists = await query(`select id from documents where id=$1`, [req.params.documentId])
    if (exists.rowCount === 0) return reply.code(404).send({ error: 'Document not found' })
    return checkConvergence(req.params.documentId)
  })
}
