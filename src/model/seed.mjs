import {hash,matches} from './password.mjs';
import {poolDay,utc} from './time.mjs';

const coachingName = 'Индивидуальное занятие с тренером';
const extraCoachingTimes = ['09:00','10:00','13:00','16:00','17:00','20:00'];
const coachingTimes = ['11:00','15:00','19:00',...extraCoachingTimes];

export async function seed(database,{demo=process.env.AQUAPOOL_SEED_DEMO!=='false',adminEmail=process.env.AQUAPOOL_ADMIN_EMAIL,adminPassword=process.env.AQUAPOOL_ADMIN_PASSWORD}={}) {
  await database.transaction(async ({one,query})=>{
    await query('SELECT pg_advisory_xact_lock(542702)');
    if (!demo) return;
    if (await one("SELECT key FROM settings WHERE key='almaty-v1'")) {
      if (await one("SELECT key FROM settings WHERE key='almaty-coaching-hours-v1'")) return;
      const coach = await one("SELECT services.id FROM services JOIN pools ON pools.id=services.pool_id WHERE services.name=$1 AND pools.slug='rakhat' AND services.active ORDER BY services.id LIMIT 1",coachingName);
      if (coach) {
        const starts = Array.from({length:28},(_,day)=>extraCoachingTimes.map(time=>utc(poolDay(day)+'T'+time))).flat();
        await query(`INSERT INTO slots(service_id,start,capacity)
          SELECT $1,start,1 FROM unnest($2::timestamptz[]) AS times(start) WHERE start>$3
          ON CONFLICT(service_id,start) DO NOTHING`,[coach.id,starts,new Date()]);
      }
      await query("INSERT INTO settings VALUES('almaty-coaching-hours-v1')");
      return;
    }
    const legacy = await one("SELECT key FROM settings WHERE key='seed-v1'");
    const pools = [
      ['rakhat','Rakhat Fitness','Бостандыкский район','просп. Абая, 48','https://www.rakhat-fitness.kz/ru/about/contacts/'],
      ['arena','Almaty Arena','Алатауский район','мкр. Нуркент, 7','https://almatyarena.kz/'],
      ['almaly','Almaly Fitness','Медеуский район','ул. Керей-Жанибек хандар, 103Б','https://almalyfitness.kz/']
    ];
    const ids = [];
    for (const pool of pools) {
      const {id} = await one('INSERT INTO pools(slug,name,district,address,website) VALUES($1,$2,$3,$4,$5) ON CONFLICT(slug) DO UPDATE SET slug=EXCLUDED.slug RETURNING id',...pool);
      ids.push(id);
    }
    const examples = [
      ['Свободное плавание','Самостоятельное плавание на дорожке в удобном темпе.',2500,60,0,'swim',['08:00','10:00','12:00','14:00','16:00','18:00','20:00']],
      ['Семейное плавание','Сеанс для взрослых и детей, чтобы провести время вместе.',3500,60,1,'family',['10:30','13:30','17:30']],
      ['Аквааэробика','Групповая тренировка в воде под руководством инструктора.',4000,45,2,'pool',['09:00','15:00','19:00']],
      [coachingName,'Персональная тренировка с разбором техники и упражнениями под ваш уровень.',8500,45,0,'swim',coachingTimes,1],
      ['Детское плавание с тренером','Занятие в небольшой группе. Тренер помогает освоиться в воде и научиться плавать.',5500,45,1,'swim',['09:30','16:30'],5],
      ['Плавание для начинающих','Групповое занятие с тренером по дыханию, скольжению и базовым движениям.',5000,60,2,'swim',['11:30','17:30'],6],
      ['Свободное плавание','Самостоятельное плавание в удобном темпе.',3000,60,1,'pool',['08:30','12:30','19:30']],
      ['Техника кроля','Тренировка в небольшой группе для тех, кто уже умеет плавать.',6500,60,2,'swim',['10:30','18:30'],5]
    ];
    for (const [index,[name,description,price,duration,pool,image,times,capacity]] of examples.entries()) {
      const existing = legacy && index<3 && await one('SELECT id FROM services WHERE id=$1 AND name=$2',index+1,name);
      if (existing) {
        await query('UPDATE services SET pool_id=$1 WHERE id=$2 AND pool_id IS NULL',[ids[pool],existing.id]);
        if (index===0) await query('UPDATE services SET description=$1 WHERE id=$2 AND description=$3',[description,existing.id,'Дорожка в 25-метровом бассейне в удобном для вас темпе.']);
        continue;
      }
      const {id} = await one('INSERT INTO services(name,description,price,duration,image,pool_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',name,description,price,duration,image,ids[pool]);
      const rows = Array.from({length:28},(_,day)=>times.map((time,index)=>[utc(poolDay(day)+'T'+time),capacity ?? [8,6,10,3,12,2,8][index]])).flat();
      await query('INSERT INTO slots(service_id,start,capacity) SELECT $1,* FROM unnest($2::timestamptz[],$3::integer[])',[id,rows.map(row=>row[0]),rows.map(row=>row[1])]);
    }
    await query("INSERT INTO settings VALUES('almaty-v1'),('almaty-coaching-hours-v1')");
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
