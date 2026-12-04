// Se ejecuta sola según el horario y solo despierta a la función de segundo plano.
export default async () => {
  const base = process.env.URL || process.env.DEPLOY_URL;
  const r = await fetch(base + '/.netlify/functions/refresh-background', { method: 'POST' });
  console.log('refresh-background →', r.status);
};
// Domingo, jueves, viernes, sábado y martes a las 14:00 UTC (6:00 a.m. en Tijuana en invierno).
export const config = { schedule: '0 14 * * 0,2,4,5,6' };
