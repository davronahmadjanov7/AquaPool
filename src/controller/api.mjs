import * as accounts from '../model/accounts.mjs';
import * as bookings from '../model/bookings.mjs';
import * as catalog from '../model/catalog.mjs';
import * as admin from '../model/admin.mjs';
import {poolDay} from '../model/time.mjs';

export function apiController(db) {
  const authenticate = (action,status) => async (req,res)=>{
    const user=await action(db,req.validated.body);
    const token=await accounts.createSession(db,user.id,req.sessionToken);
    res.cookie('aquapool',token,{...accounts.cookieOptions,maxAge:accounts.lifetime}).status(status).json({user});
  };
  return {
    services:async (req,res)=>res.json(await catalog.publicServices(db)),
    slots:async (req,res)=>{
      const {service,date=poolDay()}=req.validated.query;
      res.json(await catalog.publicSlots(db,service,date,req.user.id));
    },
    me:(req,res)=>res.json({user:req.user || null,today:poolDay()}),
    register:authenticate(accounts.register,201),
    login:authenticate(accounts.login,200),
    logout:async (req,res)=>{
      await accounts.removeSession(db,req.sessionToken);
      res.clearCookie('aquapool',accounts.cookieOptions).json({ok:true});
    },
    bookings:async (req,res)=>res.json(await bookings.list(db,req.user.id)),
    book:async (req,res)=>res.status(201).json(await bookings.create(db,req.user.id,req.validated.body)),
    cancel:async (req,res)=>{
      await bookings.cancel(db,req.validated.params.id,req.user.id);
      res.json({ok:true});
    },
    adminCancel:async (req,res)=>{
      await bookings.cancel(db,req.validated.params.id);
      res.json({ok:true});
    },
    overview:async (req,res)=>res.json(await catalog.adminOverview(db,req.validated.query.date || poolDay())),
    dashboard:async (req,res)=>res.json(await admin.dashboard(db,req.validated.query)),
    schedule:async (req,res)=>res.json(await admin.schedule(db,req.validated.query)),
    catalog:async (req,res)=>res.json(await admin.catalog(db)),
    records:async (req,res)=>res.json(await admin.records(db,req.validated.query)),
    metrics:async (req,res)=>res.json(await catalog.serviceMetrics(db)),
    saveService:async (req,res)=>{
      const id=req.validated.params?.id;
      res.status(id?200:201).json(await catalog.saveService(db,id,req.validated.body));
    },
    saveSlot:async (req,res)=>{
      const id=req.validated.params?.id;
      res.status(id?200:201).json(await catalog.saveSlot(db,id,req.validated.body));
    },
    removeSlot:async (req,res)=>{
      await catalog.removeSlot(db,req.validated.params.id);
      res.status(204).end();
    }
  };
}
