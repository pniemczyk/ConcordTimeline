import { pool } from './client.js'

async function reset() {
  await pool.query(`
    drop table if exists session_epoch_entries cascade;
    drop table if exists session_epochs cascade;
    drop table if exists sessions cascade;
    drop table if exists document_channels cascade;
    drop table if exists documents cascade;
    drop table if exists timeline_entries cascade;
    drop table if exists timelines cascade;
    drop table if exists users cascade;
  `)
  console.log('✅  Database reset')
  await pool.end()
}

reset().catch(err => { console.error(err); process.exit(1) })
