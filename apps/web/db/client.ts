import { drizzle } from 'drizzle-orm/node-postgres'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { Pool } from 'pg'
import * as schema from './schema'

/** Production uses node-postgres and tests use an in-process Postgres. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

let db: Db | undefined

export function getDb(): Db {
  if (!db) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is required')
    const pool = new Pool({
      connectionString: url, max: 5, connectionTimeoutMillis: 10_000,
      statement_timeout: 60_000, query_timeout: 65_000, keepAlive: true, idleTimeoutMillis: 90_000,
    })
    // Emitted when an idle connection drops, for example when Postgres restarts. The pool replaces it.
    pool.on('error', err => console.error('[db] idle connection lost:', err.message))
    db = drizzle(pool, { schema })
  }
  return db
}
