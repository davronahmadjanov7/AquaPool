import 'dotenv/config';
import {fileURLToPath} from 'node:url';

import {openDatabase} from '../src/model/database.mjs';

if (process.env.NODE_ENV==='production') throw new Error('Демонстрационный запуск доступен только локально.');

Object.assign(process.env,{
  HOST:'127.0.0.1',
  PORT:'3002',
  DATABASE_URL:'',
  AQUAPOOL_DB:fileURLToPath(new URL('../data/demo-postgres',import.meta.url)),
  AQUAPOOL_ORIGIN:'http://127.0.0.1:3002',
  AQUAPOOL_CORS_ORIGINS:'',
  AQUAPOOL_TRUST_PROXY:'0',
  AQUAPOOL_SEED_DEMO:'true',
  AQUAPOOL_ADMIN_EMAIL:'admin@example.test',
  AQUAPOOL_ADMIN_PASSWORD:'TestAdmin-2026'
});

const {register}=await import('../src/model/accounts.mjs');
const db=await openDatabase();
try {
  const email='client@example.test';
  if (!await db.one('SELECT id FROM users WHERE email=$1',email)) {
    await register(db,{email,password:'TestClient-2026',name:'Тестовый клиент',address:'Алматы, просп. Абая, 10'});
  }
} finally { await db.close(); }

await import('../server.mjs');
