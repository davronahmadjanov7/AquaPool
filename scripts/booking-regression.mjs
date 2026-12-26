import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import {poolDay} from '../src/model/time.mjs';

const email='qa@example.test', password='local-regression-2026';
const server=spawn(process.execPath,['server.mjs'],{
  env:{...process.env,HOST:'127.0.0.1',PORT:'0',NODE_ENV:'test',DATABASE_URL:'',AQUAPOOL_DB:':memory:',
    AQUAPOOL_ADMIN_EMAIL:email,AQUAPOOL_ADMIN_PASSWORD:password,AQUAPOOL_SEED_DEMO:'true',
    AQUAPOOL_ORIGIN:'',RENDER_EXTERNAL_URL:'',AQUAPOOL_LOG:'false'},
  stdio:['ignore','pipe','inherit']
});
const output=createInterface({input:server.stdout});
let browser;
try {
  let baseURL;
  for await (const line of output) {
    baseURL=line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (baseURL) break;
  }
  assert.ok(baseURL);
  browser=await chromium.launch(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{});
  const user=await browser.newPage({baseURL,viewport:{width:390,height:844}});
  const admin=await browser.newPage({baseURL});
  const date=poolDay(2);
  await user.goto('/register');
  const passwordInput=user.locator('#password');
  await passwordInput.fill('о'.repeat(37));
  assert.equal(await passwordInput.evaluate(input=>input.validity.valid),false);
  assert.match(await user.locator('#password-error').innerText(),/74.*72/);
  await passwordInput.fill('о'.repeat(36));
  assert.equal(await passwordInput.evaluate(input=>input.validity.valid),true);
  assert.ok(await user.locator('#password-error').isHidden());
  const login=await admin.request.post('/api/login',{data:{email,password}});
  assert.equal(login.status(),200);
  const registration=await user.request.post('/api/register',{data:{
    email:'client@example.test',password,name:'Ж'.repeat(80),address:'Алматы, учебный адрес'
  }});
  assert.equal(registration.status(),201);
  await user.goto('/book?service=4&date='+date);
  const days=user.locator('[data-day]');
  await days.first().waitFor();
  assert.equal(await days.count(),7);
  await user.evaluate(()=>document.fonts.ready);
  for (const width of [320,360,390,530,531,620,920,1440]) {
    await user.setViewportSize({width,height:844});
    const fits=await days.evaluateAll(buttons=>buttons.every(button=>{
      const label=button.querySelector('small');
      return label.offsetHeight<=Math.ceil(parseFloat(getComputedStyle(label).lineHeight)) &&
        label.offsetWidth<=button.clientWidth && button.clientWidth>=24;
    }));
    assert.ok(fits,'Подписи дней должны помещаться в одну строку при ширине '+width);
  }
  await user.setViewportSize({width:390,height:844});
  for (const day of await days.all()) {
    const shown=(await day.innerText()).replace(/\s+/g,' ').trim();
    assert.ok((await day.getAttribute('aria-label')).startsWith(shown),shown);
  }
  const nextDay=days.nth(3);
  await nextDay.press('Enter');
  assert.equal(await nextDay.getAttribute('aria-pressed'),'true');
  assert.ok(await nextDay.evaluate(el=>el===document.activeElement));
  console.log('PASS Лимит пароля, подписи календаря и выбор дня с клавиатуры');
  async function rejectChange(service,change,notice) {
    await user.goto('/book?service='+service+'&date='+date);
    const first=user.locator('[data-slot]:enabled').first();
    await first.click();
    await user.locator('#book').click();
    await user.locator('dialog[open]').waitFor();
    const result=await change(await first.getAttribute('data-slot'));
    assert.equal(result.status(),200);
    const [response]=await Promise.all([
      user.waitForResponse(r=>r.url()===baseURL+'/api/bookings' && r.request().method()==='POST'),
      user.locator('dialog [type=submit]').click()
    ]);
    assert.equal(response.status(),409);
    await user.locator('#booking-feedback').filter({hasText:notice}).waitFor();
    assert.ok(await user.locator('#book').isDisabled());
    assert.deepEqual(await (await user.request.get('/api/bookings')).json(),[]);
  }
  await rejectChange(4,id=>admin.request.put('/api/admin/slots/'+id,{
    data:{serviceId:4,start:date+'T21:45',capacity:1,active:true}
  }),'21:45');
  const offers=await (await user.request.get('/api/services')).json();
  const {name,description,duration,price,image,format,active}=offers.find(item=>item.id===2);
  await rejectChange(2,()=>admin.request.put('/api/admin/services/2',{
    data:{name,description,duration,price,image,format,active,poolId:3}
  }),'Almaly Fitness');
  assert.equal(await user.locator('#pool-picker').inputValue(),'3');
  console.log('PASS Перенос и смена бассейна останавливают подтверждение');

  const created=await admin.request.post('/api/admin/services',{data:{
    name:'Тест',description:'и'.repeat(320),duration,price,image,format,active,poolId:1
  }});
  assert.equal(created.status(),201);
  const {id}=await created.json();
  for (const path of ['/account','/services/'+id,'/services?pool=1']) {
    await user.goto(path);
    await user.evaluate(()=>document.fonts.ready);
    for (const width of [320,390,760,920,1280]) {
      await user.setViewportSize({width,height:844});
      assert.equal(await user.evaluate(()=>document.documentElement.scrollWidth),width,path);
    }
  }
  console.log('PASS Длинные строки в кабинете, каталоге и на странице услуги');
  await admin.goto('/admin/bookings?page=2');
  await admin.waitForURL(baseURL+'/admin/bookings');
  await admin.getByText('Найдено записей: 0').waitFor();
  assert.equal(await admin.locator('.admin-pagination').count(),0);
  await admin.goto('/admin/metrics');
  const rows=admin.locator('.admin-workload__row').filter({hasText:'Свободное плавание'});
  await rows.filter({hasText:'Rakhat Fitness'}).waitFor();
  await rows.filter({hasText:'Almaty Arena'}).waitFor();
  console.log('PASS Администратор видит название площадки и корректную страницу');
} finally {
  try { await browser?.close(); }
  finally { output.close(); server.kill(); }
}
