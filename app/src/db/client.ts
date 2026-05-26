import pg from 'pg'

// pg returns bigint (OID 20) as strings by default — parse them as numbers
pg.types.setTypeParser(20, parseInt)

const { Pool } = pg

const connectionString = process.env['DATABASE_URL'] ?? 'postgresql://blue:blue@localhost:5432/blue_timeline'

export const pool = new Pool({ connectionString, max: 10 })

export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  sql: string,
  values?: unknown[]
): Promise<pg.QueryResult<T>> {
  return pool.query<T>(sql, values)
}
