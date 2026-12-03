import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import ejs from 'ejs';
import {fileURLToPath} from 'node:url';
import {openDatabase} from './src/model/database.mjs';
import {pages} from './src/http/pages.mjs';
import {seed} from './src/model/seed.mjs';
import {routes} from './src/http/routes.mjs';
import {originAllowed,originGuard} from './src/http/middleware.mjs';
import {problem} from './src/http/problem.mjs';

const db=await openDatabase();
await seed(db);
const app=express();
app.disable('x-powered-by');
if (process.env.AQUAPOOL_TRUST_PROXY==='1') app.set('trust proxy',1);
app.engine('ejs',ejs.__express ?? ejs.renderFile);
app.set('views',fileURLToPath(new URL('./views',import.meta.url)));
app.set('view engine','ejs');
app.use((req,res,next)=>{
  res.set({
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'same-origin',
    'Content-Security-Policy':"default-src 'self'; connect-src 'self' https://api.open-meteo.com; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  });
  if (req.secure) res.set('Strict-Transport-Security','max-age=31536000');
  if (process.env.AQUAPOOL_LOG!=='false') {
    const start=performance.now();
    res.on('finish',()=>console.log(JSON.stringify({method:req.method,path:req.path,status:res.statusCode,ms:Math.round(performance.now()-start)})));
  }
  next();
});
app.get('/healthz',async (req,res)=>{
  await db.query('SELECT 1');
  res.json({status:'ok'});
});
app.use(express.static(fileURLToPath(new URL('./public',import.meta.url)),{index:false}));
app.use('/api',(req,res,next)=>{res.set('Cache-Control','no-store');next();},
  cors((req,callback)=>callback(null,{origin:originAllowed(req,req.get('origin'))?req.get('origin') || false:false,credentials:true,methods:['GET','POST','PUT','DELETE','OPTIONS']})),
  originGuard,express.json({limit:'16kb'}),routes(db));
app.use(pages(db));
app.use((req,res,next)=>next(problem(404,'Страница не найдена.')));
app.use((error,req,res,next)=>{
  if (res.headersSent) return next(error);
  const status=Number.isInteger(error.status) && error.status>=400 && error.status<500 ? error.status : 500;
  if (status===500) console.error(error.message);
  const message = error.type==='entity.parse.failed' ? 'Некорректный JSON.' :
    error.type==='entity.too.large' ? 'Слишком большой запрос.' :
    status===500 ? 'Ошибка сервера. Попробуйте ещё раз.' : error.message;
  res.status(status).json({error:message});
});
const server=app.listen(Number(process.env.PORT ?? 3000),process.env.HOST || '127.0.0.1',()=>{
  console.log('AquaPool: http://'+server.address().address+':'+server.address().port);
});
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close(async ()=>{
  await db.close();
  process.exitCode=0;
}));
