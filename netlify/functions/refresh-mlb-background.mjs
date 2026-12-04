import { getStore } from '@netlify/blobs';

// ---- MLB: recolección de datos públicos de ESPN ----
const MLB_ESPN = 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb';
const MLB_STATS = 'https://site.web.api.espn.com/apis/common/v3/sports/baseball/mlb/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&limit=400';
const mlOdds = (s) => { const n = parseFloat(String(s).replace('−', '-')); if (!isFinite(n) || n === 0) return null; return n > 0 ? 100 / (n + 100) : -n / (-n + 100); };
const ipOf = (v) => { if (v == null) return 0; const w = Math.floor(v), fr = Math.round((v - w) * 10); return fr === 1 ? w + 1 / 3 : fr === 2 ? w + 2 / 3 : v; };

export async function collectMLB({ fetch: f = fetch, now = new Date(), log = () => {} } = {}) {
  const errors = []; const err = (m) => { errors.push(m); log(m); };
  const gj = async (url, t = 25000) => { const r = await f(url, { headers: { 'User-Agent': 'SimuladorNFL/1.0 (github.com/izraelleal10/simunfl)', Accept: 'application/json' }, signal: AbortSignal.timeout(t) }); if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); };
  const out = { updated: now.toISOString(), season: now.getUTCFullYear(), games: [], teams: {} };

  // 1) equipos y tabla
  const byId = {}, byAb = {};
  try { const j = await gj(MLB_ESPN + '/teams'); (j.sports[0].leagues[0].teams || []).forEach((x) => { byId[x.team.id] = x.team; }); } catch (e) { err('equipos: ' + e.message); }
  const table = {};
  try { const j = await gj('https://site.api.espn.com/apis/v2/sports/baseball/mlb/standings'); (j.children || []).forEach((lg) => ((lg.standings && lg.standings.entries) || []).forEach((e) => { const s = {}; (e.stats || []).forEach((x) => { s[x.name] = x.value; }); table[e.team.id] = { gp: s.gamesPlayed, w: s.wins, l: s.losses, rs: s.pointsFor, ra: s.pointsAgainst }; if (!byId[e.team.id]) byId[e.team.id] = e.team; })); } catch (e) { err('tabla: ' + e.message); }
  Object.values(byId).forEach((t) => { byAb[t.abbreviation] = t; });

  // 2) lesionados (id del jugador sale del enlace de su ficha)
  const outIds = new Set();
  try {
    const j = await gj(MLB_ESPN + '/injuries');
    for (const t of j.injuries || []) for (const x of t.injuries || []) {
      const a = x.athlete || {}; const L = (a.links || []).find((l) => (l.rel || []).includes('playercard')); const m = L && /\/id\/(\d+)/.exec(L.href); if (!m) continue;
      const rd = x.details && x.details.returnDate; if (x.status === 'Out' || x.status === 'Suspension') { if (!rd || new Date(rd) > new Date(now.getTime() + 5 * 86400e3)) outIds.add(m[1]); }
    }
  } catch (e) { err('lesionados: ' + e.message); }

  // 3) estadísticas por jugador (bateo y pitcheo); al inicio de temporada se mezcla con el año anterior
  const early = now.getUTCMonth() <= 4;
  const pull = async (cat, sort, season) => {
    const rows = []; let page = 1, pages = 1;
    const seen = new Set();
    while (page <= pages && page <= 3) { const j = await gj(MLB_STATS + '&page=' + page + '&category=' + cat + '&sort=' + sort + (season ? '&season=' + season : '')); pages = (j.pagination && j.pagination.pages) || 1; for (const r of j.athletes || []) { const k = r.athlete.id + ':' + (r.athlete.teamShortName || ''); if (!seen.has(k)) { seen.add(k); rows.push(r); } } page++; }
    return rows;
  };
  const read = (row, cat) => { const c = (row.categories || []).find((x) => x.name === cat); return c && c.values && c.values[0] != null ? c.values : null; };
  const batRows = [], pitRows = [];
  for (const [rows, cat, sort] of [[batRows, 'batting', 'batting.plateAppearances%3Adesc'], [pitRows, 'pitching', 'pitching.innings%3Adesc']]) {
    try { rows.push(...(await pull(cat, sort))); } catch (e) { err(cat + ': ' + e.message); }
  }
  let prevBat = {}, prevPit = {};
  if (early) {
    try { (await pull('batting', 'batting.plateAppearances%3Adesc', out.season - 1)).forEach((r) => { prevBat[r.athlete.id] = read(r, 'batting'); }); } catch (e) { err('bateo año previo: ' + e.message); }
    try { (await pull('pitching', 'pitching.innings%3Adesc', out.season - 1)).forEach((r) => { prevPit[r.athlete.id] = read(r, 'pitching'); }); } catch (e) { err('pitcheo año previo: ' + e.message); }
  }
  const T = {}; const tm = (ab) => (T[ab] = T[ab] || { bat: [], pit: [] });
  const W = 0.6; // peso del año anterior cuando apenas empieza la temporada
  for (const r of batRows) {
    const v = read(r, 'batting'), a = r.athlete; if (!v || !a.teamShortName) continue; let [gp, ab, , h, , d, t, hr, , , bb, k] = v;
    const pv = prevBat[a.id]; if (pv) { gp += W * pv[0]; ab += W * pv[1]; h += W * pv[3]; d += W * pv[5]; t += W * pv[6]; hr += W * pv[7]; bb += W * pv[10]; k += W * pv[11]; }
    if (ab < 20) continue; tm(a.teamShortName).bat.push({ id: a.id, n: a.displayName, s: a.shortName || a.displayName, pos: (a.position && a.position.abbreviation) || 'DH', gp: Math.round(gp), ab: Math.round(ab), h: Math.round(h), d: Math.round(d), t: Math.round(t), hr: Math.round(hr), bb: Math.round(bb), k: Math.round(k), out: outIds.has(a.id) ? 1 : 0 });
  }
  for (const r of pitRows) {
    const v = read(r, 'pitching'), a = r.athlete; if (!v || !a.teamShortName) continue; let [gp, gs, , , , , sv, , ip, h, , hr, bb, k] = v; ip = ipOf(ip);
    const pv = prevPit[a.id]; if (pv) { const pip = ipOf(pv[8]); gp += W * pv[0]; gs += W * pv[1]; sv += W * pv[6]; ip += W * pip; h += W * pv[9]; hr += W * pv[11]; bb += W * pv[12]; k += W * pv[13]; }
    if (ip < 5) continue; tm(a.teamShortName).pit.push({ id: a.id, n: a.displayName, s: a.shortName || a.displayName, gp: Math.round(gp), gs: Math.round(gs), sv: Math.round(sv), ip: Math.round(ip * 10) / 10, h: Math.round(h), hr: Math.round(hr), bb: Math.round(bb), k: Math.round(k), out: outIds.has(a.id) ? 1 : 0 });
  }
  for (const ab of Object.keys(byAb)) {
    const t = byAb[ab], x = T[ab] || { bat: [], pit: [] }, tb = table[t.id] || {};
    x.bat.sort((p, q) => q.ab + q.bb - (p.ab + p.bb)); x.pit.sort((p, q) => q.ip - p.ip);
    const sps = x.pit.filter((p) => p.gs >= Math.max(3, p.gp * 0.5)).slice(0, 7), rest = x.pit.filter((p) => !sps.includes(p)).slice(0, 9);
    out.teams[ab] = { id: t.id, name: t.shortDisplayName || t.name, city: t.location, color: '#' + (t.color || '777777'), gp: tb.gp || 0, w: tb.w || 0, l: tb.l || 0, rs: tb.rs || 0, ra: tb.ra || 0, bat: x.bat.slice(0, 15), pit: sps.concat(rest) };
  }

  // 4) juegos de hoy y los próximos 3 días con abridores probables y momios
  const et = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d).replace(/-/g, '');
  const seen = new Set();
  for (let k = 0; k < 4; k++) {
    const d = et(new Date(now.getTime() + k * 86400e3));
    try {
      const sb = await gj(MLB_ESPN + '/scoreboard?dates=' + d);
      for (const e of sb.events || []) {
        const c = e.competitions && e.competitions[0]; if (!c || seen.has(e.id)) continue;
        if (c.status && c.status.type && c.status.type.name !== 'STATUS_SCHEDULED') continue;
        const h = c.competitors.find((x) => x.homeAway === 'home'), a = c.competitors.find((x) => x.homeAway === 'away'); if (!h || !a) continue; seen.add(e.id);
        const o = (c.odds && c.odds[0]) || {}, ml = o.moneyline || {};
        const ph = mlOdds((ml.home && ml.home.close && ml.home.close.odds) || (o.homeTeamOdds && o.homeTeamOdds.moneyLine)), pa = mlOdds((ml.away && ml.away.close && ml.away.close.odds) || (o.awayTeamOdds && o.awayTeamOdds.moneyLine));
        const sp = (x) => { const p = (x.probables || []).find((q) => q.abbreviation === 'SP' || /starting/i.test(q.name || '')); return p && p.athlete ? p.athlete.id : null; };
        out.games.push({ id: e.id, away: a.team.abbreviation, home: h.team.abbreviation, start: e.date, venue: (c.venue && c.venue.fullName) || '', spA: sp(a), spH: sp(h), mk: ph && pa ? [pa / (pa + ph), ph / (pa + ph)] : null, ou: o.overUnder || null });
      }
    } catch (e) { err('partidos ' + d + ': ' + e.message); }
  }
  out.games.sort((x, y) => new Date(x.start) - new Date(y.start));
  return { data: out, errors };
}

// ---- Función en segundo plano: guarda los datos de MLB ----
export default async () => {
  const store = getStore('nfl-sim');
  await store.setJSON('mlb-last-run', { at: new Date().toISOString(), ok: false });
  try {
    const { data, errors } = await collectMLB({ log: (m) => console.log('[aviso MLB]', m) });
    const prev = await store.get('mlb-latest', { type: 'json' }).catch(() => null);
    const good = data && data.teams && Object.keys(data.teams).length >= 25 && Object.values(data.teams).filter((t) => t.bat.length >= 8 && t.pit.length >= 5).length >= 25;
    if (good) {
      if (!(data.games && data.games.length) && prev && prev.games) data.games = prev.games.filter((g) => new Date(g.start).getTime() > Date.now() - 3 * 3600e3);
      data.errors = errors; await store.setJSON('mlb-latest', data);
    }
    await store.setJSON('mlb-last-run', { at: new Date().toISOString(), ok: !!good, teams: data && data.teams ? Object.keys(data.teams).length : 0, games: data && data.games ? data.games.length : 0, errors });
  } catch (e) {
    await store.setJSON('mlb-last-run', { at: new Date().toISOString(), ok: false, error: String(e && e.message || e) });
  }
};
