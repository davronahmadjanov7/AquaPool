import assert from 'node:assert/strict';
import {once} from 'node:events';
import {test} from 'node:test';
import express from 'express';
import {routes} from '../src/http/routes.mjs';
import {createSession} from '../src/model/accounts.mjs';
import {openDatabase} from '../src/model/database.mjs';
import {poolDay,utc} from '../src/model/time.mjs';

test('admin period dashboard and record filters use the visit date in Almaty', async t=>{
  const db=await openDatabase({connectionString:process.env.AQUAPOOL_ADMIN_TEST_DATABASE_URL || '',path:':memory:'});
  t.after(()=>db.close());
  const addUser=(name,email,role)=>db.one('INSERT INTO users(name,email,password,role) VALUES($1,$2,$3,$4) RETURNING id',name,email,'fixture',role);
  const admin=await addUser('Администратор','stats-admin@example.test','admin');
  const customer=await addUser('Иван Смирнов','ivan@example.test','client');
  const adminCookie='aquapool='+await createSession(db,admin.id);
  const clientCookie='aquapool='+await createSession(db,customer.id);
  const addPool=(slug,name)=>db.one("INSERT INTO pools(slug,name,district,address,website) VALUES($1,$2,'Алматы','Адрес','https://example.test') RETURNING id",slug,name);
  const first=await addPool('first','Первый бассейн');
  const second=await addPool('second','Второй бассейн');
  const addService=pool=>db.one("INSERT INTO services(name,description,price,duration,image,pool_id) VALUES('Тренировка','Описание',2000,60,'swim',$1) RETURNING id",pool.id);
  const firstService=await addService(first);
  const secondService=await addService(second);
  const from=poolDay(1),to=poolDay(2),after=poolDay(3);
  const addSlot=(service,start,capacity,active=true)=>db.one('INSERT INTO slots(service_id,start,capacity,active) VALUES($1,$2,$3,$4) RETURNING id',service.id,utc(start),capacity,active);
  const firstSlot=await addSlot(firstService,from+'T00:00',5);
  const lastSlot=await addSlot(firstService,to+'T23:59',8,false);
  const outsideSlot=await addSlot(firstService,after+'T00:00',6);
  await addSlot(secondService,from+'T01:00',10);
  const addBooking=(code,slot,start,quantity,status)=>db.query(
    "INSERT INTO bookings(code,user_id,slot_id,start,service,quantity,total,status,duration) VALUES($1,$2,$3,$4,'Тренировка',$5,$6,$7,60)",
    [code,customer.id,slot.id,utc(start),quantity,2000*quantity,status]
  );
  await addBooking('FIRST12345',firstSlot,from+'T00:00',2,'confirmed');
  await addBooking('LAST123456',lastSlot,to+'T23:59',3,'cancelled');
  await addBooking('AFTER12345',outsideSlot,after+'T00:00',1,'confirmed');
  await assert.rejects(addBooking('DUPLICATE1',firstSlot,from+'T00:00',1,'confirmed'),
    error=>error.code==='23505' && error.constraint==='bookings_active_user_slot');

  const app=express();
  app.use('/api',express.json(),routes(db));
  app.use((error,req,res,next)=>res.status(error.status || 500).json({error:error.message}));
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const get=(path,cookie=adminCookie)=>fetch(`http://127.0.0.1:${server.address().port}/api/admin/${path}`,{headers:cookie?{Cookie:cookie}:{}});

  assert.equal((await get('dashboard','')).status,401);
  assert.equal((await get('dashboard',clientCookie)).status,403);
  assert.equal((await get(`dashboard?from=${to}&to=${from}`)).status,400);
  assert.equal((await get(`records?to=${after}&status=invalid`)).status,400);
  const response=await get(`dashboard?from=${from}&to=${to}&pool=${first.id}`);
  assert.equal(response.status,200);
  const overview=await response.json();
  assert.deepEqual(overview.period,{from,to});
  assert.deepEqual(overview.stats,{sessions:2,capacity:13,reserved:2,bookings:2,confirmed:1,cancelled:1,visitors:2,total:'4000'});
  assert.deepEqual(overview.workload,[{pool_id:first.id,pool_name:'Первый бассейн',sessions:2,capacity:13,reserved:2}]);
  assert.deepEqual(overview.slots.map(slot=>[slot.id,slot.reserved,slot.has_history]),[[firstSlot.id,2,true],[lastSlot.id,0,true]]);
  assert.ok(overview.slots.every(slot=>slot.pool_id===first.id));
  assert.deepEqual(overview.bookings.map(item=>item.code),['LAST123456','FIRST12345']);
  assert.equal(overview.bookings[0].address,undefined);

  const listing=await (await get(`records?from=${from}&to=${to}&q=${encodeURIComponent('ИВАН')}&status=confirmed`)).json();
  assert.equal(listing.count,1);
  assert.deepEqual(listing.bookings.map(item=>item.code),['FIRST12345']);
  assert.equal((await (await get('records?q=after12345')).json()).count,1);
  assert.equal((await (await get(`records?from=${from}&to=${to}&pool=${first.id}`)).json()).count,2);
  assert.equal((await (await get(`records?from=${from}&to=${to}&pool=${second.id}`)).json()).count,0);
  assert.equal((await (await get('records?q=%25')).json()).count,0);
  const corrected=await (await get('records?page=2')).json();
  assert.equal(corrected.page,1);
  assert.equal(corrected.bookings.length,3);
  const metrics=await (await get('metrics')).json();
  assert.deepEqual(metrics.map(s=>s.pool_name),['Первый бассейн','Второй бассейн']);
  assert.deepEqual(metrics.map(s=>[s.bookings,s.visitors]),[[3,3],[0,0]]);

  const schedule=await (await get(`schedule?date=${from}&pool=${first.id}`)).json();
  assert.deepEqual(schedule.slots.map(slot=>[slot.id,slot.capacity,slot.reserved]),[[firstSlot.id,5,2]]);
  assert.equal(schedule.bookings,undefined);
  assert.equal((await (await get('catalog')).json()).services.length,2);
});
