import {problem} from '../http/problem.mjs';
import {adminServices,booked,publicPools} from './catalog.mjs';
import {dayRange,now,poolDay} from './time.mjs';

const slotSources = `FROM slots JOIN services ON services.id=slots.service_id
  LEFT JOIN pools ON pools.id=services.pool_id`;
const slotFields = `slots.*,services.name,services.pool_id,pools.name AS pool_name,services.active AS service_active,${booked} AS reserved,
  EXISTS(SELECT 1 FROM bookings WHERE slot_id=slots.id) AS has_history`;
const slotFilter = 'slots.start >= $1 AND slots.start < $2 AND ($3::integer IS NULL OR services.pool_id=$3)';
const bookingFields = 'bookings.*,users.name,users.email';
const bookingPeriod = `($1::timestamptz IS NULL OR bookings.start >= $1)
  AND ($2::timestamptz IS NULL OR bookings.start < $2)`;
const bookingPoolSources = `JOIN slots ON slots.id=bookings.slot_id JOIN services ON services.id=slots.service_id
  LEFT JOIN pools AS selected_pool ON selected_pool.id=$3::integer`;
const bookingPool = `($3 IS NULL OR bookings.pool_name=selected_pool.name OR
  (bookings.pool_name IS NULL AND services.pool_id=$3))`;
const pageSize = 25;
// PostgreSQL's C locale only lowercases ASCII. Keep Russian and Kazakh names searchable there.
const cyrillic = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯӘҒҚҢӨҰҮҺІ';

function bounds(from,to) {
  if (from && to && from>to) throw problem(400,'Дата окончания должна быть не раньше даты начала.');
  return [from?dayRange(from)[0]:null,to?dayRange(to)[1]:null];
}

export async function schedule(db,{date=poolDay(),pool=null}) {
  const [slots,services,pools]=await Promise.all([
    db.rows(`SELECT ${slotFields} ${slotSources} WHERE ${slotFilter} ORDER BY slots.start,slots.id`,...dayRange(date),pool),
    adminServices(db),publicPools(db)
  ]);
  return {date,slots,services,pools};
}

export async function catalog(db) {
  const [services,pools]=await Promise.all([adminServices(db),publicPools(db)]);
  return {services,pools};
}

export async function dashboard(db,{from,to,pool=null}) {
  const first=from || to || poolDay();
  const last=to || from || poolDay(6);
  const range=[...bounds(first,last),pool];
  const matchingPool=`${bookingPoolSources} WHERE ${bookingPeriod} AND ${bookingPool}`;
  const [pools,workload,slots,bookings,bookingStats]=await Promise.all([
    publicPools(db),
    db.rows(`SELECT pools.id AS pool_id,pools.name AS pool_name,COUNT(*)::integer AS sessions,
      SUM(slots.capacity)::integer AS capacity,SUM(${booked})::integer AS reserved
      ${slotSources} WHERE ${slotFilter} GROUP BY pools.id,pools.name ORDER BY pools.name NULLS LAST`,...range),
    db.rows(`SELECT ${slotFields} ${slotSources} WHERE ${slotFilter} AND slots.start > $4
      ORDER BY slots.start,slots.id LIMIT 8`,...range,now()),
    db.rows(`SELECT ${bookingFields} FROM bookings JOIN users ON users.id=bookings.user_id ${matchingPool}
      ORDER BY bookings.start DESC,bookings.id DESC LIMIT 6`,...range),
    db.one(`SELECT COUNT(*)::integer AS bookings,COUNT(*) FILTER (WHERE bookings.status='confirmed')::integer AS confirmed,
      COUNT(*) FILTER (WHERE bookings.status='cancelled')::integer AS cancelled,
      COALESCE(SUM(bookings.quantity) FILTER (WHERE bookings.status='confirmed'),0)::integer AS visitors,
      COALESCE(SUM(bookings.total) FILTER (WHERE bookings.status='confirmed'),0)::text AS total
      FROM bookings ${matchingPool}`,...range)
  ]);
  const occupancy=workload.reduce((total,row)=>({sessions:total.sessions+row.sessions,
    capacity:total.capacity+row.capacity,reserved:total.reserved+row.reserved}),{sessions:0,capacity:0,reserved:0});
  return {period:{from:first,to:last},pools,workload,slots,bookings,stats:{...occupancy,...bookingStats}};
}

export async function records(db,{from,to,pool=null,q='',status=null,page=1}) {
  const params=[...bounds(from,to),pool,status,q.toLowerCase()];
  const searchable="concat_ws(' ',bookings.code,users.name,users.email,bookings.service,bookings.pool_name)";
  const filtered=`FROM bookings JOIN users ON users.id=bookings.user_id ${bookingPoolSources} WHERE ${bookingPeriod}
    AND ${bookingPool} AND ($4::text IS NULL OR bookings.status=$4)
    AND ($5::text='' OR strpos(lower(translate(${searchable},'${cyrillic}','${cyrillic.toLowerCase()}')),$5)>0)`;
  const [{count},pools]=await Promise.all([
    db.one(`SELECT COUNT(*)::integer AS count ${filtered}`,...params),
    publicPools(db)
  ]);
  page=Math.min(page,Math.max(1,Math.ceil(count/pageSize)));
  const bookings=await db.rows(`SELECT ${bookingFields} ${filtered} ORDER BY bookings.id DESC LIMIT $6 OFFSET $7`,...params,pageSize,(page-1)*pageSize);
  return {bookings,count,page,pageSize,pools};
}
