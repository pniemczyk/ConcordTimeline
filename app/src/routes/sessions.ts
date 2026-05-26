import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withTransaction, query } from '../db/client.js'
import { processSession } from '../domain/sessionProcessor.js'
import { hashValue } from '../domain/canonical.js'

const CreateSessionBody = z.object({ name: z.string().min(1) })

export async function sessionRoutes(app: FastifyInstance) {
  // Create a new session
  app.post<{ Params: { documentId: string } }>('/documents/:documentId/sessions', async (req, reply) => {
    const parsed = CreateSessionBody.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.format() })

    const docRes = await query<{ id: string; initial_state: unknown; initial_document_hash: string }>(
      `select id, initial_state, initial_document_hash from documents where id=$1`,
      [req.params.documentId]
    )
    if (docRes.rowCount === 0) return reply.code(404).send({ error: 'Document not found' })
    const doc = docRes.rows[0]!

    const stateHash = hashValue(doc.initial_state)
    const res = await query<{ id: string }>(
      `insert into sessions(document_id, name, status, state_hash, state_snapshot, applied_frontier)
       values($1,$2,'idle',$3,$4,'{}') returning id`,
      [req.params.documentId, parsed.data.name, stateHash, JSON.stringify(doc.initial_state)]
    )
    return reply.code(201).send({ id: res.rows[0]!.id, name: parsed.data.name })
  })

  // Get session state
  app.get<{ Params: { sessionId: string } }>('/sessions/:sessionId', async (req, reply) => {
    const res = await query(
      `select id, document_id, name, status, current_epoch, applied_frontier,
              state_hash, state_snapshot, version, last_error, created_at, updated_at
       from sessions where id=$1`,
      [req.params.sessionId]
    )
    if (res.rowCount === 0) return reply.code(404).send({ error: 'Session not found' })
    return res.rows[0]
  })

  // List sessions for a document
  app.get<{ Params: { documentId: string } }>('/documents/:documentId/sessions', async (req, reply) => {
    const res = await query(
      `select id, name, status, current_epoch, applied_frontier, state_hash, updated_at
       from sessions where document_id=$1 order by name`,
      [req.params.documentId]
    )
    return res.rows
  })

  // Process session — advance one epoch
  app.post<{ Params: { sessionId: string } }>('/sessions/:sessionId/process', async (req, reply) => {
    try {
      const result = await withTransaction(async client => processSession(client, req.params.sessionId))
      app.log.info({ sessionId: req.params.sessionId, result }, 'session process result')
      return result
    } catch (err) {
      app.log.error(err)
      return reply.code(500).send({ error: (err as Error).message })
    }
  })

  // Get epoch history
  app.get<{ Params: { sessionId: string } }>('/sessions/:sessionId/epochs', async (req, reply) => {
    const res = await query(
      `select epoch, frontier_before, frontier_after, ordered_entry_hashes,
              ordered_entries_hash, state_hash_before, state_hash_after,
              state_snapshot, status, error, created_at
       from session_epochs where session_id=$1 order by epoch desc`,
      [req.params.sessionId]
    )
    return res.rows
  })

  // Get single epoch detail
  app.get<{ Params: { sessionId: string; epoch: string } }>('/sessions/:sessionId/epochs/:epoch', async (req, reply) => {
    const epochRes = await query(
      `select * from session_epochs where session_id=$1 and epoch=$2`,
      [req.params.sessionId, parseInt(req.params.epoch, 10)]
    )
    if (epochRes.rowCount === 0) return reply.code(404).send({ error: 'Epoch not found' })

    const entriesRes = await query(
      `select see.timeline_id, see.seq, see.entry_hash, see.apply_index,
              te.channel_id, te.operation_request
       from session_epoch_entries see
       join timeline_entries te on te.entry_hash = see.entry_hash
       where see.session_id=$1 and see.epoch=$2
       order by see.apply_index`,
      [req.params.sessionId, parseInt(req.params.epoch, 10)]
    )
    return { ...epochRes.rows[0], entries: entriesRes.rows }
  })
}
