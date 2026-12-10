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
const state = {today:'',day:'',week:0,poolId:0,serviceId:0,services:[],slots:[],slotId:0,user:null,quantity:1,accountTab:'upcoming',adminTab:'schedule',adminDate:'',admin:null};
const service = () => state.services.find(item=>item.id===state.serviceId);
const slot = () => state.slots.find(item=>item.id===state.slotId);
const dialog = $('#dialog');
const page = $('#private-page');
const workspace = page?.dataset.workspace;
const schedule = $('#schedule');
const adminPage = Boolean(workspace && workspace!=='account');
const params = new URLSearchParams(location.search);
let toastTimer;
let slotRequest;
const adminFilters = {
  query: (params.get('q') || '').slice(0,120),
  status: ['confirmed','cancelled'].includes(params.get('status')) ? params.get('status') : '',
  poolId: Number(params.get('pool')) || 0
};
const lastBookingDate = '9999-12-24';
let pageRequest = 0;
const adminLabels = {schedule:'Расписание',services:'Услуги и цены',bookings:'Бронирования',metrics:'Статистика по услугам'};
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
function showDialog(title,body) {
  $('#dialog-title').textContent = title;
  $('#dialog-body').innerHTML = body;
  if (!dialog.open) dialog.showModal();
  (dialog.querySelector('input, textarea, select, .button--primary') || $('#close-dialog')).focus();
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
  const pools=new Map(state.services.filter(item=>item.pool_id).map(item=>[item.pool_id,item.pool_name]));
  const picker=$('#pool-picker');
  picker.innerHTML='<option value="0">Все бассейны</option>'+[...pools].map(([id,name])=>`<option value="${id}">${escape(name)}</option>`).join('');
  picker.value=String(state.poolId);
  picker.disabled=state.services.length===0;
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
    return `<button type="button" ${day>lastBookingDate?'disabled':''} data-day="${day}" class="${day===state.today?'calendar__day--today':''}" aria-label="${day===state.today?'Сегодня, ':''}${fmt(asDate(day),{weekday:'long',day:'numeric',month:'long'})}" aria-pressed="${day===state.day}"><small>${day===state.today?'Сегодня':fmt(asDate(day),{weekday:'short'})}</small><b>${Number(day.slice(-2))}</b></button>`;
  }).join('');
}
const unavailableSlotLabels = {full:'Все места заняты',closed:'Запись закрыта',past:'Время прошло'};
function renderSlots() {
  $('#slots').innerHTML = state.slots.map(item=>{
    const available=item.status==='available';
    const label=available?'Мест: '+item.available:unavailableSlotLabels[item.status];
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
  const selection = keepSelection ? state.slotId : 0;
  const container=$('#slots');
  state.slots = [];
  state.slotId = 0;
  renderSummary();
  if (!service() || !state.day) {
    container.innerHTML='<p class="schedule__message">Пока нет доступных услуг.</p>';
    container.removeAttribute('aria-busy');
    return;
  }
  container.setAttribute('aria-busy','true');
  container.innerHTML='<p class="schedule__message">Загружаем расписание…</p>';
  try {
    const data = await api(`/slots?service=${state.serviceId}&date=${state.day}`,{signal:request.signal});
    if (request.signal.aborted) return;
    state.slots = data;
    state.slotId = data.find(item=>item.id===selection && item.status==='available')?.id || 0;
    if (slot()) state.quantity = Math.min(state.quantity,slot().available);
    renderSlots();
    renderSummary();
  } catch (error) {
    if (request.signal.aborted) return;
    if (error.status===401) return loginForBooking();
    container.innerHTML = `<p class="schedule__message" role="alert">${escape(error.message)} <button class="button-link" type="button" id="retry">Повторить</button></p>`;
  } finally {
    if (slotRequest===request) container.removeAttribute('aria-busy');
  }
}
function setServices(services) {
  state.services = services;
  if (!service()) state.serviceId = state.services[0]?.id || 0;
  state.poolId=service()?.pool_id || 0;
  renderServices();
}
function loginForBooking() {
  location.replace('/login?next='+encodeURIComponent(location.pathname+location.search));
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
    try { record = await api('/bookings',post({slotId:chosen.id,quantity,price:product.price})); }
    catch (error) {
      if (error.status===401) return loginForBooking();
      if (error.status===409) {
        setServices(await api('/services'));
        await loadSlots(true);
        dialog.close();
        $('#booking-feedback').textContent=error.message;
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
    <button type="button" class="button button--outline" id="keep-booking">Сохранить запись</button></form>`);
  $('#keep-booking').onclick = ()=>dialog.close();
  formHandler(async ()=>{
    await api(`${admin?'/admin':''}/bookings/${id}/cancel`,post());
    dialog.close();
    if ($('#ticket')) { location.reload(); return; }
    toast('Бронирование отменено.');
    await route();
  });
}
const pageHeading = (title,subtitle,actions) => `<div class="section__heading"><div><div class="eyebrow">AQUAPOOL</div><h1>${title}</h1><p>${escape(subtitle)}</p></div></div><div class="account__actions account__tabs">${actions}<button class="button button--outline" type="button" id="logout">Выйти</button></div>`;
const toggle = (label,destination) => `<a class="button button--outline" href="${destination}">${label}</a>`;
function renderAccount(items) {
  const upcoming = (item)=>item.status==='confirmed' && future(item.start);
  const selection = items.filter(item=>state.accountTab==='upcoming'?upcoming(item):!upcoming(item));
  if (state.accountTab==='upcoming') selection.reverse();
  $('#private-page').innerHTML = pageHeading('Мои бронирования',state.user.name,toggle('Записаться','/book')+(state.user.role==='admin'?toggle('Администрирование','/admin'):'')) +
    `<div class="tabs account__tabs"><a href="/account" aria-current="${state.accountTab==='upcoming'?'page':'false'}">Предстоящие</a><a href="/account/history" aria-current="${state.accountTab==='past'?'page':'false'}">История</a></div>
     <div class="records">${records(selection)}</div>`;
}
function renderAdmin(data) {
  const {stats,services,serviceMetrics,pools}=data;
  const validPool=pools.some(pool=>pool.id===adminFilters.poolId);
  if (!validPool) adminFilters.poolId=0;
  const slots=adminFilters.poolId
    ? data.slots.filter(slot=>services.find(service=>service.id===slot.service_id)?.pool_id===adminFilters.poolId)
    : data.slots;
  const metrics = [['Всего записей',stats.bookings],['Посетителей по записям',stats.visitors],['Сумма по записям',money(stats.total)],['Отменено',stats.cancelled]];
  const overview = `<div class="admin-stats">${metrics.map(([label,value])=>`<div class="panel"><strong>${value}</strong><span class="muted">${label}</span></div>`).join('')}</div>`;
  const peak = Math.max(1,...serviceMetrics.map(item=>item.visitors));
  const chart = `<section class="panel"><h3>Посетители по услугам</h3><p class="muted">В статистике за всё время учитываются все записи и сеансы. Посетители считаются по подтверждённым записям.</p>
    ${serviceMetrics.map(item=>`<div class="metrics__row"><strong>${escape(item.name)}</strong><meter aria-label="${escape(item.name)}" value="${item.visitors}" max="${peak}"></meter><span class="muted">Посетителей: ${item.visitors} · Записей: ${item.bookings} · Сеансов: ${item.sessions}</span></div>`).join('') || '<p>Услуг пока нет.</p>'}</section>`;
  const schedule = `<div class="panel admin__filters"><label>Дата расписания<input type="date" id="admin-date" value="${state.adminDate}" required></label>
    <label>Бассейн<select id="admin-pool"><option value="">Все бассейны</option>${pools.map(pool=>`<option value="${pool.id}" ${pool.id===adminFilters.poolId?'selected':''}>${escape(pool.name)}</option>`).join('')}</select></label>
    <button class="button button--primary" type="button" data-edit-slot="0">Добавить сеанс</button></div>
    <div class="records">${slots.map(item=>`<article class="panel records__item"><div><span class="status ${item.active?'':'status--past'}">${item.active?'Открыт':'Закрыт'}</span><h3>${sessionTime(item.start)} · ${escape(item.name)}</h3>${item.pool_name?`<p class="muted">${escape(item.pool_name)}</p>`: ''}<p class="muted">Мест занято: ${item.reserved} из ${item.capacity}</p></div>
    ${future(item.start)?`<div class="records__actions"><button type="button" class="button button--outline" data-edit-slot="${item.id}">Изменить</button>${item.has_history?'':` <button type="button" class="button button--danger" data-remove-slot="${item.id}">Удалить</button>`}</div>`:''}</article>`).join('') || '<div class="panel muted">На эту дату сеансов нет.</div>'}</div>`;
  const catalog = `<div class="admin__filters"><button class="button button--primary" type="button" data-edit-service="0">Добавить услугу</button></div><div class="records">${services.map(item=>`<article class="panel records__item"><div><span class="status ${item.active?'':'status--past'}">${item.active?'На сайте':'Скрыта'}</span><h3>${escape(item.name)}</h3><p class="muted">${money(item.price)} · ${item.duration} мин${item.pool_name?' · '+escape(item.pool_name):''}</p></div><button type="button" class="button button--outline" data-edit-service="${item.id}">Изменить</button></article>`).join('')}</div>`;
  $('#private-page').innerHTML = pageHeading('Управление бассейном',adminLabels[state.adminTab],toggle('Личный кабинет','/account'))+overview+
    `<div class="tabs account__tabs">${Object.entries(adminLabels).map(([key,label])=>`<a href="/admin/${key}" aria-current="${key===state.adminTab?'page':'false'}">${label}</a>`).join('')}</div>`+
    ({schedule,services:catalog,metrics:chart,bookings:`<div class="panel admin__filters"><label>Найти запись<input id="admin-search" type="search" maxlength="120" value="${escape(adminFilters.query)}" placeholder="Номер, имя, email или услуга"></label><label>Статус<select id="admin-status"><option value="">Все записи</option><option value="confirmed" ${adminFilters.status==='confirmed'?'selected':''}>Подтверждённые</option><option value="cancelled" ${adminFilters.status==='cancelled'?'selected':''}>Отменённые</option></select></label><p class="admin__count" id="admin-count" role="status"></p></div><div class="records" id="admin-records"></div>`}[state.adminTab]);
  if (state.adminTab==='bookings') filterAdminBookings();
}
function editService(id) {
  const item = state.admin.services.find(entry=>entry.id===id) || {name:'',description:'',price:'',duration:60,image:'pool',active:true};
  const options = [['pool','Крытый бассейн'],['swim','Плавание'],['family','Отдых у воды']];
  showDialog(id?'Изменить услугу':'Новая услуга',`<form class="editor-form">
    <label>Бассейн<select name="poolId" required><option value="">Выберите бассейн</option>${state.admin.pools.map(pool=>`<option value="${pool.id}" ${pool.id===item.pool_id?'selected':''}>${escape(pool.name)}</option>`).join('')}</select></label>
    <label>Название<input name="name" maxlength="100" value="${escape(item.name)}" required></label>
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
  const defaultService=state.admin.services.find(service=>
    service.active && (!adminFilters.poolId || service.pool_id===adminFilters.poolId)
  );
  const selectedService=item?.service_id || defaultService?.id;
  const localNow=new Date(Date.now()+18_000_000).toISOString().slice(0,16);
  const nextHour=new Date(Date.now()+18_000_000+3_600_000).toISOString().slice(0,13)+':00';
  const defaultStart=state.adminDate>localNow.slice(0,10)?state.adminDate+'T09:00':nextHour;
  showDialog(id?'Изменить сеанс':'Новый сеанс',`<form class="editor-form">
    <label>Услуга<select name="serviceId" required ${item?.has_history?'disabled':''}>${state.admin.services.map(product=>`<option value="${product.id}" ${selectedService===product.id?'selected':''}>${escape(product.name)}${product.pool_name?' · '+escape(product.pool_name):''}</option>`).join('')}</select></label>
    ${item?.has_history?'<p class="muted editor-form__hint">У сеанса есть история записей. Можно изменить время и вместимость с учётом подтверждённых записей.</p>':''}
    <label>Дата и время (UTC+5)<input type="datetime-local" name="start" min="${localNow}" required value="${item?asLocalInput(item.start):defaultStart}"></label>
    <label>Вместимость<input type="number" name="capacity" min="1" max="500" value="${item?.capacity || 8}" required></label>
    <label class="editor-form__check"><input type="checkbox" name="active" ${item?.active===false?'':'checked'}>Открыть для бронирования</label>${formEnd('Сохранить сеанс')}</form>`);
  formHandler(async (data)=>saveAdmin('slots',id,{...data,serviceId:Number(data.serviceId || selectedService),capacity:Number(data.capacity),active:!!data.active}));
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
async function route() {
  if (!page) return;
  const request = ++pageRequest;
  page.setAttribute('aria-busy','true');
  try {
    const data = await api(adminPage?'/admin?date='+encodeURIComponent(state.adminDate):'/bookings');
    if (request!==pageRequest) return;
    if (adminPage) { state.admin=data; renderAdmin(data); }
    else renderAccount(data);
  } catch (error) {
    if (request!==pageRequest) return;
    if (error.status===401) return loginForBooking();
    page.innerHTML='<h1>Не удалось загрузить страницу</h1><p class="form__error" role="alert">'+escape(error.message)+'</p><button type="button" class="button button--outline" id="retry-page">Повторить</button>';
  } finally {
    if (request===pageRequest) page.removeAttribute('aria-busy');
  }
}
function filterAdminBookings() {
  const q=adminFilters.query.trim().toLowerCase();
  const status=adminFilters.status;
  const all=state.admin.bookings;
  const results=all.filter(item=>
    (!status || item.status===status) &&
    [item.code,item.name,item.email,item.service,item.pool_name].some(value=>value?.toLowerCase().includes(q))
  );
  $('#admin-count').textContent=`Найдено ${results.length} из ${all.length}`;
  $('#admin-records').innerHTML=records(results,true);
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
  loadSlots();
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
  if (data.removeSlot) {
    showDialog('Удалить сеанс?',`<form class="editor-form"><p>Сеанс исчезнет из расписания.</p>${formEnd('Удалить сеанс')}</form>`);
    formHandler(async ()=>{
      await api('/admin/slots/'+data.removeSlot,{method:'DELETE'});
      dialog.close();
      toast('Сеанс удалён.');
      await route();
    });
  }
  if (button.id==='close-dialog') dialog.close();
  if (button.id==='book') review();
  if (button.id==='retry') loadSlots();
  if (button.id==='retry-page') route();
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
    filterAdminBookings();
  }
});
document.addEventListener('change',(event)=>{
  if (event.target.id==='booking-date' && !selectDate(event.target.value)) event.target.value=state.day;
  if (event.target.id==='pool-picker') {
    $('#booking-feedback').textContent='';
    state.poolId=Number(event.target.value);
    if (state.poolId && service()?.pool_id!==state.poolId) state.serviceId=state.services.find(item=>item.pool_id===state.poolId)?.id || 0;
    updateQuery('service',state.serviceId);
    renderServices();
    loadSlots();
  }
  if (event.target.id==='admin-status') {
    adminFilters.status=event.target.value;
    updateQuery('status',adminFilters.status);
    filterAdminBookings();
  }
  if (event.target.id==='admin-pool') {
    adminFilters.poolId=Number(event.target.value);
    updateQuery('pool',adminFilters.poolId);
    renderAdmin(state.admin);
    restoreFocus('#admin-pool');
  }
  if (event.target.id==='admin-date' && event.target.value) {
    state.adminDate=event.target.value;
    updateQuery('date',state.adminDate);
    route();
  }
});
try {
  if (schedule) {
    $('#summary-icon').innerHTML=icon('ticket');
    $('#local-time').insertAdjacentHTML('afterbegin',icon('clock'));
    state.today=schedule.dataset.today;
    state.serviceId=Number(schedule.dataset.service);
    state.services=JSON.parse(schedule.dataset.services);
    state.poolId=service()?.pool_id || 0;
    $('#pool-picker').disabled=state.services.length===0;
    for (const button of $('#service-tabs').children) button.disabled=false;
    if (!selectDate(params.get('date'),false)) selectDate(state.today,false);
    window.addEventListener('pageshow',(event)=>{
      if (event.persisted) loadSlots(true);
    });
  } else if (page) {
    const {user,today}=await api('/me');
    if (!user) loginForBooking();
    else {
      const date=params.get('date');
      Object.assign(state,{user,adminDate:validDate(date)?date:today,accountTab:location.pathname.endsWith('/history')?'past':'upcoming',adminTab:workspace});
      route();
    }
  }
} catch (error) {
  const container=schedule?$('#slots'):page;
  container?.removeAttribute('aria-busy');
  if (container) container.innerHTML=`<p role="alert">${escape(error.message)} <a href="" class="button-link">Обновить страницу</a></p>`;
}
