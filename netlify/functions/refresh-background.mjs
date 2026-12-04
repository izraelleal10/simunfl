// Función en segundo plano (hasta 15 min). Trae todos los datos y los guarda en Netlify Blobs.
import { getStore } from '@netlify/blobs';

// Recolecta datos públicos de ESPN y del Servicio Meteorológico de EE. UU. (NWS)
// y los convierte al formato que lee la app. No necesita llaves ni cuentas.
const UA = 'SimuladorNFL/1.0 (github.com/izraelleal10/simunfl)';
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl';

const ABBR = { LAR: 'LA', WSH: 'WAS', JAX: 'JAC' };
const ab = (a) => ABBR[a] || a;

// Coordenadas de cada estadio (para el pronóstico). Clave = abreviatura de la app.
const STADIUM = {
  ARI: [33.5276, -112.2626], ATL: [33.7554, -84.4009], BAL: [39.278, -76.6227], BUF: [42.7738, -78.787],
  CAR: [35.2258, -80.8528], CHI: [41.8623, -87.6167], CIN: [39.0955, -84.5161], CLE: [41.5061, -81.6995],
  DAL: [32.7473, -97.0945], DEN: [39.7439, -105.0201], DET: [42.34, -83.0456], GB: [44.5013, -88.0622],
  HOU: [29.6847, -95.4107], IND: [39.7601, -86.1639], JAC: [30.3239, -81.6373], KC: [39.0489, -94.4839],
  LV: [36.0909, -115.1833], LAC: [33.9535, -118.3392], LA: [33.9535, -118.3392], MIA: [25.958, -80.2389],
  MIN: [44.9735, -93.2575], NE: [42.0909, -71.2643], NO: [29.9511, -90.0812], NYG: [40.8135, -74.0745],
  NYJ: [40.8135, -74.0745], PHI: [39.9008, -75.1675], PIT: [40.4468, -80.0158], SF: [37.403, -121.97],
  SEA: [47.5952, -122.3316], TB: [27.9759, -82.5033], TEN: [36.1665, -86.7713], WAS: [38.9076, -76.8645],
};

async function getJSON(url, f, timeout = 15000) {
  const r = await f(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(r.status + ' ' + url);
  return r.json();
}
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = { __err: String(e.message || e) }; } }
  }));
  return out;
}
const norm = (s) => String(s || '').toLowerCase().replace(/[.']/g, '').replace(/\s+(jr|sr|ii|iii|iv)$/, '').replace(/\s+/g, ' ').trim();
const parseRec = (s) => { const m = /^(\d+)-(\d+)(?:-(\d+))?$/.exec(s || ''); return m ? [+m[1], +m[2], +(m[3] || 0)] : null; };

function titleFor(iso) {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hour12: false, minute: 'numeric' }).formatToParts(d);
  const wd = p.find((x) => x.type === 'weekday').value; const hh = +p.find((x) => x.type === 'hour').value % 24; const mm = +p.find((x) => x.type === 'minute').value;
  const t = hh + mm / 60;
  if (wd === 'Thu') return 'Jueves por la noche';
  if (wd === 'Fri') return 'Viernes';
  if (wd === 'Sat') return 'Sábado';
  if (wd === 'Mon') return 'Lunes por la noche';
  if (wd === 'Sun' && t >= 19.5) return 'Domingo por la noche';
  if (wd === 'Sun' && t < 10) return 'Juego desde el extranjero';
  return '';
}

function statusCode(s) {
  s = String(s || '').toLowerCase();
  if (s === 'out' || s.includes('injured reserve') || s === 'doubtful' || s.includes('suspen')) return 'O';
  if (s === 'questionable') return 'Q';
  return null;
}

function weatherFor(periods, kickoff) {
  const t0 = new Date(kickoff).getTime(), t1 = t0 + 3.2 * 3600e3;
  const sel = periods.filter((p) => { const s = new Date(p.startTime).getTime(); return s >= t0 - 3600e3 && s <= t1; });
  if (!sel.length) return null;
  const temp = sel.reduce((a, p) => a + p.temperature, 0) / sel.length;
  const wind = Math.max(...sel.map((p) => Math.max(...(String(p.windSpeed).match(/\d+/g) || [0]).map(Number))));
  const pop = Math.max(...sel.map((p) => (p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value) || 0)) / 100;
  const txt = sel.map((p) => p.shortForecast).join(' ').toLowerCase();
  const type = /snow|flurr|sleet|wintry/.test(txt) ? 'nieve' : /rain|shower|storm|drizzle/.test(txt) ? 'lluvia' : '';
  return [Math.round(temp), Math.round(wind), Math.round(pop * 100) / 100, type];
}

export async function collect({ fetch: f = fetch, now = new Date(), log = () => {} } = {}) {
  const rep = { ok: {}, errors: [] };
  const err = (m) => { rep.errors.push(m); log(m); };
  const out = { updated: now.toISOString(), games: [], records: {}, conf: {}, roster: {}, inj: {}, subs: {}, outs: {}, qbloss: {}, wx: {}, dome: {} };

  // 1) Calendario, récords y momios
  let sb = await getJSON(ESPN + '/scoreboard', f);
  const live = (j) => (j.events || []).filter((e) => !(e.status && e.status.type && e.status.type.completed));
  let events = live(sb);
  if (!events.length && sb.week) {
    try { sb = await getJSON(ESPN + '/scoreboard?week=' + (sb.week.number + 1) + '&seasontype=' + (sb.season && sb.season.type || 2), f); events = live(sb); } catch (e) { err('semana siguiente: ' + e.message); }
  }
  if (!events.length) throw new Error('El calendario de ESPN no trae juegos pendientes');
  const season = sb.season && sb.season.year || now.getUTCFullYear();
  out.season = season;
  out.week = sb.week && sb.week.number || null;
  out.weekLabel = (sb.season && sb.season.type === 3) ? 'Playoffs' : 'Semana ' + out.week;
  const teamId = {}; const venues = {};
  for (const e of events) {
    const c = e.competitions[0];
    const h = c.competitors.find((x) => x.homeAway === 'home'), a = c.competitors.find((x) => x.homeAway === 'away');
    const H = ab(h.team.abbreviation), A = ab(a.team.abbreviation);
    teamId[H] = h.team.id; teamId[A] = a.team.id;
    for (const [k, x] of [[H, h], [A, a]]) { const o = (x.records || []).find((r) => r.type === 'total' || r.name === 'overall'); const r = o && parseRec(o.summary); if (r) out.records[k] = r; }
    let prior = null; const od = c.odds && c.odds[0];
    if (od && typeof od.spread === 'number') { const m = -od.spread; prior = 0.5 * (1 + erf(m / 13.5 / Math.SQRT2)); prior = Math.round(prior * 1000) / 1000; }
    const start = e.date.length === 17 ? e.date.replace('Z', ':00Z') : e.date;
    out.games.push({ away: A, home: H, start, title: titleFor(start), prior });
    venues[H] = { indoor: !!(c.venue && c.venue.indoor), country: c.venue && c.venue.address && c.venue.address.country, start };
  }
  rep.ok.games = out.games.length;
  // Posiciones por conferencia (para "qué tanto está en juego") y récords de todos los equipos
  try {
    const st = await getJSON('https://site.api.espn.com/apis/v2/sports/football/nfl/standings', f);
    for (const c of st.children || []) for (const e of (c.standings && c.standings.entries) || []) {
      const k = ab(e.team.abbreviation);
      const stat = (n) => { const x = (e.stats || []).find((y) => y.name === n); return x ? x.value : null; };
      const seed = stat('playoffSeed'); if (seed != null) out.conf[k] = seed;
      if (stat('wins') != null && out.records[k] == null) out.records[k] = [stat('wins'), stat('losses'), stat('ties') || 0];
    }
    rep.ok.standings = Object.keys(out.conf).length;
  } catch (e) { err('posiciones: ' + e.message); }

  // 2) Lesiones
  let injByTeam = null;
  try {
    const ij = await getJSON(ESPN + '/injuries', f, 25000);
    injByTeam = {};
    for (const t of ij.injuries || []) {
      const abbr = ab((t.injuries[0] && t.injuries[0].athlete && t.injuries[0].athlete.team && t.injuries[0].athlete.team.abbreviation) || '');
      if (!abbr) continue;
      injByTeam[abbr] = injByTeam[abbr] || {};
      for (const i of t.injuries) { const c = statusCode(i.status); if (c) injByTeam[abbr][norm(i.athlete.displayName)] = c; }
    }
    rep.ok.injuries = Object.keys(injByTeam).length;
  } catch (e) { err('lesiones: ' + e.message); }

  // 3) Titulares (depth chart + roster para convertir ids en nombres)
  const teams = Object.keys(teamId);
  const res = await pool(teams, 8, async (k) => {
    const id = teamId[k];
    const [ro, dc] = await Promise.all([getJSON(`${ESPN}/teams/${id}/roster`, f), getJSON(`${CORE}/seasons/${season}/teams/${id}/depthcharts`, f)]);
    const names = {};
    for (const g of ro.athletes || []) for (const a of g.items || []) names[String(a.id)] = a.fullName || a.displayName;
    const off = (dc.items || []).find((it) => it.positions && it.positions.qb && it.positions.rb && it.positions.wr);
    if (!off) throw new Error('sin depth chart ofensivo');
    const list = (pos) => (off.positions[pos] && off.positions[pos].athletes || []).map((a) => { const m = /athletes\/(\d+)/.exec(a.athlete && a.athlete.$ref || ''); return m ? names[m[1]] : null; }).filter(Boolean);
    return { qb: list('qb'), rb: list('rb'), wr: list('wr'), te: list('te') };
  });
  teams.forEach((k, i) => {
    const d = res[i]; if (!d || d.__err) { err('titulares ' + k + ': ' + (d && d.__err)); return; }
    if (!d.qb.length || !d.rb.length || d.wr.length < 3 || !d.te.length) { err('titulares incompletos ' + k); return; }
    const inj = (injByTeam && injByTeam[k]) || {};
    const slots = [['qb', 'QB', d.qb, 0], ['rb', 'RB', d.rb, 0], ['wr1', 'WR', d.wr, 0], ['wr2', 'WR', d.wr, 1], ['wr3', 'WR', d.wr, 2], ['te', 'TE', d.te, 0]];
    const starters = new Set(slots.map((s) => s[2][s[3]]));
    out.roster[k] = slots.map((s) => s[2][s[3]]);
    if (!injByTeam) return;
    for (const [role, pos, lst, idx] of slots) {
      const nm = lst[idx], st = inj[norm(nm)];
      if (!st) continue;
      (out.inj[k] = out.inj[k] || {})[role] = st;
      if (st === 'O') {
        (out.outs[k] = out.outs[k] || []).push(`${nm} (${pos})`);
        if (role === 'qb') out.qbloss[k] = -4;
        const sub = lst.find((n, j) => j > idx && !starters.has(n) && inj[norm(n)] !== 'O');
        if (sub) { (out.subs[k] = out.subs[k] || {})[role] = sub; starters.add(sub); }
      }
    }
  });
  rep.ok.rosters = Object.keys(out.roster).length;

  // 4) Clima (solo estadios abiertos en EE. UU.)
  const outdoor = Object.keys(venues).filter((k) => {
    const v = venues[k];
    if (v.indoor || k === 'LA' || k === 'LAC') { out.dome[k] = 'Estadio techado'; return false; }
    if (v.country && v.country !== 'USA') { out.dome[k] = 'Sin pronóstico (fuera de EE. UU.)'; return false; }
    return !!STADIUM[k];
  });
  const wres = await pool(outdoor, 6, async (k) => {
    const [la, lo] = STADIUM[k];
    const pt = await getJSON(`https://api.weather.gov/points/${la},${lo}`, f);
    const fh = await getJSON(pt.properties.forecastHourly, f);
    return weatherFor(fh.properties.periods || [], venues[k].start);
  });
  outdoor.forEach((k, i) => { const w = wres[i]; if (Array.isArray(w)) out.wx[k] = w; else err('clima ' + k + ': ' + (w && w.__err || 'sin datos')); });
  rep.ok.weather = Object.keys(out.wx).length;
  out.report = rep.ok;
  return { data: out, errors: rep.errors, injuriesOk: !!injByTeam };
}

// Si una parte falla, se conserva lo último que sí funcionó.
export function mergePrev(cur, prev, injuriesOk) {
  if (!prev) return cur;
  const d = { ...cur };
  for (const sec of ['roster', 'wx', 'dome']) d[sec] = { ...(prev[sec] || {}), ...(cur[sec] || {}) };
  // Solo conserva lo previo de equipos que siguen jugando
  const playing = new Set(cur.games.flatMap((g) => [g.away, g.home]));
  for (const sec of ['roster', 'wx', 'dome']) for (const k of Object.keys(d[sec])) if (!playing.has(k) && sec !== 'dome') delete d[sec][k];
  if (!injuriesOk) for (const sec of ['inj', 'subs', 'outs', 'qbloss']) d[sec] = prev[sec] || {};
  return d;
}

function erf(x) { const s = x < 0 ? -1 : 1; x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return s * y; }


export default async () => {
  const store = getStore('nfl-sim');
  let prev = null;
  try { prev = await store.get('latest', { type: 'json' }); } catch (e) {}
  try {
    const { data, errors, injuriesOk } = await collect({ log: (m) => console.log('[aviso]', m) });
    const merged = mergePrev(data, prev, injuriesOk);
    merged.errors = errors;
    await store.setJSON('latest', merged);
    await store.setJSON('last-run', { at: new Date().toISOString(), ok: true, errors });
    console.log('Datos guardados:', JSON.stringify(merged.report), 'avisos:', errors.length);
  } catch (e) {
    console.log('Falló la actualización, se conservan los datos anteriores:', e.message);
    await store.setJSON('last-run', { at: new Date().toISOString(), ok: false, error: String(e.message) });
  }
};
