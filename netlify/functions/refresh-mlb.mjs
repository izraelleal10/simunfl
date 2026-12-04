sh mlb
 · MJS
// Se ejecuta sola y solo despierta a la función de segundo plano de MLB.
export default async () => {
  const base = process.env.URL || process.env.DEPLOY_URL;
  const r = await fetch(base + '/.netlify/functions/refresh-mlb-background', { method: 'POST' });
  console.log('refresh-mlb-background →', r.status);
};
// Todos los días a las 15:00 y 22:00 UTC (7:00 a.m. y 2:00 p.m. en Tijuana en invierno).
export const config = { schedule: '0 15,22 * * *' };
 
