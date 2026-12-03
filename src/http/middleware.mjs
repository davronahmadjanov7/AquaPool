import {problem} from './problem.mjs';
import {getUser,tokenFrom} from '../model/accounts.mjs';

const siteOrigin = process.env.AQUAPOOL_ORIGIN || process.env.RENDER_EXTERNAL_URL;
const trusted = new Set([siteOrigin,...(process.env.AQUAPOOL_CORS_ORIGINS || '').split(',').map(value=>value.trim())].filter(Boolean));
export const originAllowed = (req,origin) => !origin || trusted.has(origin) || (!siteOrigin && origin===req.protocol+'://'+req.get('host'));
export function originGuard(req,res,next) {
  if (!['GET','HEAD','OPTIONS'].includes(req.method) && (!originAllowed(req,req.get('origin')) || req.get('sec-fetch-site')==='cross-site')) return next(problem(403,'Источник запроса отклонён.'));
  next();
}
export const session = db => async (req,res,next)=>{
  req.sessionToken=tokenFrom(req);
  req.user=await getUser(db,req.sessionToken);
  next();
};
export function signedIn(req,res,next) {
  if (!req.user) return next(problem(401,'Войдите в аккаунт.'));
  next();
}
export function admin(req,res,next) {
  if (req.user.role!=='admin') return next(problem(403,'Доступ только для администратора.'));
  next();
}
const attempts = new Map();
const windowMs = 15*60000;
setInterval(()=>{
  for (const [key,limit] of attempts) if (limit.until<Date.now()) attempts.delete(key);
},windowMs).unref();
export function limitAuth(req,res,next) {
  const key=req.ip;
  const limit=attempts.get(key);
  if (!limit || limit.until<=Date.now()) attempts.set(key,{count:1,until:Date.now()+windowMs});
  else if (++limit.count>30) return next(problem(429,'Слишком много попыток. Попробуйте позже.'));
  next();
}
