// Se ejecuta sola y solo despierta a la función de segundo plano de Liga MX.
export default async () => {
  const base = process.env.URL || process.env.DEPLOY_URL;
  const r = await fetch(base + '/.netlify/functions/refresh-mx-background', { method: 'POST' });
  console.log('refresh-mx-background →', r.status);
};
// Todos los días a las 14:00 y 21:00 UTC (6:00 a.m. y 1:00 p.m. en Tijuana en invierno).
export const config = { schedule: '0 14,21 * * *' };
