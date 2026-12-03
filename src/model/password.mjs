import bcrypt from 'bcryptjs';
import {scryptSync,timingSafeEqual} from 'node:crypto';
export const hash = password => bcrypt.hash(password,12);
export async function matches(password,stored) {
  if (stored.startsWith('$2')) return bcrypt.compare(password,stored);
  const [salt,expected] = stored.split(':');
  if (!/^[a-f0-9]{128}$/.test(expected || '')) return false;
  return timingSafeEqual(scryptSync(password,salt,64),Buffer.from(expected,'hex'));
}
