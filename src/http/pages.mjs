import express, {Router} from 'express';
import {publicServices,publicPools} from '../model/catalog.mjs';
import {cookieOptions,createSession,lifetime,login,register} from '../model/accounts.mjs';
import {demoEnabled} from '../model/seed.mjs';
import {poolDay} from '../model/time.mjs';
import {limitAuth,originGuard,session} from './middleware.mjs';
import {schemas} from './validation.mjs';

const adminPages = {schedule:'Расписание',services:'Услуги и цены',bookings:'Бронирования',metrics:'Статистика по услугам'};
const money = value => new Intl.NumberFormat('ru-KZ').format(value)+' ₸';
const formatVisit = value => new Intl.DateTimeFormat('ru-KZ',{
  timeZone:'Asia/Almaty',dateStyle:'long',timeStyle:'short'
}).format(new Date(value+'Z'));
const safeNext = value => typeof value==='string' && !/[\s\p{Cc}#]/u.test(value)
  && /^\/(?:book|account|admin)(?:\/[a-z0-9-]+)*$/i.test(value.split('?')[0]) ? value : '/account';

export function pages(db) {
  const router=Router();
  const demo=demoEnabled();
  const view = (req,res,page,title,params={}) => {
    res.set('Cache-Control','private, no-store');
    res.render('layout',{page,title,user:req.user,money,formatVisit,demo,path:req.path,...params});
  };
  const requirePageUser = (req,res,next) => req.user ? next() : res.redirect('/login?next='+encodeURIComponent(safeNext(req.originalUrl)));
  const error = (req,res,status,title,message) => view(req,res.status(status),'error',title,{message});
  router.get('/',session(db),async (req,res)=>{
    const [services,pools]=await Promise.all([publicServices(db),publicPools(db)]);
    view(req,res,'home','Плавание в Алматы',{poolCount:pools.length,serviceCount:services.length,minDuration:services.length?Math.min(...services.map(item=>item.duration)):null});
  });
  router.get('/pools',session(db),async (req,res)=>view(req,res,'pools','Бассейны Алматы',{pools:await publicPools(db)}));
  router.get('/services',session(db),async (req,res)=>{
    const q=typeof req.query.q==='string'?req.query.q.trim().slice(0,100):'';
    const sort=['price','duration'].includes(req.query.sort)?req.query.sort:'';
    const pools=await publicPools(db);
    const pool=pools.find(item=>String(item.id)===req.query.pool);
    const services=(await publicServices(db)).filter(item=>
      (!pool || item.pool_id===pool.id) &&
      [item.name,item.description,item.pool_name,item.pool_address,item.district].some(value=>value?.toLowerCase().includes(q.toLowerCase()))
    );
    if (sort) services.sort((a,b)=>a[sort]-b[sort] || a.id-b.id);
    view(req,res,'services','Услуги бассейна',{services,q,sort,pools,pool});
  });
  router.get('/services/:id',session(db),async (req,res)=>{
    const service=(await publicServices(db)).find(item=>String(item.id)===req.params.id);
    if (!service) return error(req,res,404,'Услуга не найдена','Откройте каталог, чтобы посмотреть доступные услуги.');
    view(req,res,'service',service.name,{service});
  });
  router.get('/book',session(db),async (req,res)=>{
    if (!req.user) return res.set('Cache-Control','private, no-store').redirect('/register?next='+encodeURIComponent(safeNext(req.originalUrl)));
    const bookingServices=await publicServices(db);
    const serviceId=typeof req.query.service==='string'?Number(req.query.service):0;
    const bookingService=bookingServices.find(item=>item.id===serviceId) ?? bookingServices[0];
    view(req,res,'book','Расписание и запись',{bookingServices,bookingService,bookingToday:poolDay()});
  });
  router.get(['/about','/visit'],session(db),(req,res)=>view(req,res,'visit','Подготовка к визиту'));
  for (const [path,action,isRegister] of [['/login',login,false],['/register',register,true]]) {
    const title=isRegister?'Создать аккаунт':'Вход в AquaPool';
    const authView=(req,res,values={})=>view(req,res,'auth',title,{isRegister,nextPath:safeNext(req.query.next),formError:'',email:'',name:'',address:'',...values});
    router.get(path,session(db),(req,res)=>req.user?res.redirect(safeNext(req.query.next)):authView(req,res));
    router.post(path,originGuard,limitAuth,express.urlencoded({extended:false,limit:'4kb'}),session(db),async (req,res)=>{
      const {next:destination,...fields}=req.body || {};
      const values={nextPath:safeNext(destination),email:typeof fields.email==='string'?fields.email.slice(0,254):'',name:typeof fields.name==='string'?fields.name.slice(0,80):'',address:typeof fields.address==='string'?fields.address.slice(0,180):''};
      const {value, error:invalid}=schemas[isRegister?'register':'login'].validate(fields);
      if (invalid) return authView(req,res.status(400),{...values,formError:isRegister?'Проверьте имя, адрес, email и пароль от 8 символов и до 72 байт.':'Проверьте email и пароль.'});
      try {
        const user=await action(db,value);
        const token=await createSession(db,user.id,req.sessionToken);
        res.cookie('aquapool',token,{...cookieOptions,maxAge:lifetime}).redirect(303,values.nextPath);
      } catch (failure) {
        if (![401,409].includes(failure.status)) throw failure;
        authView(req,res.status(failure.status),{...values,formError:failure.message});
      }
    });
  }
  router.get(['/account','/account/history'],session(db),requirePageUser,(req,res)=>view(req,res,'workspace','Мои бронирования',{workspace:'account'}));
  router.get('/account/bookings/:code',session(db),requirePageUser,async (req,res)=>{
    const record=await db.one('SELECT * FROM bookings WHERE code=$1 AND user_id=$2',req.params.code,req.user.id);
    if (!record) return error(req,res,404,'Бронирование не найдено','Проверьте номер записи в личном кабинете.');
    const upcoming=record.status==='confirmed' && Date.parse(record.start+'Z')>Date.now();
    view(req,res,'ticket','Бронирование № '+record.code,{record,upcoming});
  });
  router.get(['/admin','/admin/:tab'],session(db),requirePageUser,(req,res)=>{
    if (req.user.role!=='admin') return error(req,res,403,'Доступ ограничен','Управление бассейном доступно администратору.');
    const tab=req.params.tab || 'schedule';
    if (!Object.hasOwn(adminPages,tab)) return error(req,res,404,'Раздел не найден','Вернитесь в панель управления расписанием.');
    view(req,res,'workspace',adminPages[tab]+' · Управление бассейном',{workspace:tab});
  });
  router.get(/.*/,session(db),(req,res,next)=>req.path.startsWith('/api/')?next():error(req,res,404,'Страница не найдена','Воспользуйтесь меню или вернитесь на главную.'));
  return router;
}
