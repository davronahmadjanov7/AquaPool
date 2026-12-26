import pg from 'pg';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

function adapter(connection) {
  const query = (sql,params=[]) => connection.query(sql,params);
  const serialize = row => row?.start instanceof Date ? {...row,start:row.start.toISOString().slice(0,16)} : row;
  return {
    query,
    async rows(sql,...params) { return (await query(sql,params)).rows.map(serialize); },
    async one(sql,...params) { return serialize((await query(sql,params)).rows[0]); }
  };
}
export async function openDatabase({connectionString=process.env.DATABASE_URL,path=process.env.AQUAPOOL_DB}={}) {
  const schema = await readFile(new URL('./schema.sql',import.meta.url),'utf8');
  if (connectionString) {
    const pool = new pg.Pool({connectionString,connectionTimeoutMillis:5000});
    const transaction = async (work) => {
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        const value = await work(adapter(connection));
        await connection.query('COMMIT');
        return value;
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally { connection.release(); }
    };
    await transaction(async ({query})=>{
      await query('SELECT pg_advisory_xact_lock(542701)');
      await query(schema);
    });
    return {...adapter(pool),transaction,close:()=>pool.end()};
  }
  if (process.env.NODE_ENV==='production') throw new Error('В production требуется DATABASE_URL.');
  const {PGlite} = await import('@electric-sql/pglite');
  const location = path===':memory:' ? undefined : resolve(path || './data/postgres');
  if (location) await mkdir(dirname(location),{recursive:true});
  const database = new PGlite(location);
  await database.exec(schema);
  return {...adapter(database),transaction:work=>database.transaction(tx=>work(adapter(tx))),close:()=>database.close()};
}
