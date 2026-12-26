import {chromium,firefox,webkit} from 'playwright';
import {bookingRequest} from '../public/booking-request.js';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';

const widths=[320,390,810,1440];
async function checkLayout(page,screen,screenshots=false) {
  const {width}=page.viewportSize();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,`${screen} fits ${width} px`);
  if (screenshots && [390,1440].includes(width)) await page.screenshot({path:`test-results/${screen}-${width}.png`,fullPage:true});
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
  const services=await (await fetch(base+'/api/services')).json();
  const dateAfter=offset=>new Date(Date.parse(today)+offset*86400000).toISOString().slice(0,10);
  const day=dateAfter(1);
  const calendarDay=dateAfter(12);
  const configs=[['Chromium',chromium,process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{}],['Firefox',firefox,{}],['WebKit',webkit,{}]];
  for (const [name,engine,options] of configs) {
    const browser=await engine.launch(options);
    try {
      for (const width of widths) {
        const email=`${name.toLowerCase()}-${width}@example.test`;
        const page=await browser.newPage({viewport:{width,height:900}});
        try {
          const errors=[];
          page.on('pageerror',error=>errors.push(error.message));
          page.on('response',response=>{
            const type=response.request().resourceType();
            if (response.url().startsWith(base+'/') && response.status()>=400 && ['stylesheet','script','image','font'].includes(type)) {
              errors.push(`${response.status()} ${new URL(response.url()).pathname}`);
            }
          });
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
          assert.equal(await page.evaluate(()=>document.activeElement.id),'main');
          await checkLayout(page,'almaty-home',name==='Chromium');
          await page.getByRole('link',{name:'Бассейны Алматы'}).click();
          await page.waitForURL('**/pools');
          assert.equal(await page.locator('.location-card').count(),3);
          await checkLayout(page,'pools');
          const arena=page.locator('.location-card').filter({hasText:'Almaty Arena'});
          assert.equal(await arena.getByRole('link',{name:'Almaty Arena',exact:true}).count(),1,'The pool index links to a venue detail page');
          await arena.getByRole('link',{name:'Almaty Arena',exact:true}).click();
          await page.waitForURL('**/pools/arena');
          await page.getByRole('heading',{level:1,name:'Almaty Arena'}).waitFor();
          await checkLayout(page,'pool-detail');
          assert.equal(await page.locator('a[href="/book?pool=2"]').count(),1,'The pool detail opens booking for this venue');
          await page.goBack();
          await arena.getByRole('link',{name:'Посмотреть занятия'}).click();
          await page.waitForURL('**/services?pool=2');
          assert.equal(await page.locator('.service-card').count(),3);
          await page.locator('[name=format]').selectOption('coached');
          await page.locator('[name=maxPrice]').fill('6000');
          await page.getByRole('button',{name:'Показать'}).click();
          await page.waitForURL(url=>url.pathname==='/services' && url.searchParams.get('pool')==='2' && url.searchParams.get('format')==='coached' && url.searchParams.get('maxPrice')==='6000');
          await page.reload();
          assert.equal(await page.locator('.service-card').count(),1);
          await page.getByRole('link',{name:'Детское плавание с тренером',exact:true}).waitFor();
          assert.equal(await page.locator('[name=pool]').inputValue(),'2');
          assert.equal(await page.locator('[name=format]').inputValue(),'coached');
          assert.equal(await page.locator('[name=maxPrice]').inputValue(),'6000');
          await page.getByRole('navigation',{name:'Главная навигация'}).getByRole('link',{name:'Занятия',exact:true}).click();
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
          const serviceTarget=new URL(await page.locator('[name=next]').inputValue(),base);
          assert.equal(serviceTarget.pathname,'/book');
          assert.equal(serviceTarget.searchParams.get('service'),'2');
          const bookByPool='/book?pool=2&date='+day;
          await page.goto(base+bookByPool);
          await page.waitForURL('**/register?next=*');
          assert.equal(await page.locator('[name=next]').inputValue(),bookByPool);
          await page.locator('[name=name]').fill('Анна');
          await page.locator('[name=address]').fill('Алматы, просп. Абая, 10');
          await page.locator('[name=email]').fill(email);
          await page.locator('[name=password]').fill('о'.repeat(37));
          await page.getByText(/Размер пароля в байтах — 74/).waitFor();
          assert.equal(await page.locator('#password').evaluate(input=>input.checkValidity()),false);
          await page.locator('[name=password]').fill('test-user-password');
          await page.getByRole('button',{name:'Зарегистрироваться',exact:true}).click();
          await page.waitForURL(base+bookByPool);
          await page.getByRole('button',{name:'Семейное плавание',exact:true}).waitFor();
          assert.equal(await page.getByRole('button',{name:'Семейное плавание',exact:true}).getAttribute('aria-pressed'),'true');
          await page.locator(`[data-day="${day}"][aria-pressed=true]`).waitFor();
          const poolPicker=page.locator('#pool-picker');
          assert.equal(await poolPicker.inputValue(),'2');
          await poolPicker.selectOption('0');
          await page.waitForURL(url=>url.searchParams.get('pool')==='0' && url.searchParams.get('date')===day);
          await page.reload();
          await page.locator(`[data-day="${day}"][aria-pressed=true]`).waitFor();
          assert.equal(await poolPicker.inputValue(),'0');
          await poolPicker.selectOption('2');
          await page.waitForURL(url=>url.searchParams.get('pool')==='2' && url.searchParams.get('date')===day);
          await page.locator('[data-slot]').first().waitFor();
          assert.equal(await page.locator('#dates button').evaluateAll(buttons=>buttons.every(button=>
            button.getAttribute('aria-label').startsWith(button.innerText.replace(/\s+/g,' ')))),true);
          await checkLayout(page,'product-book',name==='Chromium');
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
          assert.equal(await poolPicker.inputValue(),'2');
          const firstSlot=page.locator('[data-slot]:enabled').first();
          await firstSlot.focus();
          await page.keyboard.press('Enter');
          assert.equal(await firstSlot.getAttribute('aria-pressed'),'true');
          assert.equal(await firstSlot.evaluate(button=>document.activeElement===button),true,'Selecting a slot retains keyboard focus');
          await page.locator('[data-quantity="1"]').click();
          const bookingButton=page.locator('#book');
          const review=page.getByRole('dialog');
          await bookingButton.press('Enter');
          await review.getByText(/7[\s\u00a0]?000 ₸/).waitFor();
          assert.ok(await review.evaluate(dialog=>dialog.contains(document.activeElement)),'Review receives keyboard focus');
          await page.keyboard.press('Escape');
          await review.waitFor({state:'hidden'});
          assert.ok(await bookingButton.evaluate(button=>document.activeElement===button),'Closing review returns focus to booking');
          await bookingButton.press('Enter');
          await page.getByRole('button',{name:'Подтвердить бронирование'}).click();
          await page.getByRole('heading',{name:'Запись подтверждена'}).waitFor();
          await page.locator('#view-bookings').click();
          await page.waitForURL('**/account/bookings/*');
          const ticket=page.url();
          await page.reload();
          await page.getByText('Подтверждено',{exact:true}).waitFor();
          await page.getByText('мкр. Нуркент, 7',{exact:false}).waitFor();
          await checkLayout(page,'ticket');
          let laterBooking;
          if (width===390) {
            const slots=await (await page.request.get(base+'/api/slots?service=2&date='+dateAfter(13))).json();
            const laterSlot=slots.find(slot=>slot.status==='available');
            const later=await page.request.post(base+'/api/bookings',{data:bookingRequest(laterSlot,services.find(s=>s.id===2))});
            assert.equal(later.status(),201);
            laterBooking=await later.json();
          }
          await page.goto(base+'/account');
          await page.getByRole('heading',{name:'Ближайший визит',exact:true}).waitFor();
          await checkLayout(page,'account');
          await page.getByRole('region',{name:'Ближайший визит',exact:true}).getByRole('link',{name:'Смотреть билет',exact:true}).click();
          await page.waitForURL(ticket);
          if (laterBooking) assert.equal((await page.request.post(base+'/api/bookings/'+laterBooking.id+'/cancel')).status(),200);
          const guest=await browser.newPage();
          try {
            await guest.goto(ticket);
            await guest.waitForURL('**/login?next=*');
            assert.equal(await guest.locator('[name=next]').inputValue(),new URL(ticket).pathname);
            if (width===390) {
              await guest.getByRole('link',{name:'Создать аккаунт'}).click();
              await guest.locator('[name=name]').fill('Другой клиент');
              await guest.locator('[name=address]').fill('Алматы, просп. Абая, 11');
              await guest.locator('[name=email]').fill(`other-${name.toLowerCase()}@example.test`);
              await guest.locator('[name=password]').fill('test-user-password');
              await guest.getByRole('button',{name:'Зарегистрироваться'}).click();
              await guest.waitForURL(ticket);
              await guest.getByRole('heading',{name:'Бронирование не найдено'}).waitFor();
              const forbidden=await guest.goto(base+'/admin/bookings');
              assert.equal(forbidden.status(),403);
            }
          } finally { await guest.close(); }
          await page.getByRole('button',{name:'Отменить запись',exact:true}).click();
          const keepBooking=review.getByRole('button',{name:'Сохранить запись',exact:true});
          assert.ok(await keepBooking.evaluate(button=>document.activeElement===button),'Cancellation focuses the safe action');
          await page.getByRole('button',{name:'Да, отменить запись',exact:true}).click();
          await page.getByText('Отменено',{exact:true}).waitFor();
          await page.getByRole('link',{name:'Мои бронирования'}).click();
          await page.waitForURL('**/account/history');
          await page.locator(`main a[href="${new URL(ticket).pathname}"]`).first().waitFor();
          await checkLayout(page,'account-history');
          if (width===390) {
            await page.goto(base+bookByPool);
            const availableSlot=page.locator('[data-slot]:enabled').first();
            const slotId=await availableSlot.getAttribute('data-slot');
            await availableSlot.click();
            await page.locator('[data-quantity="1"]').click();
            await page.locator('#book').click();
            await page.getByRole('dialog').waitFor();
            assert.equal((await page.request.post(base+'/api/logout')).status(),200);
            await page.getByRole('button',{name:'Подтвердить бронирование'}).click();
            await page.waitForURL('**/login?next=*');
            const resume=new URL(await page.locator('[name=next]').inputValue(),base);
            assert.equal(resume.pathname,'/book');
            assert.equal(resume.searchParams.get('pool'),'2');
            assert.equal(resume.searchParams.get('date'),day);
            await page.locator('[name=email]').fill(email);
            await page.locator('[name=password]').fill('test-user-password');
            await page.getByRole('button',{name:'Войти',exact:true}).click();
            await page.waitForURL(url=>url.pathname==='/book' && url.searchParams.get('pool')==='2' && url.searchParams.get('date')===day);
            await page.locator(`[data-slot="${slotId}"][aria-pressed=true]`).waitFor();
            assert.equal(await page.locator('#summary output').textContent(),'2');
            await page.goto(base+'/account');
          }
          await page.locator('#logout').click();
          await page.waitForURL(base+'/');
          await page.getByRole('navigation',{name:'Главная навигация'}).getByRole('link',{name:'Посещение'}).click();
          await page.waitForURL('**/visit');
          await checkLayout(page,'visit');
          await page.route('https://api.open-meteo.com/**',route=>route.fulfill({json:{current:{temperature_2m:8.2}},headers:{'access-control-allow-origin':'*'}}));
          await page.locator('#visit-weather').click();
          await page.getByText('Сейчас в Алматы: 8 °C · Open-Meteo',{exact:true}).waitFor();
          await page.unroute('https://api.open-meteo.com/**');
          await page.route('https://api.open-meteo.com/**',route=>route.abort());
          await page.locator('#visit-weather').click();
          await page.getByText('Погода сейчас недоступна. Попробуйте позже.',{exact:true}).waitFor();
          await page.goto(base+'/admin');
          await page.waitForURL('**/login?next=*');
          await checkLayout(page,'login');
          await page.locator('[name=email]').fill('admin@example.test');
          await page.locator('[name=password]').fill('test-admin-password');
          await page.getByRole('button',{name:'Войти',exact:true}).click();
          await page.waitForURL('**/admin');
          await page.locator('#admin-workload').waitFor();
          await page.locator('#admin-upcoming').waitFor();
          await checkLayout(page,'admin-dashboard');
          const period=page.locator('#admin-period');
          await period.locator('[name=from]').fill(day);
          await period.locator('[name=to]').fill(dateAfter(3));
          await period.locator('[name=pool]').selectOption('2');
          await period.getByRole('button',{name:'Показать'}).click();
          await page.waitForURL(url=>url.pathname==='/admin' && url.searchParams.get('from')===day && url.searchParams.get('to')===dateAfter(3) && url.searchParams.get('pool')==='2');
          const workload=page.locator('#admin-workload');
          await workload.getByText('Almaty Arena',{exact:true}).waitFor();
          await workload.getByText('Rakhat Fitness',{exact:true}).waitFor({state:'detached'});
          const quickSearch=page.locator('#admin-quick-search');
          await quickSearch.locator('[name=q]').fill(email);
          await quickSearch.locator('[name=q]').press('Enter');
          await page.waitForURL(url=>url.pathname==='/admin/bookings' && url.searchParams.get('q')===email);
          await page.locator('#admin-search').waitFor();
          await checkLayout(page,'admin-bookings');
          const matchingBooking=page.locator('#admin-records').getByText(email,{exact:false}).first();
          await matchingBooking.waitFor();
          await page.locator('#admin-status').selectOption('confirmed');
          await matchingBooking.waitFor({state:'hidden'});
          const filtered=new URL(page.url());
          assert.equal(filtered.searchParams.get('q'),email,'Admin search is shareable by URL');
          assert.equal(filtered.searchParams.get('status'),'confirmed');
          await page.reload();
          await page.locator('#admin-search').waitFor();
          await matchingBooking.waitFor({state:'hidden'});
          assert.equal(await page.locator('#admin-search').inputValue(),email);
          assert.equal(await page.locator('#admin-status').inputValue(),'confirmed');
          await page.locator('#admin-status').selectOption('cancelled');
          await matchingBooking.waitFor();
          await page.getByRole('link',{name:'Услуги и цены'}).click();
          await page.waitForURL('**/admin/services');
          await page.locator('[data-edit-service="1"]').waitFor();
          await checkLayout(page,'admin-services');
          await page.locator('[data-edit-service="1"]').click();
          const price=width===390 || width===1440 ? 2700 : 2800;
          await page.locator('[name=price]').fill(String(price));
          await page.getByRole('button',{name:'Сохранить услугу'}).click();
          await page.getByRole('dialog').waitFor({state:'hidden'});
          assert.equal((await (await page.request.get(base+'/api/services')).json()).find(service=>service.id===1).price,price);
          await page.locator('a[href="/admin/schedule"]').first().click();
          await page.waitForURL('**/admin/schedule');
          await page.locator('#admin-date').fill(day);
          await page.locator('#admin-date').blur();
          await page.waitForURL(url=>url.pathname==='/admin/schedule' && url.searchParams.get('date')===day);
          await page.reload();
          await page.locator('#admin-date').waitFor();
          await checkLayout(page,'admin-schedule');
          await page.getByRole('button',{name:'Добавить сеанс'}).click();
          assert.equal(await page.locator('#admin-date').inputValue(),day);
          await page.locator('[name=start]').fill(day+'T23:59');
          await page.locator('[name=capacity]').fill('5');
          await page.getByRole('button',{name:'Сохранить сеанс'}).click();
          const session = page.locator('.admin-slot').filter({hasText:'23:59'});
          await session.waitFor();
          assert.equal((await (await page.request.get(base+'/api/slots?service=1&date='+day)).json()).at(-1).available,5);
          await session.getByRole('button',{name:'Удалить'}).click();
          await page.getByRole('button',{name:'Удалить сеанс',exact:true}).click();
          await session.waitFor({state:'detached'});
          await page.getByRole('link',{name:'Статистика по услугам'}).click();
          await page.getByRole('heading',{name:'Посетители по услугам'}).waitFor();
          await checkLayout(page,'admin-metrics');
          if (width===390) {
            const ended=await page.request.post(base+'/api/admin/slots',{data:{serviceId:4,start:day+'T23:55',capacity:1,active:false}});
            assert.equal(ended.status(),201);
            const {id:closedSlot}=await ended.json();
            const slots=await (await page.request.get(base+'/api/slots?service=4&date='+day)).json();
            const open=slots.find(item=>item.status==='available');
            const makeFull=await page.request.post(base+'/api/bookings',{data:bookingRequest(open,services.find(s=>s.id===4))});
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
            if (name==='Chromium') await page.screenshot({path:'test-results/booking-statuses.png',fullPage:true});
            const fullBooking=await makeFull.json();
            assert.equal((await page.request.post(base+'/api/bookings/'+fullBooking.id+'/cancel')).status(),200);
            assert.equal((await page.request.delete(base+'/api/admin/slots/'+closedSlot)).status(),204);
          }
          const missing=await page.goto(base+'/services/999999');
          assert.equal(missing.status(),404);
          await page.getByRole('heading',{name:'Услуга не найдена'}).waitFor();
          assert.equal((await page.goto(base+'/pools/not-a-venue')).status(),404);
          assert.deepEqual(errors,[]);
          console.log(`${name} ${width} px: PASS (бассейн, каталог, вход, запись, билет, история, отмена, администрирование, внешний API)`);
        } catch (error) {
          throw new Error(`${name} ${width} px browser workflow failed`,{cause:error});
        } finally { await page.close(); }
      }
    } finally { await browser.close(); }
  }
} finally {
  output.close();
  server.kill();
}
