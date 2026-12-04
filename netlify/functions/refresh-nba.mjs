// Se ejecuta sola todos los días y solo despierta a la función de segundo plano de la NBA.
export default async () => {
  const base = process.env.URL || process.env.DEPLOY_URL;
  const r = await fetch(base + '/.netlify/functions/refresh-nba-background', { method: 'POST' });
  console.log('refresh-nba-background →', r.status);
};
// Todos los días a las 14:00 y 21:00 UTC (6:00 a.m. y 1:00 p.m. en Tijuana en invierno).
export const config = { schedule: '0 14,21 * * *' };
