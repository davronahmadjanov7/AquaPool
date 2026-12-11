import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';

test('venue pages and catalog filters work directly from their URLs', {timeout:45000}, async t=>{
  const server=spawn(process.execPath,['server.mjs'],{
    env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:'0',DATABASE_URL:'',AQUAPOOL_DB:':memory:',AQUAPOOL_ORIGIN:'',RENDER_EXTERNAL_URL:'',AQUAPOOL_LOG:'false',AQUAPOOL_SEED_DEMO:'true',AQUAPOOL_ADMIN_EMAIL:'catalog-admin@example.test',AQUAPOOL_ADMIN_PASSWORD:'catalog-admin-password'},
    stdio:['ignore','pipe','inherit']
  });
  const output=createInterface({input:server.stdout});
  t.after(async ()=>{
    output.close();
    if (server.exitCode!==null || server.signalCode!==null) return;
    const exited=once(server,'exit');
    server.kill();
    await exited;
  });
  let base;
  for await (const line of output) {
    base=line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (base) break;
  }
  assert.ok(base,'Server failed to start');
  const get=path=>fetch(base+path);

  await t.test('the venue index links to detail pages and keeps the filtered catalog links',async ()=>{
    const list=await (await get('/pools')).text();
    for (const slug of ['rakhat','arena','almaly']) assert.ok(list.includes(`href="/pools/${slug}"`));
    assert.match(list,/href="\/services\?pool=2"/);
    const response=await get('/pools/arena');
    assert.equal(response.status,200);
    const html=await response.text();
    assert.match(html,/<h1>Almaty Arena<\/h1>/);
    assert.match(html,/Алатауский район/);
    assert.match(html,/мкр\. Нуркент, 7/);
    assert.match(html,/Семейное плавание/);
    assert.match(html,/3\s500 ₸/);
    assert.match(html,/href="\/book\?pool=2"/);
    assert.doesNotMatch(html,/Аквааэробика/);
    assert.equal((await get('/pools/unknown')).status,404);
  });

  await t.test('form state and price, format, venue, search and sorting survive a copied URL',async ()=>{
    const filters=new URLSearchParams({q:'плавание',pool:'2',format:'free',maxPrice:'3000',sort:'price'});
    const html=await (await get('/services?'+filters)).text();
    assert.match(html,/name="q"[^>]*value="плавание"/);
    assert.match(html,/name="maxPrice"[^>]*value="3000"/);
    assert.match(html,/<option value="2" selected[^>]*>Almaty Arena/);
    assert.match(html,/<option value="free" selected/);
    assert.match(html,/<option value="price" selected/);
    assert.deepEqual([...html.matchAll(/href="\/services\/(\d+)"/g)].map(match=>Number(match[1])),[7]);

    const sorted=await (await get('/services?format=coached&maxPrice=5500&sort=price')).text();
    assert.deepEqual([...sorted.matchAll(/href="\/services\/(\d+)"/g)].map(match=>Number(match[1])),[6,5]);
    const empty=await (await get('/services?pool=2&format=fitness&maxPrice=0')).text();
    assert.doesNotMatch(empty,/href="\/services\/\d+"/);
    assert.match(empty,/Сбросить/);
    const invalid=await get('/services?pool=2&pool=3&format=unknown&maxPrice=%2D1&sort=unknown');
    assert.equal(invalid.status,200);
    assert.equal([...(await invalid.text()).matchAll(/href="\/services\/\d+"/g)].length,8);
  });

  await t.test('admin service format is explicit and older update requests preserve it',async ()=>{
    const login=await fetch(base+'/api/login',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:'catalog-admin@example.test',password:'catalog-admin-password'})
    });
    assert.equal(login.status,200);
    const headers={Cookie:login.headers.get('set-cookie').split(';')[0],'Content-Type':'application/json'};
    const data={poolId:2,name:'Новый формат занятия',description:'Тестовое описание',price:2100,duration:45,image:'pool',active:true};
    const create=await fetch(base+'/api/admin/services',{method:'POST',headers,body:JSON.stringify({...data,format:'family'})});
    assert.equal(create.status,201);
    const {id}=await create.json();
    const update=await fetch(base+'/api/admin/services/'+id,{method:'PUT',headers,body:JSON.stringify({...data,name:'Аквааэробика'})});
    assert.equal(update.status,200);
    const publicRows=await (await get('/api/services')).json();
    assert.equal(publicRows.find(item=>item.id===id).format,'family');
    const invalid=await fetch(base+'/api/admin/services/'+id,{method:'PUT',headers,body:JSON.stringify({...data,format:'unknown'})});
    assert.equal(invalid.status,400);
  });
});
