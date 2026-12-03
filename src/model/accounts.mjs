import {createHash,randomBytes} from 'node:crypto';
import {hash,matches} from './password.mjs';
import {problem} from '../http/problem.mjs';

const digest = token => createHash('sha256').update(token).digest('hex');
const lifetime = 7*86400000;
const dummy = await hash(randomBytes(22).toString('hex'));
export const tokenFrom = req => req.headers.cookie?.match(/(?:^|;\s*)aquapool=([\da-f]{64})(?:;|$)/)?.[1];
export const getUser = (db,token) => token ? db.one(
  'SELECT users.id,email,name,role FROM sessions INNER JOIN users ON users.id=user_id WHERE token=$1 AND expires>$2',digest(token),Date.now()
) : null;
export async function register(db,{name,email,password,address}) {
  const account = await db.one("INSERT INTO users(name,email,password,address) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING id,name,email,role",name,email,await hash(password),address);
  if (!account) throw problem(409,'Аккаунт с этим email уже существует.');
  return account;
}
export async function login(db,{email,password}) {
  const account = await db.one('SELECT id,name,email,role,password FROM users WHERE email=$1',email);
  if (Buffer.byteLength(password)>72 && account?.password.startsWith('$2')) throw problem(401,'Неверный email или пароль.');
  if (!await matches(password,account?.password || dummy) || !account) throw problem(401,'Неверный email или пароль.');
  if (!account.password.startsWith('$2') && Buffer.byteLength(password)<=72) {
    await db.query('UPDATE users SET password=$1 WHERE id=$2 AND password=$3',[await hash(password),account.id,account.password]);
  }
  const {id,name,role} = account;
  return {id,name,email,role};
}
export async function createSession(db,userId,oldToken) {
  const token = randomBytes(32).toString('hex');
  await db.transaction(async tx=>{
    if (oldToken) await removeSession(tx,oldToken);
    await tx.query('DELETE FROM sessions WHERE expires<=$1',[Date.now()]);
    await tx.query('INSERT INTO sessions(token,user_id,expires) VALUES($1,$2,$3)',[digest(token),userId,Date.now()+lifetime]);
  });
  return token;
}
export const removeSession = (db,token) => token && db.query('DELETE FROM sessions WHERE token=$1',[digest(token)]);
export const cookieOptions = {path:'/',httpOnly:true,sameSite:'lax',secure:(process.env.AQUAPOOL_ORIGIN || process.env.RENDER_EXTERNAL_URL)?.startsWith('https://') || false};
export {lifetime};
