import {bookingRequest} from './booking-request.js';

const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money = (value) => new Intl.NumberFormat('ru-KZ').format(value) + ' ₸';
const fmt = (date,options) => new Intl.DateTimeFormat('ru-KZ',{timeZone:'Asia/Almaty',...options}).format(date);
const asDate = (day) => new Date(day+'T12:00:00Z');
const addDays = (day,offset) => new Date(asDate(day).getTime()+offset*86400000).toISOString().slice(0,10);
const sessionDate = (start) => fmt(new Date(start+'Z'),{day:'numeric',month:'long'});
const sessionTime = (start) => fmt(new Date(start+'Z'),{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const asLocalInput = (start) => new Date(Date.parse(start+'Z')+18000000).toISOString().slice(0,16);
const future = (start) => Date.parse(start+'Z')>Date.now();
const paths = {
  user:'<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
  waves:'<path d="M2 8c4 0 4-3 8-3s4 3 8 3c2 0 3-1 4-2M2 14c4 0 4-3 8-3s4 3 8 3c2 0 3-1 4-2M2 20c4 0 4-3 8-3s4 3 8 3c2 0 3-1 4-2"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  ticket:'<path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6zM14 5v3m0 3v2m0 3v3"/>'
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const state = {today:'',day:'',week:0,poolId:0,serviceId:0,services:[],slots:[],slotId:0,quantity:1,adminTab:'dashboard',adminDate:'',admin:null};
const service = () => state.services.find(item=>item.id===state.serviceId);
const slot = () => state.slots.find(item=>item.id===state.slotId);
const dialog = $('#dialog');
const page = $('#private-page');
const workspace = page?.dataset.workspace;
const schedule = $('#schedule');
const adminPage = Boolean(workspace);
const params = new URLSearchParams(location.search);
let toastTimer;
let slotRequest;
let slotToRestore=0;
const adminFilters = {
  query: (params.get('q') || '').slice(0,120),
  status: ['confirmed','cancelled'].includes(params.get('status')) ? params.get('status') : '',
  poolId: adminId(params.get('pool')),
  from: validDate(params.get('from')) ? params.get('from') : '',
  to: validDate(params.get('to')) ? params.get('to') : '',
  page: adminId(params.get('page')) || 1
};
const lastBookingDate = '9999-12-24';
let pageRequest = 0;
let adminSearchTimer;
const adminFormats = {free:'Свободное плавание',family:'Семейное плавание',coached:'С тренером',fitness:'Фитнес в воде',other:'Другой формат'};
const post = (data={}) => ({method:'POST',body:JSON.stringify(data)});
async function api(path,options) {
  let response;
  try {
    response = await fetch('/api'+path,{
      ...options,
      headers:options?.body ? {'Content-Type':'application/json'} : undefined
    });
  } catch (error) {
    if (error.name==='AbortError') throw error;
    throw new Error('Нет связи с сервером. Проверьте соединение и попробуйте ещё раз.');
  }
  if (response.status===204) return null;
  const data = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok || data===null) {
    throw Object.assign(new Error(data?.error || 'Сервер временно недоступен. Попробуйте ещё раз.'),{status:response.status});
  }
  return data;
}
function toast(message) {
  clearTimeout(toastTimer);
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  toastTimer = setTimeout(()=>node.hidden=true,4400);
}
function showDialog(title,body,focusTarget='input, textarea, select, .button--primary') {
  $('#dialog-title').textContent = title;
  $('#dialog-body').innerHTML = body;
  if (!dialog.open) dialog.showModal();
  (dialog.querySelector(focusTarget) || $('#close-dialog')).focus();
}
function formHandler(action) {
  const form = dialog.querySelector('form');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    const error = form.querySelector('.form__error');
    submit.disabled = true;
    error.hidden = true;
    try { await action(Object.fromEntries(new FormData(form))); }
    catch (failure) {
      if (failure.status===401) return loginForBooking();
      error.textContent = failure.message;
      error.hidden = false;
    }
    finally { submit.disabled = false; }
  };
}
const formEnd = (label) => `<p class="form__error" role="alert" hidden></p><button class="button button--primary button--wide" type="submit">${label}</button>`;
const tab = (label,attribute,value,pressed) => `<button type="button" data-${attribute}="${value}" aria-pressed="${pressed}">${escape(label)}</button>`;
function renderServices() {
  const picker=$('#pool-picker');
  picker.value=String(state.poolId);
  const {address,slug}=picker.selectedOptions[0].dataset;
  const venue=$('#booking-venue');
  venue.hidden=!slug;
  venue.querySelector('span').textContent=address || '';
  venue.querySelector('a').href=slug?'/pools/'+encodeURIComponent(slug):'/pools';
  $('#service-tabs').innerHTML = state.services.filter(item=>!state.poolId || item.pool_id===state.poolId).map(item=>tab(!state.poolId && item.pool_name?item.name+' · '+item.pool_name:item.name,'service',item.id,item.id===state.serviceId)).join('');

}
function renderDates() {
  if (!state.today) return;
  const first = addDays(state.today,state.week*7);
  $('#month-label').textContent = fmt(asDate(state.day),{month:'long',year:'numeric'});
  $('#prev').disabled = state.week===0;
  $('#next').disabled = addDays(first,7)>lastBookingDate;
  const date = $('#booking-date');
  date.min=state.today;
  date.max=lastBookingDate;
  date.value=state.day;
  date.disabled=false;
  $('#dates').innerHTML = Array.from({length:7},(_,index)=>{
    const day = addDays(first,index);
    const weekday=day===state.today?'Сегодня':fmt(asDate(day),{weekday:'short'});
    const label=weekday+' '+fmt(asDate(day),{day:'numeric',month:'long',year:'numeric'});
    return `<button type="button" ${day>lastBookingDate?'disabled':''} data-day="${day}" class="${day===state.today?'calendar__day--today':''}" aria-label="${label}" aria-pressed="${day===state.day}"><small>${weekday}</small> <b>${Number(day.slice(-2))}</b></button>`;
  }).join('');
}
const unavailableSlotLabels = {full:'Все места заняты',closed:'Запись закрыта',past:'Время прошло'};
function renderSlots() {
  $('#slots').innerHTML = state.slots.map(item=>{
    const available=item.status==='available' && !item.overlaps_visit;
    const label=unavailableSlotLabels[item.status] || (item.overlaps_visit?'У вас занятие':'Мест: '+item.available);
    return `<button type="button" class="schedule__time schedule__time--${item.status}" data-slot="${item.id}" aria-pressed="${item.id===state.slotId}" ${available?'':'disabled'}><b>${sessionTime(item.start)}</b><small>${label}</small></button>`;
  }).join('') || '<p class="schedule__message">На эту дату сеансов нет. Выберите другой день или услугу.</p>';
}
function renderSummary() {
  const item = service();
  const time = slot();
  const cap = Math.min(20,time?.available || 20);
  const total=money((item?.price || 0)*state.quantity);
  const jump=$('#booking-summary-jump');
  jump.hidden=!time;
  jump.querySelector('strong').textContent=time?total:'';
  $('#summary').innerHTML = `
    <div class="booking-details"><div>${icon('waves')}${escape(item?.name || 'Выберите услугу')}</div>
    ${item?.pool_name?`<div>${escape(item.pool_name)} · ${escape(item.pool_address)}</div>`: ''}
    <div>${icon('calendar')}${state.day?sessionDate(state.day+'T12:00'):'Выберите дату'}</div>
    <div>${icon('clock')}${time?sessionTime(time.start):'Выберите время'}${item?' · '+item.duration+' мин':''}</div></div>
    <div class="booking-summary__quantity"><span>Посетители</span><div class="booking-summary__counter"><button type="button" class="button-square" data-quantity="-1" aria-label="Убрать посетителя" ${state.quantity<=1?'disabled':''}>−</button><output aria-label="Количество посетителей">${state.quantity}</output><button type="button" class="button-square" data-quantity="1" aria-label="Добавить посетителя" ${state.quantity>=cap?'disabled':''}>+</button></div></div>
    <div class="booking-summary__total" aria-live="polite"><span>Итого</span><strong>${item?total:'—'}</strong></div>
    <button id="book" class="button button--primary button--wide" type="button" ${!item || !time?'disabled':''}>Забронировать</button>
    <p class="booking-summary__note">${time?money(item.price)+' за посетителя':'Сначала выберите время сеанса.'}</p>`;
}
async function loadSlots(keepSelection=false) {
  slotRequest?.abort();
  const request = new AbortController();
  slotRequest = request;
  slotToRestore = keepSelection ? state.slotId || slotToRestore : 0;
  const selection = slotToRestore;
  const container=$('#slots');
  state.slots = [];
  state.slotId = 0;
  renderSummary();
  if (!service() || !state.day) {
    container.innerHTML='<p class="schedule__message">Для этой площадки пока нет доступных занятий. <a class="text-link" href="/services">Открыть каталог</a></p>';
    container.removeAttribute('aria-busy');
    return;
  }
  container.setAttribute('aria-busy','true');
  container.innerHTML='<p class="schedule__message">Загружаем расписание…</p>';
  try {
    const data = await api(`/slots?service=${state.serviceId}&date=${state.day}`,{signal:request.signal});
    if (request.signal.aborted) return;
    state.slots = data;
    state.slotId = data.find(item=>item.id===selection && item.status==='available' && !item.overlaps_visit)?.id || 0;
    slotToRestore=0;
    if (slot()) state.quantity = Math.min(state.quantity,slot().available);
    if (selection && !slot() && new URLSearchParams(location.search).has('slot')) {
      $('#booking-feedback').textContent='Выбранный сеанс больше недоступен. Выберите другое время.';
    }
    updateQuery('slot','');
    updateQuery('visitors','');
    renderSlots();
    renderSummary();
  } catch (error) {
    if (request.signal.aborted) return;
    if (error.status===401) return loginForBooking(selection);
    container.innerHTML = `<p class="schedule__message" role="alert">${escape(error.message)} <button class="button-link" type="button" id="retry">Повторить</button></p>`;
  } finally {
    if (slotRequest===request) container.removeAttribute('aria-busy');
  }
}
function setServices(services) {
  state.services = services;
  if (!service() || (state.poolId && service().pool_id!==state.poolId)) {
    state.serviceId = state.services.find(item=>!state.poolId || item.pool_id===state.poolId)?.id || 0;
    updateQuery('service',state.serviceId);
  }
  renderServices();
}
function loginForBooking(selection=state.slotId) {
  const destination=new URL(location.href);
  if (schedule) {
    destination.searchParams.set('pool',state.poolId);
    if (state.serviceId) destination.searchParams.set('service',state.serviceId);
    if (state.day) destination.searchParams.set('date',state.day);
    if (selection) {
      destination.searchParams.set('slot',selection);
      destination.searchParams.set('visitors',state.quantity);
    }
  }
  location.replace('/login?next='+encodeURIComponent(destination.pathname+destination.search));
}
function review() {
  $('#booking-feedback').textContent='';
  const chosen = slot(), product = service(), quantity = state.quantity;
  if (!chosen || !product) return;
  showDialog('Подтвердите запись',`<form class="editor-form">
    <div class="booking-details"><div>${icon('waves')}${escape(product.name)}</div>${product.pool_name?`<div>${escape(product.pool_name)} · ${escape(product.pool_address)}</div>`:''}<div>${icon('calendar')}${sessionDate(chosen.start)} · ${sessionTime(chosen.start)} · ${product.duration} мин</div><div>${icon('user')}Посетители: ${quantity}</div></div>
    <div class="booking-summary__total"><span>Итого</span><strong>${money(product.price*quantity)}</strong></div>${formEnd('Подтвердить бронирование')}
  </form>`);
  formHandler(async ()=>{
    let record;
    try { record = await api('/bookings',post(bookingRequest(chosen,product,quantity))); }
    catch (error) {
      if (error.status===401) return loginForBooking(chosen.id);
      if (error.status===409) {
        const offers=await api('/services');
        const refreshed=offers.find(entry=>entry.id===product.id);
        if (refreshed && state.poolId && state.poolId!==refreshed.pool_id) {
          state.poolId=refreshed.pool_id || 0;
          updateQuery('pool',String(state.poolId));
        }
        setServices(offers);
        await loadSlots();
        dialog.close();
        const feedback=$('#booking-feedback');
        const moved=state.slots.find(entry=>entry.id===chosen.id);
        const newTime=moved && moved.start!==chosen.start ? ' Новое время — '+sessionTime(moved.start)+'.' : '';
        const newPool=refreshed && refreshed.pool_id!==product.pool_id ? ' Теперь занятие проходит в '+refreshed.pool_name+'.' : '';
        feedback.textContent=error.message+newPool+newTime;
        feedback.focus();
        return;
      }
      throw error;
    }
    showDialog('Запись подтверждена',`<p class="muted">Покажите номер бронирования при посещении.</p>
      <div class="booking-details"><div>${icon('ticket')}№ ${record.code}</div><div>${icon('waves')}${escape(record.service)}</div>${record.pool_name?`<div>${escape(record.pool_name)} · ${escape(record.pool_address)}</div>`:''}
      <div>${icon('calendar')}${sessionDate(record.start)} · ${sessionTime(record.start)}</div><div>${icon('user')}Посетители: ${record.quantity}</div></div>
      <a id="view-bookings" href="/account/bookings/${record.code}" class="button button--primary button--wide">Открыть бронирование</a>`);
    loadSlots();
  });
}
const status = (item) => item.status==='cancelled'?['status--cancelled','Отменено']:future(item.start)?['','Подтверждено']:['status--past','Время сеанса прошло'];
function records(items,admin=false) {
  return items.map(item=>{
    const [style,label] = status(item);
    return `<article class="panel records__item"><div><span class="status ${style}">${label}</span><h3>${admin?escape(item.service):`<a href="/account/bookings/${item.code}">${escape(item.service)}</a>`}</h3>
      <p>${fmt(new Date(item.start+'Z'),{day:'numeric',month:'long',year:'numeric'})} · ${sessionTime(item.start)} · Посетители: ${item.quantity}</p>
      <p class="muted">№ ${item.code} · ${money(item.total)}${item.pool_name?' · '+escape(item.pool_name):''}${admin?' · '+escape(item.name)+' · '+escape(item.email):''}</p></div>
      <div class="records__actions">${!admin?`<a class="button button--outline" href="/account/bookings/${item.code}">Детали</a>`: ''}
      ${!style?`<button type="button" class="button button--danger" data-cancel="${item.id}" data-admin="${admin}">Отменить запись</button>`:''}</div></article>`;
  }).join('') || '<div class="panel muted">Бронирований пока нет.</div>';
}
function cancel(id,admin) {
  showDialog('Отменить бронирование?',`<form class="editor-form"><p class="muted">После отмены места снова появятся в расписании, если сеанс открыт для записи.</p>${formEnd('Да, отменить запись')}
    <button type="button" class="button button--outline" id="keep-booking">Сохранить запись</button></form>`,'#keep-booking');
  $('#keep-booking').onclick = ()=>dialog.close();
  formHandler(async ()=>{
    await api(`${admin?'/admin':''}/bookings/${id}/cancel`,post());
    dialog.close();
    if ($('#ticket')) { location.reload(); return; }
    if ($('#account-workspace')) { location.assign('/account/history#booking-'+id); return; }
    toast('Бронирование отменено.');
    await route();
  });
}
function adminId(value) {
  const id=Number(value);
  return Number.isInteger(id) && id>0 && id<=2147483647 ? id : 0;
}
function adminUrl(path,values={}) {
  const query=new URLSearchParams(Object.entries(values).filter(([,value])=>value)).toString();
  return '/admin/'+path+(query?'?'+query:'');
}
function adminPoolFilter(pools) {
  return `<label>Бассейн<select id="admin-pool" name="pool"><option value="">Все бассейны</option>${pools.map(pool=>
    `<option value="${pool.id}" ${pool.id===adminFilters.poolId?'selected':''}>${escape(pool.name)}</option>`).join('')}</select></label>`;
}
function adminPeriodInputs(from=adminFilters.from,to=adminFilters.to,required=false) {
  const fields=required?'required':'';
  return `<label>Период с<input type="date" id="admin-from" name="from" value="${from}" ${fields}></label>
    <label>Период по<input type="date" id="admin-to" name="to" value="${to}" ${fields}></label>`;
}
function adminSlot(item,preview=false) {
  const day=asLocalInput(item.start).slice(0,10);
  const isFuture=future(item.start);
  const label=!isFuture?'Прошёл':!item.active?'Закрыт':!item.service_active?'Услуга скрыта':'Открыт';
  const time=preview?`${sessionDate(item.start)} · ${sessionTime(item.start)}`:sessionTime(item.start);
  const actions=preview
    ? `<a class="button button--outline" href="${escape(adminUrl('schedule',{date:day,pool:item.pool_id}))}">К расписанию</a>`
    : isFuture?`<button class="button button--outline" type="button" data-edit-slot="${item.id}">Изменить</button>
      ${item.has_history?'':`<button class="button button--danger" type="button" data-remove-slot="${item.id}">Удалить</button>`}`:'';
  return `<article class="panel admin-slot">
    <div><div class="admin-slot__time">${time} <span class="status ${label==='Открыт'?'':'status--past'}">${label}</span></div>
      <h3>${escape(item.name)}</h3>${item.pool_name?`<p class="muted">${escape(item.pool_name)}</p>`:''}</div>
    <div class="admin-slot__capacity"><span>Мест занято: <strong>${item.reserved} из ${item.capacity}</strong></span>
      <meter aria-label="Занято мест" value="${item.reserved}" max="${item.capacity}"></meter></div>
    ${actions?`<div class="records__actions">${actions}</div>`:''}
  </article>`;
}
function renderDashboard({period,pools,stats,workload,slots,bookings}) {
  const periodQuery={from:period.from,to:period.to};
  const statsItems=[['Сеансы',stats.sessions],['Места по записям',`${stats.reserved} из ${stats.capacity}`],
    ['Подтверждённые записи',stats.confirmed],['Сумма по записям',money(stats.total)]];
  return `<form class="panel admin-toolbar" id="admin-period" aria-label="Период сводки">
    ${adminPeriodInputs(period.from,period.to,true)}${adminPoolFilter(pools)}
    <button class="button button--primary" type="submit">Показать</button><p class="form__error admin-toolbar__error" role="alert" hidden></p>
  </form>
  <div class="admin-overview-stats">${statsItems.map(([label,value])=>
    `<div class="panel"><strong>${value}</strong><span class="muted">${label}</span></div>`).join('')}</div>
  <div class="admin-dashboard-grid">
    <section class="panel admin-workload" id="admin-workload" aria-labelledby="admin-workload-title">
      <h2 id="admin-workload-title">Загрузка бассейнов</h2>
      ${workload.map(item=>`<div class="admin-workload__row"><strong>${escape(item.pool_name || 'Без бассейна')}</strong>
        <meter aria-label="Занято мест" value="${item.reserved}" max="${item.capacity}"></meter>
        <span class="muted">${item.reserved} из ${item.capacity} мест · Сеансов: ${item.sessions}</span></div>`).join('') || '<p class="muted">За этот период сеансов нет.</p>'}
    </section>
    <section class="panel admin-lookup" aria-labelledby="admin-lookup-title">
      <h2 id="admin-lookup-title">Найти запись</h2>
      <form action="/admin/bookings" id="admin-quick-search" class="admin-lookup__form">
        <label>Код, имя или email<input type="search" name="q" maxlength="120" required></label>
        <button class="button button--primary" type="submit">Искать</button>
      </form>
    </section>
  </div>
  <section class="admin-section" id="admin-upcoming" aria-labelledby="admin-upcoming-title">
    <div class="admin-section__heading"><h2 id="admin-upcoming-title">Ближайшие сеансы</h2>
      <a class="button button--outline" href="${escape(adminUrl('schedule',{date:period.from,pool:adminFilters.poolId}))}">Открыть расписание</a></div>
    <div class="records">${slots.map(item=>adminSlot(item,true)).join('') || '<div class="panel muted">Предстоящих сеансов в выбранном периоде нет.</div>'}</div>
  </section>
  <section class="admin-section" aria-labelledby="admin-period-records-title">
    <div class="admin-section__heading"><h2 id="admin-period-records-title">Записи за период</h2>
      <a class="button button--outline" href="${escape(adminUrl('bookings',{...periodQuery,pool:adminFilters.poolId}))}">Все записи за период</a></div>
    <p class="muted admin-section__description">Записей: ${stats.bookings} · Посетителей: ${stats.visitors} · Отменено: ${stats.cancelled}</p>
    <div class="records" id="admin-period-records">${records(bookings,true)}</div>
  </section>`;
}
function selectableServices(services) {
  return services.filter(service=>service.active && (!adminFilters.poolId || service.pool_id===adminFilters.poolId));
}
function renderSchedule({date,slots,services,pools}) {
  const canAdd=selectableServices(services).length>0;
  return `<form class="panel admin-toolbar" id="admin-schedule-filters" aria-label="Фильтры расписания">
    <label>Дата расписания<input type="date" id="admin-date" name="date" value="${date}" required></label>
    ${adminPoolFilter(pools)}<button class="button button--primary" type="button" data-edit-slot="0" ${canAdd?'':'disabled'}>Добавить сеанс</button>
  </form>
  ${canAdd?'':'<p class="admin-section__description muted">Для нового сеанса нужна активная услуга в выбранном бассейне. <a class="button-link" href="/admin/services">Открыть услуги</a></p>'}
  <div class="records">${slots.map(item=>adminSlot(item)).join('') || '<div class="panel muted">На эту дату сеансов нет.</div>'}</div>`;
}
function renderAdminCatalog({services}) {
  return `<div class="admin-section__heading"><button class="button button--primary" type="button" data-edit-service="0">Добавить услугу</button></div>
    <div class="records">${services.map(item=>`<article class="panel records__item"><div>
      <span class="status ${item.active?'':'status--past'}">${item.active?'На сайте':'Скрыта'}</span>
      <h3>${escape(item.name)}</h3><p class="muted">${money(item.price)} · ${item.duration} мин${item.pool_name?' · '+escape(item.pool_name):''}</p>
      <p class="muted">${adminFormats[item.format] || adminFormats.other}</p></div>
      <button class="button button--outline" type="button" data-edit-service="${item.id}">Изменить</button></article>`).join('') || '<div class="panel muted">Услуг пока нет.</div>'}</div>`;
}
function renderAdminMetrics(serviceMetrics) {
  const peak=Math.max(1,...serviceMetrics.map(item=>item.visitors));
  return `<section class="panel admin-workload"><h2>Посетители по услугам</h2><p class="muted">За всё время. В число записей входят и отменённые. Посетителей считаем только по подтверждённым записям.</p>
    ${serviceMetrics.map(item=>`<div class="admin-workload__row"><strong>${escape(item.name)} · ${escape(item.pool_name || 'Без бассейна')}</strong>
      <meter aria-label="Посетители, ${escape(item.name)}, ${escape(item.pool_name)}" value="${item.visitors}" max="${peak}"></meter>
      <span class="muted">Посетителей: ${item.visitors} · Записей: ${item.bookings} · Сеансов: ${item.sessions}</span></div>`).join('') || '<p class="muted">Услуг пока нет.</p>'}</section>`;
}
function renderRecordsView({pools}) {
  return `<form class="panel admin-toolbar admin-toolbar--records" id="admin-record-filters" aria-label="Поиск и фильтры записей">
    <label>Найти запись<input id="admin-search" name="q" type="search" maxlength="120" value="${escape(adminFilters.query)}" placeholder="Код, имя, email или услуга"></label>
    <label>Статус<select id="admin-status" name="status"><option value="">Все записи</option>
      <option value="confirmed" ${adminFilters.status==='confirmed'?'selected':''}>Подтверждённые</option>
      <option value="cancelled" ${adminFilters.status==='cancelled'?'selected':''}>Отменённые</option></select></label>
    ${adminPeriodInputs()}${adminPoolFilter(pools)}<button class="button button--primary" type="submit">Показать</button>
    <p class="form__error admin-toolbar__error" role="alert" hidden></p>
  </form><p class="admin-result-count" id="admin-count" role="status"></p><div class="records" id="admin-records"></div><div id="admin-record-pages"></div>`;
}
function renderRecordResults({bookings,count,page:current,pageSize}) {
  adminFilters.page=current;
  updateQuery('page',current>1?current:0);
  $('#admin-count').textContent=`Найдено записей: ${count}`;
  $('#admin-records').innerHTML=records(bookings,true);
  const pages=Math.max(1,Math.ceil(count/pageSize));
  $('#admin-record-pages').innerHTML=pages>1 || current>1?`<nav class="admin-pagination" aria-label="Страницы записей">
    <button class="button button--outline" type="button" data-admin-record-page="${Math.min(current-1,pages)}" ${current===1?'disabled':''}>Назад</button>
    <span>Страница ${current} из ${pages}</span>
    <button class="button button--outline" type="button" data-admin-record-page="${current+1}" ${current>=pages?'disabled':''}>Дальше</button></nav>`:'';
}
const adminViews={dashboard:renderDashboard,schedule:renderSchedule,services:renderAdminCatalog,
  bookings:renderRecordsView,metrics:renderAdminMetrics};
function renderAdmin(data) {
  const tab=state.adminTab;
  if (tab==='schedule') state.adminDate=data.date;
  const content=$('#admin-content');
  const quickSearch=content.querySelector('#admin-quick-search');
  const focused=document.activeElement;
  content.innerHTML=adminViews[tab](data);
  if (quickSearch) {
    content.querySelector('#admin-quick-search').replaceWith(quickSearch);
    if (quickSearch.contains(focused)) focused.focus({preventScroll:true});
  }
  if (tab==='bookings') renderRecordResults(data);
}
function editService(id) {
  const item = state.admin.services.find(entry=>entry.id===id) || {name:'',description:'',price:'',duration:60,format:'other',image:'pool',active:true};
  const options = [['pool','Крытый бассейн'],['swim','Плавание'],['family','Отдых у воды']];
  showDialog(id?'Изменить услугу':'Новая услуга',`<form class="editor-form">
    <label>Бассейн<select name="poolId" required><option value="">Выберите бассейн</option>${state.admin.pools.map(pool=>`<option value="${pool.id}" ${pool.id===item.pool_id?'selected':''}>${escape(pool.name)}</option>`).join('')}</select></label>
    <label>Название<input name="name" maxlength="100" value="${escape(item.name)}" required></label>
    <label>Формат<select name="format" required>${Object.entries(adminFormats).map(([value,label])=>
      `<option value="${value}" ${item.format===value?'selected':''}>${label}</option>`).join('')}</select></label>
    <label>Описание<textarea name="description" rows="3" maxlength="500" required>${escape(item.description)}</textarea></label>
    <label>Цена за посетителя, ₸<input type="number" name="price" min="0" max="10000000" value="${item.price}" required></label>
    <label>Длительность, мин<input type="number" name="duration" min="5" max="720" value="${item.duration}" required></label>
    <label>Фото<select name="image">${options.map(([image,label])=>`<option value="${image}" ${item.image===image?'selected':''}>${label}</option>`).join('')}</select></label>
    <label class="editor-form__check"><input type="checkbox" name="active" ${item.active?'checked':''}>Показывать на сайте</label>${formEnd('Сохранить услугу')}</form>`);
  formHandler(async (data)=>{
    const body = {...data,poolId:Number(data.poolId),price:Number(data.price),duration:Number(data.duration),active:!!data.active};
    await saveAdmin('services',id,body);
  });
}
function editSlot(id) {
  const item = state.admin.slots.find(entry=>entry.id===id);
  const services=item?state.admin.services:selectableServices(state.admin.services);
  const selectedService=item?.service_id || services[0]?.id;
  const reserved=item?.reserved || 0;
  const localNow=new Date(Date.now()+18_000_000).toISOString().slice(0,16);
  const nextHour=new Date(Date.now()+18_000_000+3_600_000).toISOString().slice(0,13)+':00';
  const defaultStart=state.adminDate>localNow.slice(0,10)?state.adminDate+'T09:00':nextHour;
  const start=item?asLocalInput(item.start):defaultStart;
  const policy=reserved?`Дата, время и услуга закреплены подтверждёнными записями. Вместимость можно изменить, оставив не менее ${reserved} мест. Закрытие остановит новые записи, а действующие сохранятся.`:
    item?.has_history?'Услуга закреплена историей бронирований. Время нового сеанса можно изменить.':'';
  showDialog(id?'Изменить сеанс':'Новый сеанс',`<form class="editor-form">
    ${policy?`<p class="muted editor-form__hint">${policy}</p>`:''}
    <label>Услуга<select name="serviceId" required ${item?.has_history?'disabled':''}>${services.map(product=>`<option value="${product.id}" ${selectedService===product.id?'selected':''}>${escape(product.name)}${product.pool_name?' · '+escape(product.pool_name):''}</option>`).join('')}</select></label>
    <label>Дата и время (UTC+5)<input type="datetime-local" name="start" min="${localNow}" required value="${start}" ${reserved?'disabled':''}></label>
    <label>Вместимость<input type="number" name="capacity" min="${Math.max(1,reserved)}" max="500" value="${item?.capacity || 8}" required></label>
    <label class="editor-form__check"><input type="checkbox" name="active" ${item?.active===false?'':'checked'}>Открыть для бронирования</label>${formEnd('Сохранить сеанс')}</form>`);
  formHandler(async (data)=>saveAdmin('slots',id,{start:data.start || start,
    serviceId:Number(data.serviceId || selectedService),capacity:Number(data.capacity),active:!!data.active}));
}
async function saveAdmin(path,id,body) {
  await api('/admin/'+path+(id?'/'+id:''),{...post(body),method:id?'PUT':'POST'});
  if (path==='slots') {
    state.adminDate=body.start.slice(0,10);
    updateQuery('date',state.adminDate);
  }
  dialog.close();
  toast('Изменения сохранены.');
  await route();
}
function adminRequestPath() {
  const {from,to,poolId:pool,query,status,page:current}=adminFilters;
  if (state.adminTab==='dashboard') return adminUrl('dashboard',{from,to,pool});
  if (state.adminTab==='schedule') return adminUrl('schedule',{date:state.adminDate,pool});
  if (state.adminTab==='bookings') return adminUrl('records',{from,to,pool,q:query.trim(),status,page:current>1?current:0});
  return adminUrl(state.adminTab==='services'?'catalog':'metrics');
}
async function route(recordsOnly=false) {
  if (!adminPage) return;
  const request = ++pageRequest;
  const partial=recordsOnly && state.adminTab==='bookings' && $('#admin-records');
  page.setAttribute('aria-busy','true');
  try {
    const data=await api(adminRequestPath());
    if (request!==pageRequest) return;
    state.admin=data;
    if (partial) renderRecordResults(data);
    else renderAdmin(data);
  } catch (error) {
    if (request!==pageRequest) return;
    if (error.status===401) return loginForBooking();
    const message=`<p class="form__error" role="alert">${escape(error.message)}</p><button type="button" class="button button--outline" id="retry-page">Повторить</button>`;
    if (partial) partial.innerHTML=message;
    else $('#admin-content').innerHTML=`<div class="panel"><h2>Не удалось загрузить данные</h2>${message}</div>`;
  } finally {
    if (request===pageRequest) page.removeAttribute('aria-busy');
  }
}
function showRecordPage(current) {
  clearTimeout(adminSearchTimer);
  adminFilters.page=current;
  updateQuery('page',current>1?current:0);
  route(true);
}
function applyAdminFilters(form) {
  const {from,to,pool,q,status}=Object.fromEntries(new FormData(form));
  const error=form.querySelector('.form__error');
  error.hidden=true;
  if (from && to && from>to) {
    error.textContent='Дата окончания должна быть не раньше даты начала.';
    error.hidden=false;
    return;
  }
  Object.assign(adminFilters,{from,to,poolId:adminId(pool)});
  for (const [key,value] of Object.entries({from,to,pool:adminFilters.poolId})) updateQuery(key,value);
  if (state.adminTab==='dashboard') return route();
  Object.assign(adminFilters,{query:q,status});
  updateQuery('q',q.trim());
  updateQuery('status',status);
  showRecordPage(1);
}
function updateQuery(key,value) {
  const url=new URL(location.href);
  if (value) url.searchParams.set(key,value);
  else url.searchParams.delete(key);
  if (url.href!==location.href) history.replaceState(null,'',url);
}
function validDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date;
}
function selectDate(day,syncUrl=true) {
  if (!validDate(day) || day<state.today || day>lastBookingDate) return false;
  if (day===state.day) return true;
  $('#booking-feedback').textContent='';
  state.day=day;
  state.week=Math.floor((Date.parse(day)-Date.parse(state.today))/604800000);
  if (syncUrl) updateQuery('date',day);
  renderDates();
  loadSlots(!syncUrl);
  return true;
}
const selectService = (id) => {
  $('#booking-feedback').textContent='';
  state.serviceId=id;
  updateQuery('service',id);
  $('#service-tabs').querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',Number(button.dataset.service)===id));
  loadSlots();
};
function restoreFocus(selector) { $(selector)?.focus({preventScroll:true}); }
document.addEventListener('click',async (event)=>{
  const button=event.target.closest('button');
  if (!button) return;
  const data=button.dataset;
  if (data.service) selectService(Number(data.service));
  if (data.day) {
    selectDate(data.day);
    restoreFocus(`[data-day="${data.day}"]`);
  }
  if (data.slot) {
    state.slotId=Number(data.slot);
    state.quantity=Math.min(state.quantity,slot().available);
    renderSlots(); renderSummary(); restoreFocus(`[data-slot="${data.slot}"]`);
  }
  if (data.quantity) {
    state.quantity+=Number(data.quantity);
    renderSummary();
    const same = $(`[data-quantity="${data.quantity}"]`);
    (same.disabled?$(`[data-quantity="${-Number(data.quantity)}"]`):same)?.focus({preventScroll:true});
  }
  if (data.cancel) cancel(Number(data.cancel),data.admin==='true');
  if (data.editService) editService(Number(data.editService));
  if (data.editSlot) editSlot(Number(data.editSlot));
  if (data.adminRecordPage) showRecordPage(Number(data.adminRecordPage));
  if (data.removeSlot) {
    showDialog('Удалить сеанс?',`<form class="editor-form"><p>Сеанс исчезнет из расписания.</p>${formEnd('Удалить сеанс')}</form>`,'#close-dialog');
    formHandler(async ()=>{
      await api('/admin/slots/'+data.removeSlot,{method:'DELETE'});
      dialog.close();
      toast('Сеанс удалён.');
      await route();
    });
  }
  if (button.id==='close-dialog') dialog.close();
  if (button.id==='book') review();
  if (button.id==='retry') loadSlots(true);
  if (button.id==='retry-page') route(Boolean($('#admin-records')));
  if (button.id==='prev' || button.id==='next') {
    const step=button.id==='next'?1:-1;
    selectDate(addDays(state.today,(state.week+step)*7));
    if (button.disabled) restoreFocus(`[data-day="${state.day}"]`);
  }
  if (button.id==='logout') {
    try { await api('/logout',post()); location.assign('/'); }
    catch (error) { toast(error.message); }
  }
});
document.addEventListener('input',(event)=>{
  if (event.target.id==='booking-date') selectDate(event.target.value);
  if (event.target.id==='admin-search') {
    adminFilters.query=event.target.value;
    updateQuery('q',adminFilters.query.trim());
    clearTimeout(adminSearchTimer);
    adminSearchTimer=setTimeout(()=>showRecordPage(1),180);
  }
});
document.addEventListener('change',(event)=>{
  if (event.target.id==='booking-date' && !selectDate(event.target.value)) event.target.value=state.day;
  if (event.target.id==='pool-picker') {
    $('#booking-feedback').textContent='';
    state.poolId=Number(event.target.value);
    if (!service() || (state.poolId && service().pool_id!==state.poolId)) {
      state.serviceId=state.services.find(item=>!state.poolId || item.pool_id===state.poolId)?.id || 0;
    }
    updateQuery('pool',String(state.poolId));
    updateQuery('service',state.serviceId);
    renderServices();
    loadSlots();
  }
  if (event.target.id==='admin-status') {
    adminFilters.status=event.target.value;
    updateQuery('status',adminFilters.status);
    showRecordPage(1);
  }
  if (event.target.id==='admin-pool' && state.adminTab!=='dashboard') {
    adminFilters.poolId=adminId(event.target.value);
    updateQuery('pool',adminFilters.poolId);
    if (state.adminTab==='bookings') showRecordPage(1);
    else route().then(()=>restoreFocus('#admin-pool'));
  }
  if (event.target.id==='admin-date' && validDate(event.target.value)) {
    state.adminDate=event.target.value;
    updateQuery('date',state.adminDate);
    route().then(()=>restoreFocus('#admin-date'));
  }
});
document.addEventListener('submit',(event)=>{
  if (!['admin-period','admin-record-filters'].includes(event.target.id)) return;
  event.preventDefault();
  applyAdminFilters(event.target);
});
try {
  if (schedule) {
    $('#summary-icon').innerHTML=icon('ticket');
    $('#local-time').insertAdjacentHTML('afterbegin',icon('clock'));
    state.today=schedule.dataset.today;
    state.serviceId=Number(schedule.dataset.service);
    state.services=JSON.parse(schedule.dataset.services);
    state.poolId=Number(schedule.dataset.pool);
    state.slotId=Number(params.get('slot')) || 0;
    state.quantity=Math.min(20,Math.max(1,Math.trunc(Number(params.get('visitors'))) || 1));
    $('#pool-picker').disabled=$('#pool-picker').options.length<=1;
    for (const button of $('#service-tabs').children) button.disabled=false;
    if (!selectDate(params.get('date'),false)) selectDate(state.today,false);
    window.addEventListener('pageshow',(event)=>{
      if (event.persisted) loadSlots(true);
    });
  } else if (adminPage) {
    const date=params.get('date');
    Object.assign(state,{adminDate:validDate(date)?date:'',adminTab:workspace});
    if (adminFilters.from && adminFilters.to && adminFilters.from>adminFilters.to) adminFilters.to=adminFilters.from;
    route();
  }
} catch (error) {
  const container=schedule?$('#slots'):$('#admin-content');
  container?.removeAttribute('aria-busy');
  if (container) container.innerHTML=`<p role="alert">${escape(error.message)} <a href="" class="button-link">Обновить страницу</a></p>`;
}
