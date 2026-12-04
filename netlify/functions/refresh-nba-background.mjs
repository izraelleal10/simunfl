import { getStore } from '@netlify/blobs';
// ---- NBA: recolección de datos públicos de ESPN ----
const NBA_ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const NBA_STATS = 'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete';
const nnorm = (s) => String(s || '').toLowerCase().replace(/[.']/g, '').replace(/\s+(jr|sr|ii|iii|iv)$/, '').replace(/\s+/g, ' ').trim();
const nerf = (x) => { const s = x < 0 ? -1 : 1; x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return s * y; };

export async function collectNBA({ fetch: f = fetch, now = new Date(), log = () => {} } = {}) {
  const errors = []; const err = (m) => { errors.push(m); log(m); };
  const gj = async (url, t = 20000) => { const r = await f(url, { headers: { 'User-Agent': 'SimuladorNFL/1.0 (github.com/izraelleal10/simunfl)', Accept: 'application/json' }, signal: AbortSignal.timeout(t) }); if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); };
  const out = { updated: now.toISOString(), games: [], teams: {} };

  // 1) Juegos de hoy y los próximos 2 días (fecha del Este, como ESPN)
  const et = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d).replace(/-/g, '');
  const days = [0, 1, 2].map((k) => et(new Date(now.getTime() + k * 86400e3)));
  const seen = new Set(); let season = null;
  for (const d of days) {
    try {
      const sb = await gj(NBA_ESPN + '/scoreboard?dates=' + d);
      season = season || (sb.season && sb.season.year);
      for (const e of sb.events || []) {
        if (seen.has(e.id)) continue; seen.add(e.id);
        const c = e.competitions[0];
        if (!(c.status && c.status.type && c.status.type.name === 'STATUS_SCHEDULED')) continue;
        const h = c.competitors.find((x) => x.homeAway === 'home'), a = c.competitors.find((x) => x.homeAway === 'away');
        const od = c.odds && c.odds[0]; let prior = null, total = null;
        if (od && typeof od.spread === 'number') { prior = Math.round(0.5 * (1 + nerf((-od.spread) / 12 / Math.SQRT2)) * 1000) / 1000; }
        if (od && typeof od.overUnder === 'number') total = od.overUnder;
        const start = e.date.length === 17 ? e.date.replace('Z', ':00Z') : e.date;
        out.games.push({ away: a.team.abbreviation, home: h.team.abbreviation, start, prior, total });
      }
    } catch (e) { err('NBA calendario ' + d + ': ' + e.message); }
  }
  if (!out.games.length) throw new Error('No hay juegos de NBA pendientes en los próximos días');
  out.games.sort((a, b) => a.start.localeCompare(b.start));
  out.season = season;

  // 1b) Los 30 equipos: nombre, color y récord / diferencial de puntos
  try {
    const tj = await gj(NBA_ESPN + '/teams');
    for (const t of tj.sports[0].leagues[0].teams) { const x = t.team; out.teams[x.abbreviation] = { city: x.location, name: x.name, color: '#' + (x.color || '666666'), rec: null, diff: null, pf: null, pa: null, players: [] }; }
  } catch (e) { err('NBA equipos: ' + e.message); }
  try {
    const sj = await gj('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings');
    for (const c of sj.children || []) for (const e of (c.standings && c.standings.entries) || []) {
      const t = out.teams[e.team.abbreviation]; if (!t) continue; const v = (n) => { const x = (e.stats || []).find((y) => y.name === n); return x ? x.value : null; };
      if (v('wins') != null) t.rec = [v('wins'), v('losses')]; t.diff = v('differential'); t.pf = v('avgPointsFor'); t.pa = v('avgPointsAgainst');
    }
  } catch (e) { err('NBA posiciones: ' + e.message); }

  // 2) Estadísticas por jugador (una sola llamada)
  try {
    if (!season) { const d = new Date(); season = d.getUTCFullYear() + (d.getUTCMonth() >= 9 ? 1 : 0); }
    const st = await gj(`${NBA_STATS}?region=us&lang=en&contentorigin=espn&isqualified=false&page=1&limit=700&sort=offensive.avgPoints:desc&season=${season}&seasontype=2`, 30000);
    const names = {}; (st.categories || []).forEach((c) => (names[c.name] = c.names));
    for (const p of st.athletes || []) {
      const t = out.teams[p.athlete.teamShortName]; if (!t) continue;
      const g = (cat, n) => { const i = names[cat].indexOf(n); const v = p.categories.find((c) => c.name === cat); return v ? +v.values?.[i] ?? +v.totals?.[i] : 0; };
      const val = (cat, n) => { const c = p.categories.find((x) => x.name === cat); if (!c) return 0; const raw = (c.totals || c.values || [])[names[cat].indexOf(n)]; const x = parseFloat(String(raw).replace(/,/g, '')); return Number.isFinite(x) ? x : 0; };
      t.players.push({ n: p.athlete.displayName, pos: p.athlete.position && p.athlete.position.abbreviation || 'F', gp: val('general', 'gamesPlayed'), mpg: val('general', 'avgMinutes'), pf: val('general', 'avgFouls'), reb: val('general', 'avgRebounds'), pts: val('offensive', 'avgPoints'), fgm: val('offensive', 'avgFieldGoalsMade'), fga: val('offensive', 'avgFieldGoalsAttempted'), tpm: val('offensive', 'avgThreePointFieldGoalsMade'), tpa: val('offensive', 'avgThreePointFieldGoalsAttempted'), ftm: val('offensive', 'avgFreeThrowsMade'), fta: val('offensive', 'avgFreeThrowsAttempted'), ast: val('offensive', 'avgAssists'), to: val('offensive', 'avgTurnovers'), stl: val('defensive', 'avgSteals'), blk: val('defensive', 'avgBlocks'), st: null });
    }
  } catch (e) { err('NBA estadísticas: ' + e.message); }

  // 3) Lesiones
  try {
    const ij = await gj(NBA_ESPN + '/injuries', 25000);
    for (const t of ij.injuries || []) for (const i of t.injuries || []) {
      const ab = i.athlete && i.athlete.team && i.athlete.team.abbreviation; const tm = out.teams[ab]; if (!tm) continue;
      const code = i.status === 'Out' || /suspen/i.test(i.status) ? 'O' : i.status === 'Day-To-Day' ? 'Q' : null; if (!code) continue;
      const pl = tm.players.find((p) => nnorm(p.n) === nnorm(i.athlete.displayName)); if (pl) pl.st = code;
    }
  } catch (e) { err('NBA lesiones: ' + e.message); }

  // Solo los 13 jugadores con más minutos totales de cada equipo
  for (const ab in out.teams) { const t = out.teams[ab]; t.players = t.players.filter((p) => p.mpg > 0 && p.gp > 0).sort((a, b) => b.mpg * b.gp - a.mpg * a.gp).slice(0, 13); if (!t.players.length) delete out.teams[ab]; }
  out.games = out.games.filter((g) => out.teams[g.away] && out.teams[g.home]);
  return { data: out, errors };
}

// ---- Función en segundo plano: guarda los datos de la NBA ----
export default async () => {
  const store = getStore('nfl-sim');
  await store.setJSON('nba-last-run', { at: new Date().toISOString(), ok: false });
  try {
    const { data, errors } = await collectNBA({ log: (m) => console.log('[aviso NBA]', m) });
    const prev = await store.get('nba-latest', { type: 'json' }).catch(() => null);
    const good = data && data.teams && Object.keys(data.teams).length >= 25;
    if (good) {
      if (!(data.games && data.games.length) && prev && prev.games) data.games = prev.games.filter((g) => new Date(g.start).getTime() > Date.now() - 3 * 3600e3);
      data.errors = errors; await store.setJSON('nba-latest', data);
    }
    await store.setJSON('nba-last-run', { at: new Date().toISOString(), ok: !!good, teams: data && data.teams ? Object.keys(data.teams).length : 0, games: data && data.games ? data.games.length : 0, errors });
  } catch (e) {
    await store.setJSON('nba-last-run', { at: new Date().toISOString(), ok: false, error: String(e && e.message || e) });
  }
};
