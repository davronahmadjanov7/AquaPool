import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {openDatabase} from '../src/model/database.mjs';

test('first launch creates a missing parent and preserves data on restart',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'aquapool-startup-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const options={connectionString:'',path:join(dir,'data','postgres')};
  const db=await openDatabase(options);
  try {
    await db.query("INSERT INTO settings VALUES('restart-proof')");
    // Reproduce an older database with a ticket but no duration snapshot.
    await db.query('ALTER TABLE bookings DROP COLUMN duration');
    await db.query("INSERT INTO users(email,name,password) VALUES('trial@example.test','Клиент','fixture')");
    await db.query("INSERT INTO services(name,description,price,duration,image) VALUES('Услуга','Тест',5000,45,'swim')");
    await db.query('INSERT INTO slots(service_id,start,capacity) VALUES(1,now(),3)');
    await db.query("INSERT INTO bookings(code,user_id,slot_id,start,service,quantity,total) VALUES('TEST',1,1,now(),'Услуга',1,5000)");
  } finally { await db.close(); }
  const reopened=await openDatabase(options);
  try {
    assert.equal((await reopened.one('SELECT key FROM settings')).key,'restart-proof');
    await reopened.query('UPDATE services SET duration=60');
    assert.deepEqual(await reopened.one('SELECT duration,total FROM bookings'),{duration:45,total:5000});
  } finally { await reopened.close(); }
});
