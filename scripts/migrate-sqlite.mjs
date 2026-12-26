import 'dotenv/config';
import {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../src/model/database.mjs';

const source=new DatabaseSync(process.argv[2] || './data/aquapool.sqlite',{readOnly:true});
const target=await openDatabase();
const tables={
  users:['id','email','name','password','role'],
  services:['id','name','description','price','duration','image','active'],
  slots:['id','service_id','start','capacity','active'],
  bookings:['id','code','user_id','slot_id','start','service','quantity','total','status'],
  settings:['key']
};
try {
  await target.transaction(async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(542702)');
    if (await tx.one('SELECT id FROM services LIMIT 1') || await tx.one('SELECT id FROM users LIMIT 1') || await tx.one('SELECT key FROM settings LIMIT 1')) {
      throw new Error('Целевая база уже содержит данные. Для переноса используйте пустую базу.');
    }
    for (const [table,fields] of Object.entries(tables)) {
      const rows=source.prepare('SELECT '+fields.join(',')+' FROM '+table).all();
      const columns=[...fields];
      const placeholders=fields.map((_,index)=>'$'+(index+1));
      if (table==='services') {
        columns.push('format');
        placeholders.push('legacy_service_format($'+(fields.indexOf('name')+1)+')');
      }
      if (table==='bookings') {
        columns.push('duration');
        placeholders.push('(SELECT s.duration FROM slots t JOIN services s ON s.id=t.service_id WHERE t.id=$'+(fields.indexOf('slot_id')+1)+')');
      }
      for (const row of rows) {
        const values=fields.map(field=>field==='start'?row.start+'Z':field==='active'?Boolean(row.active):row[field]);
        await tx.query('INSERT INTO '+table+' ('+columns.join(',')+') VALUES('+placeholders.join(',')+')',values);
      }
      if (fields.includes('id')) await tx.query("SELECT setval(pg_get_serial_sequence($1,'id'),COALESCE(MAX(id),1),COUNT(*)>0) FROM "+table,[table]);
      console.log(table+': '+rows.length);
    }
  });
  console.log('Перенос выполнен. Войдите повторно, прежние сеансы входа не переносятся.');
} finally {
  source.close();
  await target.close();
}
