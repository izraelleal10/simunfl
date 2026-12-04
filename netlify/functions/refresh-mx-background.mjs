import { getStore } from '@netlify/blobs';

// ---- Liga MX: recolección de datos públicos de ESPN ----
const MX_ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/mex.1';
const MX_TABLE = 'https://site.api.espn.com/apis/v2/sports/soccer/mex.1/standings';
const mxOdds = (s) => { const n = parseFloat(String(s).replace('−', '-')); if (!isFinite(n) || n === 0) return null; return n > 0 ? 100 / (n + 100) : -n / (-n + 100); };

export async function collectMX({ fetch: f = fetch, now = new Date(), log = () => {} } = {}) {
  const errors = []; const err = (m) => { errors.push(m); log(m); };
  const gj = async (url, t = 20000) => { const r = await f(url, { headers: { 'User-Agent': 'SimuladorNFL/1.0 (github.com/izraelleal10/simunfl)', Accept: 'application/json' }, signal: AbortSignal.timeout(t) }); if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); };
  const out = { updated: now.toISOString(), phase: '', games: [], teams: {} };

  // 1) equipos
  let teams = [];
  try { const j = await gj(MX_ESPN + '/teams'); teams = (j.sports[0].leagues[0].teams || []).map((x) => x.team); } catch (e) { err('equipos: ' + e.message); }
  const byId = {}; teams.forEach((t) => { byId[t.id] = t; });

  // 2) tabla
  const table = {};
  try {
    const j = await gj(MX_TABLE);
    const ch = (j.children && j.children[0]) || {};
    out.phase = ch.name || '';
    ((ch.standings && ch.standings.entries) || []).forEach((e) => { const s = {}; (e.stats || []).forEach((x) => { s[x.name] = x.value; }); table[e.team.id] = { gp: s.gamesPlayed, gf: s.pointsFor, ga: s.pointsAgainst, pts: s.points, rank: s.rank }; if (!byId[e.team.id]) byId[e.team.id] = e.team; });
  } catch (e) { err('tabla: ' + e.message); }

  // 3) partidos de hoy y los próximos 4 días (fecha del Este, como ESPN)
  const et = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d).replace(/-/g, '');
  const seen = new Set();
  for (let k = 0; k < 5; k++) {
    const d = et(new Date(now.getTime() + k * 86400e3));
    try {
      const sb = await gj(MX_ESPN + '/scoreboard?dates=' + d);
      for (const e of sb.events || []) {
        const c = e.competitions && e.competitions[0]; if (!c || seen.has(e.id)) continue;
        if (c.status && c.status.type && c.status.type.name !== 'STATUS_SCHEDULED') continue;
        const h = c.competitors.find((x) => x.homeAway === 'home'), a = c.competitors.find((x) => x.homeAway === 'away'); if (!h || !a) continue;
        seen.add(e.id);
        const o = (c.odds && c.odds[0]) || {}, ml = o.moneyline || {};
        const ph = mxOdds(ml.home && ml.home.close && ml.home.close.odds), pd = mxOdds(ml.draw && ml.draw.close && ml.draw.close.odds), pa = mxOdds(ml.away && ml.away.close && ml.away.close.odds);
        const po = mxOdds(o.total && o.total.over && o.total.over.close && o.total.over.close.odds), pu = mxOdds(o.total && o.total.under && o.total.under.close && o.total.under.close.odds);
        const pov = po && pu ? po / (po + pu) : null;
        let mk = null; if (ph && pd && pa) { const s = ph + pd + pa; mk = [pa / s, pd / s, ph / s]; } // [visitante, empate, local]
        const leg = c.leg && c.leg.value || null;
        const agg = leg === 2 && h.aggregateScore != null ? [a.aggregateScore || 0, h.aggregateScore || 0] : null;
        out.games.push({ id: e.id, away: a.team.abbreviation, home: h.team.abbreviation, start: e.date, venue: c.venue && c.venue.fullName || '', leg, agg, note: (c.notes && c.notes[0] && c.notes[0].headline) || '', ou: o.overUnder || null, pov, mk });
      }
    } catch (e) { err('partidos ' + d + ': ' + e.message); }
  }
  out.games.sort((x, y) => new Date(x.start) - new Date(y.start));

  // 4) plantillas con estadísticas
  const ids = Object.keys(byId);
  const one = async (id) => {
    const t = byId[id]; const r = await gj(MX_ESPN + '/teams/' + id + '/roster');
    const ps = [];
    for (const a of r.athletes || []) {
      const cats = a.statistics && a.statistics.splits && a.statistics.splits.categories; if (!cats) continue;
      const s = {}; cats.forEach((c) => (c.stats || []).forEach((x) => { s[x.name] = x.value; }));
      const gp = s.appearances || 0; if (gp < 1) continue;
      const inj = (a.injuries || []).length ? 1 : 0;
      ps.push({ n: a.displayName, s: a.shortName || a.displayName, pos: (a.position && a.position.abbreviation) || 'M', jn: a.jersey || '', gp, st: Math.max(0, gp - (s.subIns || 0)), g: s.totalGoals || 0, a: s.goalAssists || 0, sh: s.totalShots || 0, sot: s.shotsOnTarget || 0, fc: s.foulsCommitted || 0, yc: s.yellowCards || 0, rc: s.redCards || 0, sv: s.saves || 0, ga: s.goalsConceded || 0, out: inj });
    }
    ps.sort((x, y) => y.gp - x.gp);
    const keep = []; const cnt = { G: 0, D: 0, M: 0, F: 0 };
    for (const p of ps) { const k = p.pos in cnt ? p.pos : 'M'; if (k === 'G' ? cnt.G < 2 : keep.length < 22) { keep.push(p); cnt[k]++; } }
    const tb = table[id] || {};
    out.teams[t.abbreviation] = { id, name: t.shortDisplayName || t.name, full: t.displayName, color: '#' + (t.color || '777777'), gp: tb.gp || 0, gf: tb.gf || 0, ga: tb.ga || 0, pts: tb.pts || 0, rank: tb.rank || 0, players: keep };
  };
  for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map((id) => one(id).catch((e) => err('plantilla ' + id + ': ' + e.message))));
  return { data: out, errors };
}

// ---- Función en segundo plano: guarda los datos de Liga MX ----
export default async () => {
  const store = getStore('nfl-sim');
  await store.setJSON('mx-last-run', { at: new Date().toISOString(), ok: false });
  try {
    const { data, errors } = await collectMX({ log: (m) => console.log('[aviso MX]', m) });
    const prev = await store.get('mx-latest', { type: 'json' }).catch(() => null);
    const good = data && data.teams && Object.keys(data.teams).length >= 14;
    if (good) {
      if (!(data.games && data.games.length) && prev && prev.games) data.games = prev.games.filter((g) => new Date(g.start).getTime() > Date.now() - 3 * 3600e3);
      data.errors = errors; await store.setJSON('mx-latest', data);
    }
    await store.setJSON('mx-last-run', { at: new Date().toISOString(), ok: !!good, teams: data && data.teams ? Object.keys(data.teams).length : 0, games: data && data.games ? data.games.length : 0, errors });
  } catch (e) {
    await store.setJSON('mx-last-run', { at: new Date().toISOString(), ok: false, error: String(e && e.message || e) });
  }
};
