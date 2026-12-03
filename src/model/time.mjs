export const now = () => new Date();
export const poolDay = (offset=0) => new Date(Date.now()+(5+offset*24)*3600000).toISOString().slice(0,10);
export const utc = local => new Date(local+'+05:00').toISOString();
export function dayRange(day) {
  const start = utc(day+'T00:00');
  return [start,new Date(Date.parse(start)+86400000).toISOString()];
}
