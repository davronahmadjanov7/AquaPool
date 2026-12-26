import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir, writeFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import {bookingRequest} from '../public/booking-request.js';
import {poolDay, utc} from '../src/model/time.mjs';

// Use a private in-memory database even if a developer has configured a cloud URL.
const email='admin@example.test', password='local-report-check';
const server=spawn(process.execPath,['server.mjs'],{
  env:{...process.env,HOST:'127.0.0.1',PORT:'0',NODE_ENV:'test',DATABASE_URL:'',AQUAPOOL_DB:':memory:',
    AQUAPOOL_ADMIN_EMAIL:email,AQUAPOOL_ADMIN_PASSWORD:password,AQUAPOOL_SEED_DEMO:'true',
    AQUAPOOL_ORIGIN:'',RENDER_EXTERNAL_URL:'',AQUAPOOL_LOG:'false'},
  stdio:['ignore','pipe','inherit'],windowsHide:true
});
const output=createInterface({input:server.stdout});
const folder='test-results/report';
let browser;
async function json(response,status=200) {
  assert.equal(response.status(),status, response.url());
  return response.json();
}
try {
  let baseURL;
  for await (const line of output) {
    baseURL=line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (baseURL) break;
  }
  assert.ok(baseURL);
  await mkdir(folder,{recursive:true});
  browser=await chromium.launch(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{});
  const client=await browser.newPage({baseURL,viewport:{width:390,height:844}});
  const admin=await browser.newContext({baseURL});
  const api=client.request;
  await json(await admin.request.post('/api/login',{data:{email,password}}));
  await json(await api.post('/api/register',{data:{
    name:'Клиент',email:'client@example.test',password,address:'Алматы, учебный адрес'
  }}),201);
  const date=poolDay(2);
  const services=await json(await api.get('/api/services'));
  const family=services.find(s=>s.format==='family');
  const query='?service='+family.id+'&date='+date;
  const getSlots=async ()=>json(await api.get('/api/slots'+query));
  const [slot]=await getSlots();
  assert.equal(Date.parse(slot.start.replace(/Z$/,'')+'Z'),Date.parse(utc(date+'T10:30')));
  await client.goto('/book'+query+'&pool='+family.pool_id);
  const selected=client.locator('[data-slot="'+slot.id+'"]');
  await selected.click();
  await client.locator('[data-quantity="1"]').click();
  await client.evaluate(()=>document.fonts.ready);
  const layouts=[];
  for (const width of [390,1440]) {
    await client.setViewportSize({width,height:width===390?844:960});
    await client.evaluate(()=>window.scrollTo(0,0));
    assert.equal(await selected.getAttribute('aria-pressed'),'true');
    assert.equal(await client.locator('#summary output').innerText(),'2');
    assert.match((await client.locator('#summary').innerText()).replace(/\s/g,''),/7000/);
    const calendar=client.locator('.booking__calendar');
    const box=await calendar.boundingBox();
    const summary=await client.locator('.booking-summary').boundingBox();
    assert.ok(width===390?summary.y>=box.y+box.height:summary.x>=box.x+box.width);
    const scrollWidth=await client.evaluate(()=>document.documentElement.scrollWidth);
    assert.equal(scrollWidth,width);
    layouts.push({width,scrollWidth,calendar:box,summary});
    await (width===390?calendar:client.locator('.booking')).screenshot({
      path:folder+'/booking-'+width+'.png',animations:'disabled'
    });
  }
  const data=bookingRequest(slot,family,2);
  const {expected,...incomplete}=data;
  const post=async (body,status)=>json(await api.post('/api/bookings',{data:body}),status);
  const changeTime=async time=>json(await admin.request.put('/api/admin/slots/'+slot.id,{
    data:{serviceId:family.id,start:date+'T'+time,capacity:slot.capacity,active:true}
  }));
  await post(incomplete,400);
  await changeTime('21:45');
  await post(data,409);
  assert.deepEqual(await json(await api.get('/api/bookings')),[]);
  await changeTime('10:30');
  const [fresh]=await getSlots();
  assert.equal(fresh.start,expected.start);
  const ticket=await post(bookingRequest(fresh,family,2),201);
  async function snapshot() {
    const filter='?pool='+family.pool_id+'&from='+date+'&to='+date;
    const {stats}=await json(await admin.request.get('/api/admin/dashboard'+filter));
    const metrics=await json(await admin.request.get('/api/admin/metrics'));
    const {bookings,visitors}=metrics.find(row=>row.id===family.id);
    return {stats,bookings,visitors};
  }
  const before=await snapshot();
  await json(await api.post('/api/bookings/'+ticket.id+'/cancel',{data:{}}));
  const after=await snapshot();
  for (const [sample,n] of [[before,1],[after,0]]) {
    assert.deepEqual(sample.stats,{sessions:8,capacity:58,reserved:2*n,bookings:1,confirmed:n,
      cancelled:1-n,visitors:2*n,total:String(7000*n)});
    assert.deepEqual([sample.bookings,sample.visitors],[1,2*n]);
  }
  const results={date,layouts,data,statuses:[400,409,201],before,after};
  await writeFile(folder+'/results.json',JSON.stringify(results,null,2)+'\n');
  console.log('PASS Календарь 390 и 1440, ответы 400/409/201, сводка до и после отмены');
} finally {
  output.close();
  await browser?.close();
  server.kill();
}
