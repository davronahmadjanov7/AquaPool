import {hash,matches} from './password.mjs';
import {poolDay,utc} from './time.mjs';

const coachingName = 'Индивидуальное занятие с тренером';
const extraCoachingTimes = ['09:00','10:00','13:00','16:00','17:00','20:00'];
const coachingTimes = ['11:00','15:00','19:00',...extraCoachingTimes];
const scheduleKey = 'almaty-demo-through:';
const pools = [
  ['rakhat','Rakhat Fitness','Бостандыкский район','просп. Абая, 48','https://www.rakhat-fitness.kz/ru/about/contacts/'],
  ['arena','Almaty Arena','Алатауский район','мкр. Нуркент, 7','https://almatyarena.kz/'],
  ['almaly','Almaly Fitness','Медеуский район','ул. Керей-Жанибек хандар, 103Б','https://almalyfitness.kz/']
];
const examples = [
  ['Свободное плавание','Самостоятельное плавание на дорожке в удобном темпе.',2500,60,0,'swim','free',['08:00','10:00','12:00','14:00','16:00','18:00','20:00']],
  ['Семейное плавание','Сеанс для взрослых и детей, чтобы провести время вместе.',3500,60,1,'family','family',['10:30','13:30','17:30']],
  ['Аквааэробика','Групповая тренировка в воде под руководством инструктора.',4000,45,2,'pool','fitness',['09:00','15:00','19:00']],
  [coachingName,'Персональная тренировка с разбором техники и упражнениями под ваш уровень.',8500,45,0,'swim','coached',coachingTimes,1],
  ['Детское плавание с тренером','Занятие в небольшой группе. Тренер помогает освоиться в воде и научиться плавать.',5500,45,1,'swim','coached',['09:30','16:30'],5],
  ['Плавание для начинающих','Групповое занятие с тренером по дыханию, скольжению и базовым движениям.',5000,60,2,'swim','coached',['11:30','17:30'],6],
  ['Свободное плавание','Самостоятельное плавание в удобном темпе.',3000,60,1,'pool','free',['08:30','12:30','19:30']],
  ['Техника кроля','Тренировка в небольшой группе для тех, кто уже умеет плавать.',6500,60,2,'swim','coached',['10:30','18:30'],5]
];

export function demoEnabled() {
  return (process.env.AQUAPOOL_SEED_DEMO ?? String(process.env.NODE_ENV!=='production'))==='true';
}

async function seedSlots(query,serviceId,days,times,capacity) {
  if (!days.length) return;
  const rows = days.flatMap(day=>times.map((time,index)=>[utc(day+'T'+time),capacity ?? [8,6,10,3,12,2,8][index]]));
  await query(`INSERT INTO slots(service_id,start,capacity)
    SELECT $1,start,capacity FROM unnest($2::timestamptz[],$3::integer[]) AS schedule(start,capacity)
    ON CONFLICT(service_id,start) DO NOTHING`,[serviceId,rows.map(row=>row[0]),rows.map(row=>row[1])]);
}

export async function seed(database,{demo=demoEnabled(),adminEmail=process.env.AQUAPOOL_ADMIN_EMAIL,adminPassword=process.env.AQUAPOOL_ADMIN_PASSWORD}={}) {
  await database.transaction(async ({one,query})=>{
    await query('SELECT pg_advisory_xact_lock(542702)');
    const ids = [];
    for (const pool of pools) {
      const row = await one('INSERT INTO pools(slug,name,district,address,website) VALUES($1,$2,$3,$4,$5) ON CONFLICT(slug) DO NOTHING RETURNING id',...pool);
      ids.push(row?.id ?? (await one('SELECT id FROM pools WHERE slug=$1',pool[0])).id);
    }
    if (!demo) return;
    const days = Array.from({length:28},(_,offset)=>poolDay(offset));
    const scheduleEnd = days.at(-1);
    const key = scheduleKey+scheduleEnd;
    const recorded = await one('SELECT key FROM settings WHERE starts_with(key,$1) LIMIT 1',scheduleKey);
    if (recorded?.key >= key) return;
    const existingDemo = await one("SELECT key FROM settings WHERE key='almaty-v1'");
    const legacy = !existingDemo && await one("SELECT key FROM settings WHERE key='seed-v1'");
    const previousSchedule = recorded?.key.slice(scheduleKey.length);
    const addCoachingHours = existingDemo && !await one("SELECT key FROM settings WHERE key='almaty-coaching-hours-v1'");
    for (const [index,[name,description,price,duration,pool,image,format,times,capacity]] of examples.entries()) {
      let service;
      let serviceEnd = previousSchedule;
      if (existingDemo) {
        service = await one('SELECT id FROM services WHERE name=$1 AND pool_id=$2 AND active ORDER BY id LIMIT 1',name,ids[pool]);
        if (!service) continue;
        if (!serviceEnd) {
          // Older demo databases have no schedule marker. Infer coverage from this service's recurring times.
          serviceEnd = (await one(`SELECT MAX((start AT TIME ZONE 'Asia/Almaty')::date)::text AS day
            FROM slots WHERE service_id=$1 AND start < $2
            AND (start AT TIME ZONE 'Asia/Almaty')::time = ANY($3::time[])`,
          service.id,utc(poolDay(28)+'T00:00'),times)).day;
        }
        if (addCoachingHours && name===coachingName) {
          const starts = days.flatMap(day=>extraCoachingTimes.map(time=>utc(day+'T'+time))).filter(start=>Date.parse(start)>Date.now());
          await query(`INSERT INTO slots(service_id,start,capacity)
            SELECT $1,start,1 FROM unnest($2::timestamptz[]) AS times(start)
            ON CONFLICT(service_id,start) DO NOTHING`,[service.id,starts]);
        }
      } else {
        service = legacy && index<3 && await one('SELECT id,active FROM services WHERE id=$1 AND name=$2',index+1,name);
        if (service) {
          await query('UPDATE services SET pool_id=$1 WHERE id=$2 AND pool_id IS NULL',[ids[pool],service.id]);
          if (index===0) await query('UPDATE services SET description=$1 WHERE id=$2 AND description=$3',[description,service.id,'Дорожка в 25-метровом бассейне в удобном для вас темпе.']);
          if (!service.active) continue;
          const {day:lastDay} = await one("SELECT MAX((start AT TIME ZONE 'Asia/Almaty')::date)::text AS day FROM slots WHERE service_id=$1",service.id);
          serviceEnd = lastDay;
        } else {
          service = await one('INSERT INTO services(name,description,price,duration,image,pool_id,format) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',name,description,price,duration,image,ids[pool],format);
        }
      }
      await seedSlots(query,service.id,days.filter(day=>!serviceEnd || day>serviceEnd),times,capacity);
    }
    if (recorded) await query('DELETE FROM settings WHERE key=$1',[recorded.key]);
    await query("INSERT INTO settings VALUES('almaty-v1'),('almaty-coaching-hours-v1'),($1) ON CONFLICT DO NOTHING",[key]);
  });
  const email = adminEmail?.trim().toLowerCase();
  const password = adminPassword;
  if (!email && !password) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '') || !password || password.length<12 || Buffer.byteLength(password)>72) throw new Error('Укажите email и пароль администратора от 12 символов и до 72 байт.');
  await database.transaction(async ({one,query})=>{
    await query('SELECT pg_advisory_xact_lock(542702)');
    const existing = await one('SELECT id,role,password FROM users WHERE email=$1',email);
    if (existing?.role==='client') throw new Error('Этот email занят клиентским аккаунтом.');
    if (!existing) await query("INSERT INTO users(email,name,password,role) VALUES($1,$2,$3,'admin')",[email,'Администратор',await hash(password)]);
    else if (!await matches(password,existing.password)) {
      await query('UPDATE users SET password=$1 WHERE id=$2',[await hash(password),existing.id]);
      await query('DELETE FROM sessions WHERE user_id=$1',[existing.id]);
    }
  });
}
