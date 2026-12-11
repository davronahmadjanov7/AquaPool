import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from '../src/model/database.mjs';
import { seed } from '../src/model/seed.mjs';
import { poolDay,utc } from '../src/model/time.mjs';

test('demo seeding extends the schedule while preserving existing changes', async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-09-01T08:00:00Z')});
  const db=await openDatabase({connectionString:'',path:':memory:'});
  t.after(()=>db.close());
  const options={demo:true,adminEmail:'',adminPassword:''};
  await seed(db,options);
  const {id:serviceId}=await db.one("SELECT id FROM services WHERE name='Индивидуальное занятие с тренером'");
  const [closed,deleted]=await db.rows('SELECT id,start FROM slots WHERE service_id=$1 ORDER BY start DESC LIMIT 2',serviceId);
  await db.query('UPDATE slots SET active=false,capacity=2 WHERE id=$1',[closed.id]);
  await db.query('DELETE FROM slots WHERE id=$1',[deleted.id]);

  t.mock.timers.setTime(Date.parse('2026-09-02T08:00:00Z'));
  await seed(db,options);
  assert.deepEqual(await db.one('SELECT active,capacity FROM slots WHERE id=$1',closed.id),{active:false,capacity:2});
  assert.equal(await db.one('SELECT id FROM slots WHERE service_id=$1 AND start=$2',serviceId,deleted.start+'Z'),undefined);

  await db.query("DELETE FROM settings WHERE key LIKE 'almaty-demo-through:%'");
  const {id:customId}=await db.one(
    "INSERT INTO services(name,description,price,duration,image) VALUES('Custom class','Custom',1000,60,'swim') RETURNING id"
  );
  await db.query('INSERT INTO slots(service_id,start,capacity) VALUES($1,$2,4),($3,$4,1)',[
    customId,utc('2026-10-15T09:00'),serviceId,utc('2026-10-20T21:45')
  ]);
  t.mock.timers.setTime(Date.parse('2026-09-29T08:00:00Z'));
  await seed(db,options);
  const fresh=await db.rows('SELECT capacity FROM slots WHERE service_id=$1 AND start >= $2 AND start < $3',serviceId,utc('2026-09-30T00:00'),utc('2026-10-01T00:00'));
  assert.equal(fresh.length,9);
  assert.ok(fresh.every(item=>item.capacity===1));
});

test('a non-demo installation has venues for admin services without example schedules',async t=>{
  const db=await openDatabase({connectionString:'',path:':memory:'});
  t.after(()=>db.close());
  const options={demo:false,adminEmail:'',adminPassword:''};
  await seed(db,options);
  await seed(db,options);
  assert.deepEqual((await db.rows('SELECT slug FROM pools ORDER BY slug')).map(pool=>pool.slug),['almaly','arena','rakhat']);
  assert.deepEqual(await db.rows('SELECT id FROM services'),[]);
  assert.deepEqual(await db.rows('SELECT id FROM slots'),[]);
});

test('parallel bookings cannot exceed capacity and cancellation restores the seats', {timeout:45000}, async (t) => {
  const directory=await mkdtemp(join(tmpdir(),'aquapool-'));
  const connectionString=process.env.AQUAPOOL_TEST_DATABASE_URL || '';
  const dbOptions={connectionString,path:join(directory,'postgres')};
  let server;
  t.after(async ()=>{
    if (server && server.exitCode===null && server.signalCode===null) {
      const exited=once(server,'exit');
      server.kill();
      await exited;
    }
    await rm(directory,{recursive:true,force:true});
  });
  const yesterday=poolDay(-1);
  const fixture=await openDatabase(dbOptions);
  let ended;
  try {
    assert.equal((await fixture.one('SELECT COUNT(*)::integer AS count FROM users')).count,0,'Use an empty database for integration tests');
    await seed(fixture,{demo:true,adminEmail:'',adminPassword:''});
    const historicalService=await fixture.one('SELECT id FROM services ORDER BY id LIMIT 1');
    ended=await fixture.one('INSERT INTO slots(service_id,start,capacity) VALUES($1,$2,3) RETURNING id',historicalService.id,utc(yesterday+'T10:15'));
  } finally { await fixture.close(); }
  server = spawn(process.execPath,['server.mjs'],{
    env:{...process.env,HOST:'127.0.0.1',PORT:'0',AQUAPOOL_DB:dbOptions.path,AQUAPOOL_ORIGIN:'',AQUAPOOL_ADMIN_EMAIL:'admin@example.test',AQUAPOOL_ADMIN_PASSWORD:'test-admin-password',AQUAPOOL_LOG:'false',AQUAPOOL_SEED_DEMO:'true',DATABASE_URL:connectionString,AQUAPOOL_CORS_ORIGINS:'https://trusted.example'},
    stdio:['ignore','pipe','inherit']
  });
  const [output] = await once(server.stdout,'data');
  const base = String(output).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(base);
  const blocked = await fetch(base+'/api/register',{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'});
  assert.equal(blocked.status,403);
  assert.equal(blocked.headers.get('access-control-allow-origin'),null);
  const preflight = await fetch(base+'/api/services',{method:'OPTIONS',headers:{Origin:'https://trusted.example','Access-Control-Request-Method':'GET'}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('access-control-allow-origin'),'https://trusted.example');
  const target='/book?service=4&date=2026-11-26';
  const guest=await fetch(base+target,{redirect:'manual'});
  assert.equal(guest.status,302);
  assert.equal(guest.headers.get('location'),'/register?next='+encodeURIComponent(target));
  await t.test('sign-in preserves encoded admin search and status',async ()=>{
    const next='/admin/bookings?q=first.last%40example.test+confirmed&status=confirmed';
    const guest=await fetch(base+next,{redirect:'manual'});
    assert.equal(guest.headers.get('location'),'/login?next='+encodeURIComponent(next));
    const signedIn=await fetch(base+'/login',{
      method:'POST',redirect:'manual',body:new URLSearchParams({email:'admin@example.test',password:'test-admin-password',next})
    });
    assert.equal(signedIn.status,303);
    assert.equal(signedIn.headers.get('location'),next);
  });
  assert.equal((await fetch(base+'/api/slots?service=4')).status,401);
  assert.equal((await fetch(base+'/api/bookings',{method:'POST'})).status,401);
  const request = async (path,data,cookie,method='POST') => {
    const response = await fetch(base+'/api'+path,data ? {
      method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(data)
    } : {headers:cookie?{Cookie:cookie}:{}});
    return {status:response.status,cookie:response.headers.get('set-cookie')?.split(';')[0],body:await response.json()};
  };
  const [{body:{today}},{body:services}] = await Promise.all([request('/me'),request('/services')]);
  const day = new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
  const accounts = await Promise.all(['first','second'].map(name=>request('/register',{name,address:'Алматы, Абая, 10',email:name+'@example.test',password:'test-only-123'})));
  assert.ok(accounts.every(account=>account.status===201 && account.cookie));
  assert.equal((await request('/admin',null,accounts[0].cookie)).status,403);
  assert.equal((await request('/slots?service=bad',null,accounts[0].cookie)).status,400);
  assert.equal((await fetch(base+target,{headers:{Cookie:accounts[0].cookie}})).status,200);
  const [service] = services;
  const coach = services.find(item=>item.name==='Индивидуальное занятие с тренером');
  const {body:coachSlots} = await request('/slots?date='+day+'&service='+coach.id,null,accounts[0].cookie);
  assert.equal(coachSlots.length,9);
  assert.ok(coachSlots.every(item=>item.capacity===1));
  const slotsUrl = '/slots?date='+day+'&service='+service.id;
  const {body:[slot,otherSlot]} = await request(slotsUrl,null,accounts[0].cookie);
  assert.equal(slot.status,'available');
  await t.test('a pool and date survive sign-in and the pool takes priority over a conflicting service',async ()=>{
    const next='/book?pool=2&service=1&date='+day;
    const guest=await fetch(base+next,{redirect:'manual'});
    assert.equal(guest.headers.get('location'),'/register?next='+encodeURIComponent(next));
    const login=await fetch(base+'/login',{
      method:'POST',redirect:'manual',body:new URLSearchParams({email:'first@example.test',password:'test-only-123',next})
    });
    assert.equal(login.headers.get('location'),next);
    const response=await fetch(base+next,{headers:{Cookie:login.headers.get('set-cookie').split(';')[0]}});
    const html=await response.text();
    assert.equal(response.status,200);
    assert.match(html,/<option value="2"\s+selected[^>]*>Almaty Arena<\/option>/);
    assert.match(html,/data-service="2" aria-pressed="true"/);
    assert.doesNotMatch(html,/data-service="1" aria-pressed="true"/);
  });
  await t.test('only one active booking per account and session',async ()=>{
    const cookie=accounts[0].cookie;
    const details={slotId:otherSlot.id,quantity:1,price:service.price};
    const attempts=await Promise.all([request('/bookings',details,cookie),request('/bookings',details,cookie)]);
    assert.deepEqual(attempts.map(item=>item.status).sort(),[201,409]);
    const booking=attempts.find(item=>item.status===201).body;
    assert.equal((await request('/bookings/'+booking.id+'/cancel',{},cookie)).status,200);
    assert.equal((await request('/bookings',details,cookie)).status,201);
  });
  await t.test('account prioritizes the nearest future booking and keeps cancelled visits in history',async ()=>{
    const cookie=accounts[0].cookie;
    const nextDay = new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
    const {body:[laterSlot]}=await request('/slots?date='+nextDay+'&service='+service.id,null,cookie);
    const later=await request('/bookings',{slotId:laterSlot.id,quantity:1,price:service.price},cookie);
    assert.equal(later.status,201);
    const {body:records}=await request('/bookings',null,cookie);
    const next=records.find(item=>item.slot_id===otherSlot.id && item.status==='confirmed');
    assert.ok(next);
    const overview=await (await fetch(base+'/account',{headers:{Cookie:cookie}})).text();
    assert.match(overview,/Ближайший визит/);
    const nearest=overview.indexOf('/account/bookings/'+next.code);
    assert.ok(nearest>=0 && nearest<overview.indexOf('/account/bookings/'+later.body.code));
    assert.equal((await request('/bookings/'+later.body.id+'/cancel',{},cookie)).status,200);
    const history=await (await fetch(base+'/account/history',{headers:{Cookie:cookie}})).text();
    assert.ok(history.includes('/account/bookings/'+later.body.code));
    assert.ok(!history.includes('/account/bookings/'+next.code));
  });
  const {cookie:adminCookie}=await request('/login',{email:'admin@example.test',password:'test-admin-password'});
  const closed=await request('/admin/slots',{serviceId:service.id,start:day+'T23:57',capacity:3,active:false},adminCookie);
  assert.equal(closed.status,201);
  const visibleClosed=(await request(slotsUrl,null,accounts[0].cookie)).body.find(item=>item.id===closed.body.id);
  assert.equal(visibleClosed?.status,'closed');
  const {body:[visiblePast]}=await request('/slots?date='+yesterday+'&service='+service.id,null,accounts[0].cookie);
  assert.equal(visiblePast?.status,'past');
  for (const id of [closed.body.id,ended.id]) {
    assert.equal((await request('/bookings',{slotId:id,quantity:1,price:service.price},accounts[0].cookie)).status,409);
  }
  const details = {slotId:slot.id,quantity:slot.available,price:service.price};
  assert.equal((await request('/bookings',{...details,quantity:slot.capacity+1},accounts[0].cookie)).status,409);
  assert.equal((await request('/bookings',{...details,price:1},accounts[0].cookie)).status,409);
  const attempts = await Promise.all(accounts.map(account=>request('/bookings',details,account.cookie)));
  assert.deepEqual(attempts.map(item=>item.status).sort(),[201,409]);
  const winner = attempts.findIndex(item=>item.status===201);
  const booking = attempts[winner].body;
  assert.ok(booking.pool_address);
  assert.equal(booking.total,details.price*details.quantity);
  const full=(await request(slotsUrl,null,accounts[0].cookie)).body[0];
  assert.equal(full.available,0);
  assert.equal(full.status,'full');
  assert.equal((await request('/bookings',{...details,quantity:1},accounts[1-winner].cookie)).status,409);
  const client=(await request('/bookings',null,accounts[winner].cookie)).body;
  assert.ok(client.some(item=>item.code===booking.code && item.status==='confirmed'));
  assert.ok((await request('/admin?date='+day,null,adminCookie)).body.bookings.some(item=>item.code===booking.code && item.status==='confirmed'));
  const cancelUrl = '/bookings/'+booking.id+'/cancel';
  assert.equal((await request(cancelUrl,{},accounts[1-winner].cookie)).status,409);
  assert.equal((await request(cancelUrl,{},accounts[winner].cookie)).status,200);
  assert.equal((await request(slotsUrl,null,accounts[0].cookie)).body[0].available,slot.available);
  assert.equal((await request('/bookings',null,accounts[winner].cookie)).body.find(item=>item.id===booking.id).status,'cancelled');
  await t.test('admin schedule edits preserve the service of cancelled bookings',async ()=>{
    const url='/admin/slots/'+slot.id;
    const change={start:day+'T08:15',capacity:slot.capacity+1,active:true};
    assert.equal((await request(url,{...change,serviceId:coach.id},adminCookie,'PUT')).status,409);
    assert.equal((await request(url,{...change,serviceId:service.id},adminCookie,'PUT')).status,200);
    const metrics=(await request('/admin/metrics',null,adminCookie)).body;
    assert.equal(metrics.find(item=>item.id===coach.id).bookings,0);
  });
  const exited=once(server,'exit');
  server.kill();
  await exited;
  const persisted=await openDatabase(dbOptions);
  try {
    assert.equal((await persisted.one('SELECT status FROM bookings WHERE code=$1',booking.code)).status,'cancelled');
    const account=await persisted.one('SELECT password FROM users WHERE email=$1','first@example.test');
    assert.match(account.password,/^\$2[aby]\$\d{2}\$/);
    assert.notEqual(account.password,'test-only-123');
  } finally { await persisted.close(); }
});
