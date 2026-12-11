import {Router} from 'express';
import {apiController} from '../controller/api.mjs';
import {session,signedIn,admin,limitAuth} from './middleware.mjs';
import {validate,schemas} from './validation.mjs';

export function routes(db) {
  const router=Router();
  const controller=apiController(db);
  const body = schema=>validate('body',schema);
  const query = schema=>validate('query',schema);
  const id = validate('params',schemas.id);
  router.use(session(db));
  router.get('/services',controller.services);
  router.get('/slots',signedIn,query(schemas.slots),controller.slots);
  router.get('/me',controller.me);
  router.post('/register',limitAuth,body(schemas.register),controller.register);
  router.post('/login',limitAuth,body(schemas.login),controller.login);
  router.post('/logout',controller.logout);
  router.get('/bookings',signedIn,controller.bookings);
  router.post('/bookings',signedIn,body(schemas.booking),controller.book);
  router.post('/bookings/:id/cancel',signedIn,id,controller.cancel);
  router.use('/admin',signedIn,admin);
  router.get('/admin',query(schemas.day),controller.overview);
  router.get('/admin/dashboard',query(schemas.adminDashboard),controller.dashboard);
  router.get('/admin/schedule',query(schemas.adminSchedule),controller.schedule);
  router.get('/admin/catalog',controller.catalog);
  router.get('/admin/records',query(schemas.adminRecords),controller.records);
  router.get('/admin/metrics',controller.metrics);
  router.post('/admin/services',body(schemas.service),controller.saveService);
  router.put('/admin/services/:id',id,body(schemas.service),controller.saveService);
  router.post('/admin/slots',body(schemas.slot),controller.saveSlot);
  router.put('/admin/slots/:id',id,body(schemas.slot),controller.saveSlot);
  router.delete('/admin/slots/:id',id,controller.removeSlot);
  router.post('/admin/bookings/:id/cancel',id,controller.adminCancel);
  return router;
}
