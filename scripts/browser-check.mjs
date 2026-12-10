import {chromium,firefox,webkit} from 'playwright';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';

const widths=[320,390,810,1440];
async function checkLayout(page,screen,screenshots=false) {
  const previous=page.viewportSize();
  for (const width of widths) {
    await page.setViewportSize({width,height:previous.height});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,`${screen} fits ${width} px`);
    if (screenshots && [390,1440].includes(width)) await page.screenshot({path:`test-results/${screen}-${width}.png`,fullPage:true});
  }
  await page.setViewportSize(previous);
}

const server=spawn(process.execPath,['server.mjs'],{env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:'0',DATABASE_URL:'',AQUAPOOL_DB:':memory:',AQUAPOOL_LOG:'false',AQUAPOOL_SEED_DEMO:'true',AQUAPOOL_ORIGIN:'',AQUAPOOL_ADMIN_EMAIL:'admin@example.test',AQUAPOOL_ADMIN_PASSWORD:'test-admin-password'},stdio:['ignore','pipe','inherit']});
const output=createInterface({input:server.stdout});
try {
  let base;
  for await (const line of output) {
    base=line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (base) break;
  }
  assert.ok(base,'Server failed to start');
  const today=(await (await fetch(base+'/api/me')).json()).today;
  const day=new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
  const calendarDay=new Date(Date.parse(today)+12*86400000).toISOString().slice(0,10);
  const configs=[['Chromium',chromium,process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{}],['Firefox',firefox,{}],['WebKit',webkit,{}]];
  for (const [name,engine,options] of configs) {
    const browser=await engine.launch(options);
    try {
      const page=await browser.newPage({viewport:{width:1440,height:1000}});
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.goto(base);
      await page.getByRole('heading',{level:1,name:'Плавание в Алматы'}).waitFor();
      await page.keyboard.press('Tab');
      const skipLink=page.getByRole('link',{name:'К содержанию'});
      const focus=await skipLink.evaluate(link=>({
        focused:link.matches(':focus-visible'),
        top:link.getBoundingClientRect().top,
        style:getComputedStyle(link).outlineStyle,
        width:parseFloat(getComputedStyle(link).outlineWidth)
      }));
      assert.ok(focus.focused && focus.top>=0 && focus.style!=='none' && focus.width>=2,'Keyboard users can see the focused skip link');
      assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).scrollBehavior),'auto');
      await page.keyboard.press('Enter');
      assert.equal(new URL(page.url()).hash,'#main');
      await checkLayout(page,'almaty-home',name==='Chromium');
      await page.getByRole('link',{name:'Бассейны Алматы'}).click();
      await page.waitForURL('**/pools');
      assert.equal(await page.locator('.location-card').count(),3);
      await checkLayout(page,'pools');
      await page.locator('.location-card').filter({hasText:'Almaty Arena'}).getByRole('link',{name:'Посмотреть занятия'}).click();
      await page.waitForURL('**/services?pool=2');
      assert.equal(await page.locator('.service-card').count(),3);
      await page.getByRole('navigation').getByRole('link',{name:'Услуги'}).click();
      await page.waitForURL('**/services');
      await checkLayout(page,'catalog');
      await page.locator('[name=q]').fill('Семейное');
      await page.getByRole('button',{name:'Показать'}).click();
      await page.waitForURL(url=>url.pathname==='/services' && url.searchParams.get('q')==='Семейное');
      assert.equal(await page.locator('.service-card').count(),1);
      await page.getByRole('link',{name:'Семейное плавание',exact:true}).click();
      await page.waitForURL('**/services/2');
      await page.reload();
      await page.getByRole('heading',{level:1,name:'Семейное плавание'}).waitFor();
      await checkLayout(page,'service');
      await page.getByRole('link',{name:'Выбрать сеанс'}).click();
      await page.waitForURL('**/register?next=*');
      await checkLayout(page,'register');
      assert.equal(await page.locator('[name=next]').inputValue(),'/book?service=2');
      await page.locator('[name=name]').fill('Анна');
      await page.locator('[name=address]').fill('Алматы, просп. Абая, 10');
      await page.locator('[name=email]').fill(name.toLowerCase()+'@example.test');
      await page.locator('[name=password]').fill('test-user-password');
      await page.getByRole('button',{name:'Зарегистрироваться',exact:true}).click();
      await page.waitForURL('**/book?service=2');
      await page.getByRole('button',{name:'Семейное плавание',exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Семейное плавание',exact:true}).getAttribute('aria-pressed'),'true');
      await page.locator('[data-day]').first().waitFor();
      await checkLayout(page,'product-book',name==='Chromium');
      await page.setViewportSize({width:390,height:900});
      await page.locator('#next').click();
      const chosenDate=new URL(page.url()).searchParams.get('date');
      assert.ok(chosenDate);
      await page.reload();
      await page.locator('[data-day="'+chosenDate+'"][aria-pressed=true]').waitFor();
      const calendar=page.locator('#booking-date');
      assert.equal(await calendar.count(),1,'Booking has a direct date picker');
      assert.equal(await calendar.inputValue(),chosenDate);
      await calendar.fill(calendarDay);
      await page.waitForURL(url=>url.searchParams.get('date')===calendarDay && url.searchParams.get('service')==='2');
      await page.locator('[data-day="'+calendarDay+'"][aria-pressed=true]').waitFor();
      await page.reload();
      await page.locator('[data-day="'+calendarDay+'"][aria-pressed=true]').waitFor();
      assert.equal(await calendar.inputValue(),calendarDay);
      await page.locator('[data-slot]').first().click();
      await page.locator('[data-quantity="1"]').click();
      await page.locator('#book').click();
      await page.getByRole('dialog').getByText(/7[\s\u00a0]?000 ₸/).waitFor();
      await page.getByRole('button',{name:'Подтвердить бронирование'}).click();
      await page.getByRole('heading',{name:'Запись подтверждена'}).waitFor();
      await page.locator('#view-bookings').click();
      await page.waitForURL('**/account/bookings/*');
      const ticket=page.url();
      await page.reload();
      await page.getByText('Подтверждено',{exact:true}).waitFor();
      await page.getByText('мкр. Нуркент, 7',{exact:false}).waitFor();
      await checkLayout(page,'ticket');
      const guest=await browser.newPage();
      try {
        await guest.goto(ticket);
        await guest.waitForURL('**/login?next=*');
        assert.equal(await guest.locator('[name=next]').inputValue(),new URL(ticket).pathname);
        if (name==='Chromium') {
          await guest.getByRole('link',{name:'Создать аккаунт'}).click();
          await guest.locator('[name=name]').fill('Другой клиент');
          await guest.locator('[name=address]').fill('Алматы, просп. Абая, 11');
          await guest.locator('[name=email]').fill('other@example.test');
          await guest.locator('[name=password]').fill('test-user-password');
          await guest.getByRole('button',{name:'Зарегистрироваться'}).click();
          await guest.waitForURL(ticket);
          await guest.getByRole('heading',{name:'Бронирование не найдено'}).waitFor();
          const forbidden=await guest.goto(base+'/admin/bookings');
          assert.equal(forbidden.status(),403);
        }
      } finally { await guest.close(); }
      await page.getByRole('button',{name:'Отменить запись',exact:true}).click();
      await page.getByRole('button',{name:'Да, отменить запись',exact:true}).click();
      await page.getByText('Отменено',{exact:true}).waitFor();
      await page.getByRole('link',{name:'Мои бронирования'}).click();
      await page.waitForURL('**/account/history');
      await page.getByText('Отменено',{exact:true}).waitFor();
      await checkLayout(page,'account-history');
      await page.locator('#logout').click();
      await page.waitForURL(base+'/');
      await page.getByRole('navigation').getByRole('link',{name:'Посещение'}).click();
      await page.waitForURL('**/visit');
      await checkLayout(page,'visit');
      await page.route('https://api.open-meteo.com/**',route=>route.fulfill({json:{current:{temperature_2m:8.2}},headers:{'access-control-allow-origin':'*'}}));
      await page.locator('#visit-weather').click();
      await page.getByText('Сейчас в Алматы: 8 °C · Open-Meteo',{exact:true}).waitFor();
      await page.unroute('https://api.open-meteo.com/**');
      await page.route('https://api.open-meteo.com/**',route=>route.abort());
      await page.locator('#visit-weather').click();
      await page.getByText('Погода сейчас недоступна. Попробуйте позже.',{exact:true}).waitFor();
      if(name==='Chromium') {
        await page.goto(base+'/admin/bookings');
        await page.waitForURL('**/login?next=*');
        await page.locator('[name=email]').fill('admin@example.test');
        await page.locator('[name=password]').fill('test-admin-password');
        await page.getByRole('button',{name:'Войти',exact:true}).click();
        await page.waitForURL('**/admin/bookings');
        await page.locator('#admin-search').waitFor();
        await checkLayout(page,'admin-bookings');
        await page.locator('#admin-search').fill('chromium');
        await page.getByText(/chromium@example.test/).waitFor();
        await page.locator('#admin-status').selectOption('confirmed');
        await page.getByText('Бронирований пока нет.').waitFor();
        const filtered=new URL(page.url());
        assert.equal(filtered.searchParams.get('q'),'chromium','Admin search is shareable by URL');
        assert.equal(filtered.searchParams.get('status'),'confirmed');
        await page.reload();
        await page.getByText('Бронирований пока нет.').waitFor();
        assert.equal(await page.locator('#admin-search').inputValue(),'chromium');
        assert.equal(await page.locator('#admin-status').inputValue(),'confirmed');
        await page.locator('#admin-status').selectOption('cancelled');
        await page.getByText(/chromium@example.test/).waitFor();
        await page.getByRole('link',{name:'Услуги и цены'}).click();
        await page.waitForURL('**/admin/services');
        await page.locator('[data-edit-service="1"]').waitFor();
        await checkLayout(page,'admin-services');
        await page.locator('[data-edit-service="1"]').click();
        await page.locator('[name=price]').fill('2700');
        await page.getByRole('button',{name:'Сохранить услугу'}).click();
        await page.locator('.records__item').getByText(/2.700/).waitFor();
        await page.locator('.tabs').getByRole('link',{name:'Расписание',exact:true}).click();
        await page.locator('#admin-date').fill(day);
        await page.waitForURL(url=>url.pathname==='/admin/schedule' && url.searchParams.get('date')===day);
        await page.reload();
        await page.locator('#admin-date').waitFor();
        await checkLayout(page,'admin-schedule');
        await page.getByRole('button',{name:'Добавить сеанс'}).click();
        assert.equal(await page.locator('#admin-date').inputValue(),day);
        await page.locator('[name=start]').fill(day+'T23:59');
        await page.locator('[name=capacity]').fill('5');
        await page.getByRole('button',{name:'Сохранить сеанс'}).click();
        const session = page.locator('.records__item').filter({hasText:'23:59'});
        await session.waitFor();
        assert.equal((await (await page.request.get(base+'/api/slots?service=1&date='+day)).json()).at(-1).available,5);
        await session.getByRole('button',{name:'Удалить'}).click();
        await page.getByRole('button',{name:'Удалить сеанс',exact:true}).click();
        await session.waitFor({state:'detached'});
        await page.getByRole('link',{name:'Статистика по услугам'}).click();
        await page.getByRole('heading',{name:'Посетители по услугам'}).waitFor();
        await checkLayout(page,'admin-metrics');
        const ended=await page.request.post(base+'/api/admin/slots',{data:{serviceId:4,start:day+'T23:55',capacity:1,active:false}});
        assert.equal(ended.status(),201);
        const {id:closedSlot}=await ended.json();
        const slots=await (await page.request.get(base+'/api/slots?service=4&date='+day)).json();
        const open=slots.find(item=>item.status==='available');
        const makeFull=await page.request.post(base+'/api/bookings',{data:{slotId:open.id,quantity:1,price:8500}});
        assert.equal(makeFull.status(),201);
        await page.goto(base+'/book?service=4&date='+day);
        const closedButton=page.locator('[data-slot="'+closedSlot+'"]');
        await closedButton.getByText('Запись закрыта').waitFor();
        assert.ok(await closedButton.isDisabled());
        const fullButton=page.locator('[data-slot="'+open.id+'"]');
        await fullButton.getByText('Все места заняты').waitFor();
        assert.ok(await fullButton.isDisabled());
        const free=slots.filter(item=>item.status==='available' && item.id!==open.id)[0];
        assert.ok(await page.locator('[data-slot="'+free.id+'"]').isEnabled());
        await page.screenshot({path:'test-results/booking-statuses.png',fullPage:true});
      }
      const missing=await page.goto(base+'/services/999999');
      assert.equal(missing.status(),404);
      await page.getByRole('heading',{name:'Услуга не найдена'}).waitFor();
      assert.deepEqual(errors,[]);
      console.log(name+': PASS (320/390/810/1440 px, каталог, ссылки, вход, запись, история, отмена, внешний API)');
    } finally { await browser.close(); }
  }
} finally {
  output.close();
  server.kill();
}
