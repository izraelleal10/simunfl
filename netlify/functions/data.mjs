// Entrega a la app los últimos datos guardados.
import { getStore } from '@netlify/blobs';

export default async (req) => {
  const store = getStore('nfl-sim');
  const url = new URL(req.url);
  let data = null, last = null;
  try { data = await store.get('latest', { type: 'json' }); last = await store.get('last-run', { type: 'json' }); } catch (e) {}
  const age = data && data.updated ? Date.now() - new Date(data.updated).getTime() : Infinity;
  const wantsRefresh = url.searchParams.get('refresh') === '1';
  const lastTry = last && last.at ? Date.now() - new Date(last.at).getTime() : Infinity;
  // Si no hay datos todavía (primera vez), o piden refrescar y los datos tienen más de 30 min, despierta la recolección.
  if ((!data && lastTry > 120000) || (wantsRefresh && age > 30 * 60000 && lastTry > 120000)) {
    try { await fetch((process.env.URL || url.origin) + '/.netlify/functions/refresh-background', { method: 'POST' }); } catch (e) {}
  }
  if (url.searchParams.get('status') === '1') {
    return Response.json({ updated: data && data.updated, week: data && data.weekLabel, report: data && data.report, errors: data && data.errors, lastRun: last }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (!data) return Response.json({ empty: true }, { headers: { 'Cache-Control': 'no-store' } });
  return Response.json(data, { headers: { 'Cache-Control': 'public, max-age=300' } });
};
export const config = { path: '/api/data' };
