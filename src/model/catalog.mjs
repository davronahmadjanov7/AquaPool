import {dayRange,now,utc} from './time.mjs';
import {problem} from '../http/problem.mjs';

export const booked = "COALESCE((SELECT SUM(quantity)::integer FROM bookings WHERE slot_id=slots.id AND status='confirmed'),0)";
export const serviceFormats = Object.freeze({
  free:'Свободное плавание',family:'Семейное плавание',coached:'С тренером',fitness:'Фитнес в воде',other:'Другой формат'
});
const offers = 'SELECT services.*,pools.slug AS pool_slug,pools.name AS pool_name,pools.address AS pool_address,pools.district,pools.website FROM services LEFT JOIN pools ON pools.id=services.pool_id';
export const publicServices = db => db.rows(offers+' WHERE services.active ORDER BY services.id');
export const adminServices = db => db.rows(offers+' ORDER BY services.id');
export const publicPools = db => db.rows('SELECT * FROM pools ORDER BY id');
export const publicPool = (db,slug) => db.one('SELECT * FROM pools WHERE slug=$1',slug);
export const publicSlots = (db,service,day,userId=null) => db.rows(
  `WITH calendar AS (
     SELECT slots.*,GREATEST(capacity-${booked},0) AS seats,
       EXISTS (SELECT 1 FROM bookings b WHERE b.user_id=$5 AND b.status='confirmed'
         AND b.start < slots.start + services.duration * interval '1 minute'
         AND b.start + b.duration * interval '1 minute' > slots.start) AS overlaps_visit
     FROM slots INNER JOIN services ON services.id=service_id
     WHERE services.active AND service_id=$1 AND start >= $2 AND start < $3
   )
   SELECT id,service_id,start,capacity,active,overlaps_visit,
     CASE WHEN NOT active OR start<=$4 THEN 0 ELSE seats END AS available,
     CASE WHEN NOT active THEN 'closed' WHEN start<=$4 THEN 'past' WHEN seats=0 THEN 'full' ELSE 'available' END AS status
   FROM calendar ORDER BY start`,
  service,...dayRange(day),now(),userId
);
export async function adminOverview(db,day) {
  const [services,slots,bookings,stats,metrics,pools] = await Promise.all([
    adminServices(db),
    db.rows(`SELECT slots.*,services.name,pools.name AS pool_name,${booked} AS reserved,EXISTS(SELECT 1 FROM bookings WHERE slot_id=slots.id) AS has_history FROM slots INNER JOIN services ON services.id=service_id LEFT JOIN pools ON pools.id=services.pool_id WHERE start >= $1 AND start < $2 ORDER BY start`,...dayRange(day)),
    db.rows('SELECT bookings.*,users.name,users.email FROM bookings INNER JOIN users ON users.id=user_id ORDER BY bookings.id DESC'),
    db.one(`SELECT COUNT(*)::integer AS bookings,
       COALESCE(SUM(quantity) FILTER (WHERE status='confirmed'),0)::integer AS visitors,
       COALESCE(SUM(total) FILTER (WHERE status='confirmed'),0)::text AS total,
       COUNT(*) FILTER (WHERE status='cancelled') AS cancelled
       FROM bookings`),
    serviceMetrics(db),publicPools(db)
  ]);
  return {services,slots,bookings,stats,serviceMetrics:metrics,pools};
}
export async function saveService(db,id,{name,description,price,duration,image,active,poolId,format}) {
  const params = [name,description,price,duration,image,active,poolId];
  if (!await db.one('SELECT id FROM pools WHERE id=$1',poolId)) throw problem(400,'Выберите бассейн.');
  if (!id) return db.one('INSERT INTO services(name,description,price,duration,image,active,pool_id,format) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',...params,format ?? 'other');
  return db.transaction(async tx=>{
    const current=await tx.one('SELECT pool_id FROM services WHERE id=$1 FOR UPDATE',id);
    if (!current) throw problem(404,'Услуга не найдена.');
    if (current.pool_id && current.pool_id!==poolId && await tx.one("SELECT 1 FROM bookings JOIN slots ON slots.id=bookings.slot_id WHERE slots.service_id=$1 AND bookings.start>$2 AND bookings.status='confirmed' LIMIT 1",id,now())) {
      throw problem(409,'Нельзя изменить бассейн услуги с предстоящими записями.');
    }
    return tx.one('UPDATE services SET name=$1,description=$2,price=$3,duration=$4,image=$5,active=$6,pool_id=$7,format=COALESCE($8,format) WHERE id=$9 RETURNING id',...params,format ?? null,id);
  });
}
export async function saveSlot(db,id,{serviceId,start,capacity,active}) {
  const timestamp = utc(start);
  if (Date.parse(timestamp)<=Date.now()) throw problem(400,'Выберите время в будущем.');
  try {
    return await db.transaction(async (tx)=>{
      if (!await tx.one('SELECT id FROM services WHERE id=$1 FOR SHARE',serviceId)) throw problem(404,'Услуга не найдена.');
      if (!id) return tx.one('INSERT INTO slots(service_id,start,capacity,active) VALUES($1,$2,$3,$4) RETURNING id',serviceId,timestamp,capacity,active);
      const slot = await tx.one('SELECT * FROM slots WHERE id=$1 FOR UPDATE',id);
      if (!slot) throw problem(404,'Сеанс не найден.');
      const {reserved,has_history} = await tx.one(`SELECT ${booked} AS reserved,
        EXISTS(SELECT 1 FROM bookings WHERE slot_id=slots.id) AS has_history FROM slots WHERE id=$1`,id);
      if (capacity<reserved) throw problem(409,'Вместимость меньше числа записанных посетителей.');
      if (has_history && slot.service_id!==serviceId) throw problem(409,'Нельзя изменить услугу сеанса с историей записей.');
      if (reserved && Date.parse(slot.start+'Z')!==Date.parse(timestamp)) throw problem(409,'Для изменения времени сначала отмените действующие записи.');
      return tx.one('UPDATE slots SET service_id=$1,start=$2,capacity=$3,active=$4 WHERE id=$5 RETURNING id',serviceId,timestamp,capacity,active,id);
    });
  } catch (error) {
    if (error.code==='23505') throw problem(409,'Такой сеанс уже есть.');
    throw error;
  }
}
export async function removeSlot(db,id) {
  await db.transaction(async tx=>{
    if (!await tx.one('SELECT id FROM slots WHERE id=$1 FOR UPDATE',id)) throw problem(404,'Сеанс не найден.');
    if (await tx.one('SELECT id FROM bookings WHERE slot_id=$1 LIMIT 1',id)) throw problem(409,'У сеанса есть история записей. Закройте его через редактирование.');
    await tx.query('DELETE FROM slots WHERE id=$1',[id]);
  });
}
export const serviceMetrics = db => db.rows(
  `SELECT services.id,services.name,pools.name AS pool_name,COUNT(DISTINCT slots.id)::integer AS sessions,
   COUNT(bookings.id)::integer AS bookings,
   COALESCE(SUM(bookings.quantity) FILTER (WHERE bookings.status='confirmed'),0)::integer AS visitors
   FROM services LEFT JOIN pools ON pools.id=services.pool_id
   LEFT JOIN slots ON slots.service_id=services.id LEFT JOIN bookings ON bookings.slot_id=slots.id
   GROUP BY services.id,services.name,pools.name ORDER BY services.id`
);
