import { test } from 'node:test';
import {bookingRequest} from '../public/booking-request.js';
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

test('an empty installation can enable the teaching schedule without adding accounts',async t=>{
  const db=await openDatabase({connectionString:'',path:':memory:'});
  t.after(()=>db.close());
  const options={demo:false,adminEmail:'',adminPassword:''};
  await seed(db,options);
  await seed(db,options);
  assert.deepEqual((await db.rows('SELECT slug FROM pools ORDER BY slug')).map(pool=>pool.slug),['almaly','arena','rakhat']);
  assert.deepEqual(await db.rows('SELECT id FROM services'),[]);
  assert.deepEqual(await db.rows('SELECT id FROM slots'),[]);
  await seed(db,{...options,demo:true});
  await seed(db,{...options,demo:true});
  assert.equal((await db.rows('SELECT id FROM services')).length,8);
  assert.equal((await db.rows('SELECT id FROM slots')).length,28*31);
  assert.deepEqual(await db.rows('SELECT id FROM users'),[]);
  assert.deepEqual(await db.rows('SELECT id FROM bookings'),[]);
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
    const details=bookingRequest(otherSlot,service);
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
    const later=await request('/bookings',bookingRequest(laterSlot,service),cookie);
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
  const {cookie:client}=accounts[1];
  const customDay=poolDay(10);
  const newSlot=async (product,time)=>{
    const start=customDay+'T'+time;
    const res=await request('/admin/slots',{serviceId:product.id,start,capacity:4,active:true},adminCookie);
    assert.equal(res.status,201);
    return {id:res.body.id,start:utc(start).slice(0,16)};
  };
  const reserve=(selected,product)=>request('/bookings',bookingRequest(selected,product),client);
  const cancel=id=>request('/bookings/'+id+'/cancel',{},client);
  await t.test('a rescheduled session requires new confirmation',async ()=>{
    const chosen=await newSlot(coach,'07:20');
    const result=await request('/admin/slots/'+chosen.id,{serviceId:coach.id,start:customDay+'T21:45',capacity:4,active:true},adminCookie,'PUT');
    assert.equal(result.status,200);
    assert.equal((await reserve(chosen,coach)).status,409);
    assert.equal((await request('/bookings',null,client)).body.length,0);
    assert.equal((await request('/bookings',{slotId:chosen.id,quantity:1,price:coach.price},client)).status,400);
  });
  await t.test('a change of venue, title, duration or address invalidates the displayed offer',async ()=>{
    const family=services.find(s=>s.format==='family');
    const chosen=await newSlot(family,'07:10');
    const {name,price,image,description,duration,active,format}=family;
    const original={name,price,image,description,duration,active,format,poolId:family.pool_id};
    const update=body=>request('/admin/services/'+family.id,body,adminCookie,'PUT');
    for (const change of [{poolId:coach.pool_id},{duration:75},{name:'Обновлённое занятие'}]) {
      assert.equal((await update({...original,...change})).status,200);
      assert.equal((await reserve(chosen,family)).status,409);
    }
    assert.equal((await update(original)).status,200);
    assert.equal((await reserve(chosen,{...family,pool_address:'Другой адрес'})).status,409);
    assert.equal((await request('/bookings',null,client)).body.length,0);
  });
  await t.test('concurrent overlapping sessions are exclusive per account, back-to-back visits are allowed',async ()=>{
    const first=await newSlot(service,'06:15');
    const second=await newSlot(services[1],'06:30');
    const race=await Promise.all([reserve(first,service),reserve(second,services[1])]);
    assert.deepEqual(race.map(v=>v.status).sort(),[201,409]);
    assert.equal((await cancel(race.find(r=>r.status===201).body.id)).status,200);
    const a=await reserve(first,service);
    assert.equal(a.status,201);
    assert.equal(a.body.duration,60);
    assert.equal((await reserve(second,services[1])).status,409);
    const preview=await request('/slots?service='+services[1].id+'&date='+customDay,null,client);
    assert.equal(preview.body.find(s=>s.id===second.id).overlaps_visit,true);
    const next=await newSlot(service,'07:15');
    const b=await reserve(next,service);
    assert.equal(b.status,201);
    for (const id of [a.body.id,b.body.id]) assert.equal((await cancel(id)).status,200);
  });
  await t.test('UTF-8 password length is enforced even without browser validation',async ()=>{
    const account={name:'Клиент',address:'Алматы, тест',email:'limit@example.test'};
    assert.equal((await request('/register',{...account,password:'о'.repeat(37)})).status,400);
    assert.equal((await request('/register',{...account,password:'о'.repeat(36)})).status,201);
  });
  const closed=await request('/admin/slots',{serviceId:service.id,start:day+'T23:57',capacity:3,active:false},adminCookie);
  assert.equal(closed.status,201);
  const visibleClosed=(await request(slotsUrl,null,accounts[0].cookie)).body.find(item=>item.id===closed.body.id);
  assert.equal(visibleClosed?.status,'closed');
  const {body:[visiblePast]}=await request('/slots?date='+yesterday+'&service='+service.id,null,accounts[0].cookie);
  assert.equal(visiblePast?.status,'past');
  for (const expired of [visibleClosed,visiblePast]) {
    assert.equal((await request('/bookings',bookingRequest(expired,service),accounts[0].cookie)).status,409);
  }
  const details = bookingRequest(slot,service,slot.available);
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
  const records=(await request('/bookings',null,accounts[winner].cookie)).body;
  assert.ok(records.some(item=>item.code===booking.code && item.status==='confirmed'));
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
