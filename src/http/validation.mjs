import Joi from 'joi';
import {problem} from './problem.mjs';
import {serviceFormats} from '../model/catalog.mjs';

const id = Joi.number().integer().min(1).max(2147483647).required();
const identity = Joi.string().trim().lowercase().max(254).pattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/).required();
const text = max=>Joi.string().trim().min(1).max(max).required();
function validDate(value,helpers) {
  const day = value.slice(0,10);
  return Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day ? value : helpers.error('any.invalid');
}
const date = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).custom(validDate);
export const schemas = {
  id:Joi.object({id}),
  day:Joi.object({date}),
  adminDashboard:Joi.object({from:date,to:date,pool:id.optional()}),
  adminSchedule:Joi.object({date,pool:id.optional()}),
  adminRecords:Joi.object({from:date,to:date,pool:id.optional(),q:Joi.string().trim().max(120).allow(''),status:Joi.string().valid('confirmed','cancelled'),page:id.optional()}),
  slots:Joi.object({date,service:id}),
  register:Joi.object({name:text(80),address:text(180).min(5),email:identity,password:Joi.string().min(8).max(72,'utf8').required()}),
  login:Joi.object({email:identity,password:Joi.string().min(1).max(512,'utf8').required()}),
  booking:Joi.object({
    slotId:id,quantity:Joi.number().integer().min(1).max(20).required(),
    price:Joi.number().integer().min(0).max(1e7).required(),
    expected:Joi.object({
      serviceId:id, name:text(100), duration:Joi.number().integer().min(5).max(720).required(),
      start:Joi.string().pattern(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/).custom(validDate).required(),
      poolId:id.allow(null), poolName:text(200).allow(null), address:text(300).allow(null)
    }).required()
  }),
  service:Joi.object({poolId:id,name:text(100),description:text(500),price:Joi.number().integer().min(0).max(1e7).required(),duration:Joi.number().integer().min(5).max(720).required(),image:Joi.string().valid('pool','swim','family').required(),active:Joi.boolean().required(),format:Joi.string().valid(...Object.keys(serviceFormats))}),
  slot:Joi.object({serviceId:id,start:Joi.string().pattern(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/).custom(validDate).required(),capacity:Joi.number().integer().min(1).max(500).required(),active:Joi.boolean().required()})
};
export function validate(source,schema) {
  return (req,res,next)=>{
    const {value,error}=schema.validate(req[source] ?? {},{abortEarly:false});
    if (error) return next(problem(400,'Проверьте поля: '+[...new Set(error.details.map(detail=>detail.path.join('.')))].join(', ')+'.'));
    req.validated ??= {};
    req.validated[source]=value;
    next();
  };
}
