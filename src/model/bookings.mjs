import {randomBytes} from 'node:crypto';
import {problem} from '../http/problem.mjs';
import {booked} from './catalog.mjs';
import {now} from './time.mjs';

export const list = (db,userId) => db.rows('SELECT * FROM bookings WHERE user_id=$1 ORDER BY start DESC,id DESC',userId);
export async function create(db,userId,{slotId,quantity,price}) {
  return db.transaction(async tx=>{
    const session = await tx.one('SELECT service_id FROM slots WHERE id=$1',slotId);
    const service = session && await tx.one('SELECT * FROM services WHERE id=$1 AND active FOR SHARE',session.service_id);
    const slot = service && await tx.one('SELECT * FROM slots WHERE id=$1 AND service_id=$2 AND active FOR UPDATE',slotId,service.id);
    if (!slot || Date.parse(slot.start+'Z')<=Date.now()) throw problem(409,'Сеанс больше недоступен.');
    if (await tx.one("SELECT 1 FROM bookings WHERE slot_id=$1 AND user_id=$2 AND status='confirmed' LIMIT 1",slotId,userId)) {
      throw problem(409,'У вас уже есть запись на этот сеанс.');
    }
    const {reserved} = await tx.one(`SELECT ${booked} AS reserved FROM slots WHERE id=$1`,slotId);
    if (reserved+quantity>slot.capacity) throw problem(409,'Мест не хватает. Выберите другое время или уменьшите число посетителей.');
    if (price!==service.price) throw problem(409,'Цена изменилась. Проверьте новую стоимость и подтвердите запись.');
    const pool=service.pool_id && await tx.one('SELECT name,address FROM pools WHERE id=$1',service.pool_id);
    return tx.one(`INSERT INTO bookings(code,user_id,slot_id,start,service,quantity,total,pool_name,pool_address) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      randomBytes(5).toString('hex').toUpperCase(),userId,slotId,slot.start+'Z',service.name,quantity,quantity*price,pool?.name ?? null,pool?.address ?? null);
  });
}
export async function cancel(db,id,owner) {
  const filter = owner===undefined ? '' : ' AND user_id=$3';
  const context = owner===undefined ? [] : [owner];
  const result = await db.one("UPDATE bookings SET status='cancelled' WHERE id=$1 AND status='confirmed' AND start>$2"+filter+' RETURNING id',id,now(),...context);
  if (!result) throw problem(409,'Эту запись уже нельзя отменить.');
}
