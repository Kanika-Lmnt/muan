// GET /api/weather — Vientiane's weather for the Home widget and the weather
// slide (weatherWidgetHtml() / weatherSlide() in js/app.js).
//
// Dec 19 2026 rebuild, after Kar saw 27° on a 24° evening. Three sources,
// each doing the job it is actually good at:
//
//   1. Wattay airport's METAR (aviationweather.gov, station VLVT): a real
//      measurement, every 30 minutes. Used for the temperature and for
//      whether it is raining or thundering RIGHT NOW. A model saying "rain"
//      while the airport reports no rain is downgraded to cloudy; the
//      airport reporting rain is believed even if the model is dry. Only
//      used while fresh (75 minutes). A METAR can't see high cloud (NSC /
//      CLR only covers below 5,000 ft), so it doesn't decide the sky.
//   2. Open-Meteo (main forecast): the sky, day/night, and the rain chance
//      for the next 6 hours.
//   3. MET Norway (fallback forecast, used only if Open-Meteo fails or
//      times out). No rain probability there, so the next 6 hours' rain
//      amounts stand in for one.
// If both forecasts are down, a fresh METAR alone still gives a temperature
// and a sky; if everything is down, { ok: false } and the widget and slide
// simply don't render (they never show an error).
//
// Cached 15 minutes (was 1 hour, which is how a 5 pm reading was still on
// screen at 7 pm). Always HTTP 200; failure is { ok: false }.
//
// Response: { ok, temp_c, code (WMO), is_day, precip_chance, precip_peak_hour,
// precip_start_hour, source, observed }. `source` names what was used, e.g.
// "open-meteo+metar", so a wrong reading can be traced.
const LAT = 17.9757;
const LNG = 102.6098;
const UA = 'Linshdee/1.0 (+https://linshdee.com; hello@linshdee.com)';
const OPEN_METEO =
  'https://api.open-meteo.com/v1/forecast' +
  `?latitude=${LAT}&longitude=${LNG}` +
  '&current=temperature_2m,precipitation,weather_code,is_day' +
  '&hourly=precipitation_probability,weather_code' +
  '&forecast_hours=6&timezone=Asia%2FVientiane';
const MET_NO = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${LAT}&lon=${LNG}`;
const METAR = 'https://aviationweather.gov/api/data/metar?ids=VLVT&format=json&hours=2';
const RAIN_LIKELY = 50;        // keep in step with RAIN_LIKELY_PCT in js/app.js
const METAR_FRESH_MS = 75 * 60 * 1000;

async function getJson(url, ms = 5000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${url} -> ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

const localHour = (date) => (date.getUTCHours() + 7) % 24;

function fromOpenMeteo(d) {
  const cur = d.current, times = d.hourly?.time, chance = d.hourly?.precipitation_probability;
  if (!cur || !Array.isArray(times) || !Array.isArray(chance)) throw new Error('open-meteo shape');
  let peak = 0, peakHour = null, startHour = null;
  for (let i = 0; i < times.length; i++) {
    const c = chance[i] ?? 0, h = Number(times[i].slice(11, 13));
    if (c > peak) { peak = c; peakHour = h; }
    if (startHour === null && c >= RAIN_LIKELY) startHour = h;
  }
  return { temp_c: cur.temperature_2m, code: cur.weather_code, is_day: !!cur.is_day,
    precip_chance: peak, precip_peak_hour: peakHour, precip_start_hour: startHour };
}

// MET Norway symbol_code -> the WMO code the app already understands
function symbolToWmo(sym = '') {
  if (sym.includes('thunder')) return 95;
  if (/rain|sleet|snow|showers/.test(sym)) return sym.includes('heavy') ? 65 : 61;
  if (sym.startsWith('fog')) return 45;
  if (sym.startsWith('cloudy')) return 3;
  if (sym.startsWith('partlycloudy')) return 2;
  if (sym.startsWith('fair')) return 1;
  if (sym.startsWith('clearsky')) return 0;
  return 2;
}
function fromMetNo(d) {
  const ts = d.properties?.timeseries;
  if (!Array.isArray(ts) || !ts.length) throw new Error('met.no shape');
  const now = Date.now();
  const cur = ts.find(x => Date.parse(x.time) + 3600e3 > now) || ts[0];
  const sym = cur.data.next_1_hours?.summary?.symbol_code || '';
  const h = localHour(new Date());
  let peak = 0, peakHour = null, startHour = null;
  for (const x of ts.filter(x => Date.parse(x.time) + 3600e3 > now).slice(0, 6)) {
    const mm = x.data.next_1_hours?.details?.precipitation_amount ?? 0;
    const c = mm >= 1 ? 80 : mm >= 0.3 ? 60 : mm >= 0.1 ? 35 : 0;   // an amount, standing in for a chance
    const hr = localHour(new Date(x.time));
    if (c > peak) { peak = c; peakHour = hr; }
    if (startHour === null && c >= RAIN_LIKELY) startHour = hr;
  }
  return { temp_c: cur.data.instant.details.air_temperature, code: symbolToWmo(sym),
    is_day: sym.endsWith('_day') || (!sym.endsWith('_night') && h >= 6 && h < 18),
    precip_chance: peak, precip_peak_hour: peakHour, precip_start_hour: startHour };
}

const isWet = (code) => code >= 51;   // drizzle, rain, showers, thunder

export async function onRequest(context) {
  if (context.request.method !== 'GET') return Response.json({ ok: false }, { status: 200 });
  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/weather?v=2', context.request.url).toString(), { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const [om, metar] = await Promise.allSettled([getJson(OPEN_METEO), getJson(METAR)]);
  let body = null, source = '';
  if (om.status === 'fulfilled') {
    try { body = fromOpenMeteo(om.value); source = 'open-meteo'; } catch (e) { console.error('[weather]', e); }
  } else console.error('[weather] open-meteo', om.reason);
  if (!body) {
    try { body = fromMetNo(await getJson(MET_NO)); source = 'met.no'; } catch (e) { console.error('[weather] met.no', e); }
  }

  // the airport's own reading, if it's recent
  let obs = null;
  if (metar.status === 'fulfilled' && Array.isArray(metar.value) && metar.value.length) {
    const m = [...metar.value].sort((a, b) => b.obsTime - a.obsTime)[0];
    if (m && typeof m.temp === 'number' && Date.now() - m.obsTime * 1000 < METAR_FRESH_MS) obs = m;
  } else if (metar.status === 'rejected') console.error('[weather] metar', metar.reason);

  if (obs) {
    const wx = `${obs.wxString || ''} ${obs.rawOb || ''}`;
    const thunder = /\bTS|\bVCTS/.test(obs.wxString || '') || / TS(RA)?\b/.test(obs.rawOb || '');
    const raining = /(^|[\s+-])(SH)?(RA|DZ)\b|\bSHRA\b|\bTSRA\b/.test(wx);
    const h = localHour(new Date(obs.obsTime * 1000));
    if (!body) {
      // no forecast at all: the observation alone
      const cover = obs.cover || '';
      body = { code: /OVC|BKN/.test(cover) ? 3 : /SCT|FEW/.test(cover) ? 2 : 0,
        is_day: h >= 6 && h < 18, precip_chance: 0, precip_peak_hour: null, precip_start_hour: null };
      source = 'metar';
    } else source += '+metar';
    body.temp_c = obs.temp;
    if (thunder) body.code = 95;
    else if (raining) body.code = isWet(body.code) ? body.code : 61;
    else if (isWet(body.code)) body.code = 3;   // the model says rain, the airport says dry
    body.observed = new Date(obs.obsTime * 1000).toISOString();
  }

  if (!body) return Response.json({ ok: false }, { status: 200 });
  const response = Response.json({ ok: true, ...body, temp_c: Math.round(body.temp_c), source },
    { headers: { 'Cache-Control': 'public, max-age=900' } });
  context.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}
