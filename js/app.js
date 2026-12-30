/* ============================================================
   Muan — phase 1
   Map + curated venues/events. No accounts, no check-ins yet.
   Check-ins, streaks and badges arrive in phase 2 (Workers + D1).
   ============================================================ */

// literal, hand-updated on every edit — there's no build step to stamp this
// automatically (see CLAUDE.md), so it's only as trustworthy as whoever
// last touched this file remembering to bump it. Logged by setDebugMode()
// below: if a phone's console shows an old value here, it's running cached
// JS/CSS and a fix genuinely never reached it — a real, distinct
// possibility "verified in Chromium" could never have caught. Bump this
// string whenever js/app.js or css/style.css change.
const BUILD_TIME = '2026-09-22T12:00:00Z';

// the very first thing this script does, before anything else — including
// COLORS below — has any chance to run, let alone touch the URL. Logged
// unconditionally (not just when true) so there's a console record either
// way of what the page actually saw at load, on a phone with no devtools
// to check this after the fact. See DEBUG_GEO further down: the tap-trigger
// there is the primary way to reach the debug panel now, this is kept
// working alongside it, not instead of it.
const DEBUG_FROM_URL = new URLSearchParams(location.search).get('debug') === '1';
console.log('[muan] ?debug=1 seen at script start:', DEBUG_FROM_URL);

/* ---------- venue types: ONE definition each ----------
   A venue type was previously spelled out in nine places — COLORS here,
   TILE_GLYPHS, venueTileUri()'s glyphKey ternary, MOOD_TYPES, matchType(),
   FILTER_ORDER, the section header in renderHomeSheet(), surpriseBtnHtml()'s
   label, the chips in index.html — plus VENUE_TYPES on the server and a
   Bar/Café/Venue toggle written twice in js/owner.js. Adding `restaurant` meant
   finding all of them, which is exactly the shape of bug CLAUDE.md's history
   is made of, so the things that ARE one fact now have one home.
   What lives here: the display name in both languages, the pin colour, the
   placeholder glyph key, and whether the type gets its own filter chip.
   What deliberately does NOT live here: anything a type does not share.
   `venue` is the ITECC/mall/night-market bucket and has no chip; `moods`
   belongs to MOOD_TYPES, which is a separate editorial list (only cafés have
   moods today).
   label_lo: 'ບາຣ໌' and 'ຄາເຟ' are Kar's own, from the chip row. 'ຮ້ານອາຫານ'
   is the standard compound for a restaurant and is how ~10 of the venues in
   data/candidates.json title their own Facebook pages, so it is attested
   rather than composed — but it is still not Kar's, and 'ສະຖານທີ່' for
   `venue` IS composed and has no UI using it yet (the owner form's Venue
   button is English-only). See TODO(lao). */
const VENUE_TYPE_META = {
  bar:        { label: 'Bars',        label_lo: 'ບາຣ໌',        one: 'Bar',        chip: true  },
  cafe:       { label: 'Cafes',       label_lo: 'ຄາເຟ',        one: 'Café',       chip: true  },
  // TODO(lao): 'ຮ້ານອາຫານ' is attested (see above) but unchecked by Kar.
  restaurant: { label: 'Restaurants', label_lo: 'ຮ້ານອາຫານ',   one: 'Restaurant', chip: true  },
  // TODO(lao): 'ສະຖານທີ່' is mine and unused — `venue` has no chip, and the
  // owner form's Venue button is English-only, so nothing renders it today.
  venue:      { label: 'Venues',      label_lo: 'ສະຖານທີ່',    one: 'Venue',      chip: false },
};
// In Lao, label and one ARE the Lao (label_en keeps the English), so every
// place that prints a type label shows Lao without knowing about languages.
if (LANG === 'lo') for (const m of Object.values(VENUE_TYPE_META)) { m.label_en = m.label; m.label = m.label_lo; m.one = m.label_lo; }
/* the types the owner forms offer, in button order. js/owner.js builds both
   of its type toggles (submit and edit) from this. `venue` stays in: both
   forms already offered it before restaurants, and dropping it would be a
   product change (and would leave an existing `venue` row's editor with no
   button selected) — whether owners should be able to pick it at all is
   listed as an open question for Kar in design/autonomous-run.md. */
const OWNER_VENUE_TYPES = ['bar', 'cafe', 'restaurant', 'venue'];

/* `event` is not a venue type — it is a marker variant (see pinSVG()), and
   it borrows the venue pin colour. Kept in the same map because that is what
   renderMarkers() indexes, but it has no entry in VENUE_TYPE_META. */
const COLORS = {
  bar: 'var(--pin-bar)', cafe: 'var(--pin-cafe)', restaurant: 'var(--pin-restaurant)',
  venue: 'var(--pin-venue)', event: 'var(--pin-venue)',
};
const VIENTIANE = { lng: 102.6030, lat: 17.9630 };
/* normal map fence — initMap() sets these, clearRoute() restores them after a
   route temporarily lifts the fence */
const MAP_BOUNDS = { maxBounds: [[102.45, 17.85], [102.82, 18.15]], minZoom: 12.4 };
// mobile Map tab: where a "fresh" arrival recentres to — the riverside
// venue cluster around central Vientiane, not wherever the camera happens
// to be sitting. See maybeRecenterMap(). The requested [102.6070, 17.9660]
// @ 14.2 clipped the "ວຽງຈັນ" (Vientiane) place label at a 390px-wide
// screen's right edge — the label itself renders at [102.6134, 17.9641]
// (queried via queryRenderedFeatures), east of the dense venue cluster
// around [102.605, 17.965]. Nudged east and out one notch so both the
// cluster and the full label sit comfortably in frame — verified against
// the actual mobile viewport width, not just the coordinates on paper.
const HOME_VIEW = { center: [102.6090, 17.9650], zoom: 14.0 };

// How much of the map the desktop list panel covers, in px (0 on phones
// and when the panel is collapsed). The panel's width is a CSS variable
// (--sheet-w in css/style.css) that grows with the window, so every camera
// move reads the real width here instead of assuming 420px: fitBounds pads
// its left edge by it, and centre-on-a-point moves shift right by half of
// it, so the point lands in the middle of the visible map rather than
// behind the panel.
function sheetCover() {
  if (window.innerWidth < 768) return 0;
  const s = document.getElementById('sheet');
  if (!s || s.classList.contains('collapsed')) return 0;
  return Math.round(s.getBoundingClientRect().width);
}
const GOOGLE_CLIENT_ID = '768624583305-553qrbhib2mqbbi10ifsr18b8uqu4uvk.apps.googleusercontent.com';

/* ---------- the phone app (Capacitor, see app/README.md) ----------
   On the website the page and the API share one address, so every API
   call is plain '/api/...'. Inside the phone app the page is loaded from
   the app itself (https://localhost on Android, capacitor://localhost on
   iPhone), so API calls have to name the real server — app/build-www.mjs
   writes it into window.PSD_SERVER — and the session goes in a header as a
   token, because the server's cookie is never sent to a different site.
   On the website PSD_SERVER is unset and nothing here changes anything. */
const SERVER = String(window.PSD_SERVER || '').replace(/\/+$/, '');
const IS_APP = SERVER !== '';
// the public address for links people share (a venue, a wheel, the recap):
// the app's own address (https://localhost) means nothing to anyone else
const SITE_ORIGIN = SERVER || location.origin;
// The name, since 18 Dec 2026 (it was Paisaidee, and Muan before that;
// paisaidee.com belongs to a different company). Lao spelling from Kar.
const BRAND = 'Linshdee';
const BRAND_LO = 'ຫຼິ້ນໃສດີ';
const TOKEN_KEY = 'psd-token';
function appToken() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
function setAppToken(t) {
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) {}
}
// fetch() for the app's own /api: on the website exactly fetch(); in the
// phone app aimed at the server, with the session token attached
function apiFetch(path, opts = {}) {
  if (!IS_APP) return fetch(path, opts);
  const headers = new Headers(opts.headers || {});
  const t = appToken();
  if (t) headers.set('Authorization', 'Bearer ' + t);
  return fetch(SERVER + path, { ...opts, headers });
}

/* The phone app's native features (Capacitor plugins, see app/README.md):
   window.Capacitor is put on the page by the app itself before any script
   runs. On the website it doesn't exist and NATIVE is null, so everything
   below is skipped. */
const NATIVE = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins : null;

// the clock/battery icons at the top and the gesture bar at the bottom:
// dark icons on the cream theme, light icons on the night theme. Android
// would otherwise follow the PHONE's dark mode, not the app's theme, and
// draw light icons on cream.
function nativeBars(theme) {
  const bars = NATIVE?.SystemBars;
  if (!bars) return;
  bars.setStyle({ style: theme === 'light' ? 'LIGHT' : 'DARK' })
    .catch(e => console.warn('[muan] system bars', e));
}

/* Android's back button/gesture. Without this it can only go back through
   browser history, which only the venue pages use, so from the Map or You
   tab "back" closed the app. Now it undoes the last thing, like a native
   app: whatever floats on top first, then a detail page, then the tab back
   to Home, and on Home it sends the app to the background (Android's own
   behaviour for a main screen — not closing it). */
function initNativeBackButton() {
  const App = NATIVE?.App;
  if (!App) return;
  App.addListener('backButton', () => {
    if (lightbox) return closeLightbox(true);
    if (wheelPop) return closeWheel();
    if (vibePop) return closeVibePop();
    // the first-run intro: back = the previous page, never a surprise skip
    const intro = document.querySelector('[data-mi-viewport]');
    if (intro) {
      if (intro.scrollLeft > intro.clientWidth / 2) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
        return;
      }
      return App.minimizeApp();
    }
    const view = state.sheetView?.type;
    if (view && !BASE_SHEET_VIEWS.includes(view)) {
      // a venue opened by tapping pushed a history entry; popping it runs
      // the same leaveVenue() the browser's back does
      if (view === 'venue' && state.venuePushed) return history.back();
      // anything else: press the page's own back/close button, so its
      // guards (unsaved owner edits) still apply
      const back = document.querySelector('#sheetInner [data-back]') || document.querySelector('#sheetInner [data-home]');
      return back ? back.click() : goHome();
    }
    if (state.screen && state.screen !== 'home') {
      return document.querySelector('#bottomNav [data-nav="home"]')?.click();
    }
    App.minimizeApp();
  });
}

const state = {
  venues: [],
  events: [],
  picks: null,
  filter: 'all',
  markers: [],
  userPos: null,
  geoError: null,
  userMarker: null,
  currentRouteGeometry: null,
  routeVenueId: null,     // set by showRoute(), cleared by clearRoute() — makes the routed venue sticky
  routeLabel: null,       // "X km · Y min drive", reused to restore the venue sheet without re-fetching
  map: null,
  selectedId: null,
  sheetView: { type: 'home', venueId: null },
  theme: null,
  tracking: null,
  trackWatchId: null,
  cafeTab: 'recommended', // 'recommended' | 'all' — sub-tab inside the Cafes filter
  barTab: 'recommended',  // same for Bars (Dec 19 2026: Kar wanted Bars to look like Cafés)
  distanceFilterM: null,  // null (Any) | 500 | 1000 | 3000 | 5000 — see withinDistance()
  homeQuery: '',          // the Discover search box — see wireHomeSearch()
  ownPending: [],         // this owner's own pending submissions — see publicVenues()
  openOnly: false,        // the "Open now" toggle on type lists and All places — see openToggleHtml()
  screen: 'home',           // mobile only: 'home' | 'map' | 'you' — see setMobileScreen()
  screenBeforeVenue: null,  // mobile only: screen to return to when the open venue closes
  venuePushed: false,       // mobile only: whether openVenue() pushed a history entry for the open venue
  geoAutoAttempted: false,  // boot()'s one silent location request — never retried automatically once this is true, see item 4 in the CLAUDE.md task this was written for
  avatarUrl: null,          // signed-in user's own uploaded profile picture ("<version>/<publicId>"), null = show the chibi instead — see applyAvatarUrl()
  weather: null,            // trimmed /api/weather response, or null before it resolves / on failure — see weatherWidgetHtml()
  eventsFailed: false,      // true when data/events.json could not be read at all. state.events is [] either way, and these two cases must NOT render the same sentence — see the Tonight empty state in renderHomeSheet()
};

const isMobile = () => window.innerWidth < 768;

/* "1 place" / "2 places" — the You screen's counts all go through this.
   "1 places · 1 check-ins" shipped because every count there was
   interpolated raw next to a hard-coded plural noun. */
// Lao has no plural: "3 ບ່ອນ", from the singular's entry in js/lo.js
const plural = (n, one, many) => LANG === 'lo' ? `${n} ${tr(one)}` : `${n} ${n === 1 ? one : many}`;

// wraps every state.sheetView assignment so the mobile "pushed-over detail
// view" chrome (hides the bottom nav, lets #sheet cover the full screen —
// see the mobile screen-shell CSS in style.css) always stays in sync with
// what #sheetInner actually holds, no matter which of the many render
// functions (venue, avatar, owner forms, admin) put it there
const BASE_SHEET_VIEWS = ['home', 'flame', 'map'];  // 'map' has no #sheetInner content — see leaveVenue()
function setSheetView(view) {
  state.sheetView = view;
  document.getElementById('app')?.classList.toggle('sheet-detail', !BASE_SHEET_VIEWS.includes(view.type));
}

// mobile only: keeps state.screen (the bottom nav's active tab) and its
// chrome in sync. Called from renderHomeSheet()/openFlameSheet() themselves
// rather than only from the nav taps, so every path that ends up showing
// their content — a filter chip, the map's background tap, the venue back
// button, the post-checkin celebration — marks the right tab active without
// each call site needing to remember to. The Map tab has no content render
// of its own, so its nav handler calls this directly instead.
function setMobileScreen(screen) {
  state.screen = screen;
  if (screen === 'map') requestAnimationFrame(updateMapPeek);
  const app = document.getElementById('app');
  if (app) app.dataset.screen = screen;
  document.querySelectorAll('#bottomNav .nav-item').forEach(el =>
    el.classList.toggle('active', el.dataset.nav === screen));
  placeChips();
}

// mobile only: leaves the currently-open venue (or any pushed-over detail
// view) and returns to the given screen — shared by the venue back-arrow/
// close buttons, tapping a bottom-nav tab while a venue is open, and the
// popstate handler for the hardware/browser back button (viaPopstate skips
// the history.replaceState below since the browser already moved us back)
function leaveVenue(screen, viaPopstate) {
  // captured before screenBeforeVenue is cleared below: true when this is a
  // genuine "back to where I opened this venue from" (the back arrow, or
  // hardware back), false when it's a deliberate jump to a different tab
  // while a venue happens to be open — only the latter counts as a "fresh"
  // Map arrival for maybeRecenterMap()
  const isReturnToSameScreen = screen === state.screenBeforeVenue;
  state.wheelPick = null;
  closeLightbox();  // a photo viewer left open over a venue survives every other exit path here — close it too
  stopTracking();
  state.selectedId = null; if (state.map) updateSelection();
  if (state.map) clearRoute();
  if (!viaPopstate && state.venuePushed) history.replaceState(null, '', location.pathname);
  state.venuePushed = false;
  state.screenBeforeVenue = null;
  if (screen === 'map') {
    // 'map' has no #sheetInner content of its own to render (unlike home/
    // flame below, whose render functions call setSheetView() themselves) —
    // clear the venue view directly or .sheet-detail stays stuck and the
    // bottom nav never comes back
    setSheetView({ type: 'map', venueId: null });
    setMobileScreen('map');
    if (state.map) {
      requestAnimationFrame(() => {
        state.map.resize();
        if (!isReturnToSameScreen) maybeRecenterMap();
      });
    }
  } else if (screen === 'you') {
    openFlameSheet();
  } else {
    renderHomeSheet();
  }
}

// mobile Map tab: recentres on HOME_VIEW (the riverside venue cluster),
// but only when there's nothing the user is mid-task with to knock off
// screen — a selected venue or a drawn route both mean "leave the camera
// alone" per the redesign brief. Callers are responsible for only invoking
// this on a genuinely fresh arrival (see the nav-tap handler and
// leaveVenue() above) — this function itself only checks the "is there
// something to disturb" half of that.
function maybeRecenterMap() {
  if (!state.map || state.selectedId || state.currentRouteGeometry) return;
  state.map.easeTo({ center: HOME_VIEW.center, zoom: HOME_VIEW.zoom, offset: [sheetCover() / 2, 0] });
}

// the You screen's "Open the map" invitation button (see flameInviteHtml()).
// Mobile has a Map screen to switch to, and does exactly what a Map tab tap
// does — including the resize + recentre, since arriving from You is always
// a fresh arrival. Desktop has no screens: the map is already on the page
// beside the sheet, so the only thing in the way is the You sheet itself,
// and going Home clears it.
function goToMap() {
  if (!isMobile()) { renderHomeSheet(); return; }
  setMobileScreen('map');
  setSheetView({ type: 'map', venueId: null });
  if (!state.map) return;
  requestAnimationFrame(() => { state.map.resize(); maybeRecenterMap(); });
}

/* ---------- places in view (Map tab, phones) ----------
   A short swipe row along the bottom of the map: the places inside what's
   on screen, nearest the middle first, following the filter chips. Lists
   are what people choose from (a map shows where, not which), so the Map
   tab gets one too. Hidden while a route is showing — the route card
   lives in the same spot. */
const PEEK_MAX = 12;
function updateMapPeek() {
  let peek = document.getElementById('mapPeek');
  const app = document.getElementById('app');
  if (!isMobile() || !state.map || state.screen !== 'map' || state.routeVenueId) {
    if (peek) peek.hidden = true;
    app?.classList.remove('has-peek');
    return;
  }
  if (!peek) {
    peek = document.createElement('div');
    peek.id = 'mapPeek';
    peek.className = 'map-peek';
    peek.addEventListener('click', e => {
      const c = e.target.closest('[data-open-venue]');
      if (c) openVenue(c.dataset.openVenue);
    });
    app.appendChild(peek);
  }
  const b = state.map.getBounds();
  const c = state.map.getCenter();
  const f = state.filter || 'all';
  const inView = state.venues
    .filter(v => !noPin(v) && v.lat != null && v.lng != null)
    .filter(v => f === 'all' || f === 'event' || v.type === f)
    .filter(v => b.contains([v.lng, v.lat]))
    .map(v => ({ v, d: (v.lat - c.lat) ** 2 + ((v.lng - c.lng) * Math.cos(c.lat * Math.PI / 180)) ** 2 }))
    .sort((a, z) => a.d - z.d)
    .slice(0, PEEK_MAX)
    .map(x => x.v);
  if (!inView.length) { peek.hidden = true; app.classList.remove('has-peek'); return; }
  peek.innerHTML = inView.map(v => {
    const st = openStatus(v);
    const img = v.photos?.length ? cloudinaryUrl(v.photos[0], 160) : venueTileUri(v.short_name || v.name, v.type, false);
    return `<button type="button" class="peek-card${st.open ? '' : ' closed'}" data-open-venue="${esc(v.id)}">
      <img src="${esc(img)}" alt="" loading="lazy" decoding="async">
      <span class="peek-body"><span class="peek-name">${esc(v.short_name || v.name)}</span>
      <span class="peek-sub${st.open ? ' open' : ''}">${esc(st.label)}</span></span></button>`;
  }).join('');
  peek.hidden = false;
  app.classList.add('has-peek');
}

/* ---------- geolocation ---------- */
// TEMP diagnostic — remove once the retry flow is confirmed working.
// ?debug=1 writes into a box in the sheet (phones have no devtools);
// otherwise it just goes to console.log.
//
// DEBUG_GEO is `let`, not `const`: the ?debug=1 route has already failed
// once for reasons nobody could pin down, so it's no longer the only way
// in — tapping the app logo 5x within 3s (see initDebugTapTrigger()) flips
// this at runtime too, and persists the choice in sessionStorage so it
// survives every Home/filter re-render for the rest of the tab's life, not
// just the current one. Nothing about the URL, no query string to strip or
// autocomplete wrong.
const DEBUG_STORAGE_KEY = 'muan-debug-panel';
function readDebugStorage() {
  try { return sessionStorage.getItem(DEBUG_STORAGE_KEY) === '1'; }
  catch (e) { return false; } // private-browsing/storage-disabled — fall back silently
}
let DEBUG_GEO = DEBUG_FROM_URL || readDebugStorage();

// single place that turns debug mode on/off after boot — keeps DEBUG_GEO,
// sessionStorage and the console record in sync no matter which of the two
// entry points changed it. Currently only gates geoDebug()'s on-screen box
// below; kept as its own function (rather than inlined at the two call
// sites) because it's cheap and this toggle will be worth having again.
function setDebugMode(on) {
  DEBUG_GEO = on;
  try { sessionStorage.setItem(DEBUG_STORAGE_KEY, on ? '1' : '0'); } catch (e) {}
  console.log('[muan] debug mode', on ? 'enabled' : 'disabled', '— build', BUILD_TIME);
}

// tap the app logo 5x within 3s to toggle debug mode — see DEBUG_GEO above
// for why this exists alongside ?debug=1 rather than replacing it
function initDebugTapTrigger() {
  const target = document.querySelector('.brand-pill');
  if (!target) return;
  let taps = [];
  target.addEventListener('click', () => {
    const now = Date.now();
    taps = taps.filter(t => now - t < 3000);
    taps.push(now);
    if (taps.length < 5) return;
    taps = [];
    setDebugMode(!DEBUG_GEO);
  });
}

function geoDebug(msg) {
  if (!DEBUG_GEO) { console.log(msg); return; }
  let box = document.getElementById('geoDebugBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'geoDebugBox';
    box.style.cssText = 'position:fixed;left:0;right:0;bottom:0;max-height:35vh;overflow:auto;' +
      'background:#000;color:#0f0;font:11px/1.4 monospace;padding:6px 8px;z-index:9999;white-space:pre-wrap;';
    document.body.appendChild(box);
  }
  box.textContent += msg + '\n';
}

/* `'geolocation' in navigator` was the test in two places — here and in
   updateLocatePill() — and it is weaker than it reads: the property can
   exist and still be unusable. What actually matters is whether there is a
   function to call, so both sites ask that, through one predicate, and
   cannot drift apart. */
const hasGeolocation = () => typeof navigator.geolocation?.getCurrentPosition === 'function';

/* the one place that requests location — the "near me" pill and the
   Directions button both call this so their error handling can't drift
   apart.
   state.geoError is one of exactly six values, and EVERY consumer has to
   cover all six or a real failure renders as a resting state:
     null           no error (either no fix asked for yet, or we have one)
     'unsupported'  no geolocation API on this device
     'blocked'      PositionError.code 1 — permission denied
     'unavailable'  code 2 — no position source could answer
     'timeout'      code 3 — the fix took longer than the 4s option below
     'failed'       anything else that threw, including a non-PositionError
   'failed' is the one that used to fall through: LOCATE_LABELS had no entry
   for it, so the pill fell back to its idle "near me" label and a failed
   attempt was indistinguishable from never having tried. */
async function requestLocation() {
  if (!hasGeolocation()) {
    state.geoError = 'unsupported';
    updateLocatePill();
    return null;
  }
  if (navigator.permissions) {
    try {
      const perm = await navigator.permissions.query({ name: 'geolocation' });
      geoDebug(`[geo] permissions.state=${perm.state}`);
    } catch (e) { /* permissions API not queryable for geolocation in this browser */ }
  }
  try {
    // fast coarse fix (cell/wifi, usually well under a second) rather than
    // waiting on a cold GPS lock (up to 10s) — plenty for routing and for
    // the check-in radius (the server's, see state.checkinRadiusM). refineLocation() chases a sharper fix
    // afterwards in the background without making the caller wait for it.
    const ask = (opts) => new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, opts));
    let pos;
    try {
      pos = await ask({ enableHighAccuracy: false, timeout: 4000, maximumAge: 300000 });
    } catch (coarseErr) {
      /* The coarse fix comes from wifi/cell positioning. A device that has
         none answering — wifi off, a fresh phone, the Android emulator,
         whose network provider never reports — times out (3) or says
         unavailable (2) even though GPS would answer. Ask once more with
         GPS before telling the person we can't find them. Denied (1) is
         final: asking again can't change the answer. */
      if (coarseErr?.code !== 2 && coarseErr?.code !== 3) throw coarseErr;
      geoDebug(`[geo] coarse error code=${coarseErr.code}, retrying with GPS`);
      pos = await ask({ enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 });
    }
    state.userPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    state.geoError = null;
    geoDebug('[geo] coarse success');
    updateUserMarker();
    updateLocatePill();
    updateSelectedDistancePill();
    refreshOpenVenueLocationUi();
    refineLocation();
    return state.userPos;
  } catch (err) {
    state.geoError =
      err.code === 1 ? 'blocked' :
      err.code === 2 ? 'unavailable' :
      err.code === 3 ? 'timeout' : 'failed';
    geoDebug(`[geo] error code=${err.code} message=${err.message}`);
    console.warn('geolocation', err.code, err.message);
    updateLocatePill();
    // state.geoError is read by BOTH the check-in button and the distance
    // line, so a failure has to reach the open sheet too — not just the pill
    refreshOpenVenueLocationUi();
    return null;
  }
}

/* "location state changed; if a venue sheet is open, relabel it" — done here,
   inside the one function that requests location, rather than left to each
   caller. warmLocation() (fired by openVenue() itself) went through
   requestLocation() without ever doing this, so on the common path — sheet
   opens, fix lands a moment later — the sheet was only ever corrected by
   refineLocation()'s high-accuracy follow-up, and that one DID call
   updateCheckinButton() while leaving the distance line alone. That is the
   exact pair of facts behind the Go Dunk contradiction. */
function refreshOpenVenueLocationUi() {
  if (state.sheetView?.type !== 'venue') return;
  const v = venueById(state.sheetView.venueId);
  if (v) refreshVenueLocationUi(v);
}

// silent high-accuracy follow-up fired after requestLocation()'s coarse fix
// resolves — never awaited and never surfaced as loading state; if a sharper
// fix arrives it just quietly updates state.userPos and anything reading it
function refineLocation() {
  navigator.geolocation.getCurrentPosition(
    pos => {
      state.userPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      geoDebug('[geo] refined (high-accuracy)');
      updateUserMarker();
      updateLocatePill();
      updateSelectedDistancePill();
      if (state.selectedId) {
        const v = venueById(state.selectedId);
        if (v) refreshVenueLocationUi(v);
      }
    },
    err => geoDebug(`[geo] refine error code=${err.code}`),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
}

// called when a venue sheet opens with no fix yet, so a coarse position is
// usually already sitting in state.userPos by the time the user presses
// Directions. Only proceeds if permission is already granted — never
// triggers the browser's permission prompt; if it's 'prompt', 'denied', or
// unknown (the Permissions API doesn't cover geolocation in every browser),
// this just does nothing and the Directions/near-me buttons prompt properly
// on their own when the user actually asks.
async function warmLocation() {
  if (state.userPos || !('geolocation' in navigator) || !navigator.permissions) return;
  try {
    const perm = await navigator.permissions.query({ name: 'geolocation' });
    if (perm.state === 'granted') requestLocation();
  } catch (e) { /* permissions API not queryable for geolocation in this browser */ }
}

/* ---------- boot ---------- */
// chipBar is one persistent DOM node moved between #topbar (desktop),
// #sheet (mobile screens with no #chipSlot in their content), and a
// #chipSlot placeholder inside #sheetInner's own content (mobile Home —
// see setSheet()) rather than duplicated, so there's a single source of
// truth for which chip is active. Captured once via a module-level const
// rather than repeated getElementById() calls: #sheetInner's content gets
// wiped wholesale on every render (see setSheet()), which would detach
// chipBar from the document if it was nested inside at the time — after
// that, getElementById('chipBar') returns null since the node is no longer
// attached anywhere, but this reference still points at the live node and
// can reattach it regardless of where it currently sits.
const chipBarEl = document.getElementById('chipBar');
// chips are allowed in exactly two places, explicitly — never a fallback:
// mobile Home gets them via its own #chipSlot (set directly in setSheet(),
// not here); desktop always, and mobile's Map screen (but only when no
// detail view is pushed over it — a venue opened from a map marker keeps
// state.screen 'map' underneath), get them in #topbar. Every other view —
// You, venue detail, the owner editor, admin views, the submit form, the
// avatar picker — gets no chips at all, so the "else" here removes the bar
// rather than inserting it somewhere it'd still be visible (the bug: it
// used to fall back into #sheet, which is exactly what showed chips on the
// You screen, which has no #chipSlot of its own).
function placeChips() {
  const topbar = document.getElementById('topbar');
  const detailOpen = !BASE_SHEET_VIEWS.includes(state.sheetView.type);
  const chipsOnTopbar = !isMobile() || (state.screen === 'map' && !detailOpen);
  if (chipsOnTopbar) {
    if (!topbar.contains(chipBarEl)) topbar.appendChild(chipBarEl);
  } else if (chipBarEl.isConnected && !chipBarEl.closest('#sheetInner')) {
    // mobile Home nests chipBarEl inside #sheetInner's own content via
    // chipSlot.replaceWith() (see renderHomeSheet()) rather than through this
    // function — that placement is correct and must survive placeChips()
    // being re-run for an unrelated reason. Without this guard, any resize
    // event (window.addEventListener('resize', placeChips) below) ran this
    // branch, saw chipBarEl.isConnected (true, it's sitting in #sheetInner)
    // and chipsOnTopbar false (mobile, not map), and removed it anyway —
    // confirmed live: a resize fired seconds after boot, on Home, with no
    // window ever hitting the desktop breakpoint, and it yanked the bar out
    // for good (no source re-adds it outside a full renderHomeSheet() call).
    // Real phones fire resize for a lot more than a width change — address
    // bar collapse, keyboard open/close, orientation — so this wasn't rare.
    chipBarEl.remove();
  }
}

/* ---------- first-paint data: bundle now, live list a moment later ---------- */

// data/venues.json is a mirror of D1 refreshed by hand (scripts/export-venues.js),
// so it is right almost all of the time and wrong in exactly one way: an
// edit made to a venue since the last export. Rather than guess, compare
// the two properly once the live list lands.
//
// HOW "DIFFERS" IS DETECTED: a canonical fingerprint of the whole list —
// every object's keys sorted recursively, then JSON.stringify'd — compared
// as a single string. That is sensitive to every field of every venue: an
// edited closing hour, a corrected phone number, a flipped `verified`, a
// new photo id, a venue added, removed, or moved in the list. A length
// check (or an id-set check) would catch only additions and deletions and
// would sail straight past the far more common case, which is one field
// edited on a venue that was already there. Sorting the keys is what makes
// it safe to run on every load: the row -> object reassembly in
// functions/api/venues.js and rowToVenue() in scripts/export-venues.js
// build the same object deliberately, but property order is not part of
// what either promises, and an order-only difference is not a data
// difference — without the sort every load would "differ" and re-render for
// nothing. Cost is ~40 KB stringified twice, well under a millisecond, and
// it runs after the first paint either way.
function canonicalise(value) {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = canonicalise(value[k]);
    return out;
  }
  return value;
}
const venuesFingerprint = list => JSON.stringify(canonicalise(list));

// /api/venues excludes rejected submissions (see its SELECT); the mirror is
// a straight dump of the table with no such filter, so the same rule has to
// be applied here — otherwise the bundle would briefly show a venue the API
// never returns, and would register as a "differs" on every single load.
/* What the app lists. Rejected venues never; PENDING owner submissions only
   to the person who submitted them. A pending venue is unreviewed text from
   any Google account (name, tagline, description), and it used to be served
   to every visitor the moment it was submitted — so anyone could put
   anything on Home without Kar seeing it first. /api/venues no longer
   returns pending rows; the submitter's own come from /api/my-venues
   (loadOwnPending()) and are appended here, so the owner still sees their
   submission went through, as CLAUDE.md asks. */
/* no confirmed map pin (Dec 19 2026): an owner's submission under review
   ('pending', which only that owner sees) or a venue Kar has checked and
   'listed' but not placed yet (migrations/026). Both get CLAUDE.md's
   pending rule: no marker, Directions, check-in, distance or reviews, kept
   out of the editorial sections, still in type lists, Newly opened and
   search. A listed venue's page offers its Google Maps link instead. */
function noPin(v) { return v.pin_status === 'pending' || v.pin_status === 'listed'; }

const publicVenues = list => {
  // status 'closed' (Dec 18 2026): permanently closed, kept in D1 for the
  // record but never shown — on the map, in lists or by a ?v= link
  const out = (list || []).filter(v => v.pin_status !== 'rejected' && v.pin_status !== 'pending' && v.status !== 'closed');
  const have = new Set(out.map(v => v.id));
  return out.concat(state.ownPending.filter(v => !have.has(v.id)));
};

// the signed-in owner's pending submissions, merged into the list
function setOwnPending(list) {
  state.ownPending = (list || []).filter(v => v.pin_status === 'pending');
  state.venues = publicVenues(state.venues);
  syncTypeChips();
  renderMarkers();
  if (state.sheetView.type === 'home') renderHomeSheet();
}
async function loadOwnPending() {
  const r = await fetchMyVenues();
  if (r.ok && r.venues.some(v => v.pin_status === 'pending')) setOwnPending(r.venues);
}
// called by js/owner.js right after a successful submission
function addOwnPending(v) {
  if (!v || v.pin_status !== 'pending') return;
  setOwnPending(state.ownPending.filter(x => x.id !== v.id).concat([v]));
}

// swaps the bundle out for the live list, but only when it actually says
// something different. In the common case (mirror in sync with D1) this
// costs one string comparison and nothing on screen moves.
function refreshVenuesFromLive(live) {
  if (!live || !Array.isArray(live.venues)) {
    console.warn('[muan] live venues unavailable — staying on the bundled mirror');
    return;
  }
  /* an EMPTY list is a failure, never an answer. It used to be adopted like
     any other difference from the bundle, which replaced 30 venues with
     none and no message — a broken response indistinguishable from a real
     one, the shape of the August outage. functions/api/venues.js now turns
     zero rows into its stale fallback, but the client refuses it as well so
     no server version can do this. We ARE showing saved data at that point,
     so the stale banner is the true thing to say. */
  if (!live.venues.length) {
    console.error('[muan] /api/venues returned zero venues — treating as a failure, keeping the bundled mirror');
    showStaleWarning();
    return;
  }
  // the server's check-in radius (functions/api/_checkin-config.js) — kept
  // before the no-change early return below, since the radius arrives with
  // every live response whether or not the venues differ from the bundle
  if (Number.isFinite(live.checkin_radius_m) && live.checkin_radius_m !== state.checkinRadiusM) {
    state.checkinRadiusM = live.checkin_radius_m;
    // one entry point, even though a radius change alone cannot alter the
    // distance line — see refreshVenueLocationUi()
    refreshOpenVenueLocationUi();
  }
  // D1 threw and the Function served its own copy of the same mirror we are
  // already showing (see functions/api/venues.js) — no re-render to do, but
  // the data really may be out of date, so say so
  if (live.stale) showStaleWarning();
  const fresh = publicVenues(live.venues);
  if (venuesFingerprint(fresh) === venuesFingerprint(state.venues)) return;
  console.info('[muan] live venue data differs from the bundle — re-rendering');
  state.venues = fresh;
  syncTypeChips();
  renderMarkers();
  // only Home is safe to redraw from under the user: a venue detail, the
  // You screen or a half-filled owner form would lose its scroll position
  // (or its unsaved input) over a change the person may not even be looking
  // at. Every other view reads state.venues on its next render anyway.
  if (state.sheetView.type === 'home') renderHomeSheet();
}

// maplibre-gl.js is a ~830 KB classic <script>. Loaded synchronously ahead
// of this file — as it was until this pass — it gated every line of it:
// boot() could not start, so nothing could render, until the whole map
// library had downloaded and executed, on a screen where the list is the
// content and the map sits behind it. index.html loads it `async` now and
// this is the single point that waits for it. Resolves false rather than
// hanging if the tag is missing, the CDN is blocked, or it is still not
// there after 12s, so a dead unpkg costs the map and not the app.
function maplibreReady() {
  if (window.maplibregl) return Promise.resolve(true);
  const tag = document.getElementById('maplibre-js');
  if (!tag) return Promise.resolve(false);
  return Promise.race([
    new Promise(resolve => {
      tag.addEventListener('load', () => resolve(!!window.maplibregl), { once: true });
      tag.addEventListener('error', () => resolve(false), { once: true });
    }),
    new Promise(resolve => setTimeout(() => resolve(!!window.maplibregl), 12000)),
  ]);
}

// First-load instrumentation for "navigation -> venues on screen".
// performance.now() is already measured from navigation start in a
// top-level document, so a mark's own startTime is the number wanted and no
// arithmetic against window.__bootStart is needed. The requestAnimationFrame
// in the caller is what makes it honest: renderHomeSheet() only writes
// innerHTML, and the frame those cards are actually painted in is the next
// one. The two marks are separate on purpose — the cards exist at the
// first, but #splash is still opaque over them until the second.
function mark(name) {
  requestAnimationFrame(() => {
    performance.mark(name);
    const t = performance.getEntriesByName(name).pop()?.startTime ?? performance.now();
    console.info(`[muan] ${name} at ${Math.round(t)}ms from navigation`);
  });
}

async function boot() {
  try {
    // captured before anything else touches the URL — renderHomeSheet()
    // (called below, well before the deep-link check further down) always
    // clears the query string back to location.pathname when it renders
    // Home, which is correct for its other callers (closing a venue,
    // tapping a nav tab) but wipes a ?v=<id> deep link before boot ever
    // gets to read it. Reading location.search any later than this line
    // returns empty, which is exactly what broke every share link.
    const deepLinkId = new URLSearchParams(location.search).get('v');
    /* ?wheel=<id,id,…>&seed=<n> — a shared wheel (see shareWheel()). Read
       here for exactly the same reason as ?v= above: renderHomeSheet()
       clears the query string back to location.pathname, and it runs well
       before this function gets to the deep-link block below.
       A malformed seed is not a reason to refuse the link — the ids are the
       interesting part — so it falls back to 0, which is a perfectly good
       seed and still deterministic for everyone who opens that same link. */
    const wheelParam = new URLSearchParams(location.search).get('wheel');
    const wheelSeed = Number(new URLSearchParams(location.search).get('seed'));
    const deepLinkWheel = wheelParam
      ? { ids: wheelParam.split(',').map(s => s.trim()).filter(Boolean),
          seed: Number.isFinite(wheelSeed) ? wheelSeed : 0 }
      : null;

    placeChips();
    window.addEventListener('resize', placeChips);
    initDebugTapTrigger();  // 5 taps on the logo within 3s — see DEBUG_GEO above
    // FIRST PAINT COMES OFF THE BUNDLE, NOT THE DATABASE. Everything
    // awaited here is a static file on the Pages edge, already requested
    // from index.html's <head> (window.__boot) before this script had even
    // finished downloading — so by the time this line runs they are
    // typically resolved and the list renders in the same tick. /api/venues
    // is a Worker invocation and a D1 query behind that; it is started at
    // the same moment but deliberately not awaited, and reconciled against
    // the bundle by refreshVenuesFromLive() further down.
    const pre = window.__boot || {};
    const livePromise = (pre.live || apiFetch('/api/venues').then(r => r.json()))
      .catch(e => { console.warn('[muan] live venues fetch failed', e); return null; });

    /* These three used to be one Promise.all whose rejection fell through to
       boot()'s catch, which logs and dismisses the splash. The result of ANY
       of the three failing was therefore the same thing: the splash lifts on
       an app with no venues, no events, no message and no retry — a blank
       screen whose only record was a console.error nobody on a phone can
       read. Measured, with the live /api/venues perfectly healthy: a 500 on
       data/venues.json alone rendered 0 cards and an empty sheet.
       They are settled separately now because they do not fail the same way:
         - venues are the content. The bundle and /api/venues are two
           independent copies of the SAME list, and boot needs either one, so
           a failed bundle falls through to the live promise that is already
           in flight instead of taking the app down with it. If BOTH are gone
           there is nothing to show and that is said out loud.
         - events and picks are not content. A failure there must not cost
           anyone the venue list — but it must not quietly read as "nothing
           on tonight" either (see state.eventsFailed below). */
    const picksPromise = (pre.picks || fetch('data/picks.json')
      .then(r => (r.ok ? r.json() : null)))
      .catch(e => { console.warn('[muan] picks unavailable', e); return null; });

    let bundle = null;
    try {
      bundle = await (pre.venues || fetch('data/venues.json').then(r => r.json()));
    } catch (e) {
      console.warn('[muan] bundled venues unavailable — falling back to /api/venues', e);
    }
    if (!bundle || !Array.isArray(bundle.venues)) {
      // livePromise already resolves to null on failure, so this cannot throw
      const live = await livePromise;
      // non-empty, not just an array — see refreshVenuesFromLive()
      if (live && Array.isArray(live.venues) && live.venues.length) {
        bundle = live;
        // the live list IS the mirror when D1 threw (see functions/api/
        // venues.js) — same reason refreshVenuesFromLive() says so
        if (live.stale) showStaleWarning();
      }
    }

    let eData = null;
    try {
      eData = await (pre.events || fetch('data/events.json').then(r => r.json()));
    } catch (e) {
      console.warn('[muan] events unavailable', e);
    }
    const picks = await picksPromise;

    state.venues = bundle ? publicVenues(bundle.venues) : [];
    syncTypeChips();
    // eventExpired(), not isPast(ev.date): a weekly fixture's own `date`
    // is the night its source verified and goes past almost immediately,
    // while the event itself has not ended. See eventDate() at the bottom.
    state.events = eData ? eData.events.filter(ev => !eventExpired(ev)) : [];
    /* The flag, not just the empty array. "No events loaded" and "no events
       on this week" are different facts and the Tonight section's empty
       state says a specific thing about the second one ("Nothing verified
       yet — new list every Thursday"), which would be a lie about the
       first. This is the pattern fetchMyVenues() already guards against and
       that the migration-010 outage hid behind. */
    state.eventsFailed = !eData;
    state.picks = picks;

    initTheme();
    initNativeBackButton();
    document.querySelector('.brand-mark').innerHTML = logoMark(17, 'var(--ink2)');
    document.getElementById('locateIcon').innerHTML = icoLocate(15);
    document.getElementById('navHomeIcon').innerHTML = icoHomeNav(21);
    document.getElementById('navMapIcon').innerHTML = icoMapNav(21);
    document.getElementById('navYouIcon').innerHTML = icoPersonNav(21);
    bindTheme();
    refreshAvatarBtn();
    document.getElementById('avatarBtn').addEventListener('click', openFlameSheet);
    // kept as a promise (not fire-and-forget) since shouldShowMoodIntro()
    // further down needs its result too — the avatar use below still
    // doesn't block or delay anything else in boot(); a signed-out visitor
    // just gets signed_out:true back and the button stays on the chibi/
    // emoji fallback it already shows.
    const mePromise = apiFetch(meUrl()).then(r => r.json()).catch(() => ({ ok: false }));
    stashFriendCode();
    mePromise.then(me => {
      const signedIn = !!(me?.ok && !me.signed_out);
      setTimeout(() => usePendingFriendCode(signedIn), 1500);
      if (signedIn) setTimeout(fillFriendsOut, 0);
      if (me?.ok && !me.signed_out) {
        applyAvatarUrl(me.avatar_url || null);
        // where this person has been, for the Top lists' "been" marks
        state.myCounts = me.venue_counts || {};
        state.myReactions = me.reactions || {};
        state.myLast = me.venue_last || {};
        state.me = me;
        if (state.screen === 'home' && state.sheetView?.type === 'home') {
          const sh = document.getElementById('sheet');
          const y = sh ? sh.scrollTop : 0;
          renderHomeSheet();
          if (sh) sh.scrollTop = y;
        }
        loadOwnPending().catch(() => {});
        refreshSupportBadge();
      }
    });
    // "Open · lively" on cards: what people who checked in said lately.
    // Fetched once now and every 5 minutes while the app is on screen; the
    // home list is redrawn only when something actually changed.
    const refreshVibes = () => loadVibesNow().then(changed => {
      if (!changed || state.screen !== 'home' || state.sheetView?.type !== 'home') return;
      const sh = document.getElementById('sheet');
      const y = sh ? sh.scrollTop : 0;
      renderHomeSheet();
      if (sh) sh.scrollTop = y;
    });
    refreshVibes();
    setInterval(() => { if (document.visibilityState === 'visible') refreshVibes(); }, 5 * 60 * 1000);
    // renderHomeSheet() before the map, not after: the list is the content
    // of the first screen and needs neither tiles nor maplibre-gl.js, which
    // is still downloading at this point (see maplibreReady(), called below
    // once every binding is in place).
    if (!bundle) {
      /* Both venue sources are gone — the bundled mirror AND /api/venues.
         There is no list to draw, so the one thing that must not happen is
         the splash lifting on a blank screen (which is exactly what did
         happen before this block existed). Deliberately placed AFTER the
         theme, the nav and the header are wired: the app frame still works,
         the theme toggle still works, and only the content is missing —
         which is the truth. Nothing below this line has anything to render
         from, so it returns; boot()'s finally still drops the splash. */
      showDataFailure();
      return;
    }

    renderHomeSheet();
    mark('muan:venues-rendered');

    // fire-and-forget, not in the Promise.all above with venues/events/picks
    // — weather is decoration (see weatherWidgetHtml()), not content the
    // Home screen needs to be usable, so it must never be able to delay the
    // first paint the way a slow/stalled venues or events response would be
    // right to. Same "never surface a failure" contract as picks: a
    // rejected promise and a well-formed {ok:false} body both collapse to
    // null, and weatherWidgetHtml() already treats null as "render
    // nothing". Deliberately does NOT call renderHomeSheet() to show it —
    // that would replace #sheetInner's whole innerHTML and restart the
    // entrance animation on every card on screen just to reveal one bar.
    // Instead it inserts the widget's own markup directly into .s-subrow,
    // the flex row it now shares with the Home subhead (see renderHomeSheet()
    // and .s-subrow in style.css) — appended, so it lands on that row's right
    // edge exactly where the synchronous render would have put it. The row is
    // always present on Home whether or not weather resolved, and unlike
    // #chipBar it is never re-homed by placeChips(), so it needs no fallback
    // anchor chain. Was inserted before #chipSentinel, above the chip row,
    // back when the widget was a 40px bar of its own; arriving late then
    // pushed everything below it down by that height, and now moves nothing
    // at all — the row is already at its final height. Shown on every Home
    // tab now (Bars/Cafes included — the widget moving into flow means it no
    // longer collides with .surprise-btn there), so no filter check is
    // needed any more. Guarded the same as requestLocation() below (still on Home),
    // and against a #sheetInner that's already been re-rendered since this
    // fetch started (a filter switch, or requestLocation() below landing
    // first), which would insert the bar into a *different* screen's content.
    apiFetch('/api/weather')
      .then(r => r.ok ? r.json() : Promise.reject(new Error('weather fetch failed: ' + r.status)))
      .then(d => (d?.ok ? d : null))
      .catch(e => { console.warn('[muan] weather unavailable', e); return null; })
      .then(w => {
        state.weather = w;
        if (!w || state.sheetView.type !== 'home') return;
        refreshFeatureBanner();
        const inner = document.getElementById('sheetInner');
        const subRow = inner && inner.querySelector('.s-subrow');
        if (subRow && !inner.querySelector('.weather-bar')) {
          subRow.insertAdjacentHTML('beforeend', weatherWidgetHtml());
        }
      });

    // item 4: sorting now depends on state.userPos by default, so ask once,
    // quietly, on first load instead of waiting for a button tap (this IS
    // the browser's native permission prompt if the user hasn't decided
    // yet — "quiet"/"not aggressive" means no custom nag dialog of our own
    // first, no retry loop, not that the OS prompt itself is skipped).
    // Never blocks the initial render — requestLocation() can take up to
    // its own 4s timeout, so the curated/no-location view paints first and
    // this only re-renders Home if a position actually comes back and the
    // user is still looking at it. geoAutoAttempted guarantees exactly one
    // attempt per session: denied/unavailable/timeout all fall back to the
    // curated order with nothing said about it, and nothing here asks again.
    // ...except on a first run that is about to show the welcome flow: its
    // location page explains why before asking, and a cold browser prompt
    // firing underneath the splash would get the "Block" tap that page is
    // there to avoid. If the flow ends up not showing after all (a
    // signed-in account that has already seen it on another device), the
    // intro decision below falls back to this same auto-ask.
    const autoLocate = () => {
      if (state.geoAutoAttempted) return;
      state.geoAutoAttempted = true;
      requestLocation().then(pos => {
        if (pos && state.sheetView.type === 'home') renderHomeSheet();
      });
    };
    const firstRun = moodIntroPossible() && !deepLinkId && !deepLinkWheel;
    if (!firstRun) autoLocate();

    bindChips();
    bindLocate();
    bindRouteBar();
    bindMapWarning();
    bindStaleWarning();
    // the live list arrives whenever it arrives — the app has been usable
    // off the bundle since renderHomeSheet() above
    livePromise.then(refreshVenuesFromLive);
    initSheetDrag();

    // mobile bottom nav — tapping a tab while a venue is open closes it via
    // the same leaveVenue() path as its own back arrow; otherwise Home/You
    // re-render their content (which also marks themselves active — see
    // setMobileScreen()) while Map, which has no content of its own to
    // render, just switches the screen and resizes the map (see MAPLIBRE
    // HAZARD note above initMap())
    document.querySelectorAll('#bottomNav .nav-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.nav;
        // defensive: the nav is hidden while an owner form is open (the forms
        // are sheet-detail screens), but if that ever changes, Home and You
        // replace the sheet and must ask first. Map re-renders nothing.
        if (target !== 'map' && typeof edBlocksLeave === 'function' && edBlocksLeave(() => btn.click())) return;
        if (state.sheetView.type === 'venue') { leaveVenue(target); return; }
        if (target === 'map') {
          const arrivingFresh = state.screen !== 'map';
          setMobileScreen('map');
          if (state.map) {
            requestAnimationFrame(() => {
              state.map.resize();
              if (arrivingFresh) maybeRecenterMap();
            });
          }
        } else if (target === 'you') {
          stopTracking(); if (state.map) clearRoute();
          openFlameSheet();
        } else {
          stopTracking(); if (state.map) clearRoute();
          // Home tapped while already on Home: back to the start, like every
          // other app's home tab — out of a Bars/Cafés/Events list, search
          // cleared, scrolled to the top. From another tab it just returns.
          if (state.screen === 'home' && (state.filter !== 'all' || state.homeQuery)) {
            state.filter = 'all'; state.homeQuery = '';
          }
          const wasHome = state.screen === 'home';
          renderHomeSheet();
          if (wasHome) document.getElementById('sheet')?.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    });

    // mobile hardware/browser back button: closes an open venue (popping
    // the history entry openVenue() pushed for it) instead of leaving the
    // app. Tab switches (Home/Map/You) never push a history entry, so
    // pressing back from a tab is unchanged from before this pass — it
    // still exits, since there was never anything to pop.
    window.addEventListener('popstate', () => {
      if (lightboxOnPopstate()) return; // back closes an open photo first, nothing else
      if (eventSheetOnPopstate()) return; // then an open event
      if (isMobile() && state.sheetView.type === 'venue' && state.venuePushed) {
        leaveVenue(state.screenBeforeVenue || 'home', true);
      }
    });

    const st = document.getElementById('sheetToggle');
    st.addEventListener('click', () => {
      toggleSheet();
      st.textContent = document.getElementById('sheet').classList.contains('collapsed') ? '›' : '‹';
    });
    // restore last state on load, but only for the home sheet
    if (localStorage.getItem('psd-sheet-collapsed') === '1') { toggleSheet(true); st.textContent = '›'; }

    document.addEventListener('click', (e) => {
      if (window.innerWidth >= 768) return;          // desktop uses the tab
      const sheet = document.getElementById('sheet');
      if (!sheet) return;
      // tapping the handle always toggles
      if (e.target.closest('#sheetHandle')) { toggleSheet(); return; }
      // when collapsed, tapping anywhere on the sheet expands it
      if (sheet.classList.contains('collapsed') && e.target.closest('#sheet')) {
        toggleSheet(false);
      }
    });

    // Nothing below this line is something the splash is covering for. For
    // a return visitor there is no intro to mount, so Home — rendered and
    // fully bound by now — is what is behind the splash, and it comes off
    // here rather than at the end of boot(). That matters more than it
    // sounds: everything after this point waits on the 830 KB map library
    // and then on basemap tiles, so leaving the splash to the finally block
    // meant a list that had finished rendering at half a second stayed
    // invisible for several more. moodIntroPossible() is checked once and
    // reused below so the two decisions can't disagree.
    // a first visit that arrives on a shared link (?v= or ?wheel=) gets the
    // thing it was sent, not a welcome tour in front of it; the tour waits
    // for their next plain visit (nothing is marked seen here)
    const introPending = firstRun;
    if (!introPending) dismissSplash();

    // the one point in the app that has to wait for maplibre-gl.js —
    // placed after renderHomeSheet() and after every binding above, so the
    // list is on screen and interactive while the library is still coming
    // down. Everything else that touches `maplibregl` is either reached
    // from initMap() or guarded on state.map.
    if (await maplibreReady()) {
      /* initMap() can throw for a reason maplibreReady() cannot see: the
         library is there but the device will not give it a WebGL context.
         That is not hypothetical on the older Android phones this app is
         for. Caught here rather than in boot()'s outer catch, because the
         outer catch would abandon everything below this line — the deep
         link, the location request, the intro — over a map that the Home
         screen does not need. */
      try {
        initMap();
      } catch (err) {
        console.warn('[muan] map failed to initialise — continuing without it', err);
        state.map = null;
        showMapWarning();
        showMapUnavailable();
      }
    } else {
      console.warn('[muan] maplibre-gl.js unavailable — continuing without the map');
      showMapWarning();
      showMapUnavailable();
    }

    const vid = deepLinkId;
    if (vid && venueById(vid)) {
      openVenue(vid);
      const dv = venueById(vid);
      // a deep link can point at a pending venue (e.g. an owner sharing
      // their own submission) — no lat/lng to fly to yet
      if (state.map && dv.lat != null && dv.lng != null) {
        state.map.flyTo({ center: [dv.lng, dv.lat], zoom: 15.5, offset: [sheetCover() / 2, 0] });
      }
    } else if (deepLinkWheel && deepLinkWheel.ids.length) {
      /* a shared wheel. Deliberately in the `else` — ?v= wins if a URL
         somehow carries both, because a venue link is a more specific ask
         than a wheel and the wheel would cover the sheet it just opened.
         openWheel() resolves the ids against state.venues, which by this
         point is the bundled mirror reconciled against /api/venues, so an
         id that is simply unknown to this deploy is dropped rather than
         drawn as a blank slice. */
      openWheel(deepLinkWheel);
    }

    // never let a stuck basemap (CDN outage, blocked domain, ad-blocker,
    // flaky connection) hold the splash — or the rest of the app — hostage.
    // The sheet/list/gallery don't need tiles at all, so race the real load
    // against a timeout rather than awaiting it unconditionally
    // Kept as a promise now instead of an inline await. This wait was the
    // reason a list that had finished rendering at ~0.5s still sat behind
    // an opaque splash until the basemap tiles arrived — the bundle-first
    // work above would have bought nothing user-visible while it stood.
    const mapSettled = !state.map ? Promise.resolve() : Promise.race([
      new Promise(resolve => state.map.once('load', () => resolve(false))),
      new Promise(resolve => setTimeout(() => {
        console.warn('[muan] map load timed out after 8s — continuing without it');
        resolve(true);
      }, 8000)),
    ]).then(timedOut => { if (timedOut) showMapWarning(); });

    // one-time first-open intro flow — mounted here, right before the
    // finally block's dismissSplash(), so it's the first thing revealed as
    // the splash fades rather than Home. preloadWelcomeSlides() is awaited
    // too (capped at 4s) so the carousel never opens mid-load — the
    // splash's own loader stays up and covers for it (#splash is z-index
    // 999, above .mood-intro's 900) rather than flashing Home before the
    // intro pops in late.
    //
    // moodIntroPossible() is the half of shouldShowMoodIntro() that can be
    // answered with no network round trip at all. When it says no — every
    // return visit, which is nearly every visit — there is nothing left
    // that needs the splash, so both the map wait and the /api/me read are
    // skipped and the finally block drops the splash as soon as Home has
    // painted. Only a genuine first-time visitor still pays for them, and
    // for them the wait is buying something they will actually see.
    if (introPending) {
      /* capped, not `await mapSettled` outright. mapSettled's own timeout is
         8s, which is the right patience for deciding the basemap is gone —
         but it was also how long the SPLASH sat there, on a first visit,
         over a Home screen that had finished rendering in under a second.
         Measured with the basemap unreachable: content at ~0.4s, splash up
         until 8.0s, then up to 4s more for preloadWelcomeSlides(). Twelve
         seconds of loading spinner over a working app, and a first-time
         visitor on a bad connection in Vientiane is exactly who gets it.
         The intro is a full-screen overlay; the map is not on the screen it
         covers and not on the screen behind it (Home is the list). So this
         waits only long enough that a normal load still reveals the
         carousel over a settled app, and gives up well before the map's own
         patience runs out. mapSettled is untouched and still shows the map
         warning at 8s on its own. */
      await Promise.race([mapSettled, new Promise(r => setTimeout(r, 2500))]);
      const me = await mePromise;
      if (shouldShowMoodIntro(me)) {
        await preloadWelcomeSlides();
        showMoodIntro();
      } else {
        autoLocate();
      }
    }
  } catch (err) {
    console.error('[muan] boot failed', err);
  } finally {
    // must run whether boot succeeded, threw, or the map never loaded —
    // a splash that never leaves is worse than an unpolished one
    dismissSplash();
  }
}

let splashDismissed = false;
function dismissSplash() {
  // boot() drops the splash as soon as Home is up on the fast path, and its
  // finally block drops it again for the paths that don't — whichever gets
  // here first owns the fade; a second call must not restart it
  if (splashDismissed) return;
  splashDismissed = true;
  const splash = document.getElementById('splash');
  if (!splash) return;
  // 600ms avoids a jarring flash on fast loads. On the once-a-day launch
  // where the splash writes the ຫຼິ້ນໃສດີ tag (index.html decides, and
  // skips it under reduced motion), wait for the pin to land, about 3s;
  // a tap on the splash ends the wait straight away.
  const MIN_MS = window.__splashPlay ? (window.__splashMs || 3200) : 600;
  const wait = Math.max(0, MIN_MS - (performance.now() - window.__bootStart));
  let lifted = false;
  const lift = () => {
    if (lifted) return;
    lifted = true;
    splash.classList.add('gone');
    // the venues were rendered at muan:venues-rendered but nobody could see
    // them until this line — #splash is opaque and covers the whole viewport
    mark('muan:splash-lifting');
    setTimeout(() => splash.remove(), 500);
  };
  setTimeout(lift, wait);
  splash.addEventListener('click', lift);
}

/* ---------- theme ---------- */
/* Both themes are CARTO VECTOR styles now. Night used to be the raster
   basemap `{a,b,c}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png`, built
   by hand into a style object below, and that endpoint no longer serves a
   usable tile: CARTO has moved its raster basemaps behind an API key and now
   stamps every unauthenticated tile with "API KEY REQUIRED" and
   "carto.com/basemaps/apikey" diagonally across the image. Verified
   2026-09-15 by fetching the app's exact URL — HTTP 200, a real map, and the
   watermark burnt into the pixels. Byte-identical with and without a
   Referer, on all three subdomains, so there was nothing to configure our
   way out of. Night is the DEFAULT theme after 17:00 and this app is about
   where to go tonight, so that watermark was what most people saw.
   Dark Matter is CARTO's own vector equivalent of dark_all and it reads the
   SAME source Positron already reads — carto.streets/v1 — which is not
   watermarked (checked the decompressed .mvt: no "API KEY", no "apikey", no
   "carto.com"). So this is the provider's supported replacement for the
   thing that broke, not a change of basemap.
   Attribution still holds (CLAUDE.md — keep the attribution control): the
   vector tilejson carries "© CARTO, © OpenStreetMap contributors" itself, so
   the hardcoded attribution string the raster style needed is gone WITH the
   raster style rather than left behind to drift.
   If a CARTO API key is ever added, raster is the thing it would buy back —
   but day has been vector all along and nothing about it needed raster. */
const DARK_STYLE_URL  = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const LIGHT_STYLE_URL = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

/* the stored choice: 'light' | 'dark' | 'auto'. Cream (light) is the
   default for anyone who has never touched the toggle (Kar, Nov 2026);
   'auto' — dark from 5 pm to 6 am — is still one tap away. */
function themePref() {
  try {
    const p = localStorage.getItem('muan-theme');
    return (p === 'light' || p === 'dark' || p === 'auto') ? p : 'light';
  } catch (e) { return 'light'; }
}

function resolvedTheme() {
  const pref = themePref();
  if (pref !== 'auto') return pref;
  const h = new Date().getHours();
  return (h >= 17 || h < 6) ? 'dark' : 'light';
}

function mapStyle(theme) {
  return theme === 'light' ? LIGHT_STYLE_URL : DARK_STYLE_URL;
}

/* sun/moon track the RESOLVED theme (light/dark), not the 3-way auto/light/dark
   preference the label shows — icons inherit colour from the pill via currentColor */
function updateThemeIcon(theme) {
  const icon = document.getElementById('themeIcon');
  if (icon) icon.innerHTML = theme === 'light' ? icoSun(15) : icoMoon(15);
}

function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  document.getElementById('themeLabel').textContent =
    themePref() === 'auto' ? tr('auto') : tr(theme);
  updateThemeIcon(theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#FFFCF5' : '#141215');
  if (state.map && state.theme !== theme) state.map.setStyle(mapStyle(theme));
  state.theme = theme;
  nativeBars(theme);
}

/* boot() calls this instead of applyTheme() for the very first paint — the
   inline pre-paint script in index.html already set data-theme before any
   stylesheet loaded, so re-deriving it here from scratch risks landing on a
   different value and causing the exact flash that script exists to avoid.
   Falls back to resolvedTheme() only if that attribute is missing or isn't
   a real theme (guards the literal 'auto' value the toggle can still write
   to localStorage, which the pre-paint script doesn't resolve further). */
function initTheme() {
  const preset = document.documentElement.dataset.theme;
  const theme = (preset === 'light' || preset === 'dark') ? preset : resolvedTheme();
  document.documentElement.dataset.theme = theme;
  document.getElementById('themeLabel').textContent =
    themePref() === 'auto' ? tr('auto') : tr(theme);
  updateThemeIcon(theme);
  // the pre-paint script runs before the theme-color <meta> exists, so the
  // browser bar colour is set here
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#FFFCF5' : '#141215');
  state.theme = theme;
  nativeBars(theme);
}

const AVATARS = ['#E8B98A|#1C1726','#C98E6B|#131019','#E8B98A|#7C5CE0','#C98E6B|#1FBF9C','#8A5A3B|#FF5A3C','#E8B98A|#FFC24B'];

/* items mark places visited, not consumption — computed from checkins, never stored */
const ITEMS = [
  { id:'coffee', type:'cafe',  need:3,  name:'Coffee cup',   name_lo:'ຈອກກາເຟ', where:'cafés' },
  { id:'beer',   type:'bar',   need:3,  name:'Beer mug',     name_lo:'ຈອກເບຍ', where:'bars' },
  { id:'ticket', type:'venue', need:3,  name:'Ticket stub',  name_lo:'ປີ້', where:'markets and malls' },
  { id:'crown',  type:'any',   need:20, name:'Explorer cap', name_lo:'ໝວກນັກສຳຫຼວດ', where:'places' },
];

/* distinct venues visited per type — the unit items are earned in (a second
   visit to the same cafe never counts twice). `any` is the distinct-venue
   total, and can share this object with the real types because no venue is
   ever of type 'any'. */
function visitedTypeCounts(venueCounts) {
  const visitedIds = Object.keys(venueCounts);
  const counts = { cafe:0, bar:0, venue:0, any: visitedIds.length };
  visitedIds.forEach(id => {
    const v = venueById(id);
    if (v && counts[v.type] !== undefined) counts[v.type]++;
  });
  return counts;
}

/* every item with its progress, locked ones included — the You screen draws
   the empty slots too, since a reward nobody can see isn't a reward: the
   old screen only ever passed earned ids to avatarSVG(), so a new user's
   chibi was bare with nothing on screen saying what would fill it. `have`
   is clamped to `need` so a 40-venue explorer reads "20/20", not "40/20". */
function itemProgress(venueCounts) {
  const counts = visitedTypeCounts(venueCounts);
  return ITEMS.map(it => {
    const have = Math.min(counts[it.type], it.need);
    return { ...it, have, earned: have >= it.need };
  });
}

function earnedItems(venueCounts) {
  return itemProgress(venueCounts).filter(it => it.earned);
}

/* must stay in sync with RIVERSIDE_VENUES in functions/api/_riverside.js */
const RIVERSIDE = [
  'chokdee-cafe', 'sinouk-khemkhong', 'night-street',
  'vte-night-market', 'baron', 'mahasan', 'rustic-white', 'seventh-heaven',
  'kong-view',
];

const total = c => Object.values(c).reduce((a,b) => a+b, 0);

/* mirrors the seeded badges table (migrations/003_badges.sql) — progress
   hints only, the server is the source of truth for whether a badge is earned */
const BADGES = [
  { id:'first-fire', name:'First Fire', icon:'🔥',
    progress: c => ({ have: Math.min(1, total(c)), need: 1, hint: tr('check in anywhere') }) },
  { id:'explorer', name:'Explorer', icon:'🧭',
    progress: c => ({ have: Object.keys(c).length, need: 10, hint: tr('different places') }) },
  { id:'regular', name:'Regular', icon:'🪑',
    progress: c => { const best = Math.max(0, ...Object.values(c));
      return { have: best, need: 5, hint: tr('visits to one place') }; } },
  { id:'riverside', name:'Riverside', icon:'🌊',
    progress: c => ({ have: RIVERSIDE.filter(id => c[id]).length, need: 3,
      hint: tr('riverside places') }) },
  { id:'night-owl', name:'Night Owl', icon:'🌙',
    progress: () => ({ have: 0, need: 1, hint: tr('check in after midnight') }) },
  // migrations/019 — the second argument is /api/me, for the ones that count
  // nights or months rather than places
  { id:'cafe-hunter', name:'Café Hunter',
    progress: c => ({ have: Object.keys(c).filter(id => venueById(id)?.type === 'cafe').length, need: 5 }) },
  { id:'bar-hopper', name:'Bar Hopper', progress: () => ({ have: 0, need: 1 }) },
  { id:'sunset', name:'Sunset', progress: () => ({ have: 0, need: 1 }) },
  { id:'early-bird', name:'Early Bird', progress: () => ({ have: 0, need: 1 }) },
  { id:'ten-nights', name:'Ten Nights Out', progress: (c, me) => ({ have: me?.nights_total || 0, need: 10 }) },
  { id:'streak-3', name:'3-Month Streak', progress: (c, me) => ({ have: me?.streak_now || 0, need: 3 }) },
  { id:'streak-6', name:'6-Month Streak', progress: (c, me) => ({ have: me?.streak_now || 0, need: 6 }) },
  { id:'streak-12', name:'Year of Fire', progress: (c, me) => ({ have: me?.streak_now || 0, need: 12 }) },
];

/* items sit in their own quadrant so they never overlap: ticket upper-left
   chest, beer lower-left, coffee lower-right, cap layered over the hair */
const ITEM_LAYERS = {
  ticket: `<g>
    <rect x="12" y="28.5" width="7" height="7" rx="1" fill="var(--gold)"/>
    <circle cx="12" cy="32" r="1" fill="var(--ink3)"/>
  </g>`,
  beer: `<g>
    <rect x="10" y="36" width="6" height="6" rx="1" fill="#C97A1F"/>
    <rect x="10" y="35" width="6" height="2" rx="1" fill="#FFF6E8"/>
    <path d="M16 37 q2 0 2 1.5 q0 1.5 -2 1.5" fill="none" stroke="#C97A1F" stroke-width="1"/>
  </g>`,
  coffee: `<g>
    <rect x="28" y="35" width="6" height="6" rx="1" fill="var(--bone)"/>
    <rect x="28" y="35" width="6" height="1.4" fill="#131019"/>
    <path d="M34 37 q2 0 2 1.5 q0 1.5 -2 1.5" fill="none" stroke="var(--bone)" stroke-width="1"/>
  </g>`,
  crown: `<g>
    <path d="M12 8 C12 3 16 1 22 1 C28 1 32 3 32 8 L32 9.5 C26 6.5 18 6.5 12 9.5 Z" fill="var(--gold)"/>
  </g>`,
};

/* the same ITEM_LAYERS drawings, cropped to just that item, so the You
   screen's slot chips and the chibi can never show two different pictures
   of one item — each box is the layer's own bbox in the 44x44 avatar
   space, padded a touch so a stroke isn't clipped at the edge */
const ITEM_VIEWBOX = {
  ticket: '11 27.5 9.5 9.5',
  beer:   '9 34 10.5 9',
  coffee: '27 34 10.5 9',
  crown:  '11 0 22 11',
};

/* one item drawn on its own, for the slot chips. Locked slots use the same
   artwork and are dimmed by .fl-item.locked in CSS rather than by a second
   set of greyed drawings — one picture per item, so a slot and the chibi
   can't drift apart. */
function itemIconSVG(id, size) {
  return `<svg viewBox="${ITEM_VIEWBOX[id]}" width="${size}" height="${size}" aria-hidden="true">
    ${ITEM_LAYERS[id]}
  </svg>`;
}

function avatarSVG(i, size, itemIds) {
  itemIds = itemIds || [];
  const [skin, shirt] = AVATARS[i].split('|');
  return `<svg viewBox="0 0 44 44" width="${size}" height="${size}">
    <circle cx="22" cy="22" r="21" fill="var(--ink3)"/>
    <path d="M9 44 C9 32 15 26 22 26 C29 26 35 32 35 44 Z" fill="${shirt}"/>
    <circle cx="22" cy="15" r="11" fill="${skin}"/>
    <path d="M11 15 C11 6 16 3 22 3 C28 3 33 6 33 15 C33 11 28 9 22 9 C16 9 11 11 11 15 Z" fill="#131019"/>
    <ellipse cx="17" cy="19" rx="1.8" ry="2.6" fill="#131019"/>
    <ellipse cx="27" cy="19" rx="1.8" ry="2.6" fill="#131019"/>
    <path d="M20 22.5 Q22 24.4 24 22.5 Q22 23.6 20 22.5 Z" fill="#131019"/>
    ${itemIds.includes('ticket') ? ITEM_LAYERS.ticket : ''}
    ${itemIds.includes('beer') ? ITEM_LAYERS.beer : ''}
    ${itemIds.includes('coffee') ? ITEM_LAYERS.coffee : ''}
    ${itemIds.includes('crown') ? ITEM_LAYERS.crown : ''}
  </svg>`;
}
// the top-right button shows the user's own uploaded photo when they have
// one (state.avatarUrl, kept current by applyAvatarUrl() below), and only
// falls back to the existing chibi/emoji when they don't — the one place
// (besides the You screen header, rendered directly in
// renderFlameSheetBody()) the real photo is allowed to appear; it never
// shows anywhere the chibi itself appears (comments/friends later)
function refreshAvatarBtn() {
  const slot = document.getElementById('avatarSlot');
  if (state.avatarUrl) {
    slot.innerHTML = `<img src="${esc(cloudinaryAvatarUrl(state.avatarUrl, 40))}" alt="">`;
    return;
  }
  const i = localStorage.getItem('muan-avatar');
  slot.innerHTML = i !== null ? avatarSVG(+i, 20) : '😊';
}

// single funnel for every place that learns the current profile-picture
// value (boot's own /api/me check, opening the flame sheet, a fresh
// upload, signing out) so the top-right button never drifts out of sync
function applyAvatarUrl(url) {
  state.avatarUrl = url;
  refreshAvatarBtn();
}

/* ---------- on-demand code chunks ----------
   Same idea as loadGoogleSignIn() below, applied to this app's own code:
   inject a <script> the first time something actually needs it, and cache the
   promise so a second caller waits on the same load instead of starting a
   second one.

   Why this exists: js/app.js was 323KB and was the only thing between the
   page and the first venue — index.html has already fetched data/venues.json
   and the stylesheets before app.js has finished downloading (see the head
   script), so on a phone the whole critical path was this one file's
   download, parse and compile. 59KB of it — 18% — was the avatar picker, the
   two owner forms, the admin pending queue and the photo uploader: code that
   lives entirely on the You screen and that most visitors will never reach.
   None of it is on the boot path, so none of it needs to be in the file that
   gates first paint.

   The chunks are CLASSIC scripts, not modules. Classic scripts share one
   global lexical scope, so the moved code still resolves esc(), setSheet(),
   state, openFlameSheet() and everything else out of app.js by name and not
   a line of it had to change. A module would have needed an export/import
   list threaded through ~1300 lines, which is exactly the kind of full-block
   rewrite that hides silent edits.

   Two rules follow from that and are load-bearing:
     1. Nothing may reference a chunk's symbols until its promise resolves.
        The only references are the call sites in renderFlameSheetBody().
     2. A chunk must never execute twice — its top-level `const`s would
        throw on redeclaration. Hence the cache. It is cleared only on
        `onerror`, which fires when the script never ran at all, so a retry
        after a dropped connection is safe and a retry after a successful
        load is impossible. */
const CHUNKS = Object.create(null);
function loadChunk(name) {
  if (CHUNKS[name]) return CHUNKS[name];
  CHUNKS[name] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `js/${name}.js`;
    s.onload = () => resolve();
    s.onerror = () => { delete CHUNKS[name]; reject(new Error(`${name}.js failed to load`)); };
    document.head.appendChild(s);
  });
  return CHUNKS[name];
}

/* Runs fn once the chunk is there. On a failed load it says so in the place
   the user was looking rather than doing nothing at all — a dead button is
   the worst outcome of a split like this and it is the one that would not
   show up in testing on a fast connection.
   `where` is either a text element to write the message into (the avatar
   uploader's #pfpErr) or the control that was tapped, whose label is
   flashed and put back — the same transient-label pattern toggleRoute()
   already uses. It is NOT optional in practice: the
   three owner call sites passed nothing, so a failed js/owner.js made
   "List your venue", "Manage" and "Pending venues" do literally nothing on
   tap. Exactly the outcome the paragraph above was written to prevent. */
function withChunk(name, fn, where) {
  return loadChunk(name).then(fn).catch(err => {
    console.warn('[muan]', err.message);
    if (!where) return;
    const msg = tr("Couldn't load that — check your connection and try again.");
    if (where.tagName === 'BUTTON' || where.tagName === 'A') {
      flashLabel(where, tr("Couldn't load — tap to retry"));
    } else {
      where.textContent = msg;
    }
  });
}

/* ---------- Linshdee Support badge (Dec 19 2026) ----------
   A dot on the You tab while a reply from us is unread (js/support.js).
   For an admin it also counts unread conversations and venues waiting to
   be checked. Read at boot once signed in, whenever the You screen draws,
   after a conversation is opened, and every 3 minutes while the app is on
   screen. Signed out it costs nothing: no request at all. */
let supportBadgeTimer = 0;
async function refreshSupportBadge() {
  if (!state.me || state.me.signed_out) return setSupportBadge(null);
  try {
    const d = await (await apiFetch('/api/support?count=1')).json();
    if (d?.ok) setSupportBadge(d);
  } catch (e) { /* keep whatever was showing */ }
  if (!supportBadgeTimer) supportBadgeTimer = setInterval(() => { if (!document.hidden) refreshSupportBadge(); }, 180000);
}
function setSupportBadge(d) {
  const mine = d?.unread || 0;
  const adminN = d?.admin ? d.admin.inbox + d.admin.review : 0;
  document.querySelector('#bottomNav [data-nav="you"]')?.classList.toggle('has-dot', mine + adminN > 0);
  const dot = document.querySelector('[data-support-dot]');
  if (dot) dot.hidden = !mine;
  const n = document.querySelector('[data-support-inbox-n]');
  if (n) { n.hidden = !d?.admin?.inbox; n.textContent = d?.admin?.inbox || ''; }
}
// "List your venue" from anywhere (Home's card, the venue page): the form
// when signed in, the You screen to sign in first otherwise
function openListVenue(where) {
  if (state.me && !state.me.signed_out) return withChunk('owner', () => openVenueSubmitForm(), where);
  openFlameSheet();
  showToast(tr('Sign in first, then tap List your venue'));
}

/* swaps an element's content for `msg`, then puts the original back — unless
   something else has changed it in the meantime, in which case the newer
   text wins. Generalised out of the old Surprise me button's
   flashSurpriseMessage(), since removed along with that button.
   Detaches and re-attaches the ORIGINAL child nodes rather than saving and
   restoring textContent or innerHTML. Some of the elements this is used on
   are buttons with element children (.fl-manage-item carries its own
   chevron), and both of the shorter routes would have destroyed them: one
   drops them for good, the other rebuilds them as new nodes and quietly
   loses anything bound to the old ones. */
function flashLabel(el, msg, ms = 2500) {
  if (!el) return;
  const original = [...el.childNodes];
  el.replaceChildren(msg);
  setTimeout(() => {
    if (el.isConnected && el.textContent === msg) el.replaceChildren(...original);
  }, ms);
}

/* A transient line of confirmation that is NOT attached to the control that
   caused it. flashLabel() above is the right tool when the control itself
   can carry the message (the Directions button saying "Route unavailable");
   this is for the cases where it cannot — the share action's copy fallback
   fires from a 32px icon button with no room for a sentence, and from
   inside the wheel overlay where the button scrolls out of view.

   Appended to #app, not document.body, so `--nav-space` resolves: that is
   the single declared number for what the floating bottom nav occupies (see
   style.css), and a toast sitting on top of the nav is the bug that number
   exists to prevent. Desktop has no nav and no --nav-space, so the fallback
   in the calc() is what applies there.

   One at a time, by id: a second call replaces the first rather than
   stacking two pills on top of each other. role="status" (not "alert") so a
   screen reader announces it without interrupting — nothing here is urgent. */
let toastTimer = null;
function showToast(msg, ms = 2800) {
  const host = document.getElementById('app') || document.body;
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    host.appendChild(el);
  }
  el.textContent = msg;
  // reflow between remove and add, or re-showing while one is already up
  // restarts nothing and the new message appears without its entrance
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// Google Identity Services used to be a plain <script async defer> in
// index.html's <head>, so every visitor downloaded and executed it on every
// load for a button that exists in one place: the You screen, signed out.
// Injected on demand instead. openFlameSheet() starts it the moment You is
// opened, so it is usually ready by the time that screen's /api/me round
// trip finishes, and this awaits it — which also replaces the old 400ms
// polling retry with the actual load event.
let gsiPromise = null;
function loadGoogleSignIn() {
  if (window.google?.accounts?.id) return Promise.resolve(true);
  if (gsiPromise) return gsiPromise;
  gsiPromise = new Promise(resolve => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve(!!window.google?.accounts?.id);
    // cleared so a later visit to the You screen retries rather than being
    // stuck on one failed load for the rest of the session
    s.onerror = () => { gsiPromise = null; resolve(false); };
    document.head.appendChild(s);
  });
  return gsiPromise;
}

async function initGoogleSignIn(containerId) {
  if (IS_APP) {
    // Google refuses its web sign-in inside an app's built-in browser
    // ("disallowed_useragent"), so the app needs Google's native sign-in —
    // stage 3 in app/README.md. Until then, say so rather than show a
    // button that can only fail.
    const el = document.getElementById(containerId);
    if (el) el.innerHTML = `<div class="gsi-app-note">${tr('Signing in inside the app is coming soon. Saving places and the wheel work without it.')}</div>`;
    return;
  }
  if (!(await loadGoogleSignIn())) {
    console.warn('[muan] Google sign-in script unavailable');
    return;
  }
  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: async (resp) => {
      /* Both failure paths used to be silent: `if (data.ok)` with no else,
         and `catch (e) {}`. Google had already authenticated the person —
         their own account chooser closed successfully — and then the app
         did nothing at all, on the same screen, with the same Sign in
         button still sitting there. There is no way to read that except
         "the button is broken", and no console to check on a phone.
         The credential exchange is the one request in the app with no
         screen of its own to fail into, so the message goes where the
         person is looking: under the sign-in button. */
      const say = text => {
        const box = document.getElementById('gsi-err');
        if (box) { box.textContent = text; box.hidden = false; }
        else console.warn('[muan] sign-in:', text);
      };
      try {
        const r = await apiFetch('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: resp.credential }),
        });
        const data = await r.json().catch(() => null);
        // the phone app gets its session back as a token (see apiFetch)
        if (data?.ok && IS_APP && data.token) setAppToken(data.token);
        if (data?.ok) openFlameSheet();
        else say(tr("Couldn't sign you in. Please try again."));
      } catch (e) {
        console.warn('[muan] sign-in exchange failed', e);
        say(tr("Couldn't reach the server. Check your connection and try again."));
      }
    },
  });
  const el = document.getElementById(containerId);
  if (el) google.accounts.id.renderButton(el, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with' });
}

/* The logout POST used to be `catch (e) {}` followed unconditionally by
   openFlameSheet(). When it failed, the session cookie survived, the
   re-render read /api/me, got the same signed-in user back, and drew the
   You screen exactly as it was — so pressing Sign out did visibly nothing
   and said nothing. Of all the swallowed failures in this file that is the
   one with real consequences: the whole point of the button is a person
   deciding they do not want to be signed in on this phone any more, and
   they walked away believing they were not.
   A failure now flashes the control they pressed. It cannot be a sheet-level
   message, because the sheet has just been rebuilt by openFlameSheet() —
   hence the await. */
/* Delete account (Nov 2026). Apple requires it in the app, and the privacy
   policy promises it. One clear screen saying exactly what goes and what
   stays, then a plain red button. No typing your name: Apple asks that
   deleting be as easy as signing up was. The server does the deleting
   (functions/api/me/delete.js); here we only ask, show the result and
   forget the token. */
function openDeleteAccount(me) {
  setSheetView({ type: 'delete-account', venueId: null });
  setSheet(`
    <div class="pg-head">
      <button type="button" class="vd-round pg-back" data-back aria-label="${tr('Back')}">${icoBack(17)}</button>
      <div><div class="pg-title">${tr('Delete your account?')}</div><div class="pg-title-en">${me.handle ? '@' + esc(me.handle) : ''}</div></div>
    </div>
    <div class="fl-card del-card">
      <p class="del-lead">${tr("This deletes your account and everything in it, for good. It can't be undone.")}</p>
      <div class="del-h">${tr('What gets deleted')}</div>
      <ul class="del-list">
        <li>${tr('Your {checkins} and {embers} embers', { checkins: plural(me.total_checkins || 0, 'check-in', 'check-ins'), embers: (me.embers_total || 0).toLocaleString('en') })}</li>
        <li>${tr('Your level, badges, challenges and streak')}</li>
        <li>${tr('Your "How was it?" ratings and rankings')}</li>
        <li>${tr('Your username and profile photo')}</li>
      </ul>
      <div class="del-h">${tr('What stays')}</div>
      <ul class="del-list">
        <li>${tr('Places you saved stay on this phone. They were never in your account.')}</li>
        <li>${tr('Venues you listed stay on Linshdee. You just stop being their manager.')}</li>
      </ul>
      <p class="del-err" id="delErr" role="alert"></p>
      <button type="button" class="btn del-btn" data-confirm-delete>${tr('Delete my account')}</button>
      <button type="button" class="btn btn-back" data-back style="width:100%;margin-top:8px;">${tr('Keep my account')}</button>
    </div>`);
  const sh = document.getElementById('sheet');
  if (sh) sh.scrollTop = 0;
  document.querySelectorAll('#sheetInner [data-back]').forEach(b => b.addEventListener('click', openFlameSheet));
  const btn = document.querySelector('#sheetInner [data-confirm-delete]');
  btn?.addEventListener('click', async () => {
    btn.disabled = true; btn.textContent = tr('Deleting…');
    const err = document.getElementById('delErr');
    try {
      const r = await apiFetch('/api/me/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok || !out.ok) throw new Error(out.error || tr("Couldn't delete your account just now. Nothing was deleted. Please try again."));
      setAppToken(null);
      state.me = null; state.myCounts = {}; state.myReactions = {};
      setSupportBadge(null);
      await openFlameSheet();
      showToast(tr('Your account has been deleted.'));
    } catch (e) {
      if (err) err.textContent = e.message;
      btn.disabled = false; btn.textContent = tr('Delete my account');
    }
  });
}

async function signOut() {
  let ok = false;
  try {
    const r = await apiFetch('/api/auth/logout', { method: 'POST' });
    ok = r.ok;
    // state.me too: js/support.js reads it to decide signed in or not
    if (ok) { setAppToken(null); state.me = null; setSupportBadge(null); }
  } catch (e) { console.warn('[muan] sign-out failed', e); }
  await openFlameSheet();
  if (!ok) flashLabel(document.querySelector('[data-sign-out]'), "Couldn't sign out — still signed in", 4000);
}

// Lottie-exported animated flame (assets/flame.svg) — self-contained SMIL,
// no scripts or external refs, loops at 1.083s. Fetched once and cached;
// too large (38 KB) to inline into a template string.
let flameSvgCache = null;
async function flameSvg() {
  if (!flameSvgCache) flameSvgCache = await (await fetch('assets/flame.svg')).text();
  return flameSvgCache;
}

// SMIL animations ignore prefers-reduced-motion (it's a CSS media feature;
// SMIL has no equivalent), so it has to be enforced imperatively per the
// SVGSVGElement animation API — call once right after the markup lands in
// the DOM, since pauseAnimations() only affects animations already running
function pauseFlameIfReducedMotion() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.querySelector('.fl-flame svg')?.pauseAnimations();
  }
}

// assets/{404,Confetti,badge-unlock}.svg — same cached-fetch pattern as
// flame.svg above; none of the four ship a fixed repeatCount (all loop
// indefinitely), so anything meant to play once (see playOnceInto()) has to
// be removed on a timer rather than relying on the animation to finish
let error404SvgCache = null;
async function error404Svg() {
  if (!error404SvgCache) error404SvgCache = await (await fetch('assets/404.svg')).text();
  return error404SvgCache;
}
let confettiSvgCache = null;
async function confettiSvg() {
  if (!confettiSvgCache) confettiSvgCache = await (await fetch('assets/Confetti.svg')).text();
  return confettiSvgCache;
}
let badgeUnlockSvgCache = null;
async function badgeUnlockSvg() {
  if (!badgeUnlockSvgCache) badgeUnlockSvgCache = await (await fetch('assets/badge-unlock.svg')).text();
  return badgeUnlockSvgCache;
}

// injects svgHtml into container, pauses it under prefers-reduced-motion,
// then removes container after ms — for the confetti/badge-unlock
// celebration animations, which must play once rather than loop forever
// behind the card
function playOnceInto(container, svgHtml, ms = 3000) {
  container.innerHTML = svgHtml;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    container.querySelector('svg')?.pauseAnimations();
  }
  setTimeout(() => container.remove(), ms);
}

// injects assets/404.svg into every placeholder left by renderHomeSheet()'s
// empty states. Fetched after setSheet() has already rendered the text (not
// awaited inline), so a slow first-ever fetch never delays the sheet itself
/* Phai (ໄຟ), the mascot — assets/mascot/phai-<pose>.svg, Kar's files.
   Rendered as a plain <img>, not fetched and inlined the way assets/404.svg
   is through injectEmptyIcons(): these are ~1KB each and the browser caches
   them, so there is nothing to gain from the fetch-and-inject dance, and an
   <img> cannot leak the SVG's own class names (.body, .eyes, .face) into the
   page's stylesheet, which inlining would.

   Motion: each pose SVG carries its own `@media (prefers-reduced-motion:
   reduce) { animation: none }` (only phai-idle animates — flicker + blink).
   That media query is evaluated inside the image against the user's real
   setting, so unlike the SMIL in 404.svg this needs no pauseAnimations()
   call from here — which is just as well, since an <img>'s document is not
   reachable from this side.

   width/height are the pose files' own viewBox (200x240) so the box is
   reserved before the SVG arrives and nothing below it jumps. */
const mascotHtml = (pose, cls) =>
  `<img class="${cls}" src="assets/mascot/phai-${pose}.svg" alt="" width="200" height="240" loading="lazy" decoding="async" draggable="false">`;

async function injectEmptyIcons() {
  const targets = [...document.querySelectorAll('[data-empty-svg]')];
  if (!targets.length) return;
  const svgHtml = await error404Svg();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  targets.forEach(el => {
    if (!el.isConnected) return;
    el.innerHTML = svgHtml;
    if (reduced) el.querySelector('svg')?.pauseAnimations();
  });
}

async function openFlameSheet() {
  // the owner forms' back arrow, the You tab and the avatar pill all land
  // here — see edBlocksLeave() in js/owner.js (absent until that chunk loads,
  // and no owner form can be open before it has)
  if (typeof edBlocksLeave === 'function' && edBlocksLeave(openFlameSheet)) return;
  // every route into signing in lands here (the avatar pill, the You tab,
  // a 401 from check-in), so this one line is enough to have the sign-in
  // script downloading in parallel with the /api/me read below instead of
  // starting a round trip later, once initGoogleSignIn() asks for it
  loadGoogleSignIn();
  // and the same for this app's own You-screen code: js/avatar.js is 6KB and
  // is needed by every signed-in render of this screen, so start it here, in
  // parallel with the /api/me read below, rather than when
  // renderFlameSheetBody() reaches for it. See loadChunk() for the split.
  loadChunk('avatar').catch(() => {});
  toggleSheet(false);
  setSheetView({ type: 'flame', venueId: null });
  setMobileScreen('you');
  setSheet(youSkeletonHtml());
  let me = null;
  try { me = await (await apiFetch(meUrl())).json(); } catch(e) { console.warn('[muan] /api/me failed', e); }
  if (!me || !me.ok) {
    /* "try again" with nothing to try it with was a dead end: the only way
       back was to leave the screen and come back, which is not obvious and
       is not what the sentence says. Same shape as the retry on
       fetchMyVenues()' failure further down, and it re-enters openFlameSheet()
       rather than reloading the page — Home behind this screen is fine and
       there is no reason to throw it away. */
    setSheet(`
      <div class="s-sub" style="text-align:center;padding:30px 14px;">
        ${tr("Couldn't load your flame.")}<br>${tr('This is usually the connection.')}
        <button type="button" id="meRetry" class="btn btn-go" style="margin:16px auto 0;max-width:200px;">${tr('Try again')}</button>
      </div>`);
    document.getElementById('meRetry')?.addEventListener('click', openFlameSheet);
    return;
  }
  // this is the freshest read of avatar_url there is (the same request that
  // just fetched everything else on this screen) — keeps the top-right
  // button in sync here too, and correctly clears it back to the chibi on
  // sign-out, since me.signed_out means no avatar_url at all
  applyAvatarUrl(me.signed_out ? null : (me.avatar_url || null));

  if (me.signed_out) {
    const flameHtml = await flameSvg();
    setSheet(`
      <div class="fl-wrap">
        <div class="fl-flame" style="opacity:.4;">
          ${flameHtml}
        </div>
        <div class="fl-stage">${tr('Your flame starts here')}</div>
        <div class="fl-sub">${tr('Sign in to check in, keep streaks and earn embers')}</div>
        <div id="gsi-btn" style="display:flex;justify-content:center;margin:18px 0;"></div>
        <div id="gsi-err" class="hint" style="text-align:center;margin:-6px 0 10px;" hidden></div>
        <p class="fl-legal">${tr('By signing in you agree to the {links}.', { links: legalLinks() })}</p>
        ${savedCardHtml()}
        <div class="fl-links">
          <div class="fl-guest-owner">${tr('Own a café or bar? Sign in above to list it for free.')}</div>
          <button class="fl-avatar-link" data-support-guest>${tr('Message Linshdee')}</button>
        </div>
        <div class="btn-row"><button class="btn btn-back" data-home style="flex:1;">${tr('Done')}</button></div>
      </div>
    `);
    bindSavedCard(document.getElementById('sheetInner'));
    const guestBtn = document.querySelector('[data-support-guest]');
    guestBtn?.addEventListener('click', () => withChunk('support', () => openSupportCompose({}), guestBtn));
    const sheet = document.getElementById('sheet');
    if (sheet) sheet.scrollTop = 0;
    pauseFlameIfReducedMotion();
    initGoogleSignIn('gsi-btn');
    return;
  }

  // fetched alongside the flame svg rather than inside renderFlameSheetBody
  // itself, so the flame sheet's usual single render isn't split into two
  // passes (one without the "Manage your venue" section, one with it).
  // Pending venues are only fetched for an admin — /api/pending 403s
  // everyone else anyway, no reason to make the round trip.
  const [flameHtml, myVenuesResult, pendingVenuesResult] = await Promise.all([
    flameSvg(), fetchMyVenues(), me.is_admin ? fetchPendingVenues() : Promise.resolve({ ok: true, venues: [] }),
  ]);

  if (me.show_intro) { renderFlameIntro(flameHtml, () => renderFlameSheetBody(me, flameHtml, myVenuesResult, pendingVenuesResult)); return; }

  renderFlameSheetBody(me, flameHtml, myVenuesResult, pendingVenuesResult);
}

// venues the signed-in user owns (see migrations/006_owners.sql), for the
// "Manage your venue" entry point on the flame sheet. Returns one of two
// shapes, never a bare array — { ok:true, venues } or { ok:false, venues:[] }
// — so a failed request and a legitimately-empty list stay distinguishable
// to the caller. Collapsing both into "just return []" is exactly what let
// the migration-010 outage go unnoticed: /api/my-venues 500'd for every
// owner, this used to swallow that into [], and the flame sheet rendered
// as if nobody owned anything — no error, no retry, nothing to see it by.
async function fetchMyVenues() {
  try {
    const data = await (await apiFetch('/api/my-venues')).json();
    return data.ok ? { ok: true, venues: data.venues } : { ok: false, venues: [] };
  } catch (e) {
    return { ok: false, venues: [] };
  }
}

// admin-only "Pending venues (N)" entry on the flame sheet — see
// functions/api/pending.js. Same three-state reasoning as fetchMyVenues()
// above: an admin seeing "(0)" needs to be able to tell "nothing pending"
// from "the request failed," or a broken endpoint just looks like a quiet day.
async function fetchPendingVenues() {
  try {
    const data = await (await apiFetch('/api/pending')).json();
    return data.ok ? { ok: true, venues: data.venues } : { ok: false, venues: [] };
  } catch (e) {
    return { ok: false, venues: [] };
  }
}

// first sign-in only (server flag users.intro_seen, surfaced as
// me.show_intro from /api/me — see PROBLEM in the task this was added for:
// a new user otherwise lands straight on an unexplained empty calendar and
// zero flame). One card: the flame animates cold -> burning over ~1.2s
// while three lines fade in staggered 150ms apart (see .fl-intro-line in
// style.css); "Got it" marks it seen server-side — best-effort, since an
// intro that reappears once is milder than one that traps a broken request
// — then hands off into the real (still-empty) flame sheet using the same
// `me` data, no second /api/me round trip.
function renderFlameIntro(flameHtml, onDone) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  setSheet(`
    <div class="fl-wrap">
      <div class="fl-flame intro-flame" data-heat="${reduced ? 'burning' : 'cold'}">
        ${flameHtml}
      </div>
      <div class="fl-intro-title">${tr('Your flame')}</div>
      <div class="fl-intro-lines">
        <div class="fl-intro-line">${tr('Check in where you go out — bars, cafés, anywhere on the map.')}</div>
        <div class="fl-intro-line">${tr('Every check-in feeds it. Embers add up, and your flame grows.')}</div>
        <div class="fl-intro-line">${tr('Go out at least once a month and it stays lit.')}</div>
      </div>
      <div class="btn-row"><button class="btn cel-done" data-intro-done>${tr('Got it')}</button></div>
    </div>
  `);
  const sheet = document.getElementById('sheet');
  if (sheet) sheet.scrollTop = 0;
  pauseFlameIfReducedMotion();
  if (!reduced) {
    const flameEl = document.querySelector('.intro-flame');
    requestAnimationFrame(() => flameEl?.setAttribute('data-heat', 'burning'));
  }
  document.querySelector('[data-intro-done]')?.addEventListener('click', async () => {
    try { await apiFetch('/api/intro-seen', { method: 'POST' }); } catch (e) {}
    onDone();
  });
}

// how many check-ins it takes before the You screen stops inviting and
// starts reporting. Below this, the flame card is an invitation (what a
// check-in does, plus a way to the map) and the stats line is absent
// entirely: a screen that opens with "1 place · 1 check-in" and "your flame
// has cooled" is a scoreboard reading zero, which is the worst thing to
// hand someone who hasn't been given a reason to check in yet.
const FLAME_INVITE_BELOW = 3;

// the invitation that replaces the flame card below FLAME_INVITE_BELOW.
// What it is NOT allowed to do is carry a heat line: "your flame has cooled"
// is a sentence about a habit that lapsed, and nobody with two check-ins has
// a habit to lapse yet.
//
// At one or two check-ins the flame is still here — small, unlit, dimmed —
// because it's what the rest of the screen is about, and there is a real,
// if faint, flame to show.
//
// At ZERO it is Phai idle instead. There is no flame yet, and a dimmed
// unlit one is a picture of the absence rather than of the invitation; the
// mascot is the one who can do the inviting. This swaps the ILLUSTRATION in
// this one card at this one count — assets/flame.svg is untouched and is
// still what every heat state, every other check-in count and the intro
// animation render (see flameCardHtml(), renderFlameIntro()). Reverting is
// this ternary.
function flameInviteHtml(flameHtml, totalCheckins) {
  const first = totalCheckins === 0;
  const left = FLAME_INVITE_BELOW - totalCheckins;
  return `
    <div class="fl-card fl-card-flame fl-card-invite">
      ${first
        ? mascotHtml('idle', 'fl-phai-invite')
        : `<div class="fl-flame fl-flame-invite" data-heat="cold">${flameHtml}</div>`}
      <div class="fl-invite-title">${first ? tr('Light your first flame') : tr('Keep it going')}</div>
      <div class="fl-invite-lines">
        <div class="fl-invite-line">${tr('Check in when you get somewhere — a bar, a café, anywhere on the map.')}</div>
        <div class="fl-invite-line">${first
          ? tr('Your first check-in lights the flame and starts collecting embers.')
          : tr('{n} and it burns on its own.', { n: plural(left, 'more check-in', 'more check-ins') })}</div>
      </div>
      <button class="btn fl-invite-btn" data-go-map>${tr('Open the map')}</button>
    </div>`;
}

// the normal flame card: heat, stage, embers, and one line of rhythm. Only
// reached at FLAME_INVITE_BELOW check-ins or more, so every string in here
// is safe to say about someone who actually goes out.
//
// The rhythm line replaces the old 30-dot month strip. Thirty identical
// dots with one ring on today said nothing a glance could read — no day
// numbers, no week markers, no scale — so it was decoration; the same data
// as a sentence ("3 nights out in September") is the thing the dots were
// standing in for.
/* ---------- Levels ----------
   One number that always moves. Level comes from your embers total, so
   nothing new is stored: it's worked out here from /api/me's embers_total.
   Each level costs 25 more than the last (50, 75, 100, …), so the first
   few come within days and later ones take weeks:
     L2 50 · L3 125 · L5 350 · L10 1,350 · L15 2,975 · L20 5,225 embers.
   At about 2 nights out a week (new places and repeats, plus the monthly
   challenge) that's L5 in a month, L10 in about three, L20 in about a year.
   The "next" line only names rewards that exist today (Phai's stages, at
   phai_thresholds). Level rewards for the new pet come with the pet. */
const LEVEL_CAP = 50;
function levelInfo(embers) {
  let level = 1, floor = 0, cost = 50;
  while (level < LEVEL_CAP && embers >= floor + cost) { floor += cost; level++; cost += 25; }
  return { level, floor, next: level < LEVEL_CAP ? floor + cost : null, into: embers - floor, need: cost };
}
function levelOfEmbers(e) { return levelInfo(e).level; }

function levelCardHtml(me, flameHtml, monthName) {
  const e = me.embers_total || 0, L = levelInfo(e);
  const t = me.phai_thresholds || [0, 100, 400, 1200, 3000];
  const ni = PHAI_STAGES.indexOf(me.phai_stage) + 1;
  const nextStage = ni > 0 && ni < PHAI_STAGES.length ? { st: PHAI_STAGES[ni], at: t[ni] } : null;
  const nights = (me.checkin_days || []).length;
  const streak = me.streak_now ?? me.streak_months ?? 0;
  return `
    <div class="fl-card fl-card-level">
      <div class="lv-top">
        <div class="fl-flame lv-flame" data-heat="${me.heat_level}">${flameHtml}</div>
        <div class="lv-main">
          <div class="lv-label">${tr('Level')} <b>${L.level}</b></div>
          <div class="lv-stage">${esc(STAGE_LABELS[me.phai_stage] || '')}</div>
        </div>
        <div class="lv-embers"><b>${e.toLocaleString('en')}</b><span>${tr('embers')}</span></div>
      </div>
      ${L.next != null
        ? `${goalBarHtml(L.into / L.need)}<div class="lv-next">${tr('{n} embers to Level {level}', { n: `<b>${L.next - e}</b>`, level: L.level + 1 })}</div>`
        : `<div class="lv-next">${tr('The top level. Every night out still counts.')}</div>`}
      ${nextStage ? `<div class="lv-reward">${tr('Next: Phai grows into {stage} at Level {level}', { stage: `<b>${esc(STAGE_LABELS[nextStage.st])}</b>`, level: levelOfEmbers(nextStage.at) })}</div>` : ''}
      <div class="lv-facts">
        <span>${tr('{n} out in {month}', { n: plural(nights, 'night', 'nights'), month: esc(monthName) })}</span>
        ${streak > 0 ? `<span>${tr('{n}-month streak', { n: streak })}</span>` : ''}
      </div>
      <button type="button" class="fl-progress-link" data-open-progress>${tr('See all your progress ›')}</button>
    </div>`;
}

// Progress: the ladder around where you are (two back, five ahead),
// with Phai's stages marked on the level they arrive at
function levelLadderHtml(me) {
  const e = me.embers_total || 0, L = levelInfo(e);
  const t = me.phai_thresholds || [0, 100, 400, 1200, 3000];
  const stageAt = {};
  PHAI_STAGES.forEach((st, i) => { if (i) stageAt[levelOfEmbers(t[i])] = st; });
  const from = Math.max(1, L.level - 2), to = Math.min(LEVEL_CAP, L.level + 5);
  let floor = 0, cost = 50;
  const rows = [];
  for (let n = 1; n <= to; n++) {
    if (n >= from) {
      const st = n < L.level ? 'done' : n === L.level ? 'now' : 'next';
      rows.push(`<div class="lv-row ${st}">
        <span class="lv-n">${n}</span>
        <span class="lv-row-body"><span class="lv-row-at">${floor.toLocaleString('en')} ${tr('embers')}</span>
          ${stageAt[n] ? `<span class="lv-row-reward">${tr('Phai becomes {stage}', { stage: esc(STAGE_LABELS[stageAt[n]]) })}</span>` : ''}
          ${st === 'now' && L.next != null ? goalBarHtml(L.into / L.need) : ''}</span>
        ${st === 'done' ? `<span class="pg-tick" aria-label="${tr('reached')}">✓</span>` : st === 'now' ? `<span class="lv-here">${tr('you')}</span>` : ''}
      </div>`);
    }
    floor += cost; cost += 25;
  }
  return `<div class="lv-ladder">${rows.join('')}</div>
    <div class="fl-goal-tip">${tr("A new place earns {a} embers, going back earns {b}, and this month's challenge adds 50.", { a: `<b>${me.ember_new_venue || 25}</b>`, b: me.ember_repeat || 5 })}</div>`;
}

// the top of You: who you are, small. Same ids as the old identity card
// (#pfpBtn, #pfpLink, #pfpFile, #pfpErr) so js/avatar.js wires it as before.
function profileHeaderHtml(me, avatarIndex, items) {
  const earnedIds = items.filter(it => it.earned).map(it => it.id);
  const chibi = avatarIndex !== null ? avatarSVG(+avatarIndex, 64, earnedIds) : '😊';
  return `
    <div class="pf-head">
      <button type="button" class="fl-avatar pf-avatar" id="pfpBtn" aria-label="${me.avatar_url ? tr('Change your photo') : tr('Add a photo')}">
        ${me.avatar_url ? `<img class="fl-avatar-photo" src="${esc(cloudinaryAvatarUrl(me.avatar_url, 128))}" alt="">` : chibi}
      </button>
      <div class="pf-who">
        <div class="pf-name">${me.handle ? `@${esc(me.handle)}` : tr('You')}</div>
        <div class="pf-sum">${plural(me.venues_explored || 0, 'place', 'places')} · ${plural(me.total_checkins || 0, 'check-in', 'check-ins')}</div>
        <div class="pf-actions">
          <button class="fl-avatar-link" id="pfpLink">${me.avatar_url ? tr('Change photo') : tr('Add a photo')}</button>
          ${me.avatar_url
            ? `<button class="fl-avatar-link" data-remove-pfp>${tr('Remove')}</button>`
            : `<button class="fl-avatar-link" data-open-avatar>${tr('Change avatar')}</button>`}
        </div>
      </div>
      <input type="file" id="pfpFile" accept="image/*" hidden>
    </div>
    <div class="fl-pfp-err" id="pfpErr"></div>`;
}

function flameCardHtml(me, flameHtml, stageLabels, stageLo, heatLines, monthName) {
  const nights = me.checkin_days.length;
  return `
    <div class="fl-card fl-card-flame">
      <div class="fl-flame" data-heat="${me.heat_level}">
        ${flameHtml}
        <div class="fl-streak">${me.streak_now ?? me.streak_months}</div>
      </div>
      <div class="fl-stage">${stageLabels[me.phai_stage]}</div>
      <div class="fl-sub">${esc(heatLines[me.heat_level] || '')}</div>
      ${me.embers_total > 0 ? `<div class="fl-embers"><b>${me.embers_total}</b> ${tr('embers')}</div>` : ''}
      <div class="fl-rhythm">${nights
        ? tr('{n} out in {month}', { n: `<b>${nights}</b> ${LANG === 'lo' ? tr('night') : nights === 1 ? 'night' : 'nights'}`, month: monthName })
        : tr('no nights out yet in {month}', { month: monthName })}</div>
      ${streakLineHtml(me)}
      <button type="button" class="fl-progress-link" data-open-progress>${tr('See all your progress ›')}</button>
    </div>`;
}

// the identity card — ONE avatar, not two. The chibi IS the avatar until a
// photo is set, at which point the photo takes the same slot; the two used
// to be stacked in this card (a "+" placeholder above, the chibi below),
// which read as two unrelated pictures of the same person and left no way
// to tell which one other people would see.
//
// Under it, both "what you've collected" rows: earned badges first, then
// the item slots (locked ones included, with what unlocks them). Badges lead
// because they are the scarce half and the half that was invisible — they
// used to be a third card below a 290px flame card, off the bottom of every
// phone. Measured on a 400x860 viewport: badges now sit ~180px clear of the
// bottom nav, where they were ~70px under it.
function identityCardHtml(me, avatarIndex, items) {
  const earnedIds = items.filter(it => it.earned).map(it => it.id);
  const chibi = avatarIndex !== null ? avatarSVG(+avatarIndex, 96, earnedIds) : '😊';
  return `
    <div class="fl-card fl-card-id">
      <button type="button" class="fl-avatar" id="pfpBtn"
        aria-label="${me.avatar_url ? tr('Change your photo') : tr('Add a photo')}">
        ${me.avatar_url
          ? `<img class="fl-avatar-photo" src="${esc(cloudinaryAvatarUrl(me.avatar_url, 192))}" alt="">`
          : chibi}
      </button>
      ${me.handle ? `<div class="fl-handle">@${esc(me.handle)}</div>` : ''}
      ${me.total_checkins > 0
        ? `<div class="fl-id-summary">${plural(me.venues_explored, 'place', 'places')} · ${plural(me.total_checkins, 'check-in', 'check-ins')}</div>`
        : ''}
      <input type="file" id="pfpFile" accept="image/*" hidden>
      <div class="fl-pfp-err" id="pfpErr"></div>
      <div class="fl-avatar-actions">
        <button class="fl-avatar-link" id="pfpLink">${me.avatar_url ? tr('Change photo') : tr('Add a photo')}</button>
        ${me.avatar_url
          ? `<button class="fl-avatar-link" data-remove-pfp>${tr('Remove photo')}</button>`
          : `<button class="fl-avatar-link" data-open-avatar>${tr('Change avatar')}</button>`}
      </div>

      ${(() => {
        // earned first, then the ones still to earn — dimmed, with the rule
        // under the name, so every badge is a visible goal rather than a
        // surprise (older /api/me without all_badges: earned only)
        const earned = new Set((me.badges || []).map(b => b.id));
        const all = me.all_badges?.length ? me.all_badges : (me.badges || []);
        const list = [...all.filter(b => earned.has(b.id)), ...all.filter(b => !earned.has(b.id))];
        if (!list.length) return '';
        return `
      <div class="fl-collect-h">${tr('Badges · {a} of {b}', { a: earned.size, b: all.length })}</div>
      <div class="fl-badges">
        ${list.map(b => `<div class="fl-badge${earned.has(b.id) ? '' : ' locked'}" title="${esc(tr(b.description || ''))}">
           <span class="fl-badge-ico">${badgeIcon(b, 20)}</span>
           <span class="fl-badge-name">${esc(badgeNameL(b))}</span>
           ${earned.has(b.id) ? '' : `<span class="fl-badge-rule">${esc(tr(b.description || ''))}</span>`}
         </div>`).join('')}
      </div>`;
      })()}

      <div class="fl-collect-h">${tr('Avatar items')}</div>
      <div class="fl-items-row">
        ${items.map(it => `<div class="fl-item ${it.earned ? '' : 'locked'}">
            <span class="fl-item-ico">${itemIconSVG(it.id, 18)}</span>
            <span class="fl-item-name">${esc(pickLang(it.name, it.name_lo))}</span>
            <span class="fl-item-req">${it.earned
              ? 'earned'
              : `${tr('visit {n} {where}', { n: it.need, where: esc(tr(it.where)) })}${it.have ? ` · ${it.have}/${it.need}` : ''}`}</span>
          </div>`).join('')}
      </div>
    </div>`;
}

/* ---------- You screen: the parts that make it yours ----------
   Built from what the research says keeps people coming back to a check-in
   app without spoiling it (Foursquare's mayorships ended up rewarding fake
   check-ins at closed venues; Swarm's coins read as "blingy"; Duolingo's
   streaks work when the bar is low and a miss isn't a failure):
     - the record is the reward: where you've actually been, how often, and
       when — a personal map of the city, not a score against strangers
     - always show the NEXT thing within reach, with how far there is to go
       (people speed up as a goal gets close)
     - say plainly what pays most — a new place earns more than a repeat —
       so the game pushes discovery, which is the whole point of the app
     - no public leaderboard by default: competing with strangers is what
       made Foursquare's data go bad. The monthly board (Dec 19 2026, see
       boardCardHtml) is opt-in and ranks nights out, not check-ins, so
       spamming check-ins at one place doesn't climb it
   Every number on these cards comes from /api/me or the venue list. */

function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return fmtDateL(d, { year: d.getFullYear() !== new Date().getFullYear() });
}

function goalBarHtml(p) {
  const pct = Math.max(4, Math.min(100, Math.round(p * 100)));
  return `<div class="fl-bar" role="presentation"><span style="width:${pct}%"></span></div>`;
}

// "Next up": the nearest two or three things to earn
function nextUpHtml(me, items, stageLabels, stageLo) {
  const goals = [];
  if (me.next_stage && me.next_stage_at != null) {
    const floor = me.stage_floor || 0;
    const left = Math.max(0, me.next_stage_at - me.embers_total);
    const per = me.ember_new_venue || 25;
    const places = Math.max(1, Math.ceil(left / per));
    // "about 72 new places" when there are 45 left to find would be a
    // promise the city can't keep — say what actually gets you there
    const unfound = state.venues.filter(v => !noPin(v) && !(me.venue_counts || {})[v.id]).length;
    const how = places <= unfound
      ? tr('about {n}', { n: plural(places, 'new place', 'new places') })
      : tr('new places and going back both count');
    goals.push({
      ico: mascotHtml('idle', 'fl-goal-phai'),
      title: tr('Phai becomes {stage}', { stage: esc(stageLabels[me.next_stage]) }),
      sub: tr('{n} embers to go — {how}', { n: left, how }),
      p: (me.embers_total - floor) / Math.max(1, me.next_stage_at - floor),
    });
  }
  const nextItem = items.filter(it => !it.earned)
    .sort((a, b) => (a.need - a.have) - (b.need - b.have))[0];
  if (nextItem) {
    const left = nextItem.need - nextItem.have;
    goals.push({
      ico: `<span class="fl-goal-ico">${itemIconSVG(nextItem.id, 20)}</span>`,
      title: esc(nextItem.name),
      sub: tr('{n} more {where} to unlock it for your avatar', { n: left, where: esc(tr(nextItem.where)) }),
      p: nextItem.have / nextItem.need,
    });
  }
  // the one badge whose progress can be counted from what /api/me returns
  const has = new Set((me.badges || []).map(b => b.id));
  if (!has.has('explorer')) {
    const n = me.venues_explored || 0;
    goals.push({
      ico: `<span class="fl-goal-ico">${badgeIcon({ id: 'explorer' }, 20)}</span>`,
      title: tr('Explorer badge'),
      sub: tr('{n} more different places', { n: 10 - Math.min(10, n) }),
      p: n / 10,
    });
  } else if (!has.has('regular')) {
    const best = Math.max(0, ...Object.values(me.venue_counts || {}));
    goals.push({
      ico: `<span class="fl-goal-ico">${badgeIcon({ id: 'regular' }, 20)}</span>`,
      title: tr('Regular badge'),
      sub: tr('{n} to your favourite place', { n: plural(Math.max(0, 5 - best), 'more visit', 'more visits') }),
      p: best / 5,
    });
  }
  if (!goals.length) return '';
  return `
    <div class="fl-card fl-card-goals">
      <div class="fl-card-h">${tr('Next up')}</div>
      ${goals.slice(0, 3).map(g => `
        <div class="fl-goal">
          ${g.ico}
          <div class="fl-goal-body">
            <div class="fl-goal-title">${g.title}</div>
            ${goalBarHtml(g.p)}
            <div class="fl-goal-sub">${g.sub}</div>
          </div>
        </div>`).join('')}
      <div class="fl-goal-tip">${tr("A place you've never checked in at earns {a}; going back earns {b}.", { a: `<b>${me.ember_new_venue || 25} ${tr('embers')}</b>`, b: me.ember_repeat || 5 })}</div>
    </div>`;
}

// "Your Vientiane": how much of the city you've found, and the places
// themselves — most recent first, with how often and when
function yourCityHtml(me) {
  const counts = me.venue_counts || {};
  const last = me.venue_last || {};
  const live = state.venues.filter(v => !noPin(v));
  const visited = live.filter(v => counts[v.id])
    .sort((a, b) => String(last[b.id] || '').localeCompare(String(last[a.id] || '')));
  const types = ['cafe', 'bar', 'restaurant', 'venue']
    .map(t => ({ t, total: live.filter(v => v.type === t).length, got: visited.filter(v => v.type === t).length }))
    .filter(x => x.total > 0);
  const rows = visited.map(v => {
    const n = counts[v.id];
    // "regular" is the server's rule (5 in 180 days, _regulars.js), not
    // an all-time count, so it agrees with the venue page and the badge-less
    // regulars list
    const tag = (me.regular_venues || []).includes(v.id) ? tr('regular') : n >= 3 ? tr('a favourite') : '';
    const thumb = v.photos?.length
      ? `<img src="${esc(cloudinaryUrl(v.photos[0], 120))}" alt="" loading="lazy" decoding="async">`
      : `<img src="${venueTileUri(v.short_name || v.name, v.type, false)}" alt="" loading="lazy" decoding="async">`;
    return `<button type="button" class="fl-place" data-open-venue="${esc(v.id)}">
        <span class="fl-place-img">${thumb}</span>
        <span class="fl-place-body">
          <span class="fl-place-name">${esc(v.short_name || v.name)}${tag ? `<span class="fl-place-tag">${tag}</span>` : ''}</span>
          <span class="fl-place-sub">${plural(n, 'visit', 'visits')}${last[v.id] ? ` · ${tr('last {date}', { date: esc(shortDate(last[v.id])) })}` : ''}</span>
        </span>
        <span class="fl-place-chev" aria-hidden="true">›</span>
      </button>`;
  });
  // TODO(lao): 'ວຽງຈັນຂອງເຈົ້າ' for "Your Vientiane"
  return `
    <div class="fl-card fl-card-city">
      <div class="fl-card-h">${tr('Your Vientiane')}</div>
      <div class="fl-city-big">${tr('{a} of {b} places found', { a: `<b>${visited.length}</b>`, b: live.length })}</div>
      ${goalBarHtml(live.length ? visited.length / live.length : 0)}
      <div class="fl-city-types">${types.map(x =>
        `<span class="fl-city-type"><b>${x.got}</b>/${x.total} ${esc(LANG === 'lo' ? (VENUE_TYPE_META[x.t]?.label_lo || x.t) : (VENUE_TYPE_META[x.t]?.label || x.t).toLowerCase())}</span>`).join('')}</div>
      ${regularToggleHtml(me)}
      ${rows.length
        ? `<div class="fl-places">${rows.slice(0, 6).join('')}</div>
           ${rows.length > 6 ? `<details class="fl-more"><summary>${tr('Show all {n}', { n: rows.length })}</summary><div class="fl-places">${rows.slice(6).join('')}</div></details>` : ''}`
        : `<div class="fl-city-empty">${tr('Places you check in at collect here, with how often you go back.')}</div>`}
    </div>`;
}

// whether your name shows on the Regulars list of places you're a regular
// at (functions/api/me/regular-visibility.js). Only once you are one
// somewhere — before that there's nothing to show or hide.
function regularToggleHtml(me) {
  const n = (me.regular_venues || []).length;
  if (!n || me.show_regular === null || me.show_regular === undefined) return '';
  return `<label class="fl-reg-toggle">
      <input type="checkbox" data-show-regular ${me.show_regular ? 'checked' : ''}>
      <span>${n === 1 ? tr("Show my name on the Regulars list at the place I'm a regular at") : tr("Show my name on the Regulars list at the {n} places I'm a regular at", { n })}</span>
    </label>`;
}

// the hearts, with a way to take one off
/* ---------- friends (Dec 19 2026) ----------
   functions/api/friends.js, migrations/024. Friends see each other's latest
   check-in from the last 6 hours ("At Status · 20 min ago") while sharing
   is on — on by default, switchable here. Never a live position. Added by
   @username (they accept) or by an invite link (?friend=CODE — the link's
   owner shared it, so it adds straight away). */
const FRIEND_CODE_KEY = 'psd-friend-code';
function friendAgo(iso) {
  const m = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? tr('{n} min ago', { n: m }) : tr('{n} h ago', { n: Math.round(m / 60) });
}
function friendAvatarHtml(f, size = 36) {
  return f.avatar_url
    ? `<img class="fr-av" src="${esc(cloudinaryAvatarUrl(f.avatar_url, size * 2))}" alt="" width="${size}" height="${size}" loading="lazy">`
    : `<span class="fr-av fr-av-letter" style="width:${size}px;height:${size}px">${esc((f.handle || '?').slice(0, 1).toUpperCase())}</span>`;
}
async function friendsApi(body) {
  try {
    const r = await apiFetch('/api/friends', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const d = await r.json().catch(() => ({}));
    if (d && d.ok) { state.friends = d; state.friendsAt = Date.now(); }
    return d || {};
  } catch (e) { return {}; }
}
function friendsCardHtml(d) {
  if (!d || !d.ok) return `<div class="fl-card-h">${tr('Friends')}</div><div class="fl-city-empty">${tr("Couldn't load your friends.")}</div>`;
  const row = f => {
    const line = !f.sharing ? tr('not sharing check-ins')
      : f.last ? tr('at {place} · {ago}', { place: esc(f.last.venue), ago: friendAgo(f.last.at) })
      : tr('not checked in recently');
    return `<div class="fr-row">
      ${friendAvatarHtml(f)}
      <${f.last ? `button type="button" data-open-venue="${esc(f.last.venue_id)}"` : 'span'} class="fr-body">
        <span class="fr-name">@${esc(f.handle)}</span>
        <span class="fr-line${f.last ? ' fr-here' : ''}">${line}</span>
      </${f.last ? 'button' : 'span'}>
      <button type="button" class="fr-x" data-fr="remove" data-h="${esc(f.handle)}" aria-label="${tr('Remove @{h}', { h: esc(f.handle) })}">✕</button>
    </div>`;
  };
  const incoming = (d.incoming || []).map(f => `<div class="fr-row">
      ${friendAvatarHtml(f)}
      <span class="fr-body"><span class="fr-name">@${esc(f.handle)}</span><span class="fr-line">${tr('wants to be friends')}</span></span>
      <button type="button" class="fr-btn fr-yes" data-fr="accept" data-h="${esc(f.handle)}">${tr('Accept')}</button>
      <button type="button" class="fr-btn" data-fr="decline" data-h="${esc(f.handle)}">${tr('Decline')}</button>
    </div>`).join('');
  const outgoing = (d.outgoing || []).map(f => `<div class="fr-row">
      ${friendAvatarHtml(f)}
      <span class="fr-body"><span class="fr-name">@${esc(f.handle)}</span><span class="fr-line">${tr('request sent')}</span></span>
      <button type="button" class="fr-btn" data-fr="cancel" data-h="${esc(f.handle)}">${tr('Cancel')}</button>
    </div>`).join('');
  return `<div class="fl-card-h">${tr('Friends')}</div>
    ${incoming}
    ${d.friends.length ? d.friends.map(row).join('') : `<div class="fl-city-empty">${tr("Add friends to see where they're out.")}</div>`}
    ${outgoing}
    <form class="fr-add" data-fr-add>
      <input class="fr-input" name="h" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${tr('@username')}" aria-label="${tr('Add a friend by username')}">
      <button type="submit" class="fr-btn fr-yes">${tr('Add')}</button>
    </form>
    <button type="button" class="fr-invite" data-fr-invite>${tr('Share my invite link')}</button>
    <div class="fr-mine">${tr('Your username is @{h}', { h: esc(d.me.handle || '') })}</div>
    <label class="fl-reg-toggle">
      <input type="checkbox" data-fr-share ${d.me.share ? 'checked' : ''}>
      <span>${tr('Show my friends where I check in (the place and time, for 6 hours — never my location)')}</span>
    </label>`;
}
async function loadFriendsCard(root) {
  const card = root.querySelector('[data-friends-card]');
  if (!card) return;
  const d = await friendsApi();
  if (!card.isConnected) return;
  card.innerHTML = friendsCardHtml(d);
  if (card.dataset.bound) return;
  card.dataset.bound = '1';
  const redraw = (d2, msg) => { if (d2 && d2.ok) card.innerHTML = friendsCardHtml(d2); if (msg) showToast(msg); };
  card.addEventListener('click', async e => {
    const ov = e.target.closest('[data-open-venue]');
    if (ov) return openVenue(ov.dataset.openVenue);
    const b = e.target.closest('[data-fr]');
    if (b) {
      const action = b.dataset.fr, handle = b.dataset.h;
      if (action === 'remove' && b.dataset.sure !== '1') {
        b.dataset.sure = '1'; b.textContent = tr('Remove?'); b.classList.add('fr-sure');
        setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = '✕'; b.classList.remove('fr-sure'); } }, 3500);
        return;
      }
      b.disabled = true;
      const d2 = await friendsApi({ action, handle });
      redraw(d2, d2.added ? tr('You and @{h} are friends now', { h: d2.added }) : d2.ok ? '' : tr("Couldn't do that just now."));
      return;
    }
    if (e.target.closest('[data-fr-invite]')) {
      const code = state.friends?.me?.code;
      if (!code) return showToast(tr("Couldn't make your link just now."));
      const url = `${location.origin}/?friend=${encodeURIComponent(code)}`;
      const text = tr('Add me on Linshdee so we can see where each other is out:');
      try {
        if (navigator.share) await navigator.share({ title: 'Linshdee', text, url });
        else { await navigator.clipboard.writeText(`${text} ${url}`); showToast(tr('Link copied')); }
      } catch (err) { /* share sheet closed */ }
    }
  });
  card.addEventListener('submit', async e => {
    if (!e.target.matches('[data-fr-add]')) return;
    e.preventDefault();
    const input = e.target.querySelector('input');
    const handle = input.value.trim().replace(/^@/, '');
    if (!handle) return;
    const d2 = await friendsApi({ action: 'request', handle });
    if (d2.error === 'not_found') return showToast(tr('No one with that username'));
    if (d2.error === 'self') return showToast(tr("That's you"));
    redraw(d2, d2.added ? tr('You and @{h} are friends now', { h: d2.added })
      : d2.requested ? tr('Request sent to @{h}', { h: d2.requested })
      : d2.already ? tr('Already friends') : d2.ok ? '' : tr("Couldn't do that just now."));
  });
  card.addEventListener('change', async e => {
    if (!e.target.matches('[data-fr-share]')) return;
    const box = e.target;
    const d2 = await friendsApi({ action: 'share', on: box.checked });
    if (!d2.ok) box.checked = !box.checked;
  });
}
// ?friend=CODE from an invite link: kept until the person is signed in
function stashFriendCode() {
  try {
    const u = new URL(location.href);
    const code = u.searchParams.get('friend');
    if (!code) return;
    localStorage.setItem(FRIEND_CODE_KEY, code.slice(0, 16));
    u.searchParams.delete('friend');
    history.replaceState(history.state, '', u.pathname + (u.search || '') + u.hash);
  } catch (e) {}
}
async function usePendingFriendCode(signedIn) {
  let code = null;
  try { code = localStorage.getItem(FRIEND_CODE_KEY); } catch (e) {}
  if (!code) return;
  if (!signedIn) return showToast(tr('Sign in on You to add your friend'), 4000);
  try { localStorage.removeItem(FRIEND_CODE_KEY); } catch (e) {}
  const d = await friendsApi({ action: 'request', code });
  if (d.added) showToast(tr('You and @{h} are friends now', { h: d.added }), 3500);
  else if (d.already) showToast(tr('Already friends'));
  else if (d.error === 'self') { /* opened their own link */ }
  else if (!d.ok) showToast(tr("That invite link didn't work"));
  if (state.sheetView?.type === 'home') fillFriendsOut();
}
// Home: friends who checked in recently, above Saved
function friendsOutHtml() {
  const out = (state.friends?.friends || []).filter(f => f.last);
  if (!out.length) return '';
  const head = `<div class="sec-h"><span class="sec-h-lo${LANG === 'lo' ? ' lao' : ''}"><span class="dot"></span>${LANG === 'lo' ? 'ໝູ່ທີ່ອອກມາຫຼິ້ນ' : 'Friends out now'}</span></div>`;
  return head +
    `<div class="fr-out-list">${out.map(f => `<button type="button" class="fr-out" data-open-venue="${esc(f.last.venue_id)}">
      ${friendAvatarHtml(f, 34)}
      <span class="fr-body"><span class="fr-name">@${esc(f.handle)}</span>
      <span class="fr-line fr-out-line">${tr('at {place} · {ago}', { place: esc(f.last.venue), ago: friendAgo(f.last.at) })}</span></span>
    </button>`).join('')}</div>`;
}
async function fillFriendsOut() {
  if (!state.me || state.me.signed_out) return;
  if (!state.friends || Date.now() - (state.friendsAt || 0) > 120000) await friendsApi();
  const slot = document.getElementById('friendsOutSlot');
  if (!slot) return;
  slot.innerHTML = friendsOutHtml();
  slot.querySelectorAll('[data-open-venue]').forEach(el => el.addEventListener('click', () => openVenue(el.dataset.openVenue)));
}

/* ---------- the board (Dec 19 2026) ----------
   /api/board: who went out most this month, opt-in (migrations/025). Each
   row shows the title the app gave them — flame stage and level. On You
   it's a card with the join switch; on Home, the top 5 once at least 3
   people are on it (a board of one is a spotlight, not a board). */
async function boardApi(body) {
  try {
    const r = await apiFetch('/api/board', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const d = await r.json().catch(() => ({}));
    if (d && d.ok) { state.board = d; state.boardAt = Date.now(); }
    return d || {};
  } catch (e) { return {}; }
}
function boardRowHtml(r) {
  const medal = r.rank <= 3 ? ` bd-top bd-r${r.rank}` : '';
  const title = `${STAGE_LABELS[r.stage] || ''} · ${tr('Level')} ${levelOfEmbers(r.embers || 0)}`;
  return `<div class="bd-row${r.me ? ' bd-me' : ''}">
    <span class="bd-rank${medal}">${r.rank}</span>
    ${friendAvatarHtml(r, 34)}
    <span class="fr-body"><span class="fr-name">@${esc(r.handle)}</span><span class="fr-line bd-title">${esc(title)}</span></span>
    <span class="bd-num"><b>${r.nights}</b><small>${LANG === 'lo' ? tr('nights') : r.nights === 1 ? 'night' : 'nights'}</small></span>
  </div>`;
}
function boardCardHtml(d) {
  const head = `<div class="fl-card-h">${tr('Out most this month')}</div>`;
  if (!d || !d.ok) return head + `<div class="fl-city-empty">${tr("Couldn't load the board.")}</div>`;
  const rows = d.board.slice(0, 10).map(boardRowHtml).join('');
  return head + (rows || `<div class="fl-city-empty">${tr('No one on the board yet this month. Be the first.')}</div>`) +
    `<div class="bd-note">${tr('Ranked by nights out this month, then different places.')}</div>` +
    (d.me ? `<label class="fl-reg-toggle"><input type="checkbox" data-board-on ${d.me.on ? 'checked' : ''}>
      <span>${tr('Show me on the board (your username, photo, title and nights out this month)')}</span></label>` : '');
}
async function loadBoardCard(root) {
  const card = root.querySelector('[data-board-card]');
  if (!card) return;
  const d = await boardApi();
  if (!card.isConnected) return;
  card.innerHTML = boardCardHtml(d);
  card.addEventListener('change', async e => {
    if (!e.target.matches('[data-board-on]')) return;
    const box = e.target;
    const d2 = await boardApi({ on: box.checked });
    if (d2.ok) { card.innerHTML = boardCardHtml(d2); showToast(box.checked ? tr("You're on the board") : tr('Taken off the board')); }
    else box.checked = !box.checked;
  });
}
function boardHomeHtml() {
  const list = state.board?.board || [];
  if (list.length < 3) return '';
  const head = `<div class="sec-h"><span class="sec-h-lo${LANG === 'lo' ? ' lao' : ''}"><span class="dot"></span>${LANG === 'lo' ? 'ໄປຫຼິ້ນຫຼາຍສຸດເດືອນນີ້' : 'Out most this month'}</span>` +
    `<span class="sec-note"><button type="button" class="sec-see-all" data-board-all>${tr('See all')}</button></span></div>`;
  return head + `<div class="bd-list">${list.slice(0, 5).map(boardRowHtml).join('')}</div>`;
}
async function fillBoardHome() {
  if (!state.board || Date.now() - (state.boardAt || 0) > 300000) await boardApi();
  const slot = document.getElementById('boardSlot');
  if (!slot) return;
  slot.innerHTML = boardHomeHtml();
  slot.querySelector('[data-board-all]')?.addEventListener('click', async () => {
    await openFlameSheet();
    setTimeout(() => document.querySelector('[data-board-card]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 600);
  });
}

function savedCardHtml() {
  const list = savedVenues();
  if (!list.length) return '';
  return `
    <div class="fl-card fl-card-saved" data-saved-card>
      <div class="fl-card-h">${tr('Saved')}</div>
      <div class="fl-places">${list.map(v => {
        const st = openStatus(v);
        const thumb = v.photos?.length
          ? `<img src="${esc(cloudinaryUrl(v.photos[0], 120))}" alt="" loading="lazy" decoding="async">`
          : `<img src="${venueTileUri(v.short_name || v.name, v.type, false)}" alt="" loading="lazy" decoding="async">`;
        return `<div class="fl-place" role="button" tabindex="0" data-open-venue="${esc(v.id)}">
          <span class="fl-place-img">${thumb}</span>
          <span class="fl-place-body">
            <span class="fl-place-name">${esc(v.short_name || v.name)}</span>
            <span class="fl-place-sub${st.open ? ' open' : ''}">${esc(st.label)}</span>
          </span>
          <button type="button" class="fl-unsave" data-unsave="${esc(v.id)}" aria-label="${tr('Remove from saved')}">${icoHeart(18, true)}</button>
        </div>`;
      }).join('')}</div>
    </div>`;
}

function bindSavedCard(root) {
  root.querySelectorAll('[data-unsave]').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSaved(btn.dataset.unsave);
    const row = btn.closest('.fl-place');
    const card = btn.closest('[data-saved-card]');
    row?.remove();
    if (card && !card.querySelector('.fl-place')) card.remove();
    showToast(tr('Removed from saved'));
  }));
}

/* ---------- streak line + monthly recap (You screen) ----------
   The streak is monthly on purpose: one night out a month keeps it, which is
   the low bar that keeps streaks motivating rather than stressful. These
   lines only ever say what keeps it going or how to start again — never
   "you lost it". streak_state comes from /api/me. */
function streakLineHtml(me) {
  const n = me.streak_now ?? me.streak_months ?? 0;
  const st = me.streak_state;
  if (st === 'safe' && n > 0) {
    return `<div class="fl-streak-line">${tr('This month counts — your {n}-month streak is safe.', { n })}</div>`;
  }
  if (st === 'at_risk' && n > 0) {
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const daysLeft = Math.max(0, end.getDate() - now.getDate());
    const when = daysLeft === 0 ? 'today'
      : daysLeft > 6 ? tr('in {month}', { month: monthNameL(now.getMonth()) })
      : tr('in the next {n}', { n: plural(daysLeft + 1, 'day', 'days') });
    return `<div class="fl-streak-line at-risk">${tr('One check-in {when} keeps your {n}-month streak going.', { when, n })}</div>`;
  }
  if (st === 'lapsed') {
    return `<div class="fl-streak-line">${tr('Your streak is resting — one check-in starts a new one.')}</div>`;
  }
  return '';
}

function recapMonthName(ym) {
  const [y, m] = ym.split('-').map(Number);
  return monthNameL(m - 1);
}

// last month, in four numbers and a place
function recapCardHtml(me) {
  const r = me.recap;
  if (!r) return '';
  const top = r.top_count >= 2 ? venueById(r.top_venue) : null;
  return `
    <div class="fl-card fl-card-recap">
      <div class="fl-card-h">${tr('Your {month}', { month: esc(recapMonthName(r.month)) })}</div>
      <div class="fl-recap-stats">
        <div><b>${r.nights}</b><span>${r.nights === 1 ? tr('night out') : tr('nights out')}</span></div>
        <div><b>${r.new_places}</b><span>${r.new_places === 1 ? tr('new place') : tr('new places')}</span></div>
        <div><b>${r.checkins}</b><span>${r.checkins === 1 ? tr('check-in') : tr('check-ins')}</span></div>
      </div>
      ${top ? `<div class="fl-recap-top">${tr('Most visited:')} <b>${esc(top.short_name || top.name)}</b> · ${r.top_count}×</div>` : ''}
      <button type="button" class="fl-recap-share" data-share-recap>${tr('Share my {month}', { month: esc(recapMonthName(r.month)) })}</button>
    </div>`;
}

// a 1080×1920 story image of the recap, drawn on a canvas — everything on it
// is the app's own (cream ground, ink type, coral, Phai), so nothing
// cross-origin can taint the canvas
async function recapImageBlob(me) {
  const r = me.recap;
  const top = r.top_count >= 2 ? venueById(r.top_venue) : null;
  const W = 1080, H = 1920;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  try { await Promise.all(['700 120px "Space Grotesk"', '500 48px "Space Grotesk"', '700 80px "Noto Sans Lao"'].map(f => document.fonts.load(f))); } catch (e) {}
  const font = (w, s, fam = LANG === 'lo' ? 'Noto Sans Lao' : 'Space Grotesk') => `${w} ${s}px "${fam}", system-ui, sans-serif`;
  g.fillStyle = '#FFFCF5'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#FFE9DF'; g.beginPath(); g.arc(W / 2, 760, 330, 0, Math.PI * 2); g.fill();
  g.textAlign = 'center';
  g.fillStyle = '#C94E2E'; g.font = font(700, 40); g.fillText('L I N S H D E E', W / 2, 190);
  g.fillStyle = '#2A2419'; g.font = font(700, 70, 'Noto Sans Lao'); g.fillText(BRAND_LO, W / 2, 290);
  g.font = font(700, 120); g.fillText(tr('My {month}', { month: recapMonthName(r.month) }), W / 2, 450);
  const phai = await new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = 'assets/mascot/phai-delighted.svg'; });
  if (phai) g.drawImage(phai, W / 2 - 200, 520, 400, 480);
  const stats = [[r.nights, r.nights === 1 ? tr('night out') : tr('nights out')], [r.new_places, r.new_places === 1 ? tr('new place') : tr('new places')], [r.checkins, r.checkins === 1 ? tr('check-in') : tr('check-ins')]];
  stats.forEach(([n, l], i) => {
    const x = W / 2 + (i - 1) * 320;
    g.fillStyle = '#C94E2E'; g.font = font(700, 130); g.fillText(String(n), x, 1250);
    g.fillStyle = '#6B6151'; g.font = font(500, 42); g.fillText(l, x, 1320);
  });
  g.fillStyle = '#2A2419'; g.font = font(500, 50);
  g.fillText(top ? `${tr('Most visited:')} ${top.short_name || top.name}` : tr('in Vientiane'), W / 2, 1500);
  g.fillStyle = '#F27A57'; g.beginPath(); if (g.roundRect) g.roundRect(W / 2 - 300, 1690, 600, 110, 55); else g.rect(W / 2 - 300, 1690, 600, 110); g.fill();
  g.fillStyle = '#2A2419'; g.font = font(700, 46); g.fillText(new URL(SITE_ORIGIN).host, W / 2, 1762);
  return new Promise(res => c.toBlob(res, 'image/png'));
}

async function shareRecap(me) {
  const r = me.recap;
  const top = r.top_count >= 2 ? venueById(r.top_venue) : null;
  const text = tr('My {month} in Vientiane: {nights}, {places}', { month: recapMonthName(r.month), nights: plural(r.nights, 'night out', 'nights out'), places: plural(r.new_places, 'new place', 'new places') }) +
    `${top ? tr(', most visited {name}', { name: top.short_name || top.name }) : ''}. ${tr('Where should we hang out tonight?')}`;
  try {
    const blob = await recapImageBlob(me);
    const file = blob && new File([blob], `linshdee-${r.month}.png`, { type: 'image/png' });
    if (file && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text, title: 'Linshdee' });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    console.warn('[muan] recap image share failed, sharing text instead', e);
  }
  return shareOrCopy({ title: 'Linshdee', text, url: SITE_ORIGIN + '/', copied: tr('Copied — paste it anywhere') });
}

/* ---------- Your year (functions/api/me.js buildYearRecap()) ----------
   "Your 2026 in Vientiane": a few full-screen story cards, tap to go on,
   then a summary with Share. Offered through December and January only
   (me.year_recap is null otherwise), on You and as the first Home banner
   slide. Every number is the person's own, counted by the server. Kar can
   preview it any month with ?preview_year=1 on the URL (admins only).
   TODO(lao): 'ປີ … ຂອງເຈົ້າ'. */
// read once, as the page loads: the app tidies the address bar later, and
// the flag should last the whole visit
const PREVIEW_YEAR = (() => {
  try { return new URLSearchParams(location.search).has('preview_year'); } catch (e) { return false; }
})();
function meUrl() { return PREVIEW_YEAR ? '/api/me?preview_year=1' : '/api/me'; }

function fmtClock(hhmm) {
  const [h, m] = String(hhmm || '0:0').split(':').map(Number);
  return fmtTime(h * 60 + m);
}

function yearRecapCardHtml(me) {
  const y = me.year_recap;
  if (!y) return '';
  return `<button type="button" class="fl-card yr-card" data-open-year>
      <span class="yr-card-text">
        <span class="yr-card-t">${tr('Your {year} in Vientiane', { year: y.year })}</span>
        <span class="yr-card-s">${plural(y.nights, 'night out', 'nights out')} · ${plural(y.places, 'place', 'places')}</span>
        <span class="yr-card-cta">${tr('See your year ›')}</span>
      </span>
      <img src="assets/mascot/phai-delighted.svg" alt="" class="yr-card-art" width="70" height="84" draggable="false">
    </button>`;
}

function yearSlides(y) {
  const vn = id => { const v = venueById(id); return v ? (v.short_name || v.name) : null; };
  const typeLabel = t => (VENUE_TYPE_META[t]?.label || 'places').toLowerCase();
  const typeOneL = t => (VENUE_TYPE_META[t]?.one || 'place').toLowerCase();
  const S = [];
  S.push({ tone: 'flame', html: `
    <div class="yr-h">${tr('Your {year}<br>in Vientiane', { year: y.year })}</div>
    <img class="yr-phai" src="assets/mascot/phai-delighted.svg" alt="" width="170" height="204" draggable="false">
    <div class="yr-tap">${tr('Tap to keep going')}</div>` });
  const bm = y.busiest_month;
  S.push({ tone: 'ink', html: `
    <div class="yr-kicker">${tr('You went out')}</div>
    <div class="yr-big">${y.nights}</div>
    <div class="yr-unit">${y.nights === 1 ? tr('night') : tr('nights')}</div>
    <div class="yr-p">${tr('Out in {n} of 12 months', { n: y.months_out })}${bm && bm.nights > 1 ? `. ${tr('{month} was your biggest, with {n} nights.', { month: esc(recapMonthName(bm.month)), n: bm.nights })}` : '.'}</div>` });
  const pct = y.city_total ? Math.min(100, Math.round(y.places / y.city_total * 100)) : 0;
  S.push({ tone: 'cream', html: `
    <div class="yr-kicker">${tr('You found')}</div>
    <div class="yr-big">${y.places}</div>
    <div class="yr-unit">${y.places === 1 ? tr('place') : tr('places')}</div>
    <div class="yr-p">${y.new_places === y.places ? (y.places === 1 ? tr('New to you, too.') : tr('Every one of them new to you.')) : tr('{n} of them new to you.', { n: y.new_places })}</div>
    ${y.city_total ? `<div class="yr-bar" aria-hidden="true"><i style="width:${pct}%"></i></div><div class="yr-small">${tr('{a} of the {b} places on Linshdee', { a: y.places, b: y.city_total })}</div>` : ''}` });
  const top = (y.top || []).filter(t => vn(t.venue_id));
  if (top.length) S.push({ tone: 'ink', html: `
    <div class="yr-kicker">${tr('Your places')}</div>
    <ol class="yr-top">${top.map((t, i) => `<li><b>${i + 1}</b><span>${esc(vn(t.venue_id))}</span><em>${t.count}×</em></li>`).join('')}</ol>
    ${y.regular_at ? `<div class="yr-p">${tr("And you're a regular at {n}.", { n: plural(y.regular_at, 'place', 'places') })}</div>` : ''}` });
  const latest = y.latest && vn(y.latest.venue_id);
  if (y.fav_type || latest) S.push({ tone: 'flame', html: `
    ${y.fav_type ? `<div class="yr-kicker">${tr('Mostly')}</div><div class="yr-h">${esc(cap(typeLabel(y.fav_type.type)))}</div>
      <div class="yr-p">${LANG === 'lo' ? tr('{n} check-ins at {type}', { n: y.fav_type.count, type: VENUE_TYPE_META[y.fav_type.type]?.label_lo || '' }) : plural(y.fav_type.count, `${typeOneL(y.fav_type.type)} check-in`, `${typeOneL(y.fav_type.type)} check-ins`)}</div>` : ''}
    ${latest ? `${y.fav_type ? '<div class="yr-sep"></div>' : ''}<div class="yr-kicker">${tr('Latest night')}</div>
      <div class="yr-mid">${esc(fmtClock(y.latest.time))}</div><div class="yr-p">${tr('at {place}', { place: esc(latest) })}</div>` : ''}` });
  S.push({ tone: 'cream', final: true, html: `
    <div class="yr-h yr-h-sm">${tr('Your {year}', { year: y.year })}</div>
    <div class="yr-grid">
      <div><b>${y.nights}</b><span>${y.nights === 1 ? tr('night out') : tr('nights out')}</span></div>
      <div><b>${y.places}</b><span>${y.places === 1 ? tr('place') : tr('places')}</span></div>
      <div><b>${y.new_places}</b><span>${tr('new to you')}</span></div>
      <div><b>${y.embers}</b><span>${tr('embers')}</span></div>
    </div>
    ${top[0] ? `<div class="yr-p">${tr('Most visited:')} <b>${esc(vn(top[0].venue_id))}</b></div>` : ''}
    <div class="yr-actions">
      <button type="button" class="yr-share" data-yr-share>${tr('Share my year')}</button>
      <button type="button" class="yr-done" data-yr-done>${tr('Done')}</button>
    </div>` });
  return S;
}

function openYearRecap(me) {
  const y = me?.year_recap;
  if (!y) return;
  document.querySelector('.yr')?.remove();
  const slides = yearSlides(y);
  let i = 0;
  const ov = document.createElement('div');
  ov.className = 'yr';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', tr('Your {year} in Vientiane', { year: y.year }));
  ov.innerHTML = `
    <div class="yr-bars" aria-hidden="true">${slides.map(() => '<i></i>').join('')}</div>
    <button type="button" class="yr-close" aria-label="${tr('Close')}">✕</button>
    <button type="button" class="yr-prev" aria-label="${tr('Previous')}"></button>
    <button type="button" class="yr-next" aria-label="${tr('Next')}"></button>
    <div class="yr-stage" aria-live="polite"></div>`;
  document.body.appendChild(ov);
  const stage = ov.querySelector('.yr-stage');
  const onKey = e => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') show(i + 1);
    else if (e.key === 'ArrowLeft') show(i - 1);
  };
  const close = () => {
    document.removeEventListener('keydown', onKey);
    ov.classList.remove('show');
    setTimeout(() => ov.remove(), 260);
  };
  function show(n) {
    i = Math.max(0, Math.min(slides.length - 1, n));
    const sl = slides[i];
    ov.dataset.tone = sl.tone;
    ov.classList.toggle('final', !!sl.final);
    stage.innerHTML = `<div class="yr-slide">${sl.html}</div>`;
    ov.querySelectorAll('.yr-bars i').forEach((el, k) => el.classList.toggle('on', k <= i));
    stage.querySelector('[data-yr-share]')?.addEventListener('click', () => shareYear(y));
    stage.querySelector('[data-yr-done]')?.addEventListener('click', close);
  }
  document.addEventListener('keydown', onKey);
  ov.querySelector('.yr-close').addEventListener('click', close);
  ov.querySelector('.yr-next').addEventListener('click', () => show(i + 1));
  ov.querySelector('.yr-prev').addEventListener('click', () => show(i - 1));
  show(0);
  requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('show')));
  ov.querySelector('.yr-close').focus({ preventScroll: true });
}

// the 1080×1920 story image — app-own art only (cream, ink, coral, Phai),
// so nothing cross-origin can taint the canvas. Coral as TEXT is #C94E2E
// (4.44:1 on the cream); the lighter app coral #F27A57 is only a fill here,
// with ink on it (5.64:1).
async function yearImageBlob(y) {
  const W = 1080, H = 1920;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  try { await Promise.all(['700 120px "Space Grotesk"', '500 48px "Space Grotesk"', '700 80px "Noto Sans Lao"'].map(f => document.fonts.load(f))); } catch (e) {}
  const font = (w, sz, fam = LANG === 'lo' ? 'Noto Sans Lao' : 'Space Grotesk') => `${w} ${sz}px "${fam}", system-ui, sans-serif`;
  const top = (y.top || []).map(t => venueById(t.venue_id)).filter(Boolean)[0];
  g.fillStyle = '#FFFCF5'; g.fillRect(0, 0, W, H);
  g.textAlign = 'center';
  g.fillStyle = '#C94E2E'; g.font = font(700, 40); g.fillText('L I N S H D E E', W / 2, 170);
  g.fillStyle = '#2A2419'; g.font = font(700, 96); g.fillText(tr('My {year} in Vientiane', { year: y.year }), W / 2, 400);
  g.fillStyle = '#FFE9DF'; g.beginPath(); g.arc(W / 2, 640, 190, 0, Math.PI * 2); g.fill();
  const phai = await new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = 'assets/mascot/phai-delighted.svg'; });
  if (phai) g.drawImage(phai, W / 2 - 150, 470, 300, 360);
  const stats = [[y.nights, y.nights === 1 ? tr('night out') : tr('nights out')], [y.places, y.places === 1 ? tr('place') : tr('places')],
    [y.new_places, tr('new to me')], [y.checkins, y.checkins === 1 ? tr('check-in') : tr('check-ins')]];
  stats.forEach(([n, l], k) => {
    const x = W / 2 + (k % 2 ? 230 : -230), yy = 1040 + Math.floor(k / 2) * 290;
    g.fillStyle = '#C94E2E'; g.font = font(700, 150); g.fillText(String(n), x, yy);
    g.fillStyle = '#6B6151'; g.font = font(500, 42); g.fillText(l, x, yy + 70);
  });
  g.fillStyle = '#2A2419'; g.font = font(500, 48);
  if (top) g.fillText(`${tr('Most visited:')} ${top.short_name || top.name}`, W / 2, 1560);
  if (y.latest) g.fillText(tr('Latest night: {time}', { time: fmtClock(y.latest.time) }), W / 2, 1630);
  g.fillStyle = '#F27A57'; g.beginPath(); if (g.roundRect) g.roundRect(W / 2 - 300, 1720, 600, 110, 55); else g.rect(W / 2 - 300, 1720, 600, 110); g.fill();
  g.fillStyle = '#2A2419'; g.font = font(700, 46); g.fillText(new URL(SITE_ORIGIN).host, W / 2, 1792);
  return new Promise(res => c.toBlob(res, 'image/png'));
}

async function shareYear(y) {
  const top = (y.top || []).map(t => venueById(t.venue_id)).filter(Boolean)[0];
  const text = tr('My {year} in Vientiane: {nights}, {places}', { year: y.year, nights: plural(y.nights, 'night out', 'nights out'), places: plural(y.places, 'place', 'places') }) +
    `${top ? tr(', most visited {name}', { name: top.short_name || top.name }) : ''}. ${tr('Where should we hang out tonight?')}`;
  try {
    const blob = await yearImageBlob(y);
    const file = blob && new File([blob], `linshdee-${y.year}.png`, { type: 'image/png' });
    if (file && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text, title: 'Linshdee' });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    console.warn('[muan] year image share failed, sharing text instead', e);
  }
  return shareOrCopy({ title: 'Linshdee', text, url: SITE_ORIGIN + '/', copied: tr('Copied — paste it anywhere') });
}

// the normal You screen — the flame (or an invitation in its place), the
// identity card, then the plain owner/admin rows. Split out of
// openFlameSheet() so renderFlameIntro()'s "Got it" can hand off into it
// directly.
/* ---------- Progress page (openProgressSheet()) ----------
   Everything the game counts, on one screen, each with how far there is to
   go: Phai's five stages as a path, where this month's embers came from,
   the latest check-ins and what each paid, the monthly streak as a row of
   months, every badge and avatar item with a progress bar. The You screen
   shows the nearest goals; this is the whole map of them.
   All numbers come from /api/me; the client only lays them out. */
const PHAI_STAGES = ['ember', 'flicker', 'flame', 'blaze', 'naga'];
const STAGE_LABELS = { ember: tr('Ember'), flicker: tr('Flicker'), flame: tr('Flame'), blaze: tr('Blaze'), naga: tr('Naga fire') };
const STAGE_LO = { ember: 'ຖ່ານໄຟ', flicker: 'ໄຟວິບວັບ', flame: 'ແປວໄຟ', blaze: 'ໄຟລຸກ', naga: 'ໄຟນາກ' };
// until Kar's stage art exists (assets/art/phai-stage-N.png), Phai grows
// through the poses we have, smallest first
const STAGE_POSE = { ember: 'resting', flicker: 'idle', flame: 'wink', blaze: 'delighted', naga: 'looking-over' };
const STAGE_SIZE = { ember: 34, flicker: 40, flame: 46, blaze: 52, naga: 58 };

function phaiPathHtml(me) {
  const t = me.phai_thresholds || [0, 100, 400, 1200, 3000];
  const cur = PHAI_STAGES.indexOf(me.phai_stage);
  return `<div class="pg-path">${PHAI_STAGES.map((st, i) => {
    const state = i < cur ? 'done' : i === cur ? 'now' : 'next';
    let sub;
    if (state === 'done') sub = tr('reached · {n} embers', { n: t[i] });
    else if (state === 'now') {
      sub = i + 1 < PHAI_STAGES.length
        ? tr('you are here · {n} to {stage}', { n: t[i + 1] - me.embers_total, stage: STAGE_LABELS[PHAI_STAGES[i + 1]] })
        : tr('you are here · the highest stage');
    } else sub = `${t[i]} ${tr('embers')}`;
    const p = state === 'now' && i + 1 < t.length
      ? (me.embers_total - t[i]) / Math.max(1, t[i + 1] - t[i]) : null;
    const size = STAGE_SIZE[st];
    return `<div class="pg-stage ${state}">
      <span class="pg-stage-art"><img src="assets/mascot/phai-${STAGE_POSE[st]}.svg" alt="" width="${size}" height="${Math.round(size * 1.2)}" loading="lazy" decoding="async" draggable="false"></span>
      <span class="pg-stage-body">
        <span class="pg-stage-name">${STAGE_LABELS[st]}</span>
        <span class="pg-stage-sub">${sub}</span>
        ${p !== null ? goalBarHtml(p) : ''}
      </span>
      ${state === 'done' ? `<span class="pg-tick" aria-label="${tr('reached')}">✓</span>` : ''}
    </div>`;
  }).join('')}</div>`;
}

function emberSourcesHtml(me) {
  const nw = me.ember_new_venue || 25, rp = me.ember_repeat || 5;
  return `
    <div class="pg-rows">
      <div class="pg-row"><span>${tr("A place you've never checked in at")}</span><b>+${nw}</b></div>
      <div class="pg-row"><span>${tr('Going back (first 2 times a month)')}</span><b>+${rp}</b></div>
      <div class="pg-row"><span>${tr('Going back (3rd to 6th time)')}</span><b>+2</b></div>
      <div class="pg-row"><span>${tr('After that')}</span><b>+1</b></div>
    </div>
    <div class="pg-note">${tr('Up to 100 embers a day and 6 check-ins a night. New places pay the most, so the city is the game.')}</div>`;
}

function recentCheckinsHtml(me) {
  const rows = (me.recent || []).map(r => {
    const v = venueById(r.venue_id);
    const name = v ? (v.short_name || v.name) : tr('A place no longer listed');
    const why = r.embers >= (me.ember_new_venue || 25) ? tr('first visit')
      : r.embers === 0 ? tr('daily cap reached') : tr('going back');
    return `<div class="pg-row pg-recent"${v ? ` role="button" tabindex="0" data-open-venue="${esc(v.id)}"` : ''}>
      <span><span class="pg-recent-name">${esc(name)}</span><span class="pg-recent-sub">${esc(shortDate(r.created_at))} · ${why}</span></span>
      <b>+${r.embers}</b></div>`;
  });
  return rows.length ? `<div class="pg-rows">${rows.join('')}</div>`
    : `<div class="pg-note">${tr('Your check-ins and what they earned will list here.')}</div>`;
}

// the last 12 months as dots, lit for months with a check-in; the streak
// is the run of lit months ending this month or last
function streakMonthsHtml(me) {
  const active = new Set(me.months_active || []);
  const months = [];
  const [y, m] = (me.month || new Date().toISOString().slice(0, 7)).split('-').map(Number);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  let best = 0, run = 0;
  [...active].sort().forEach((mo, i, arr) => {
    const prev = i && new Date(Date.UTC(+arr[i - 1].slice(0, 4), +arr[i - 1].slice(5, 7), 1)).toISOString().slice(0, 7);
    run = i && prev === mo ? run + 1 : 1;
    best = Math.max(best, run);
  });
  const now = me.streak_now ?? 0;
  return `
    <div class="pg-months">${months.map(mo => {
      const label = monthNameL(+mo.slice(5, 7) - 1, true);
      return `<span class="pg-month${active.has(mo) ? ' on' : ''}${mo === me.month ? ' cur' : ''}"><i></i>${label.charAt(0)}</span>`;
    }).join('')}</div>
    <div class="pg-streak-nums">
      <span>${tr('{n} now', { n: `<b>${now}</b> ${LANG === 'lo' ? tr('month') : now === 1 ? 'month' : 'months'}` })}</span>
      <span>${tr('{n} best', { n: `<b>${best}</b>` })}</span>
      <span>${tr('{n} out in all', { n: `<b>${active.size}</b> ${LANG === 'lo' ? tr('month') : active.size === 1 ? 'month' : 'months'}` })}</span>
    </div>
    ${streakLineHtml(me)}`;
}

function badgeProgressHtml(me) {
  const counts = me.venue_counts || {};
  const earned = new Map((me.badges || []).map(b => [b.id, b]));
  const all = (me.all_badges?.length ? me.all_badges : (me.badges || []))
    .slice().sort((a, b) => (earned.has(b.id) ? 1 : 0) - (earned.has(a.id) ? 1 : 0));
  return `<div class="pg-list">${all.map(b => {
    const rule = BADGES.find(x => x.id === b.id);
    const got = earned.get(b.id);
    const pr = rule ? rule.progress(counts, me) : { have: got ? 1 : 0, need: 1 };
    const have = got ? pr.need : Math.min(pr.have, pr.need);
    return `<div class="pg-item${got ? ' got' : ''}">
      <span class="pg-item-ico">${badgeIcon(b, 22)}</span>
      <span class="pg-item-body">
        <span class="pg-item-name">${esc(badgeNameL(b))}${got ? `<span class="pg-item-when">${esc(shortDate(got.earned_at))}</span>` : ''}</span>
        <span class="pg-item-sub">${esc(tr(b.description || ''))}</span>
        ${got ? '' : `${goalBarHtml(have / pr.need)}<span class="pg-item-count">${have} / ${pr.need}</span>`}
      </span>
    </div>`;
  }).join('')}</div>`;
}

function itemProgressListHtml(me) {
  return `<div class="pg-list">${itemProgress(me.venue_counts || {}).map(it => `
    <div class="pg-item${it.earned ? ' got' : ''}">
      <span class="pg-item-ico">${itemIconSVG(it.id, 22)}</span>
      <span class="pg-item-body">
        <span class="pg-item-name">${esc(pickLang(it.name, it.name_lo))}</span>
        <span class="pg-item-sub">${it.earned ? tr('on your avatar') : tr('visit {n} {where}', { n: it.need, where: esc(tr(it.where)) })}</span>
        ${it.earned ? '' : `${goalBarHtml(it.have / it.need)}<span class="pg-item-count">${it.have} / ${it.need}</span>`}
      </span>
    </div>`).join('')}</div>`;
}

// TODO(lao): 'ຄວາມຄືບໜ້າ' for "Your progress"
function openProgressSheet(me) {
  if (!me) return openFlameSheet();
  setSheetView({ type: 'progress', venueId: null });
  setMobileScreen('you');
  setSheet(`
    <div class="pg-wrap">
      <div class="pg-head">
        <button type="button" class="vd-round pg-back" data-back aria-label="${tr('Back')}">${icoBack(17)}</button>
        <div>
          <div class="pg-title">${tr('Your progress')}</div>
        </div>
      </div>

      <div class="pg-totals">
        <div><b>${me.embers_total}</b><span>${tr('embers')}</span></div>
        <div><b>${me.embers_month || 0}</b><span>${tr('this month')}</span></div>
        <div><b>${me.venues_explored}</b><span>${me.venues_explored === 1 ? tr('place') : tr('places')}</span></div>
        <div><b>${me.total_checkins}</b><span>${tr('check-ins')}</span></div>
      </div>

      <div class="fl-card"><div class="fl-card-h">${tr("Levels")}</div>${levelLadderHtml(me)}</div>
      ${challengeCardHtml(me)}
      ${nextUpHtml(me, itemProgress(me.venue_counts || {}), STAGE_LABELS, STAGE_LO)}
      <div class="fl-card"><div class="fl-card-h">${tr("Phai's path")}</div>${phaiPathHtml(me)}</div>
      <div class="fl-card"><div class="fl-card-h">${tr("Monthly streak")}</div>${streakMonthsHtml(me)}</div>
      <div class="fl-card"><div class="fl-card-h">${tr('Badges · {a} of {b}', { a: (me.badges || []).length, b: (me.all_badges || []).length || (me.badges || []).length })}</div>${badgeProgressHtml(me)}</div>
      <div class="fl-card"><div class="fl-card-h">${tr("Avatar items")}</div>${itemProgressListHtml(me)}</div>
      ${myRankingsHtml()}
      <div class="fl-card"><div class="fl-card-h">${tr("Latest check-ins")}</div>${recentCheckinsHtml(me)}</div>
      <div class="fl-card"><div class="fl-card-h">${tr("How embers work")}</div>${emberSourcesHtml(me)}</div>

      <div class="btn-row"><button class="btn btn-back" data-back style="flex:1;">${tr('Back')}</button></div>
    </div>`);
  const sheet = document.getElementById('sheet');
  if (sheet) sheet.scrollTop = 0;
  document.querySelectorAll('#sheetInner [data-back]').forEach(b => b.addEventListener('click', openFlameSheet));
  // clicks on these rows are already wired by setSheet()'s [data-open-venue]
  // pass; binding click here too opened the venue twice (two history
  // entries, so Back needed two taps). Only the keyboard path is added here.
  document.querySelectorAll('#sheetInner .pg-recent[data-open-venue]').forEach(el => {
    el.addEventListener('keydown', e => { if (e.key === 'Enter') openVenue(el.dataset.openVenue); });
  });
}

/* ---------- "How was it?" (after a check-in, or from a venue page) ----------
   One tap from three reactions, then — if you've rated other places of the
   same kind the same way — "which did you like more?" a few times, a
   binary search for where this one sits among them (Beli's trick: ranking
   by comparison is quicker and more honest than picking a number). Saved
   by POST /api/react; becomes "your #2 café" on the venue page and Your
   rankings on You. Only for places you've checked in at. TODO(lao): the
   reaction labels and 'ເຈົ້າມັກບ່ອນໃດກວ່າ?'. */
const REACTIONS = [
  { id: 'loved', en: 'Loved it', lo: 'ມັກຫຼາຍ' },
  { id: 'fine', en: 'It was fine', lo: 'ກໍໄດ້ຢູ່' },
  { id: 'not-for-me', en: 'Not for me', lo: 'ບໍ່ແມ່ນແນວຂ້ອຍ' },
];
const REACTION_ORDER = REACTIONS.map(r => r.id);

// this person's places of one type, best first: reaction, then rank
function myRanked(type) {
  const rx = state.myReactions || {};
  return Object.entries(rx)
    .map(([id, r]) => ({ v: venueById(id), ...r }))
    .filter(x => x.v && x.v.type === type)
    .sort((a, b) => (REACTION_ORDER.indexOf(a.reaction) - REACTION_ORDER.indexOf(b.reaction))
      || ((b.rank ?? 0) - (a.rank ?? 0)));
}

function myRankOf(v) {
  const i = myRanked(v.type).findIndex(x => x.v.id === v.id);
  return i < 0 ? null : i + 1;
}

function typeOne(type) {
  return (VENUE_TYPE_META[type]?.one || tr('place')).toLowerCase();
}

// the venue page line: "You loved it · your #2 café · Change", or a nudge
// to rate a place you've been to but haven't rated
function myReactionLineHtml(v) {
  if (!state.myCounts?.[v.id]) return '';
  const r = state.myReactions?.[v.id];
  if (!r) return `<button type="button" class="vd-myrx vd-myrx-ask" data-rate-venue="${esc(v.id)}">${tr('How was it? Rate this place ›')}</button>`;
  const label = REACTIONS.find(x => x.id === r.reaction);
  const n = myRankOf(v);
  return `<div class="vd-myrx">${tr('You:')} <b>${esc(label ? pickLang(label.en, label.lo) : '')}</b>${n ? ` · ${tr('your #{n} {type}', { n, type: esc(typeOne(v.type)) })}` : ''}
    <button type="button" class="vd-myrx-change" data-rate-venue="${esc(v.id)}">${tr('Change')}</button></div>`;
}

function rxSheet(innerHtml) {
  document.querySelector('.rx-pop')?.remove();
  const ov = document.createElement('div');
  ov.className = 'wheel-pop rx-pop';
  ov.innerHTML = `<div class="wheel-sheet rx-sheet" role="dialog" aria-modal="true" aria-label="${tr('How was it?')}">
    <div class="wheel-grip"></div>${innerHtml}</div>`;
  document.body.appendChild(ov);
  requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('show')));
  return ov;
}
function rxClose(ov) { ov.classList.remove('show'); setTimeout(() => ov.remove(), 240); }

function rxVenueCard(v, attr) {
  const img = v.photos?.length ? cloudinaryUrl(v.photos[0], 400) : venueTileUri(v.short_name || v.name, v.type, true);
  return `<button type="button" class="rx-card" ${attr}>
    <img src="${esc(img)}" alt="" loading="eager"><span>${esc(v.short_name || v.name)}</span></button>`;
}

async function askHowWasIt(venueId, then) {
  const v = venueById(venueId);
  if (!v) { then?.(); return; }
  const done = () => { then?.(); };
  const ov = rxSheet(`
    <div class="wheel-head"><span class="wheel-title">${tr('How was {name}?', { name: esc(v.short_name || v.name) })}</span>
      <button type="button" class="wheel-close" aria-label="${tr('Skip')}">✕</button></div>
    <div class="wheel-body rx-body">
      ${REACTIONS.map(r => `<button type="button" class="rx-btn rx-${r.id}" data-rx="${r.id}">
        <span>${esc(pickLang(r.en, r.lo))}</span></button>`).join('')}
      <button type="button" class="rx-skip" data-rx-skip>${tr('Not now')}</button>
    </div>`);
  ov.querySelector('.wheel-close').addEventListener('click', () => { rxClose(ov); done(); });
  ov.querySelector('[data-rx-skip]').addEventListener('click', () => { rxClose(ov); done(); });
  ov.addEventListener('click', e => { if (e.target === ov) { rxClose(ov); done(); } });
  ov.querySelectorAll('[data-rx]').forEach(b => b.addEventListener('click', async () => {
    const reaction = b.dataset.rx;
    // the others in the same group, best first — where does this one go?
    const group = myRanked(v.type).filter(x => x.reaction === reaction && x.v.id !== v.id);
    let lo = 0, hi = group.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const pick = await rxCompare(ov, v, group[mid].v);
      if (pick === 'this') hi = mid;
      else if (pick === 'other') lo = mid + 1;
      else { lo = hi = mid; }                      // too close to call
      if (pick === null) { rxClose(ov); done(); return; }
    }
    const above = group[lo - 1]?.rank, below = group[lo]?.rank;
    const rank = above == null && below == null ? 0
      : above == null ? (below ?? 0) + 1
      : below == null ? above - 1
      : (above + below) / 2;
    try {
      const r = await apiFetch('/api/react', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ venue_id: v.id, reaction, rank }),
      });
      if (!r.ok) throw new Error(r.status);
      state.myReactions = { ...(state.myReactions || {}), [v.id]: { reaction, rank } };
      const n = myRankOf(v);
      showToast(n ? tr('{name} is your #{n} {type}', { name: v.short_name || v.name, n, type: typeOne(v.type) }) : tr('Saved'));
    } catch (e) {
      console.warn('[muan] reaction not saved', e);
      showToast(tr("Couldn't save that — try again from the venue page"));
    }
    rxClose(ov);
    done();
  }));
}

// one "which did you like more?" question; resolves 'this' | 'other' |
// 'same' | null (closed)
function rxCompare(ov, v, other) {
  return new Promise(resolve => {
    const sheet = ov.querySelector('.rx-sheet');
    sheet.innerHTML = `<div class="wheel-grip"></div>
      <div class="wheel-head"><span class="wheel-title">${tr('Which did you like more?')}</span>
        <button type="button" class="wheel-close" aria-label="${tr('Close')}">✕</button></div>
      <div class="wheel-body">
        <div class="rx-vs">${rxVenueCard(v, 'data-pick="this"')}<span class="rx-or">${tr('or')}</span>${rxVenueCard(other, 'data-pick="other"')}</div>
        <button type="button" class="rx-skip" data-pick="same">${tr('Too close to call')}</button>
      </div>`;
    sheet.querySelector('.wheel-close').addEventListener('click', () => resolve(null));
    sheet.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => resolve(b.dataset.pick)));
  });
}

/* ---------- "How is it right now?" (functions/api/vibe.js) ----------
   Straight after a check-in, one tap: quiet, lively or packed, and whether
   there's live music. Anyone looking at the place for the next 2 hours sees
   it, without a name (functions/api/vibes-now.js): the card's open pill
   says "Open · lively", the venue page says "Lively right now · live music
   · just now". Only people the server checked in can answer, and only for
   3 hours after that check-in. Nothing is shown for a place nobody has
   described lately — never a guess (CLAUDE.md, data integrity).
   TODO(lao): every lo string in this section. */
const CROWDS = [
  { id: 'quiet', en: 'Quiet', lo: 'ງຽບໆ' },
  { id: 'lively', en: 'Lively', lo: 'ຄຶກຄື້ນ' },
  { id: 'packed', en: 'Packed', lo: 'ຄົນແໜ້ນ' },
];
const VIBE_WHEN = { now: tr('just now'), hour: tr('in the last hour'), earlier: tr('earlier tonight') };
const VIBE_ASK_MS = 3 * 3600 * 1000;      // how long after a check-in you can answer (vibe.js)
const VIBE_SHOW_MS = 2 * 3600 * 1000;     // how long an answer is shown (vibes-now.js)
const icoMusic = (s = 14) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true" focusable="false"><path d="M9 18V6l11-2v12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.5" fill="currentColor"/><circle cx="17.5" cy="16" r="2.5" fill="currentColor"/></svg>`;

async function loadVibesNow() {
  try {
    const r = await apiFetch('/api/vibes-now');
    const d = await r.json();
    if (!d.ok) return false;
    const before = JSON.stringify(state.vibesNow || {});
    state.vibesNow = d.vibes || {};
    state.vibesAt = Date.now();
    return JSON.stringify(state.vibesNow) !== before;
  } catch (e) { return false; }
}

// what to show for a place: the server's answer, or this person's own one
// when it's newer than the last fetch (the server's copy is cached for a
// minute, and nobody wants to tap "Lively" and not see it)
function vibeFor(id) {
  const mine = state.myVibes?.[id];
  if (mine && Date.now() - mine.at < VIBE_SHOW_MS && mine.at > (state.vibesAt || 0)) {
    const age = Date.now() - mine.at;
    return { crowd: mine.crowd, live: mine.live, when: age < 20 * 60000 ? 'now' : age < 3600000 ? 'hour' : 'earlier' };
  }
  return state.vibesNow?.[id] || null;
}

function canTellVibe(id) {
  const at = state.myLast?.[id];
  return !!at && Date.now() - new Date(at).getTime() < VIBE_ASK_MS;
}

function vibeAskHtml(id) {
  const mine = state.myVibes?.[id];
  return `<div class="vibe-ask">
    <div class="vibe-ask-q">${tr('How is it right now?')}</div>
    <div class="vibe-ask-row">${CROWDS.map(c => `<button type="button" class="vibe-opt vibe-${c.id}" data-crowd="${c.id}" aria-pressed="${mine?.crowd === c.id}">
      <span>${esc(pickLang(c.en, c.lo))}</span></button>`).join('')}</div>
    <button type="button" class="vibe-live" data-live aria-pressed="${!!mine?.live}">${icoMusic(15)}<span>${tr('Live music on')}</span></button>
    <div class="vibe-ask-note" role="status">${tr('Shown to others for 2 hours, without your name.')}</div>
  </div>`;
}

function bindVibeAsk(root, id, onSaved) {
  const box = root.querySelector('.vibe-ask');
  if (!box) return;
  let crowd = state.myVibes?.[id]?.crowd || null, live = !!state.myVibes?.[id]?.live;
  const note = box.querySelector('.vibe-ask-note');
  const send = async () => {
    if (!crowd) { note.textContent = tr('Pick quiet, lively or packed first.'); return; }
    try {
      const r = await apiFetch('/api/vibe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ venue_id: id, crowd, live_music: live }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || r.status);
      state.myVibes = { ...(state.myVibes || {}), [id]: { crowd, live, at: Date.now() } };
      note.textContent = tr('Thanks, others can see it now.');
      box.classList.add('sent');
      onSaved?.();
    } catch (e) {
      console.warn('[muan] vibe not saved', e);
      note.textContent = tr("Couldn't send that. Try again.");
    }
  };
  box.querySelectorAll('[data-crowd]').forEach(b => b.addEventListener('click', () => {
    crowd = b.dataset.crowd;
    box.querySelectorAll('[data-crowd]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    send();
  }));
  box.querySelector('[data-live]').addEventListener('click', e => {
    live = !live;
    e.currentTarget.setAttribute('aria-pressed', String(live));
    if (crowd) send();
  });
}

// the venue page's "right now" block
function vibeNowHtml(v) {
  const vb = vibeFor(v.id);
  const tell = canTellVibe(v.id);
  if (!vb && !tell) return '';
  const c = vb && CROWDS.find(x => x.id === vb.crowd);
  return `<div class="vd-now">
    ${c ? `<div class="vd-now-main"><span class="vd-now-dot vd-now-${c.id}" aria-hidden="true"></span>${tr('{crowd} right now', { crowd: `<b>${esc(pickLang(c.en, c.lo))}</b>` })}${vb.live ? ` <span class="vd-now-live">${icoMusic(13)} ${tr('live music')}</span>` : ''}</div>
      <div class="vd-now-sub">${tr('From people who checked in · {when}', { when: esc(VIBE_WHEN[vb.when] || '') })}</div>`
      : `<div class="vd-now-main">${tr("You're here. How is it?")}</div>`}
    ${tell ? `<button type="button" class="vd-now-tell" data-tell-vibe>${state.myVibes?.[v.id] ? tr('Update how it is') : tr('Tell others how it is')}</button>` : ''}
  </div>`;
}

function openVibeSheet(v, then) {
  const ov = rxSheet(`
    <div class="wheel-head"><span class="wheel-title">${esc(v.short_name || v.name)}</span>
      <button type="button" class="wheel-close" aria-label="${tr('Close')}">✕</button></div>
    <div class="wheel-body">${vibeAskHtml(v.id)}
      <button type="button" class="rx-skip" data-vibe-done>${tr('Done')}</button></div>`);
  bindVibeAsk(ov, v.id);
  const close = () => { rxClose(ov); then?.(); };
  ov.querySelector('.wheel-close').addEventListener('click', close);
  ov.querySelector('[data-vibe-done]').addEventListener('click', close);
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
}

/* ---------- Regulars (functions/api/_regulars.js) ----------
   5 check-ins at one place in 180 days. Your own status shows on the
   venue page ("2 more visits to be a regular here"), the check-in that
   makes you one says so, and the place's page lists its regulars once it
   has at least 3 — names only for people who said yes (asked once, the
   first time; changeable on You). */
function regularLineHtml(v) {
  const me = state.me;
  const n = me?.visits_180?.[v.id] || 0;
  if (!n) return '';
  const need = me.regular_visits || 5;
  if ((me.regular_venues || []).includes(v.id)) {
    return `<div class="vd-reg is"><span class="vd-reg-badge">${tr('Regular')}</span>${tr("You're a regular here")}</div>`;
  }
  return `<div class="vd-reg">${tr('{n} to be a regular here', { n: plural(need - n, 'more visit', 'more visits') })} <span class="vd-reg-n">· ${tr('{a} of {b} in 6 months', { a: n, b: need })}</span></div>`;
}

function regularsListHtml(r, v) {
  if (!r || !r.count) return '';
  let shown = r.shown || [];
  let count = r.count;
  // the list is cached for up to 10 minutes (venue-stats.js); someone who
  // has just said "show my name" should see it straight away
  const me = state.me;
  if (v && me?.show_regular && (me.regular_venues || []).includes(v.id) && !shown.some(p => p.handle === me.handle)) {
    shown = [{ handle: me.handle, avatar_url: me.avatar_url || null }, ...shown];
    count = Math.max(count, shown.length);
  }
  const rest = Math.max(0, count - shown.length);
  const face = p => p.avatar_url
    ? `<img src="${esc(cloudinaryAvatarUrl(p.avatar_url, 64))}" alt="" width="28" height="28" loading="lazy" decoding="async">`
    : `<span class="regs-init" aria-hidden="true">${esc((p.handle || '?').slice(0, 1).toUpperCase())}</span>`;
  return `<div class="busy-card regs-card">
    <div class="busy-h">${tr('Regulars')}</div>
    <div class="regs-row">
      ${shown.map(p => `<span class="regs-p">${face(p)}<span>${esc(p.handle)}</span></span>`).join('')}
      ${rest > 0 ? `<span class="regs-more">${shown.length ? tr('+{n} more', { n: rest }) : plural(rest, 'regular', 'regulars')}</span>` : ''}
    </div>
    <div class="busy-sub">${LANG === 'lo' ? tr('{n} people come back here often', { n: count }) : `${plural(count, 'person comes', 'people come')} back here often`} · ${tr('5 visits in 6 months makes you a regular')}</div>
  </div>`;
}

const REG_ASKED_KEY = 'psd-regular-asked';
function askRegularVisibility(venueName, then) {
  try { localStorage.setItem(REG_ASKED_KEY, '1'); } catch (e) {}
  const handle = state.me?.handle || tr('your name');
  const ov = rxSheet(`
    <div class="wheel-head"><span class="wheel-title">${tr("You're a regular at {name}", { name: esc(venueName) })}</span>
      <button type="button" class="wheel-close" aria-label="${tr('Close')}">✕</button></div>
    <div class="wheel-body rx-body">
      <p class="reg-ask-p">${tr('Show {name} on its Regulars list? Anyone looking at the place will see it. You can change this on You any time.', { name: `<b>${esc(handle)}</b>` })}</p>
      <button type="button" class="rx-btn rx-loved" data-reg="1"><span>${tr('Show my name')}</span><span>${tr("On every place I'm a regular at")}</span></button>
      <button type="button" class="rx-btn" data-reg="0"><span>${tr('Keep it private')}</span><span>${tr('You stay a regular, just unnamed')}</span></button>
    </div>`);
  const done = () => { rxClose(ov); then?.(); };
  ov.querySelector('.wheel-close').addEventListener('click', done);
  ov.addEventListener('click', e => { if (e.target === ov) done(); });
  ov.querySelectorAll('[data-reg]').forEach(b => b.addEventListener('click', async () => {
    const show = b.dataset.reg === '1';
    if (show) await setShowRegular(true);
    done();
  }));
}

async function setShowRegular(show) {
  try {
    const r = await apiFetch('/api/me/regular-visibility', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ show }),
    });
    if (!r.ok) throw new Error(r.status);
    if (state.me) state.me.show_regular = show;
    showToast(show ? tr('Your name shows on Regulars lists') : tr('Your name is hidden from Regulars lists'));
    return true;
  } catch (e) {
    showToast(tr("Couldn't change that. Try again."));
    return false;
  }
}

/* This month's challenge (functions/api/_challenges.js): one at a time,
   the same for everyone, +50 embers once. Shown on You and Progress. */
function challengeCardHtml(me) {
  const c = me.challenge;
  if (!c) return '';
  const end = c.ends ? new Date(new Date(c.ends).getTime() - 1) : null;
  const daysLeft = end ? Math.max(0, Math.ceil((end - Date.now()) / 86400000)) : null;
  return `<div class="fl-card fl-card-challenge${c.done ? ' done' : ''}">
    <div class="ch-top">
      <span class="ch-label">${tr("This month's challenge")}</span>
      <span class="ch-reward">${c.done ? tr('done') : `+${c.embers} ${tr('embers')}`}</span>
    </div>
    <div class="ch-title">${esc(pickLang(c.title, c.title_lo))}</div>
    ${c.done
      ? `<div class="ch-sub">${tr('Done — {n} embers added. A new one starts next month.', { n: c.embers })}</div>`
      : `${goalBarHtml(c.have / c.need)}<div class="ch-sub">${tr('{a} of {b}', { a: c.have, b: c.need })}${daysLeft !== null ? ` · ${tr('{n} left', { n: plural(daysLeft, 'day', 'days') })}` : ''}</div>`}
  </div>`;
}

// "Your rankings" on You: your top three of each kind
function myRankingsHtml() {
  const types = ['bar', 'cafe', 'restaurant', 'venue'].map(t => ({ t, list: myRanked(t).slice(0, 3) })).filter(x => x.list.length);
  if (!types.length) return '';
  return `<div class="fl-card fl-card-rankings">
    <div class="fl-card-h">${tr('Your rankings')}</div>
    ${types.map(({ t, list }) => `
      <div class="rk-type">${esc(VENUE_TYPE_META[t]?.label || t)}</div>
      ${list.map((x, i) => `<button type="button" class="rk-row" data-open-venue="${esc(x.v.id)}">
        <span class="rk-n">${i + 1}</span><span class="rk-name">${esc(x.v.short_name || x.v.name)}</span>
        <span class="rk-rx">${esc((rx => rx ? pickLang(rx.en, rx.lo) : '')(REACTIONS.find(r => r.id === x.reaction)))}</span></button>`).join('')}`).join('')}
    <div class="pg-note">${tr('From your "How was it?" answers. Rate a place from its page any time.')}</div>
  </div>`;
}

function renderFlameSheetBody(me, flameHtml, myVenuesResult = { ok: true, venues: [] }, pendingVenuesResult = { ok: true, venues: [] }) {
  const stageLabels = STAGE_LABELS;
  const stageLo = { ember:'ຖ່ານໄຟ', flicker:'ໄຟວິບວັບ', flame:'ແປວໄຟ', blaze:'ໄຟລຸກ', naga:'ໄຟນາກ' };
  const heatLines = {
    cold: tr('your flame has cooled — a night out relights it'),
    glowing: tr('still glowing'),
    warm: tr('burning steady'),
    burning: tr('burning bright'),
    roaring: tr('roaring') + ' 🔥'
  };

  const monthName = monthNameL(new Date().getMonth());
  const avatarIndex = localStorage.getItem('muan-avatar');
  const items = itemProgress(me.venue_counts || {});
  // the one branch the whole screen turns on — see FLAME_INVITE_BELOW
  const inviting = me.total_checkins < FLAME_INVITE_BELOW;

  /* Nov 2026: simplified. You is now who you are, your level, this
     month's challenge, your places and your saved list. Everything else
     (badges, avatar items, Next up, rankings, Phai's path, streak months,
     how embers work) lives one tap away on Progress, where people who
     want detail go looking for it. flameCardHtml(), identityCardHtml() and
     nextUpHtml() stay in the file; Progress still uses nextUpHtml(). */
  setSheet(`
    <div class="fl-wrap">

      ${profileHeaderHtml(me, avatarIndex, items)}

      ${inviting
        ? flameInviteHtml(flameHtml, me.total_checkins)
        : levelCardHtml(me, flameHtml, monthName)}

      ${yearRecapCardHtml(me)}
      ${challengeCardHtml(me)}
      ${recapCardHtml(me)}
      ${yourCityHtml(me)}
      <div class="fl-card fl-card-friends" data-friends-card><div class="fl-card-h">${tr('Friends')}</div><div class="fl-city-empty">…</div></div>
      <div class="fl-card fl-card-board" data-board-card><div class="fl-card-h">${tr('Out most this month')}</div><div class="fl-city-empty">…</div></div>
      ${savedCardHtml()}

      <div class="fl-links">
        ${!myVenuesResult.ok ? `
        <div class="fl-fetch-error">
          ${tr("Couldn't load your venues.")}
          <button type="button" class="fl-retry" data-retry-flame>${tr('Try again')}</button>
        </div>` : myVenuesResult.venues.length ? `
        <div class="fl-manage">
          <div class="fl-manage-h">${tr('Manage your venue')}</div>
          ${myVenuesResult.venues.map(v => `<button class="fl-manage-item" data-manage-venue="${v.id}">
              <span>${esc(v.short_name || v.name)}${v.pin_status === 'pending' ? `<span class="fl-manage-pending"> · ${tr('under review')}</span>` : ''}${v.pin_status === 'listed' ? `<span class="fl-manage-pending"> · ${tr('listed, map pin coming')}</span>` : ''}${v.pin_status === 'rejected' ? `<span class="fl-manage-rejected"> · ${tr('rejected')}</span>` : ''}</span><span class="fl-manage-arrow">›</span>
            </button>`).join('')}
        </div>` : ''}

        <button class="fl-avatar-link fl-support-link" data-support>${tr('Linshdee Support')}<span class="fl-support-dot" data-support-dot hidden></span></button>
        <button class="fl-avatar-link" data-list-venue>${tr('+ List your venue')}</button>

        ${me.is_admin ? `<button class="fl-avatar-link fl-support-link" data-support-inbox>${tr('Support inbox')}<span class="fl-support-n" data-support-inbox-n hidden></span></button>` : ''}
        ${me.is_admin ? `<div class="fl-clicks" data-clicks hidden></div>` : ''}
        ${me.is_admin ? `<button class="fl-avatar-link" data-venues-refresh>${tr('Refresh venue list now')}</button>` : ''}
        ${me.is_admin ? (pendingVenuesResult.ok
          ? `<button class="fl-avatar-link" data-admin-pending>${tr('Venue submissions ({n})', { n: pendingVenuesResult.venues.length })}</button>`
          : `<button class="fl-avatar-link" data-retry-flame>${tr("Pending venues — couldn't load, tap to retry")}</button>`
        ) : ''}
      </div>

      <div class="btn-row"><button class="btn btn-back" data-home style="flex:1;">${tr('Done')}</button></div>
      <button class="fl-signout" data-sign-out>${tr('Sign out')}</button>
      <p class="fl-legal"><a href="legal/privacy.html" target="_blank" rel="noopener">${tr('Privacy Policy')}</a> · <a href="legal/terms.html" target="_blank" rel="noopener">${tr('Terms of Use')}</a> · <button type="button" class="fl-delete-link" data-delete-account>${tr('Delete account')}</button></p>
    </div>
  `);
  const sheet = document.getElementById('sheet');
  if (sheet) sheet.scrollTop = 0;
  pauseFlameIfReducedMotion();
  bindSavedCard(document.getElementById('sheetInner'));
  document.querySelector('[data-share-recap]')?.addEventListener('click', () => shareRecap(me));
  document.querySelector('[data-open-year]')?.addEventListener('click', () => openYearRecap(me));
  document.querySelector('[data-open-progress]')?.addEventListener('click', () => openProgressSheet(me));
  // the Top lists mark places you've been (topRowHtml()) from this
  state.myCounts = me.venue_counts || {};
  state.myReactions = me.reactions || {};
  state.myLast = me.venue_last || {};
  state.me = me;
  document.querySelector('[data-go-map]')?.addEventListener('click', goToMap);
  document.querySelector('[data-sign-out]')?.addEventListener('click', signOut);
  document.querySelector('[data-delete-account]')?.addEventListener('click', () => openDeleteAccount(me));
  loadFriendsCard(document.getElementById('sheetInner'));
  loadBoardCard(document.getElementById('sheetInner'));
  usePendingFriendCode(true);
  document.querySelector('[data-show-regular]')?.addEventListener('change', async e => {
    const box = e.currentTarget;
    try { localStorage.setItem(REG_ASKED_KEY, '1'); } catch (err) {}
    if (!(await setShowRegular(box.checked))) box.checked = !box.checked;
  });

  /* The avatar picker and the profile-photo upload are js/avatar.js now, so
     their handlers cannot be attached until it has loaded. openFlameSheet()
     kicked that load off at the same moment it started the /api/me round
     trip this screen is rendered from (same trick as loadGoogleSignIn()), so
     by here it is normally already resolved and this .then() runs in the
     same task — but it is a promise either way, so the screen paints first
     and these three controls go live a moment later rather than the whole
     screen waiting on 6KB. */
  const pfpErr = document.getElementById('pfpErr');
  withChunk('avatar', () => {
    document.querySelector('[data-open-avatar]')?.addEventListener('click', openAvatarSheet);
    document.querySelector('[data-remove-pfp]')?.addEventListener('click', removeAvatarPhoto);
    wirePfpUpload();
  }, pfpErr);

  /* js/owner.js is the big one (53KB) and most people who open You are not
     owners, so it is NOT fetched just because this screen rendered. It is
     fetched on the tap, and prefetched only for the people who have a button
     that needs it — an owner with venues, or an admin with a pending queue.
     For them it is warm by the time they reach it; for everyone else it is
     never downloaded at all. */
  const listBtn = document.querySelector('[data-list-venue]');
  const manageBtns = document.querySelectorAll('[data-manage-venue]');
  const adminBtn = document.querySelector('[data-admin-pending]');
  if (manageBtns.length || adminBtn) loadChunk('owner').catch(() => {});

  // the third argument is the button itself: js/owner.js is the one chunk
  // fetched on the tap rather than prefetched, so it is also the one whose
  // failure a person is actually standing in front of waiting for
  listBtn?.addEventListener('click', () => withChunk('owner', () => openVenueSubmitForm(), listBtn));
  manageBtns.forEach(el => el.addEventListener('click', () => {
    const v = myVenuesResult.venues.find(mv => mv.id === el.dataset.manageVenue);
    if (v) withChunk('owner', () => openVenueEditor(v), el);
  }));
  adminBtn?.addEventListener('click', () => withChunk('owner', () => openAdminPendingSheet(pendingVenuesResult.venues), adminBtn));
  const supBtn = document.querySelector('[data-support]');
  supBtn?.addEventListener('click', () => withChunk('support', () => openSupportHome(), supBtn));
  const inboxBtn = document.querySelector('[data-support-inbox]');
  inboxBtn?.addEventListener('click', () => withChunk('support', () => openSupportInbox(), inboxBtn));
  refreshSupportBadge();
  // admin: drop the hour-long edge copy of /api/venues after an edit made
  // straight in the D1 console (functions/api/venues-refresh.js), then load
  // the fresh list here too so Kar can check it at once
  const refreshBtn = document.querySelector('[data-venues-refresh]');
  refreshBtn?.addEventListener('click', async () => {
    refreshBtn.disabled = true;
    try {
      const r = await apiFetch('/api/venues-refresh', { method: 'POST' });
      const d = await r.json().catch(() => null);
      if (!d?.ok) throw new Error(d?.error || r.status);
      const live = await apiFetch('/api/venues').then(x => x.json());
      refreshVenuesFromLive(live);
      showToast(tr('Venue list refreshed'));
    } catch (e) {
      console.warn('venues-refresh failed', e);
      showToast(tr("Couldn't refresh — try again"));
    } finally {
      if (refreshBtn.isConnected) refreshBtn.disabled = false;
    }
  });
  // admin: clicks on the ad/bio short links (linshdee.com/tt etc.)
  const clicksEl = document.querySelector('[data-clicks]');
  if (clicksEl) apiFetch('/api/clicks').then(r => r.json()).then(d => {
    if (!d?.ok || !clicksEl.isConnected) return;
    clicksEl.textContent = d.sources.length
      ? tr('Link clicks, last 7 days: {list}', { list: d.sources.map(x => `${x.src} ${x.d7}`).join(' · ') })
      : tr('No link clicks yet (linshdee.com/tt, /fb, /ig)');
    clicksEl.hidden = false;
  }).catch(() => {});
  // both the "couldn't load your venues" and "pending venues couldn't load"
  // states retry the same way: re-run the whole fetch+render cycle, since
  // both come from the same Promise.all in openFlameSheet()
  document.querySelectorAll('[data-retry-flame]').forEach(el => el.addEventListener('click', openFlameSheet));
}

/* The venue owner dashboard, the admin pending queue and the photo
   uploader that used to sit here are now js/owner.js — see loadChunk()
   further up for why and for the rules that keep the split safe. */

function bindTheme() {
  document.getElementById('themeBtn').addEventListener('click', () => {
    // light (the default) → dark → auto (follows the clock) → light
    const order = ['light', 'dark', 'auto'];
    const cur = themePref();
    try { localStorage.setItem('muan-theme', order[(order.indexOf(cur) + 1) % 3]); } catch (e) {}
    applyTheme();
  });
  setInterval(applyTheme, 60000);
}

/* ---------- map ---------- */
// MAPLIBRE HAZARD (mobile three-screen shell): #map is created once, here,
// and its container is NEVER display:none'd or resized while off-screen —
// on Home/You/any pushed-over detail view, #sheet simply sits above it in
// z-order at the same full #app size #map already has on every screen, so
// #map's own dimensions never change and there's nothing to go blank. The
// state.map.resize() call on the Map nav tap (see boot()) is a defensive
// measure for real viewport drift while covered (mobile browser chrome
// collapsing, safe-area changes) rather than a fix for a hide/show resize —
// there is no hide/show of #map itself in this design.
function initMap() {
  state.map = new maplibregl.Map({
    container: 'map',
    center: [VIENTIANE.lng, VIENTIANE.lat],
    zoom: 14,
    minZoom: MAP_BOUNDS.minZoom,
    maxBounds: MAP_BOUNDS.maxBounds,
    attributionControl: { compact: true },
    style: mapStyle(state.theme),
  });
  state.map.on('style.load', () => {
    if (state.theme === 'light' && state.map.getLayer('water')) {
      state.map.setPaintProperty('water', 'fill-color', '#CBD9DC');
    }
    if (state.theme === 'light') {
      // Positron's own road colours are already near-white (#fdfdfd fills,
      // #ddd/#e6e6e6 casings) — the milky canvas filter was pushing them
      // the rest of the way into the cream background. Recolour at the
      // source instead of relying on the filter to leave them visible.
      const roadLayers = state.map.getStyle().layers.filter(l =>
        l.type === 'line' && /road|street|highway|motorway|trunk|primary|secondary|tertiary|minor|service|path/i.test(l.id));
      roadLayers.forEach(l => {
        try {
          state.map.setPaintProperty(l.id, 'line-color', '#C9BCA4');
          // nudge minor/service/path roads a touch wider so the recolour
          // actually reads at low zoom instead of staying a hairline
          if (/minor|service|path|residential/i.test(l.id)) {
            state.map.setPaintProperty(l.id, 'line-width', [
              'interpolate', ['linear'], ['zoom'],
              12, 0.6,
              14, 1.1,
              16, 2.2
            ]);
          }
        } catch (e) { console.warn('[muan] road layer', l.id, e.message); }
      });
      // road_minor_fill/road_service_fill/road_path only start at minzoom
      // 15 while their _case casing starts at 13 — between 13 and 15 minor
      // roads are casing-only and visibly "pop in" solid at 15. Bring the
      // fill's minzoom down to meet the casing's (13.5, not 13 — the casing
      // itself doesn't exist below 13, and 13 is still an arterials-only
      // zoom by design) so the character doesn't change mid-zoom.
      const LOWER = ['road_minor_fill', 'road_service_fill', 'road_path'];
      LOWER.forEach(id => {
        if (!state.map.getLayer(id)) return;
        const l = state.map.getLayer(id);
        state.map.setLayerZoomRange(id, 13.5, l.maxzoom ?? 24);
      });
    }
    /* NOT theme-scoped, unlike the two blocks above. Those are colour fixes
       for Positron's near-white palette and Dark Matter needs neither. This
       one is about how much text sits under our own markers, which is the
       same question in both themes — and it became load-bearing on night the
       moment night stopped being a raster basemap (see DARK_STYLE_URL).
       Positron and Dark Matter are the same style with different paint:
       93 layers each, 27 symbol layers each, identical ids, and the same
       seven matched here (place_hamlet, place_suburbs, place_villages,
       poi_stadium, poi_park, roadname_minor, housenumber). Left light-only,
       the switch to vector would have handed the night map seven label
       layers the raster tiles never showed — fixing the watermark and
       regressing the legibility in the same change. */
    {
      const symbolLayers = state.map.getStyle().layers.filter(l => l.type === 'symbol');
      const NOISY = ['place_hamlet','place_village','place_suburb','place_suburbs',
                     'poi','poi_r','housenumber','roadname_minor'];
      symbolLayers.forEach(l => {
        if (NOISY.some(n => l.id.startsWith(n))) {
          state.map.setLayoutProperty(l.id, 'visibility', 'none');
        }
      });
    }
    // setStyle() (theme change) wipes any runtime-added source/layers —
    // redraw the route (with the correct casing colour for the new theme)
    // if one was showing when the style swapped
    if (state.currentRouteGeometry) drawRouteLayers(state.currentRouteGeometry);
  });
  // markers are DOM elements MapLibre positions over the map — they don't
  // need tiles to have loaded, so they must not be stuck waiting solely on
  // 'load' (which may never fire on a CDN outage/blocked domain/ad-blocker).
  // renderMarkersOnce() guards against running twice if 'load' does still
  // fire after the fallback timer already rendered them
  let markersDone = false;
  function renderMarkersOnce() {
    if (markersDone) return;
    markersDone = true;
    renderMarkers();
    updateUserMarker();   // no-op unless a fix landed while the map was still loading
  }
  state.map.on('load', () => {
    state.map.resize();
    requestAnimationFrame(() => {
      state.map.resize();
      renderMarkersOnce();
      // pending venues have no lat/lng to extend the bounds with — see
      // renderMarkers()'s comment above
      // The first view frames the central cluster: venues within 6 km of
      // the city centre. One far-out pin (a place 20 km up the road) used
      // to stretch the bounds so far that the whole cluster sat squeezed
      // into a corner. Those venues still have their markers; they're
      // just not part of the opening frame.
      const all = state.venues.filter(v => v.lat != null && v.lng != null);
      const central = all.filter(v => haversine(VIENTIANE, v) <= 6000);
      const placed = central.length > 1 ? central : all;
      if (placed.length > 1) {
        const b = new maplibregl.LngLatBounds();
        placed.forEach(v => b.extend([v.lng, v.lat]));
        state.map.fitBounds(b, { padding: { top: 90, bottom: 60, left: 70 + sheetCover(), right: 70 }, maxZoom: 14.5 });
      }
    });
  });
  setTimeout(renderMarkersOnce, 8000);
  state.map.on('zoom', () => {
    document.getElementById('map').classList.toggle('labels-hidden', state.map.getZoom() < 12.2);
  });
  state.map.on('zoomend', () => scheduleLabelCrowding());
  state.map.on('moveend', () => { scheduleLabelCrowding(); updateMapPeek(); });
  state.map.on('click', (e) => {
    if (e.originalEvent.target.closest('.marker')) return;
    if (state.selectedId) { stopTracking(); goHome(); }
    if (window.innerWidth < 768) toggleSheet(true);
  });
}

// below this zoom, markers simplify to dots (see pinSVG(), updateLabelCrowding())
const DOT_ZOOM_THRESHOLD = 14;

/* both the teardrop pin and the low-zoom dot are always drawn into the SAME
   fixed-size svg (width/height never change between them — only these two
   <g> layers' opacity crossfades, driven by .marker.zoom-dot/.selected in
   style.css) so .marker's own box can never change size or shift position.
   See updateLabelCrowding() for what toggles .zoom-dot. */
/* map labels are one nowrap line centred under the pin, so a long name has
   nowhere to go but sideways: a 60-character name with no short_name drew a
   327px label, 95px past the right edge of a 390px screen, over every pin
   beside it. Cut in JS rather than with CSS overflow — a clip box would also
   clip .m-label's text-shadow halo and the day theme's 1px outline. The
   full name is on the venue sheet one tap away. 22 is the longest
   short_name in data/venues.json ("KOKKOK Mega Mall", 16) plus room. */
const MARKER_LABEL_MAX = 22;
// the name a venue goes by on small labels (map pins, wheel slices, event
// cards): its Lao name in Lao mode when it has one, else the short English.
function shownName(v) {
  return (LANG === 'lo' && (v.name_lo || '').trim()) || v.short_name || v.name || '';
}
// cut s to at most n characters plus "…", never leaving a Lao vowel or
// tone mark (they sit on the consonant before them) cut off from its base,
// nor a leading vowel (ເ ແ ໂ ໃ ໄ, written before the consonant it goes
// with) stranded at the end
function clipName(s, n) {
  if (s.length <= n) return s;
  let i = n - 1;
  while (i > 1 && /[\u0EB1\u0EB4-\u0EBC\u0EC8-\u0ECD]/.test(s[i])) i--;
  return s.slice(0, i).replace(/[\s\u0EC0-\u0EC4]+$/, '') + '…';
}

function markerLabel(v) {
  return clipName(shownName(v), MARKER_LABEL_MAX);
}

function pinSVG(color, scale, variant) {
  const s = 30 * scale;
  const badge = variant === 'event'
    ? `<circle class="pin-dot" cx="62" cy="15" r="5" fill="var(--flame)" stroke="var(--ink)" stroke-width="2">
      <animate attributeName="r" values="5;6.2;5" dur="2.4s" repeatCount="indefinite"/>
    </circle>`
    : variant === 'pick'
    ? `<circle class="pin-dot" cx="62" cy="15" r="5" fill="var(--gold)" stroke="var(--ink)" stroke-width="2"/>`
    : '';

  // dot is centred on (36, 80) — as close as possible to the pin's own tip
  // (36, 84) without the pick ring's outer edge clipping against the
  // viewBox's bottom edge (0 0 72 88); at rendered size that's a ~2px
  // difference, imperceptible under the 150ms opacity crossfade, and every
  // variant shares the same coordinate so the ring stays concentric with the dot
  const dotFill = variant === 'event' ? 'var(--flame)' : color;
  const dotClass = variant === 'event' ? 'dot-mark dot-event' : 'dot-mark';
  const dotPickRing = variant === 'pick'
    ? `<circle cx="36" cy="80" r="7" fill="none" stroke="var(--gold)" stroke-width="1.5"/>`
    : '';

  return `<svg width="${s}" height="${s * 1.2}" viewBox="0 0 72 88">
    <g class="pin-layer">
      <path d="M36 4 C18 4 6 17 6 33 C6 52 26 70 36 84 C46 70 66 52 66 33 C66 17 54 4 36 4 Z" fill="${color}"/>
      <circle cx="36" cy="32" r="13" fill="#131019"/>
      ${badge}
    </g>
    <g class="dot-layer">
      ${dotPickRing}
      <circle class="${dotClass}" cx="36" cy="80" r="5" fill="${dotFill}" stroke="var(--ink)" stroke-width="2"/>
    </g>
  </svg>`;
}

/* the negative-space flame's fill must match whatever surface the mark sits
   on (splash background, pill background, etc.) — never hardcode it */
// The ຫຼິ້ນໃສດີ marker tag as a small header logo: letters only (the
// underline, route and pin are too fine at this size). Two files, one per
// theme; css/style.css hides the one not in use. Source: design/brand/.
function brandTagHtml(cls = '') {
  return `<span class="brand-tag ${cls}"><img class="tag-night" src="assets/tag-night.svg" alt="ຫຼິ້ນໃສດີ Linshdee" width="88" height="40" draggable="false">` +
    `<img class="tag-day" src="assets/tag-day.svg" alt="ຫຼິ້ນໃສດີ Linshdee" width="88" height="40" draggable="false"></span>`;
}

// The app icon's mark since Dec 2026: the coral pin with the ຫ from the
// ຫຼິ້ນໃສດີ tag inside (assets/logo.svg is the same drawing on an ink
// square). negativeFill is the letter's small offset shadow, matched to
// whatever surface the mark sits on.
const MARK_HO = '<path d="M232 606C220 594 214 583 212 571C211 568 211 566 215 558C226 531 247 504 289 460C327 419 337 405 341 392C343 381 340 377 328 378C312 379 284 391 266 405C258 412 251 419 251 423C251 425 256 424 266 421C274 418 296 413 298 413C303 413 285 431 274 438C260 445 225 459 220 459C218 459 218 460 216 438C215 430 214 423 214 422C212 416 232 392 250 378C279 354 319 336 342 336C354 336 372 344 378 353C385 363 388 377 384 387C379 405 368 420 324 477C302 505 278 541 278 545C278 547 283 546 295 543C348 530 401 486 427 435C429 431 431 427 431 427C431 427 427 426 422 426C411 426 404 424 399 420C395 416 395 416 395 411C395 401 398 394 407 380C413 372 429 354 436 348L440 345L446 346C454 348 458 349 463 353C466 356 472 367 472 371C472 374 474 374 482 369C511 350 545 336 556 337C568 338 585 350 591 362C599 378 599 387 589 408C583 422 555 467 530 502C527 506 522 515 518 521C514 527 505 542 498 553C490 564 480 581 475 589C465 605 463 607 461 603C460 602 459 601 457 600C455 599 453 597 449 590C447 585 444 580 444 579C444 578 460 548 499 479C533 418 536 414 539 406C542 400 544 389 543 389C541 389 528 392 522 394C513 397 496 405 480 412L466 419L463 429C450 468 423 511 395 538C360 573 303 602 255 611C240 614 241 614 232 606ZM436 396L446 390L446 384L446 376L443 377C436 377 422 392 422 399C422 403 423 403 436 396Z"/><path d="M336 691C333 686 330 680 330 679C330 677 333 674 359 645C374 628 378 622 378 616C378 612 378 612 373 613C368 613 359 616 355 620C352 622 353 625 357 625C365 625 357 632 340 640C327 647 324 647 325 644C326 642 327 637 328 632C330 623 331 621 334 617C349 599 380 585 394 589C398 590 404 596 406 600C407 602 408 603 408 603C408 603 413 600 418 598C423 595 430 593 432 592C444 591 452 604 450 619C449 627 450 632 454 632C461 632 474 622 496 601C513 584 524 576 524 580C524 582 514 600 510 607C502 619 494 629 484 640C467 656 453 666 439 670L433 671L429 668C420 662 417 652 420 632C421 628 421 624 421 624C418 624 402 635 396 641C395 642 390 649 386 655C371 674 347 700 343 700C343 700 339 696 336 691Z"/>';
function logoMark(size, negativeFill) {
  return `<svg width="${size}" height="${Math.round(size * 83 / 68)}" viewBox="16 9 68 83" aria-hidden="true">
    <path d="M50 9C30.7 9 16 23.3 16 41.5C16 62 38 79 50 92C62 79 84 62 84 41.5C84 23.3 69.3 9 50 9Z" fill="var(--flame)"/>
    <g transform="translate(27.00 22.42) scale(0.1186) translate(-211 -336)"><g fill="${negativeFill}" transform="translate(7 8)">${MARK_HO}</g><g fill="#F5F1E8">${MARK_HO}</g></g>
  </svg>`;
}

function icoLocate(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r="8.5"/>
    <path d="M12 1v3M12 20v3M1 12h3M20 12h3"/></svg>`;
}
function icoSun(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4.5"/>
    <path d="M12 2v2M12 20v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M2 12h2M20 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/></svg>`;
}
function icoMoon(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5Z"/></svg>`;
}
// weather widget glyphs (weatherWidgetHtml() below) — same stroke-icon style
// as icoSun/icoMoon above, not emoji. Five categories only (see
// weatherCategory()): clear reuses icoSun/icoMoon picked by is_day, these
// four cover partly-cloudy/cloudy/rain/thunder.
function icoPartlyCloudy(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="3"/>
    <path d="M8 2.5v1.4M13 5.5l-1 1M3 5.5l1 1" stroke-linecap="round"/>
    <path d="M9 19h9a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 8.6 10.2 3.5 3.5 0 0 0 9 19Z"/></svg>`;
}
function icoCloud(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 9.1 4 4 0 0 0 7 18Z"/></svg>`;
}
function icoRain(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 14h9a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 5.1 4 4 0 0 0 7 14Z"/>
    <path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/></svg>`;
}
function icoThunder(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 13h9a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 4.1 4 4 0 0 0 7 13Z"/>
    <path d="M13 13l-3 5h3l-2 4"/></svg>`;
}
// WMO weather_code (https://open-meteo.com/en/docs, "WMO Weather interpretation
// codes") collapsed to the five glyphs above — a code-per-glyph table isn't
// worth it here, this is decoration for a 96px card, not a forecast app.
// Snow codes fall into 'rain' too: Vientiane's forecast is never going to
// return one, and if Open-Meteo's model ever did something is more wrong
// than which icon shows.
function weatherCategory(code) {
  if (code === 0) return 'clear';
  if (code === 1 || code === 2) return 'partly-cloudy';
  if (code === 3 || code === 45 || code === 48) return 'cloudy';
  if (code === 95 || code === 96 || code === 99) return 'thunder';
  return 'rain';
}
function weatherIconHtml(cat, isDay, size) {
  if (cat === 'clear') return isDay ? icoSun(size) : icoMoon(size);
  if (cat === 'partly-cloudy') return icoPartlyCloudy(size);
  if (cat === 'cloudy') return icoCloud(size);
  if (cat === 'thunder') return icoThunder(size);
  return icoRain(size);
}
// The dry widget's condition word is Lao now, not English — the whole
// header above it is Lao-first (see the `sub` const in renderHomeSheet()),
// and "clear" was the one English word wedged into that block. Only the
// three dry categories are here: rain and thunder never reach this map,
// they go down weatherWidgetHtml()'s rain branch, which has its own
// already-reviewed Lao (ຝົນຕົກຢູ່ / ຝົນອາດຕົກ).
//
// TODO(lao): every string in this map needs a native-speaker check before
// it can be treated as verified — they are first-pass words, not confirmed
// copy. Each carries the English it is meant to say, so a wrong one is
// corrected here in one line rather than by rebuilding the widget. This
// replaced a WEATHER_LABELS map of exactly those English words, which had
// no other caller once the widget went Lao and so went with it.
const WEATHER_LABELS_LO = {
  clear: 'ແຈ້ງ',                    // TODO(lao): check — intended "clear/bright"
  'partly-cloudy': 'ມີເມກບາງສ່ວນ',  // TODO(lao): check — intended "partly cloudy"
  cloudy: 'ມີເມກ',                  // TODO(lao): check — intended "cloudy/overcast"
};
const WEATHER_LABELS_EN = { clear: 'clear', 'partly-cloudy': 'partly cloudy', cloudy: 'cloudy' };

// at or above this, the temperature is the story and the sky is not
const HOT_C = 33;

// the second line of the dry widget: what the weather means for going out.
// "26° clear" is a fact nobody acts on; this is the sentence that fact was
// standing in for, which is the only reason the widget is worth a glance.
//
// Order matters. Heat outranks the sky — 34° under a clear sky is not "fine
// for sitting outside", it is too hot to walk far, and that is true whether
// the sun is out or behind cloud. Below HOT_C, only a genuinely clear sky
// gets the encouraging line, split day/night because a rooftop after dark
// and a pavement table at noon are different invitations.
//
// 'partly-cloudy' deliberately reads as cloudy, not clear: WMO folds both
// "mainly clear" and "partly cloudy" into it (see weatherCategory()), so
// half of what lands here genuinely is cloud, and "mild out" is never wrong
// for either — while "fine for sitting outside" under thickening cloud is.
// One line to move it if that turns out too cautious in practice.
//
// No lower temperature bound: Vientiane's cool season still sits well above
// anywhere "fine for sitting outside" stops being true, and inventing a
// cold threshold would mean inventing the copy that goes with it.
function weatherReadHtml(cat, tempC, isDay) {
  if (tempC >= HOT_C) return tr('too hot to walk far');
  // "looks": the sky here is Open-Meteo's grid model, not an observation —
  // see the note on rainPartOfDay() below for why that matters in Vientiane.
  if (cat === 'clear') return isDay ? tr('looks fine for sitting out') : tr('looks like a rooftop night');
  return tr('mild out');
}
// "8pm", not "20:00" or "8:00pm" — matches the one-line, glance-length copy
// the card is built for
const formatHour12 = h => LANG === 'lo' ? `${h % 24}:00` : `${h % 12 === 0 ? 12 : h % 12}${h >= 12 ? 'pm' : 'am'}`;
// the rain line names a stretch of the day, not an hour (see
// weatherWidgetHtml()). The forecast window is six hours, so a start hour
// can be past midnight: an hour earlier in the clock than now, but 5am or
// later, is tomorrow morning, and "this morning" at 11pm would be wrong.
function rainPartOfDay(h, nowH = new Date().getHours()) {
  if (h < nowH && h >= 5) return tr('early tomorrow');
  if (h >= 5 && h < 12) return tr('this morning');
  if (h >= 12 && h < 17) return tr('this afternoon');
  if (h >= 17 && h < 21) return tr('this evening');
  return tr('tonight');
}
// state.weather is either a trimmed {ok:true, ...} body or null — boot()'s
// fetch hasn't resolved yet, or failed. Either way, rendering nothing here
// is the entire failure/absence UI: no placeholder, no error text, no
// reserved space. This is a normal in-flow element (.weather-bar in
// style.css) sitting at the right-hand end of the Home subhead's row
// (.s-subrow — see renderHomeSheet()) — when this returns '', the row is
// simply the subhead on its own, with nothing sitting there empty.
// 50% is a judgment call, not a value Open-Meteo hands back pre-labeled —
// "more likely than not", which is the point at which a forecast is worth
// changing a plan over. Must stay in step with RAIN_LIKELY in
// functions/api/weather.js, which uses the same number to pick which hour
// precip_start_hour names; see the note there for what drifting apart does.
const RAIN_LIKELY_PCT = 50;

// the one place that decides whether rain is a factor right now: 'now' if it
// is already falling, 'likely' if it probably will within the forecast
// window, null otherwise. Two callers with two very different jobs — the
// widget's own copy, and outdoorNoteHtml() deciding whether an open-air
// venue's card says anything at all — and they must never disagree, which
// they would the moment each re-derived "is it raining" from state.weather
// on its own.
//
// "already falling" comes from the CURRENT condition code, not from the
// hourly probability: if cat is 'rain' or 'thunder' that is what is
// happening, and pairing a thunder icon with "rain likely 9pm" contradicts
// itself. precip_chance is only consulted once we know it is dry now.
function rainState() {
  const w = state.weather;
  if (!w) return null;
  const cat = weatherCategory(w.code);
  if (cat === 'rain' || cat === 'thunder') return 'now';
  if (w.precip_chance >= RAIN_LIKELY_PCT) return 'likely';
  return null;
}

// the hour the rain is expected to START, not the hour it peaks.
// precip_start_hour is the field that actually answers "from when"; it was
// added to /api/weather for this sentence (see the RAIN_LIKELY note there).
// precip_peak_hour is the fallback for exactly one case and it is a real
// one: /api/weather caches for an hour, so for up to an hour after this
// ships a client can be handed a body written by the old code, with a peak
// hour and no start hour. Naming the peak is wrong-but-close; naming
// nothing is worse than either, so the peak stands in until the cache turns
// over. `?? ` and not `||` — hour 0 is midnight, not missing.
function rainFromHour() {
  const w = state.weather;
  if (!w) return null;
  return w.precip_start_hour ?? w.precip_peak_hour ?? null;
}

function weatherWidgetHtml() {
  const w = state.weather;
  if (!w) return '';
  const cat = weatherCategory(w.code);
  const rain = rainState();

  // Rain changes the widget's character, not just its text. Dry, it is one
  // quiet line beside the subhead saying a temperature nobody acts on. Wet,
  // it is the only weather fact in Vientiane that changes a plan, so it
  // takes a line of its own and wears the flame (.weather-rain in
  // style.css, which is what makes it break onto that line).
  if (rain) {
    const from = rainFromHour();
    // "from <hour>" is an onset, and the forecast window's first entry is
    // the hour we are already standing in — so a start hour equal to the
    // current hour would render "rain likely from 10pm" at 10:40pm, which
    // reads as forty minutes of warning that do not exist. Say "within the
    // hour" instead. No hour at all (a stale cached body with neither
    // field) degrades to the vaguer line rather than to no line.
    // Claims less than it used to, on purpose. Kar reports the forecast is
    // often wrong, and it will be: Open-Meteo is a global grid model, and a
    // Vientiane evening shower is convective — it can soak one ban and miss
    // the next. A grid cell cannot say "from 8pm" with the precision that
    // sentence implies, and "raining now" is the model's current cell, not
    // a rain gauge. So: a part of the day rather than an hour, "around"
    // rather than "likely"/"now". Was 'raining now' / 'rain likely from
    // 8pm' / 'rain likely within the hour' / 'rain likely later'.
    // precip_start_hour is still what picks the part of the day.
    const enNow = tr('rain around now');
    const enSoon = from == null ? tr('rain around later')
      : from === new Date().getHours() ? tr('rain around soon')
      : tr('rain around {when}', { when: rainPartOfDay(from) });
    // ຝົນຕົກຢູ່ = "rain is falling" (ຢູ່ marks it as happening now).
    // ຝົນອາດຕົກ = "rain may fall" — ອາດ is the hedge, and it is doing the
    // same job "likely" does in the English half. See the report on why
    // this is ອາດ and not ຈະ.
    // both states take the hedge now. ຝົນຕົກຢູ່ ("rain is falling") asserted
    // exactly what the English stopped asserting; ຝົນອາດຕົກ is the existing,
    // reviewed string, not new Lao. If Kar wants the two states told apart
    // in Lao again, that wording is his to write.
    const lo = 'ຝົນອາດຕົກ';
    const en = rain === 'now' ? enNow : enSoon;
    return `
      <div class="weather-bar weather-rain">
        <div class="weather-ico">${weatherIconHtml(cat, w.is_day, 20)}</div>
        <div class="weather-rain-text">${esc(en)}</div>
      </div>`;
  }

  // Dry. Was an icon, a temperature and an English condition word on one
  // line — "26° clear", which is a reading off an instrument, not a reason
  // to look. It is a small card now: a neutral disc holding the glyph, the
  // temperature and Lao condition together on top, and underneath, in the
  // quietest type on the row, what that weather means for going out (see
  // weatherReadHtml()). The disc is neutral rather than tinted because the
  // dry widget is context, not a signal — rain is the state that is allowed
  // to wear a colour, and it still does, on the branch above.
  //
  // Still inside .s-subrow with no wrapper of its own, so it keeps its place
  // beside the subhead exactly as before; .s-subrow's compacting rules in
  // style.css are what fit it there.
  return `
    <div class="weather-bar weather-dry">
      <div class="weather-disc">${weatherIconHtml(cat, w.is_day, 17)}</div>
      <div class="weather-dry-text">
        <div class="weather-dry-now">${Math.round(w.temp_c)}&deg; &middot; ${LANG === 'lo' ? (WEATHER_LABELS_LO[cat] || WEATHER_LABELS_LO.cloudy) : (WEATHER_LABELS_EN[cat] || WEATHER_LABELS_EN.cloudy)}</div>
        <div class="weather-dry-read">${esc(weatherReadHtml(cat, w.temp_c, w.is_day))}</div>
      </div>
    </div>`;
}

// the small note an open-air venue's card carries while rain is a factor.
// Every condition here is a deliberate "say nothing" rather than a default:
//
//   - v.outdoor !== true covers both false (audited, indoors) and the field
//     being absent (nobody has looked — see migrations/016_outdoor.sql,
//     which is every venue on the day this ships). Absent must not fall
//     through to a note; a venue that has never been checked would then be
//     telling people it might shut.
//   - rainState() null means dry and staying dry, and an open-air rooftop
//     on a clear evening is a reason to go, not a warning.
//
// Deliberately does NOT hide or reorder anything — the list is unchanged
// and this is one neutral line on the card, because someone reading Home in
// the rain may well be planning tomorrow.
function outdoorNoteHtml(v) {
  if (v.outdoor !== true || !rainState()) return '';
  return `<div class="t-note">${tr('open-air · may close in rain')}</div>`;
}
// Open-Meteo's terms ask for attribution wherever the data shows — same
// small dim treatment as the OpenStreetMap routing credit (#routeAttribution
// in openVenue()/showRoute()), just on Home instead of venue detail, so
// there's no single shared element to reuse across the two screens. Tied to
// the same state.weather check as the widget itself: crediting a source for
// data that isn't currently on screen would be worse than not crediting it.
// Names what /api/weather actually used this time (its `source` field):
// Wattay airport's reading for "now", and Open-Meteo or, if that was down,
// MET Norway for the forecast (MET Norway's licence asks for its name).
function weatherCreditText() {
  const src = state.weather?.source || 'open-meteo';
  const fc = src.includes('met.no') ? 'MET Norway' : src.includes('open-meteo') ? 'Open-Meteo' : '';
  const now = src.includes('metar') ? tr('Wattay airport') : '';
  return [now && tr('now: {s}', { s: now }), fc && tr('forecast: {s}', { s: fc })].filter(Boolean).join(' · ') +
    ' · ' + tr('local showers can differ');
}
const weatherAttributionHtml = () =>
  state.weather ? `<div class="hint">${esc(weatherCreditText())}</div>` : '';

/* mobile bottom nav — same stroke-icon style as icoLocate/icoSun/icoMoon
   above (24x24 viewBox, stroke-width 2, currentColor) rather than emoji,
   which render inconsistently across platforms and clash with that set */
function icoHomeNav(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 10.5 12 3l9 7.5"/>
    <path d="M5.5 9v10a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9"/>
    <path d="M9.5 20v-6h5v6"/></svg>`;
}
function icoMapNav(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 21s-7-5.686-7-11a7 7 0 1 1 14 0c0 5.314-7 11-7 11z"/>
    <circle cx="12" cy="10" r="2.5"/></svg>`;
}
// deliberately a plain single-path outline. There used to be a detailed
// two-path flame (miniFlame(), a coral outer with a gold core) and this one
// existed because that one turned to mush at nav-icon size — the same
// reason it has now been dropped from the On fire header too, leaving this
// as the app's only small flame mark. The big profile flame is a separate
// thing again: assets/flame.svg, loaded by flameSvg(), and untouched.
function icoFlameNav(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 21c-4 0-7-3-7-7 0-2.8 1.6-5 3-7.2C8.3 8.2 9 10 10 10.5 9.5 7 11 4 12 2c1 2 2.5 5 2 8.5 1-.5 1.7-2.3 2-3.7C17.4 8.8 19 11 19 13.8c0 4.3-3 7.2-7 7.2Z"/></svg>`;
}

// Sleek item 37: the You tab's icon. Same 24x24 / stroke-2 family as the
// house and pin beside it — the flame (icoFlameNav above, left in place and
// one line from being reinstated) was the odd one out in that row.
function icoPersonNav(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="8" r="4"/>
    <path d="M4.5 21c0-3.6 3.4-6 7.5-6s7.5 2.4 7.5 6"/></svg>`;
}

function icoSearch(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>`;
}
function icoSurprise(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="4.5" y="4.5" width="15" height="15" rx="3.5"/>
    <circle cx="8.5" cy="8.5" r="1.1" fill="currentColor" stroke="none"/>
    <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/>
    <circle cx="15.5" cy="15.5" r="1.1" fill="currentColor" stroke="none"/></svg>`;
}

/* ---------- venue detail glyphs + row helpers ----------
   Same stroke-icon family as icoLocate/icoHomeNav above (24x24 viewBox,
   stroke-width 2, currentColor) — the venue sheet's detail group used
   emoji (📍🕐📞🅿ℹ️📘🌐) until this redesign, which is exactly the
   inconsistency the header icons were replaced for: emoji carry their own
   colour and their own per-platform weight, so a row of them reads as
   seven unrelated badges instead of one quiet list. */
function icoBack(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M15 4 7 12l8 8"/></svg>`;
}
function icoShare(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 16V4"/><path d="M8 7.5 12 3.5l4 4"/>
    <path d="M5 13v6a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6"/></svg>`;
}
function icoCheck(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M5 12.5 10 17.5 19 7"/></svg>`;
}
function icoPin(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 21s-7-5.686-7-11a7 7 0 1 1 14 0c0 5.314-7 11-7 11z"/>
    <circle cx="12" cy="10" r="2.5"/></svg>`;
}
function icoClock(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="8.5"/><path d="M12 7v5.2l3.2 2"/></svg>`;
}
function icoTicket(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5V6h17v2.5a2.5 2.5 0 0 0 0 5V16h-17v-2.5a2.5 2.5 0 0 0 0-5z"/><path d="M14 6v10" stroke-dasharray="2 2"/></svg>`;
}
function icoPhone(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7.5 3.5h-2A2.5 2.5 0 0 0 3 6.2C3 14 10 21 17.8 21a2.5 2.5 0 0 0 2.7-2.5v-2l-4.5-1.7-2 2.2a13.6 13.6 0 0 1-5-5l2.2-2Z"/></svg>`;
}
/* a P in a rounded square rather than a lettered glyph — the parking note is
   a one-liner (see CLAUDE.md's parking field), so the icon carries the
   category on its own */
function icoParking(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3.5" y="3.5" width="17" height="17" rx="4"/>
    <path d="M9.8 17V7h3.1a2.9 2.9 0 0 1 0 5.8H9.8"/></svg>`;
}
function icoLink(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7l-1.3 1.3"/>
    <path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.3-1.3"/></svg>`;
}
function icoSpoon(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 3v7M10 3v7M8.5 10v11"/>
    <path d="M16.5 3c-1.7 1.6-2.5 3.8-2.5 6 0 1.7 1 3 2.5 3s2.5-1.3 2.5-3c0-2.2-.8-4.4-2.5-6Z"/>
    <path d="M16.5 12v9"/></svg>`;
}
function icoCompass(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9"/>
    <path d="M15.5 8.5l-2 5-5 2 2-5 5-2Z"/></svg>`;
}
function icoChair(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M6 11V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v5"/>
    <path d="M4.5 11h15"/><path d="M6.5 14.5h11"/>
    <path d="M7 14.5V20M17 14.5V20"/></svg>`;
}
function icoWaves(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 7.5c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6 0"/>
    <path d="M2 13c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6 0"/>
    <path d="M2 18.5c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6 0"/></svg>`;
}

/* Badge glyphs, keyed by badge code (the API sends it as `id` — see
   `b.code AS id` in functions/api/me.js and checkin.js). The badges table
   carries an `icon` column seeded with emoji (migrations/003_badges.sql),
   which breaks this project's never-emoji rule and renders differently on
   every Android build. Overridden here rather than by a migration on
   purpose: which glyph draws a badge is presentation, not data, so it
   belongs with the other ico* functions and needs no --remote migration
   run to ship (see CLAUDE.md's migration rules). Unknown codes fall back to
   the flame rather than to b.icon, so a badge added server-side can never
   put an emoji back on the screen. */
// stroke icons for the 019 badges, same 24-unit, stroke-2 style as the rest
const strokeIco = (d) => (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const icoCupBadge = strokeIco('<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3c-1 1.2 1 2 0 3.4M12 3c-1 1.2 1 2 0 3.4"/>');
const icoCocktailBadge = strokeIco('<path d="M4 5h16l-8 9z"/><path d="M12 14v6M8 20h8"/><path d="m15 3 2 2"/>');
const icoSunsetBadge = strokeIco('<path d="M3 18h18M6 14a6 6 0 0 1 12 0"/><path d="M12 4v3M4.9 7.9l1.6 1.6M19.1 7.9l-1.6 1.6"/>');
const icoSunriseBadge = strokeIco('<circle cx="12" cy="13" r="4"/><path d="M12 3v2M4 13H2M22 13h-2M5.6 6.6 7 8M18.4 6.6 17 8M3 20h18"/>');
const icoStarsBadge = strokeIco('<path d="m12 3 1.8 4.2 4.5.4-3.4 3 1 4.4L12 12.7 8.1 15l1-4.4-3.4-3 4.5-.4z"/><path d="M5 20h.01M12 20h.01M19 20h.01"/>');
const BADGE_ICONS = {
  'first-fire': icoFlameNav,
  'explorer':   icoCompass,
  'regular':    icoChair,
  'riverside':  icoWaves,
  'night-owl':  icoMoon,
  'cafe-hunter': icoCupBadge,
  'bar-hopper':  icoCocktailBadge,
  'sunset':      icoSunsetBadge,
  'early-bird':  icoSunriseBadge,
  'ten-nights':  icoStarsBadge,
  'streak-3':    icoFlameNav,
  'streak-6':    icoFlameNav,
  'streak-12':   icoFlameNav,
};
function badgeIcon(b, size) {
  return (BADGE_ICONS[b.id] || icoFlameNav)(size);
}

/* one card of the venue sheet's factual detail group — icon in a 40px
   tinted disc, everything else in the flow column beside it. A helper
   rather than repeated markup so a row can never drift into having its own
   divider or its own icon size again. */
function vdRow(icon, main) {
  return `<div class="vd-row"><span class="vd-row-ico" aria-hidden="true">${icon}</span><div class="vd-row-main">${main}</div></div>`;
}

/* splits a description into [first sentence, everything after it] for the
   venue sheet's "More" link. Returns ['', ''] for empty text and
   [wholeThing, ''] when there's only one sentence, so the caller can skip
   the link entirely rather than showing a "More" that reveals nothing.
   The lookahead on whitespace-or-end is what keeps "10 a.m." and "No.1"
   from being read as a sentence end mid-line — a full stop only counts
   when something actually follows it as a break. */
function firstSentence(text) {
  const t = (text || '').trim();
  if (!t) return ['', ''];
  const m = /^[\s\S]*?[.!?](?=\s|$)/.exec(t);
  if (!m) return [t, ''];
  return [m[0], t.slice(m[0].length).trim()];
}

function renderMarkers() {
  // maplibre-gl.js loads async now, so a filter tap (bindChips) can land
  // before there is a map to hang markers on — initMap()'s own
  // renderMarkersOnce() draws them as soon as there is
  if (!state.map) return;
  state.markers.forEach(m => m.marker.remove());
  state.markers = [];

  // pending venues (migrations/009_pin_status.sql) have no confirmed
  // lat/lng — no marker at all until Kar places the pin, not a marker at
  // some placeholder location
  const visible = state.venues.filter(v =>
    !noPin(v) && v.lat != null && v.lng != null &&
    (state.filter === 'all' ||
    v.type === state.filter ||
    (state.filter === 'event' && venueEvents(v.id).length > 0))
  );

  for (const v of visible) {
    const hot = isNo1(v);
    const el = document.createElement('div');
    el.className = 'marker type-' + v.type;

    const today = todayISO();
    const hasEventToday = state.events.some(ev => ev.venue_id === v.id && eventDate(ev) === today);
    const isPick = (state.picks?.venue_ids || []).includes(v.id)
                   && Array.isArray(v.photos) && v.photos.length > 0;
    el.classList.toggle('pin-event', hasEventToday);
    el.classList.toggle('pin-pick', isPick && !hasEventToday);
    const variant = hasEventToday ? 'event' : (isPick ? 'pick' : null);
    el.innerHTML = `
      ${pinSVG(hot ? 'var(--flame)' : COLORS[v.type] || 'var(--mute)', hot ? 1.25 : 1, variant)}
      <div class="m-label">${esc(markerLabel(v))}</div>
      ${hot ? `<div class="m-sub" style="color:var(--flame)">${tr('tonight')}</div>` : ''}`;
    el.addEventListener('click', () => openVenue(v.id));

    /* visual de-overlap only — real coords stay in data and directions */
    const seen = state.markers.filter(m => {
      const p = m.marker.getLngLat();
      return Math.abs(p.lat - v.lat) < 0.0004 && Math.abs(p.lng - v.lng) < 0.0004;
    }).length;
    const offLng = v.lng + seen * 0.00055;

    const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
      .setLngLat([offLng, v.lat])
      .addTo(state.map);
    state.markers.push({ id: v.id, venue: v, hasEventToday, isPick, el, marker });
  }
  updateLabelCrowding();
  updateSelection();
}

/* priority order for keeping a label when pins crowd together, highest first */
function labelPriorityRank(m) {
  if (m.hasEventToday) return 0;
  if (m.isPick) return 1;
  if (openStatus(m.venue).open) return 2;
  if (Array.isArray(m.venue.photos) && m.venue.photos.length > 0) return 3;
  return 4;
}

function rectsOverlap(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/* walks markers highest-priority first, keeping a label unless its rect
   collides with an already-kept label's rect. re-run (debounced, see
   scheduleLabelCrowding) on zoomend/moveend since screen-space rects shift
   as the map view changes — this is now the only thing governing label
   visibility mid-crowd, replacing the old fixed zoom-threshold classes.
   Also carries the pin/dot zoom-threshold pass (see DOT_ZOOM_THRESHOLD,
   pinSVG()) since it needs to recompute on the same zoomend/moveend events,
   debounced the same way. */
function updateLabelCrowding() {
  const isDot = state.map.getZoom() < DOT_ZOOM_THRESHOLD;
  state.markers.forEach(m => m.el.classList.toggle('zoom-dot', isDot));

  state.markers.forEach(m => m.el.classList.remove('label-crowded'));

  const sorted = [...state.markers].sort((a, b) => {
    const r = labelPriorityRank(a) - labelPriorityRank(b);
    return r !== 0 ? r : a.venue.name.localeCompare(b.venue.name);
  });

  const kept = [];
  for (const m of sorted) {
    const label = m.el.querySelector('.m-label');
    if (!label) continue;
    const rect = label.getBoundingClientRect();
    const collides = kept.some(k => rectsOverlap(rect, k));
    if (collides) m.el.classList.add('label-crowded');
    else kept.push(rect);
  }
}

/* debounced so a continuous pinch/scroll doesn't recompute every frame */
let labelCrowdingTimer = null;
function scheduleLabelCrowding() {
  clearTimeout(labelCrowdingTimer);
  labelCrowdingTimer = setTimeout(updateLabelCrowding, 120);
}

function updateSelection() {
  const mapEl = document.getElementById('map');
  mapEl.classList.remove('map-has-selection');
  if (state.selectedId) mapEl.classList.add('map-has-selection');

  document.querySelectorAll('.marker.selected')
    .forEach(el => el.classList.remove('selected'));
  const sel = state.markers.find(m => m.id === state.selectedId);
  if (sel) sel.el.classList.add('selected');
  updateSelectedDistancePill();
}

/* how far away the selected pin is, on the pin. Distance is the fact that
   decides whether a place is worth the trip, and it only showed up after
   the sheet was already open — by which point the map has stopped being
   what you're looking at.
   Deliberately only the selected marker: every pin wearing a number is a
   different screen (a data layer, not a map), and it's the one place where
   the extra element can't multiply. Deliberately only with a real fix —
   distanceTo() returns null with no state.userPos or no venue coords
   (pending venues have neither, see pin_status in CLAUDE.md), and no pill
   is right where a guessed one would be wrong.
   Called from updateSelection() for the selection changing, and from
   requestLocation()/refineLocation() for the position changing underneath
   a selection that hasn't. */
function updateSelectedDistancePill() {
  document.querySelectorAll('.marker .m-dist').forEach(el => el.remove());
  if (!state.selectedId || !state.userPos) return;
  const sel = state.markers.find(m => m.id === state.selectedId);
  if (!sel) return;
  const d = distanceTo(sel.venue);
  if (d == null) return;
  const pill = document.createElement('div');
  pill.className = 'm-dist';
  pill.textContent = fmtDist(d);
  sel.el.appendChild(pill);
}

/* phase 1 "No.1 tonight" = first venue with a verified event today.
   phase 2 replaces this with real check-in counts from the API. */
function isNo1(v) {
  const today = todayISO();
  const first = state.events.find(ev => eventDate(ev) === today);
  return first && first.venue_id === v.id;
}

/* ---------- opening hours ---------- */
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function openStatus(v) {
  // hours_note covers venues with genuinely no daily schedule (e.g. an
  // exhibition centre that only opens for events) — "hours unconfirmed"
  // would wrongly imply nobody checked
  if (!v.hours) return { open: false, label: v.hours_note ? tr(v.hours_note) : tr('hours unconfirmed') };
  const now = new Date();
  const today = DAYS[now.getDay()];
  const yesterday = DAYS[(now.getDay() + 6) % 7];
  const mins = now.getHours() * 60 + now.getMinutes();

  // spillover from yesterday (e.g. "17:00-25:30" = open till 1:30 am)
  const y = parseHours(v.hours[yesterday]);
  if (y && y.close > 1440 && mins < y.close - 1440) {
    return { open: true, label: tr('open until {time}', { time: fmtClose(y.close - 1440) }) };
  }
  const t = parseHours(v.hours[today]);
  if (!t) return { open: false, label: tr('closed today') };
  if (mins < t.open) {
    // openingSoon: within the hour — see statusPillHtml()'s flame tier
    return { open: false, opensLater: true, openingSoon: t.open - mins <= 60, label: tr('opens {time}', { time: fmtTime(t.open) }) };
  }
  if (mins < Math.min(t.close, 1440) || t.close > 1440) {
    return { open: true, label: tr('open until {time}', { time: fmtClose(t.close) }) };
  }
  return { open: false, label: tr('closed') };
}

// small "Open"/"Opens 5 pm"/"Closed" pill for a card's photo corner — a
// single place turning openStatus()'s open/openingSoon/closed tri-state
// into the pill's tone + text so every card renderer agrees, rather than
// leaving the state to be implied by the .closed dimming alone.
// v.hours === null means the hours are genuinely unknown — no pill rather
// than guessing or printing "unknown" (see CLAUDE.md: never invent hours).
// `full` asks for the longer "Open until 9 pm" form on cards with room for
// it (photo wide enough); closed/opening-soon stay this short regardless,
// and the wording always comes straight from openStatus() — see the venue
// sheet's own hours line, which reads the same st.label.
function statusPillHtml(v, full) {
  if (!v.hours) return '';
  const st = openStatus(v);
  if (st.open) {
    // "Open · lively" when someone who checked in said so lately
    const vb = vibeFor(v.id);
    const c = vb && CROWDS.find(x => x.id === vb.crowd);
    if (c) return `<span class="status-pill open">${tr('Open')} · ${esc(LANG === 'lo' ? c.lo : c.en.toLowerCase())}${vb.live ? ` ${icoMusic(10)}` : ''}</span>`;
    // Dec 26 2026: the list rows' small thumbnails (full = false: rowCard()
    // and plainListCardHtml(), the only callers) keep just the "how is it
    // now" pill above. A bare "Open" covered a third of the photo while the
    // row's own text already says open/closed and until when.
    if (!full) return '';
    return `<span class="status-pill open">${esc(cap(st.label))}</span>`;
  }
  if (!full) return '';
  if (st.openingSoon) return `<span class="status-pill soon">${esc(cap(st.label))}</span>`;
  return `<span class="status-pill closed">${tr('Closed')}</span>`;
}

// wraps a card's photo <img> so statusPillHtml() can sit absolutely
// positioned over its top-left corner without the fade applied to .closed
// cards' text ever touching the photo itself (see .status-pill/.photo-wrap
// in style.css)
/* ---------- ratings: Paisaidee's own reviews, when there are any ---------- */
// rating / review_count (migrations/017_why_rating.sql) are the SHAPE for
// reviews this app does not have yet. The rule that matters is the empty
// case: return '' — no line, no "No reviews yet", nothing — unless
// review_count is a whole number above zero AND rating is a real number.
// Thirty cards each saying there is nothing to say is worse than thirty
// clean cards. Never fed from Google or any aggregator (see the migration).
// The star is not --gold: CLAUDE.md keeps gold for rewards and badges, and
// a rating is neither — it takes the line's own quiet colour.
function ratingLineHtml(v, cls = 'v-rating') {
  const n = v.review_count, r = v.rating;
  if (!Number.isInteger(n) || n <= 0 || typeof r !== 'number' || !Number.isFinite(r)) return '';
  return `<div class="${cls}"><span aria-hidden="true">★</span> ${r.toFixed(1)} <span class="v-rating-n">· ${plural(n, 'review', 'reviews')}</span></div>`;
}

function photoWrap(imgHtml, v, full) {
  return `<div class="photo-wrap">${imgHtml}${statusPillHtml(v, full)}</div>`;
}

// "820 m · open until 2 am" / "2.1 km · opens 5 pm" once we know where the
// user is; falls back to the caller-supplied text (usually the area) when
// location isn't known
function venueLine(v, fallback) {
  // pending venues (no confirmed lat/lng yet) have nothing to measure a
  // distance to — fall back rather than compute a bogus "distance to null
  // island" number
  if (!state.userPos || v.lat == null || v.lng == null) return fallback;
  return `${fmtDist(haversine(state.userPos, v))} · ${openStatus(v).label}`;
}

// distance from the user, or null if either is unknown — never a bogus
// number for a pending venue's missing lat/lng (same guard as venueLine())
function distanceTo(v) {
  if (!state.userPos || v.lat == null || v.lng == null) return null;
  return haversine(state.userPos, v);
}

// default sort for every regular venue section and type list (see item 1,
// "Sorting becomes the default"): open venues first, nearest first when
// state.userPos is known; closed venues sink to the bottom, sorted nearest
// first within their own group the same way (mirrors sortEditorial()'s
// closed-group handling below) — a closed venue's distance still matters
// to someone deciding where to end up once it opens back up. Only the
// open/closed split itself is exempt from distance, never the ordering
// inside either group.
function sortForDisplay(list) {
  return [...list].sort((a, b) => {
    const aOpen = openStatus(a).open, bOpen = openStatus(b).open;
    if (aOpen !== bOpen) return aOpen ? -1 : 1;
    const da = distanceTo(a), db = distanceTo(b);
    return (da != null && db != null) ? da - db : 0;
  });
}

// On Fire / Busy Spots are Kar's editorial picks (state.picks.*), not a
// mechanical listing — item 1 is explicit that their curated order among
// the *open* venues must survive untouched (the featured #1 pick doesn't
// get bumped because something else is 200m closer). The only thing
// distance is allowed to do here is order the closed group, which would
// otherwise just be "whatever position Kar happened to list them in" —
// sinking to the bottom in *distance* order reads better than a frozen
// editorial order for a group that's explicitly not the featured picks
// right now. Same stable-sort trick as sortForDisplay(), mirrored: the
// open group's comparisons all return 0 (leaving Kar's order untouched),
// only the closed group is distance-compared.
function sortEditorial(list) {
  return [...list].sort((a, b) => {
    const aOpen = openStatus(a).open, bOpen = openStatus(b).open;
    if (aOpen !== bOpen) return aOpen ? -1 : 1;
    if (aOpen) return 0; // open: keep Kar's order exactly
    const da = distanceTo(a), db = distanceTo(b);
    return (da != null && db != null) ? da - db : 0;
  });
}

/* ---------- Recommended, by time of day and where people head (Dec 19 2026) ----------
   Most people never check in, so "most visited" also counts anonymous taps
   on Directions / Call / Google Maps (logTap() -> /api/tap -> taps_30d,
   migrations/023). The list changes with the clock:
     - open now first; opening within the hour still qualifies, lower;
       closing within 45 minutes drops back; closed places are left out
     - the time of day favours a type: cafés in the morning and afternoon,
       bars from late afternoon into the night
     - then how many people head there (taps) and check in (people_30d,
       both only present from 3 up), Kar's picks get a nudge, and a place
       with real photos beats one without
   Returns [] when too few places qualify, and the caller falls back to
   Kar's picks — Recommended is never an empty box. */
const RECO_MAX = 8;
const RECO_NOTE = { morning: 'open this morning', afternoon: 'open this afternoon', evening: 'for this evening', night: 'still open tonight' };
function dayPart(d = new Date()) {
  const h = d.getHours();
  if (h >= 5 && h < 11) return 'morning';
  if (h >= 11 && h < 16) return 'afternoon';
  if (h >= 16 && h < 21) return 'evening';
  return 'night';
}
const RECO_TYPE_FIT = {
  morning:   { cafe: 4, restaurant: 1, bar: -3, venue: 0 },
  afternoon: { cafe: 3, restaurant: 1, bar: 0, venue: 0 },
  evening:   { cafe: 0, restaurant: 1, bar: 3, venue: 0 },
  night:     { cafe: -1, restaurant: 0, bar: 4, venue: 0 },
};
function minsUntilClose(v) {
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  const y = parseHours(v.hours?.[DAYS[(now.getDay() + 6) % 7]]);
  if (y && y.close > 1440 && mins < y.close - 1440) return y.close - 1440 - mins;
  const t = parseHours(v.hours?.[DAYS[now.getDay()]]);
  return t ? t.close - mins : null;
}
function recoJitter(id) {
  const seed = `${id}|${new Date().toDateString()}|${dayPart()}`;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000 * 1.5;
}
function recommendedVenues(matchType) {
  const fit = RECO_TYPE_FIT[dayPart()];
  const picks = new Set(state.picks?.venue_ids || []);
  const scored = [];
  for (const v of state.venues) {
    if (noPin(v) || v.status === 'closed' || v.status === 'opening-soon' || !matchType(v)) continue;
    const st = openStatus(v);
    let score;
    if (st.open) {
      score = 6;
      const left = minsUntilClose(v);
      if (left != null && left < 45) score -= 4;
    } else if (st.openingSoon) score = 2;
    else continue;
    score += fit[v.type] ?? 0;
    score += 1.6 * Math.log2(1 + (v.taps_30d || 0));
    score += 2 * Math.log2(1 + (v.people_30d || 0));
    if (picks.has(v.id)) score += 2;
    const n = (v.photos || []).length;
    score += n >= 2 ? 1 : n === 1 ? 0 : -3;
    if (v.rating && v.review_count >= 3) score += (v.rating - 3.5);
    // a small shuffle that changes every day part, so places with the same
    // score take turns instead of the data file's order always winning
    score += recoJitter(v.id);
    scored.push([score, v]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.length >= 3 ? scored.slice(0, RECO_MAX).map(x => x[1]) : [];
}

// "someone is heading here" — once per venue + kind per device per day,
// fire-and-forget. See functions/api/tap.js.
function logTap(venueId, kind) {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const key = `psd-tap-${kind}-${venueId}`;
    if (localStorage.getItem(key) === day) return;
    localStorage.setItem(key, day);
  } catch (e) {}
  try {
    fetch('/api/tap', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ venue_id: venueId, kind }) }).catch(() => {});
  } catch (e) {}
}

function parseHours(str) {
  if (!str) return null;
  const [a, b] = str.split('-');
  return { open: toMins(a), close: toMins(b) };
}
const toMins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
// "11:30 pm" in English, "23:30" in Lao (clockL in js/i18n.js)
const fmtTime = m => clockL(m);
// a closing time: midnight reads as "midnight" / ທ່ຽງຄືນ rather than the
// 24h clock's "0:00", which looks like the place never opened (Dec 19 2026)
const fmtClose = m => (m % 1440 === 0 ? tr('midnight') : clockL(m % 1440));

/* ---------- sheet: home ---------- */
function opensLate(v) {
  if (!v.hours) return false;
  const t = parseHours(v.hours[DAYS[new Date().getDay()]]);
  return !!t && t.close >= 1440;
}

function sectionCard(v, sub, photoOverride, sub2) {
  const photo = photoOverride || ((v.photos && v.photos.length) ? v.photos[0] : null);
  const thumb = photo
    ? `<img class="thumb" src="${esc(cloudinaryUrl(photo, 200))}" alt="" loading="lazy" decoding="async">`
    : `<img class="thumb" src="${venueTileUri(v.short_name || v.name, v.type, false)}" alt="" loading="lazy" decoding="async">`;
  // closed venues stay visible, just dimmed (item 1: never hide, someone
  // looking at 4pm for tonight still wants to see a bar that opens at 8)
  return `<div class="hcard${openStatus(v).open ? '' : ' closed'}" data-open-venue="${v.id}">
    ${photoWrap(thumb, v, true)}
    <div class="hc-body">
      <div style="font-size:12.5px;font-weight:700;">${esc(v.short_name || v.name)}</div>
      <div class="hc-sub" style="font-size:11px;color:var(--mute);">${esc(sub)}</div>
      ${sub2 ? `<div class="hc-sub" style="font-size:10.5px;color:var(--secondary);">${esc(sub2)}</div>` : ''}
      ${ratingLineHtml(v)}
      ${outdoorNoteHtml(v)}
    </div>
  </div>`;
}

// full-width photo-led card (Tonight, On fire): 16:9 photo, bold name,
// one status/distance sub-line beneath, whole card tappable. Name uses a
// class (not an inline style) specifically so the mobile Home redesign can
// retype it (16px/600) via CSS without touching this markup or desktop,
// which keeps reading the same class at its original 15px/700.
function bigCard(v, sub, photoOverride) {
  const photo = photoOverride || ((v.photos && v.photos.length) ? v.photos[0] : null);
  const media = photo
    ? `<img class="big-thumb" src="${esc(cloudinaryUrl(photo, 900))}" alt="" loading="lazy" decoding="async">`
    : `<img class="big-thumb" src="${venueTileUri(v.short_name || v.name, v.type, true)}" alt="" loading="lazy" decoding="async">`;
  // Sleek item 26: the Lao name leads, with "English name · distance"
  // beneath it. Every venue in the list carries a name_lo today, but a
  // submission that arrives without one keeps the card's old single-name
  // shape rather than leading with an empty line — and its sub-line keeps
  // the caller's own text, so nothing about that card changes.
  // Distance comes from distanceTo() rather than the caller's `sub`
  // (which is venueLine()'s "distance · status") because the status is
  // already on the photo's pill, and repeating it here is what made the
  // line too long to also carry a name.
  // the Lao name leads in Lao; English mode shows the English name only
  const lo = LANG === 'lo' ? (v.name_lo || '').trim() : '';
  const enName = esc(v.short_name || v.name);
  const d = distanceTo(v);
  const nameHtml = lo
    ? `<div class="cb-name lao">${esc(lo)}</div>`
    : `<div class="cb-name">${enName}</div>`;
  const subHtml = lo
    ? `${enName}${d != null ? ` · ${fmtDist(d)}` : (sub ? ` · ${sub}` : '')}`
    : sub;
  // closed venues stay visible, just dimmed (item 1: never hide, someone
  // looking at 4pm for tonight still wants to see a bar that opens at 8)
  return `<div class="card card-big${openStatus(v).open ? '' : ' closed'}" data-open-venue="${v.id}">
    ${photoWrap(media, v, true)}
    <div class="card-body">
      ${nameHtml}
      <div class="t-sub">${subHtml}</div>
      ${ratingLineHtml(v)}
      ${outdoorNoteHtml(v)}
    </div>
  </div>`;
}

// mobile Home only (Pass 2): a "row" card — thumb left, name + status/
// distance line right — same shape the type list (Bars/Cafes/All) already
// used, now shared by Busy spots/Coming up/Opening soon/Open late too on
// mobile, where they replace the .hcards side-scroll carousel (desktop
// keeps that carousel untouched — see the isMobile() branches in
// renderHomeSheet()). The status/distance line always renders — "every
// card gets" it, per the redesign brief — extraLine (event date/title,
// for Coming up) renders as an additional line above it, never in place of it.
// desktop's vertical list card — the type lists' and the All list's. Was
// written inline in renderHomeSheet()'s type-list branch; lifted out,
// unchanged, when All grew the same list, so the two cannot drift.
// Dec 26 2026: list rows lead with the Lao name in Lao (as bigCard() does,
// so a place isn't "ຄອງວິວ" on Home and "Kong View" in the list), and carry
// the venue's short line, so the list says what each place is.
function rowNameHtml(v, cls) {
  const lo = LANG === 'lo' ? (v.name_lo || '').trim() : '';
  return lo ? `<span class="${cls} lao">${esc(lo)}</span>` : `<span class="${cls}">${esc(v.short_name || v.name)}</span>`;
}
function rowShortHtml(v) {
  const s = venueTextL(v, 'short');
  return s ? `<div class="t-short">${esc(s)}</div>` : '';
}
function plainListCardHtml(v) {
  const st = openStatus(v);
  const thumb = (v.photos && v.photos.length) ? `<img class="thumb" src="${esc(cloudinaryUrl(v.photos[0], 200))}" alt="" loading="lazy" decoding="async">` : `<img class="thumb" src="${venueTileUri(v.short_name || v.name, v.type, false)}" alt="" loading="lazy" decoding="async">`;
  return `
    <div class="card${st.open ? '' : ' closed'}" data-open-venue="${v.id}">
      ${photoWrap(thumb, v, false)}
      <div class="card-body">
        ${rowNameHtml(v, 't-name')}
        ${rowShortHtml(v)}
        <div class="t-sub">${venueLine(v, esc(venueTextL(v, 'area')))}</div>
        ${ratingLineHtml(v)}
        ${outdoorNoteHtml(v)}
      </div>
    </div>`;
}

function rowCard(v, extraLine) {
  const st = openStatus(v);
  const thumb = (v.photos && v.photos.length)
    ? `<img class="thumb" src="${esc(cloudinaryUrl(v.photos[0], 300))}" alt="" loading="lazy" decoding="async">`
    : `<img class="thumb" src="${venueTileUri(v.short_name || v.name, v.type, false)}" alt="" loading="lazy" decoding="async">`;
  // closed venues stay visible, just dimmed (item 1: never hide, someone
  // looking at 4pm for tonight still wants to see a bar that opens at 8)
  // Sleek item 31: the hours get a line of their own, in teal. --teal is
  // reserved for open-now status (see CLAUDE.md's tokens), so only an open
  // venue's line takes it — "closed" / "opens 6 pm" stay quiet instead of
  // borrowing the open colour to say the opposite.
  // That line now owns the status, so line 2 carries distance-or-area alone
  // rather than venueLine()'s "distance · status": with the photo's status
  // pill kept (item 25), the old line would have put three copies of the
  // same word on one card. Sleek item 30 (.row-card in style.css) is what
  // makes the thumbnail sit flush in the card's left edge.
  const d = distanceTo(v);
  const place = d != null ? fmtDist(d) : esc(venueTextL(v, 'area'));
  return `<div class="card row-card${st.open ? '' : ' closed'}" data-open-venue="${v.id}">
    ${photoWrap(thumb, v, false)}
    <div class="card-body">
      ${rowNameHtml(v, 't-name')}
      ${extraLine ? `<div class="t-sub">${extraLine}</div>` : rowShortHtml(v)}
      ${place ? `<div class="t-sub">${place}</div>` : ''}
      <div class="t-hours${st.open ? ' open' : ''}">${esc(st.label)}</div>
      ${ratingLineHtml(v)}
      ${outdoorNoteHtml(v)}
    </div>
  </div>`;
}

/* ---------- the wheel ----------
   REPLACES "Surprise me" outright — there is no second random feature. The
   old quickSurpriseMe() picked one of the nearest 8 open venues of the
   current type and navigated straight to it; the wheel picks from the same
   set, by the same rule, and the only thing that changed is that the pick
   is now something you can watch happen and hand to other people.

   What a wheel IS, precisely, because two things are easy to conflate:
     the POOL    the venues the wheel is about, in order. For a local spin
                 that is wheelCandidates(); for a shared link it is the ids
                 in the URL, in the order they were written.
     the SLICES  the pool minus anything that has since closed, which is
                 what actually gets drawn and what can be won.

   No accounts, no backend, no state on a server: a shared wheel is entirely
   described by its URL. */

const WHEEL_MAX_SLICES = 8;

/* mulberry32 — a 32-bit seeded PRNG, ~10 lines, no dependencies. The whole
   group-wheel feature rests on this: two phones opening the same link have
   to draw the same answer, and Math.random() cannot do that. Chosen over
   writing something ad-hoc because an ad-hoc generator with a bad period
   would bias the draw in a way nobody would notice until someone complained
   that the wheel "always picks Status". */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fisher-Yates, driven by a seeded rng so the order is reproducible.
function seededShuffle(list, rng) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/* Who is allowed on the wheel: open NOW, of the current filter's type, and
   inside the distance filter if one is set.

   "Open now" is not a nicety here — the wheel's output is "go to this one",
   and sending somebody to a shut bar is the whole failure mode. withinDistance()
   is the type lists' own filter and already returns true when no distance is
   chosen or there is no fix, so this needs no second copy of that logic.

   Capped at WHEEL_MAX_SLICES from the front of sortForDisplay(), which
   orders open-then-nearest — so an over-full wheel keeps the NEAREST eight,
   which is the same "near means something" weighting quickSurpriseMe() had. */
// the Home wheel tile's pool: every kind of place you can walk into and
// sit down at — not events (no venue-driven pick) or generic venues (malls)
const WHEEL_ALL_TYPES = ['bar', 'cafe', 'restaurant'];
function wheelCandidates(filter) {
  return sortForDisplay(state.venues.filter(v =>
    !noPin(v) && v.lat != null && v.lng != null &&
    (filter === 'all' ? WHEEL_ALL_TYPES.includes(v.type) : v.type === filter) &&
    openStatus(v).open && withinDistance(v)
  )).slice(0, WHEEL_MAX_SLICES);
}

/* The draw. Deterministic in (seed, pool order), and deliberately NOT a
   plain index into the slices.

   The naive version — `slices[Math.floor(rng() * slices.length)]` — is
   stable only while the slice list is. Drop one closed venue out of the
   middle and every index after it shifts, so a friend opening the link ten
   minutes later gets a different answer for a reason that has nothing to do
   with the venue they got. Shuffling the POOL instead and taking its first
   entry makes the answer a function of (seed, pool) and nothing else.

   Deliberately NOT "the first entry that is still open". That version
   re-drew whenever the winner had closed, so a friend opening the link at
   midnight was quietly handed a different venue from everyone else — the
   one thing a group wheel must not do. The winner is fixed; if it has shut
   by the time someone opens the link, openWheel() keeps it on the dial and
   the result says so (wheelClosedResultHtml()) instead of re-rolling.
   A local spin is unaffected: its pool is built from open venues only. */
function wheelWinner(pool, seed) {
  return seededShuffle(pool, mulberry32(seed))[0] || null;
}

/* The dial, as SVG rather than a CSS conic-gradient: conic-gradient paints
   the wedges but gives nothing to attach a label to, and the labels are the
   point — a wheel of unnamed colours is a loading spinner.

   COLOUR (CLAUDE.md design tokens): coral and neutral only. --gold is
   reserved for rewards/badges, --violet for events and --teal for open-now
   status, and a wheel is none of those three — borrowing one would quietly
   un-reserve it. So slices alternate --flame and --ink4, with --on-flame and
   --bone as their respective label colours (both measured against those
   exact fills, see the token notes in style.css).

   Alternating breaks down on an odd number of slices — the first and last
   are neighbours and get the same fill — so every wedge also carries a
   --ground stroke. That makes the boundary structural rather than something
   the colour rhythm has to be relied on for, and it is why an odd wheel
   still reads correctly. */
function wheelDialHtml(slices) {
  // 84, not the full 96: the outer ring (rim + bulbs, wheelFrameHtml())
  // takes the last 15 units of the 200 viewBox
  const R = 84, CX = 100, CY = 100;
  const step = 360 / slices.length;
  // clock degrees (0 = 12 o'clock, growing clockwise) -> SVG x/y
  const pt = (deg, r) => {
    const a = (deg - 90) * Math.PI / 180;
    return [(CX + r * Math.cos(a)).toFixed(2), (CY + r * Math.sin(a)).toFixed(2)];
  };
  return slices.map((v, i) => {
    const from = i * step, to = (i + 1) * step, mid = from + step / 2;
    const [x1, y1] = pt(from, R);
    const [x2, y2] = pt(to, R);
    const large = step > 180 ? 1 : 0;
    const fill = i % 2 === 0 ? 'var(--flame)' : 'var(--ink4)';
    const ink = i % 2 === 0 ? 'var(--on-flame)' : 'var(--bone)';
    const [lx, ly] = pt(mid, R * 0.62);
    /* the label runs along its own radius, which means rotating it by
       (mid - 90): SVG rotate() measures clockwise from +x, and clock angle
       `mid` points that way.
       Text is right-way-up only while that rotation stays within ±90° of
       horizontal, i.e. while mid is on the RIGHT half of the dial (0..180).
       Everything on the left half is flipped end-for-end; text-anchor:middle
       keeps it centred on the same point either way, so the flip costs no
       geometry. (Measured, after getting this wrong once with a
       `mid > 90 && mid < 270` test: that flipped the two right-hand slices
       that were already fine and left the two left-hand ones upside down —
       visible on an 8-slice wheel as Status/Rustic inverted.) */
    const rot = mid > 180 ? mid + 180 : mid;
    // Lao script runs wider than Latin at the same size: 12, not 15
    const label = clipName(shownName(v), LANG === 'lo' && v.name_lo ? 12 : 15);
    const size = slices.length > 6 ? 8.2 : 9.5;
    return `<g data-slice="${esc(v.id)}">
      <path d="M${CX} ${CY} L${x1} ${y1} A${R} ${R} 0 ${large} 1 ${x2} ${y2} Z"
            fill="${fill}" stroke="var(--wheel-rim)" stroke-width="1.2"/>
      <text x="${lx}" y="${ly}" fill="${ink}" font-size="${size}" font-weight="700"
            text-anchor="middle" dominant-baseline="central"
            transform="rotate(${(rot - 90).toFixed(2)} ${lx} ${ly})">${esc(label)}</text>
    </g>`;
  }).join('');
}

/* The wheel's frame (Dec 19 2026 polish, Kar: "more appealing and
   anticipating"). Drawn around the slices:
   - a dark rim with WHEEL_BULBS warm bulbs, which twinkle while it waits,
     chase while it spins and flash together when it lands. Warm white,
     not gold: gold is for rewards only (CLAUDE.md tokens).
   - shading on the slices (darker toward the rim) and a gloss on the top
     half. The gloss is outside the spinner, so the light stays put while
     the wheel turns under it, like a real one.
   - a hub carrying the lozenge from the woven ground (--weave).
   - the pointer: a flap under Phai that ticks over as each slice edge
     passes it (spinWheel() drives that). */
const WHEEL_BULBS = 16;
function wheelFrameHtml(slicesHtml) {
  const bulbs = Array.from({ length: WHEEL_BULBS }, (_, i) => {
    const a = (i * 360 / WHEEL_BULBS - 90) * Math.PI / 180;
    return `<circle class="wheel-bulb" style="--i:${i}" cx="${(100 + 92 * Math.cos(a)).toFixed(2)}" cy="${(100 + 92 * Math.sin(a)).toFixed(2)}" r="2.7"/>`;
  }).join('');
  return `<defs>
      <radialGradient id="whShade" cx="100" cy="100" r="84" gradientUnits="userSpaceOnUse">
        <stop offset=".45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".2"/>
      </radialGradient>
      <linearGradient id="whGloss" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff" stop-opacity=".32"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <circle class="wheel-rim" cx="100" cy="100" r="99"/>
    <circle class="wheel-rim-in" cx="100" cy="100" r="85.5"/>
    <g class="wheel-spinner">${slicesHtml}
      <circle cx="100" cy="100" r="84" fill="url(#whShade)" pointer-events="none"/>
    </g>
    <path d="M30 86 A71 71 0 0 1 170 86 Q100 66 30 86 Z" fill="url(#whGloss)" pointer-events="none"/>
    <g class="wheel-bulbs">${bulbs}</g>
    <circle class="wheel-hub" cx="100" cy="100" r="15"/>
    <path class="wheel-hub-gem" d="M100 90.5 L109.5 100 L100 109.5 L90.5 100 Z"/>
    <circle cx="100" cy="100" r="2.2" fill="var(--wheel-rim)"/>
    <g class="wheel-pointer"><path d="M100 25 L91.5 5 Q100 1 108.5 5 Z"/></g>`;
}

/* the compact card the result lands on. Not rowCard(): that one's layout
   (.card.row-card) is declared inside style.css's max-width:767px block, so
   on desktop — which is exactly where a shared wheel link gets opened — it
   would render unstyled. Small enough to be its own thing, and it reuses the
   same thumbnail fallback (venueTileUri) and the same openStatus() label as
   every other card in the app. */
function wheelResultCardHtml(v) {
  const st = openStatus(v);
  const thumb = (v.photos && v.photos.length)
    ? `<img src="${esc(cloudinaryUrl(v.photos[0], 200))}" alt="" loading="lazy" decoding="async">`
    : `<img src="${venueTileUri(v.short_name || v.name, v.type, false)}" alt="" loading="lazy" decoding="async">`;
  return `
    <button type="button" class="wheel-card" data-wheel-open="${esc(v.id)}">
      <span class="wheel-card-thumb">${thumb}</span>
      <span class="wheel-card-body">
        <span class="wheel-card-name">${esc(v.short_name || v.name)}</span>
        <span class="wheel-card-sub">${esc(cap(st.label))}${v.area ? ' · ' + esc(venueTextL(v, 'area')) : ''}</span>
      </span>
      <span class="wheel-card-go">${tr('Open ›')}</span>
    </button>`;
}

/* The result when a SHARED wheel's winner has closed for this viewer (see
   wheelWinner(): the winner is never re-drawn). Not a .wheel-card button —
   a big tappable "go here" card is exactly the invitation this must not
   make. The whole thing is a status line; the only control is a quiet
   "Hours" link, because the obvious next question is "when, then?".

   "opens <time>" comes from openStatus() when it opens later today, else
   from tomorrow's hours. Both are the venue's own hours, never a guess; a
   venue with no confirmed hours says that instead of claiming "closed". */
function wheelClosedResultHtml(v) {
  const name = v.short_name || v.name;
  const st = openStatus(v);
  let line;
  if (!v.hours) {
    line = tr("{name} won — its hours aren't confirmed, so check before you go", { name });
  } else if (st.opensLater) {
    line = tr("{name} won — it's closed now, {opens}", { name, opens: st.label });
  } else {
    const t = parseHours(v.hours[DAYS[(new Date().getDay() + 1) % 7]]);
    line = t ? tr("{name} won — it's closed now, opens {time} tomorrow", { name, time: fmtTime(t.open) }) : tr("{name} won — it's closed now", { name });
  }
  return `
    <div class="wheel-closed" role="status">
      <span class="wheel-closed-line">${esc(line)}</span>
      <button type="button" class="wheel-closed-hours" data-wheel-open="${esc(v.id)}">${tr('Hours ›')}</button>
    </div>`;
}

let wheelPop = null;

function closeWheel() {
  if (!wheelPop) return;
  const { ov } = wheelPop;
  document.removeEventListener('keydown', wheelKeydown);
  ov.classList.remove('show');
  setTimeout(() => ov.remove(), 240);
  wheelPop = null;
}
function wheelKeydown(e) { if (e.key === 'Escape') closeWheel(); }

/* Entry point for both modes.
     openWheel()                      a local spin off the current filter
     openWheel({ ids, seed })         a shared wheel from ?wheel=&seed=

   The <2-candidate rule is handled differently per mode on purpose. A local
   tap with nothing to spin gets a toast and NO overlay: opening a dialog to
   say "there is nothing here" is worse than saying it where the user is
   looking. A shared link always opens the overlay even when it has nothing
   left to spin — somebody deliberately followed that link, and silence (or a
   toast on a screen they did not ask for) would read as a broken link. */
function openWheel(opts = {}) {
  const shared = Array.isArray(opts.ids);
  const filter = opts.filter || state.filter;

  // POOL: link order for a shared wheel, nearest-open for a local one.
  // Unknown ids are ignored rather than rendered as a blank slice — CLAUDE.md
  // has no place for a venue we cannot name. Pending venues go too: they have
  // no confirmed location, so "go here" is not a thing we can say yet.
  const pool = shared
    ? opts.ids.map(venueById).filter(Boolean)
        .filter(v => !noPin(v) && v.lat != null && v.lng != null)
        .slice(0, WHEEL_MAX_SLICES)
    : wheelCandidates(filter);

  // a fresh seed per local spin; the shared one comes off the URL so every
  // phone that opens the link runs the identical draw
  const seed = Number.isFinite(opts.seed) ? opts.seed : (Math.random() * 1e9) | 0;
  const winner = wheelWinner(pool, seed);
  const winnerClosed = !!winner && !openStatus(winner).open;

  // SLICES: what is open, plus the winner even if it has closed — the dial
  // has to be able to land on it, and dropping it would be a silent re-draw.
  // Every other closed venue is left off and counted in the note.
  const slices = pool.filter(v => v === winner || openStatus(v).open);
  const openCount = slices.length - (winnerClosed ? 1 : 0);
  const closedCount = pool.length - slices.length;

  if (!shared && slices.length < 2) {
    const one = (VENUE_TYPE_META[filter]?.one || 'place').toLowerCase();
    showToast(slices.length === 1
      ? tr('Only one {type} open right now — {name}', { type: one, name: slices[0].short_name || slices[0].name })
      : tr('No {type}s open right now — nothing to spin yet', { type: one }));
    return;
  }

  const spinnable = slices.length >= 2 && !!winner;

  closeWheel();
  const title = isNight() ? tr('Which one tonight?') : tr('Which one today?');

  /* The closed note, verbatim from the brief's shape. Only ever shown for a
     shared wheel, because a local one is built from open venues and can
     never have a closed slice to report. It names a number rather than the
     venues: the point is "this link is a bit stale", not a roll-call. */
  const closedNote = closedCount
    ? `<div class="wheel-note">${closedCount === 1
        ? tr('1 place on this wheel is closed now — it has been left off.')
        : tr('{n} places on this wheel are closed now — they have been left off.', { n: closedCount })}</div>`
    : '';

  const emptyNote = spinnable ? '' :
    `<div class="wheel-note wheel-note-empty">${openCount === 1
      ? tr('Only one place on this wheel is open right now, so there is nothing to spin.')
      : tr('Nothing on this wheel is open right now.')}</div>`;
  // nothing to spin AND the fixed winner is shut: still say who won, rather
  // than leaving the friend to wonder what everyone else is looking at
  const staticResult = !spinnable && winnerClosed ? wheelClosedResultHtml(winner) : '';

  const ov = document.createElement('div');
  ov.className = 'wheel-pop';
  ov.innerHTML = `
    <div class="wheel-sheet" role="dialog" aria-modal="true" aria-label="${tr('Spin the wheel')}">
      <div class="wheel-grip"></div>
      <div class="wheel-head">
        <span class="wheel-title">${title}</span>
        <button type="button" class="wheel-close" aria-label="${tr('Close')}">✕</button>
      </div>
      <div class="wheel-body">
        ${spinnable ? `
        <div class="wheel-stage">
          <span class="wheel-phai">
            <img src="assets/mascot/phai-looking-over.svg" alt="" width="200" height="240" draggable="false">
          </span>
          <svg class="wheel-dial wheel-idle" viewBox="0 0 200 200" aria-hidden="true">${wheelFrameHtml(wheelDialHtml(slices))}</svg>
        </div>
        <div class="wheel-readout" aria-hidden="true"><span class="wheel-readout-name">${tr('Tap Spin and let Phai choose')}</span></div>` : ''}
        ${closedNote}
        ${emptyNote}
        ${staticResult}
        ${spinnable ? `
        <div class="wheel-result" aria-live="polite"></div>
        <div class="wheel-actions">
          <button type="button" class="wheel-btn wheel-btn-go" data-wheel-spin>${tr('Spin')}</button>
          <button type="button" class="wheel-btn wheel-btn-2nd" data-wheel-share>${tr('Share this wheel')}</button>
        </div>` : `
        <div class="wheel-actions">
          <button type="button" class="wheel-btn wheel-btn-2nd" data-wheel-browse>${tr("See what's open")}</button>
        </div>`}
      </div>
    </div>`;
  document.body.appendChild(ov);
  // double rAF — same reason as showMoodIntro()/openVibePop(): a single one
  // let this append+show sequence get stuck mid-transition
  requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('show')));

  wheelPop = { ov, pool, slices, seed, winner, winnerClosed, shared, spun: false };

  ov.addEventListener('click', (e) => { if (e.target === ov) closeWheel(); });
  // delegated: the result (card or closed line) is injected later by
  // spinWheel(), and the no-spin closed line is already here
  ov.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wheel-open]');
    if (!b) return;
    closeWheel();
    openVenue(b.dataset.wheelOpen);
  });
  ov.querySelector('.wheel-close').addEventListener('click', closeWheel);
  document.addEventListener('keydown', wheelKeydown);
  ov.querySelector('[data-wheel-browse]')?.addEventListener('click', () => {
    closeWheel();
    if (!shared) return;
    renderHomeSheet();
  });
  ov.querySelector('[data-wheel-spin]')?.addEventListener('click', () => spinWheel());
  // the dial itself spins it too: it's the thing people reach for
  ov.querySelector('.wheel-stage')?.addEventListener('click', () => spinWheel());
  ov.querySelector('[data-wheel-share]')?.addEventListener('click', () => shareWheel());
}

/* The spin.

   The dial is rotated so the WINNER's slice centre ends under Phai at 12
   o'clock. In clock degrees a slice's centre sits at (i + 0.5) * step, and a
   clockwise CSS rotation of R brings the slice originally at -R to the top —
   so R = 360 - centre, plus whole turns for the travel. The jitter comes off
   the same seeded rng, so it is not a second source of randomness that could
   disagree with the draw: it only moves the landing point inside the slice
   it has already won, and two phones jitter identically.

   Reduced motion gets the SAME final transform with no transition at all,
   not a shortened one — the result appears immediately. Both properties are
   set together (CLAUDE.md: neutralising transform does not neutralise
   transition), and because this is done from JS rather than a @media block
   there is no rule left behind to fight. */
function spinWheel() {
  if (!wheelPop || wheelPop.spun || !wheelPop.winner) return;
  const { ov, slices, seed, winner, winnerClosed, shared } = wheelPop;
  wheelPop.spun = true;

  const idx = slices.findIndex(v => v.id === winner.id);
  const step = 360 / slices.length;
  const jitterRng = mulberry32(seed ^ 0x9E3779B9);
  const jitter = (jitterRng() - 0.5) * step * 0.6;
  const target = 360 * 5 + (360 - ((idx + 0.5) * step + jitter));

  const g = ov.querySelector('.wheel-spinner');
  const btn = ov.querySelector('[data-wheel-spin]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (btn) { btn.disabled = true; btn.textContent = tr('Spinning…'); }

  const dial = ov.querySelector('.wheel-dial');
  const readout = ov.querySelector('.wheel-readout-name');
  dial?.classList.remove('wheel-idle');
  /* The motion (Dec 19 2026): a short wind-up backwards, the long spin
     slowing right down, a creep just past the landing point and a rock
     back onto it. The creep stays inside the winning slice — jitter is at
     most 0.3 of a slice and the creep at most 0.16 — so the readout never
     names anything but the winner once it has stopped. One Web Animation
     with keyframes, so the whole curve is one object to cancel. */
  let total = 0;
  if (g && !reduced && g.animate) {
    const over = Math.min(step * 0.16, 7);
    total = WHEEL_SPIN_MS;
    g.animate([
      { transform: 'rotate(0deg)', easing: 'cubic-bezier(.45,0,.55,1)' },
      { transform: 'rotate(-16deg)', offset: 0.07, easing: 'cubic-bezier(.1,.62,.12,1)' },
      { transform: `rotate(${(target + over).toFixed(2)}deg)`, offset: 0.91, easing: 'cubic-bezier(.45,0,.55,1)' },
      { transform: `rotate(${target.toFixed(2)}deg)` },
    ], { duration: total, fill: 'forwards' });
    dial?.classList.add('wheel-spinning');
    // the pointer flap and the readout follow the dial: which slice is under
    // 12 o'clock, read off the rotation the browser is actually drawing
    const pointer = ov.querySelector('.wheel-pointer');
    let last = -1, lastTick = 0;
    const follow = (now) => {
      if (!wheelPop || wheelPop.ov !== ov || !dial?.classList.contains('wheel-spinning')) return;
      const m = getComputedStyle(g).transform;
      const mm = m && m !== 'none' ? m.match(/matrix\(([^,]+),\s*([^,]+)/) : null;
      if (mm) {
        const ang = Math.atan2(parseFloat(mm[2]), parseFloat(mm[1])) * 180 / Math.PI;
        const under = Math.floor((((360 - ang) % 360) + 360) % 360 / step) % slices.length;
        if (under !== last) {
          if (last !== -1 && pointer) {
            // two classes with the same keyframes under two names: swapping
            // them restarts the flick without forcing a reflow per frame
            const odd = pointer.classList.contains('tick-a');
            pointer.classList.toggle('tick-a', !odd); pointer.classList.toggle('tick-b', odd);
            // a buzz per click, only once it's slow enough to count them
            if (now - lastTick > 140) { try { navigator.vibrate?.(6); } catch (e) {} }
          }
          last = under; lastTick = now;
          if (readout) readout.textContent = shownName(slices[under]);
        }
      }
      requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
  } else if (g) {
    g.style.transition = 'none';
    g.style.transform = `rotate(${target.toFixed(2)}deg)`;
  }

  const land = () => {
    if (!wheelPop || wheelPop.ov !== ov) return;   // closed mid-spin
    dial?.classList.remove('wheel-spinning');
    if (readout) {
      readout.textContent = shownName(winner);
      readout.parentElement.classList.add(winnerClosed ? 'wheel-readout-closed' : 'wheel-readout-won');
    }
    if (!winnerClosed) dial?.classList.add('wheel-landed');
    // a winner that has shut is not something to be delighted about: Phai
    // stays as it was, the winning slice dims, and the result is a status
    // line rather than a card to tap through to
    const phai = ov.querySelector('.wheel-phai img');
    if (phai && !winnerClosed) phai.src = 'assets/mascot/phai-delighted.svg';
    if (winnerClosed) ov.querySelector(`[data-slice="${CSS.escape(winner.id)}"]`)?.classList.add('wheel-slice-closed');
    const res = ov.querySelector('.wheel-result');
    if (res) res.innerHTML = winnerClosed ? wheelClosedResultHtml(winner) : wheelResultCardHtml(winner);
    if (!winnerClosed) {
      revealWheelPick(ov, winner);
      return;
    }
    if (btn) {
      btn.disabled = false;
      // a shared wheel has exactly one answer — that is the feature, so there
      // is nothing to spin again. A local one re-rolls with a fresh seed.
      if (shared) { btn.remove(); }
      else {
        btn.textContent = tr('Spin again');
        btn.classList.remove('wheel-btn-go');
        btn.classList.add('wheel-btn-2nd');
        btn.onclick = () => openWheel({ filter: state.filter });
      }
    }
  };
  if (reduced || !total) land(); else setTimeout(land, total + 60);
}

/* "Share this wheel" — /?wheel=<id,id,…>&seed=<n>, and nothing else. The
   whole wheel travels in the URL: no row written anywhere, no id to look up,
   nothing that can expire. Whoever opens it re-runs the identical draw
   locally (see wheelWinner()).

   The ids are the POOL, not the slices. wheelWinner() shuffles the pool, so
   a recipient has to shuffle the same list to land where the sharer did —
   re-sharing a link with a closed venue dropped would change the shuffle
   and with it the answer. For a local spin the two are the same list (the
   pool is built from open venues); for a re-shared link the closed ones
   ride along and each recipient drops them with the usual note. seed is the
   one already used here, so the sharer and every recipient see the same
   answer — including the sharer, who may have spun before sharing. */
/* The payoff. The dial has stopped on an open place: the winning slice
   pulses, the phone buzzes, confetti goes off over the wheel — and then,
   rather than a small card to tap, the wheel steps aside for the place's
   own page, with Phai's "picked this one" banner on top (pickBannerHtml())
   and a second burst of confetti over it. A closed winner gets none of
   this (see the closed branch in spinWheel()). */
// a beat longer than before the wheel polish: the landing (bulbs flashing,
// the name bouncing in) is the moment, and it needs time to be seen
const PICK_REVEAL_MS = 1800;
const WHEEL_SPIN_MS = 5200;

function revealWheelPick(ov, winner) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  ov.querySelector(`[data-slice="${CSS.escape(winner.id)}"]`)?.classList.add('wheel-slice-win');
  ov.querySelector('.wheel-actions')?.classList.add('wheel-actions-out');
  try { navigator.vibrate?.([30, 50, 90]); } catch (e) {}
  const stage = ov.querySelector('.wheel-stage');
  if (stage && !reduced) {
    const box = document.createElement('div');
    box.className = 'wheel-confetti';
    stage.appendChild(box);
    confettiSvg().then(html => playOnceInto(box, html, 2200));
  }
  const { pool, seed, shared } = wheelPop;
  const pick = { id: winner.id, ids: pool.map(v => v.id), seed, shared, filter: state.filter };
  setTimeout(() => {
    if (!wheelPop || wheelPop.ov !== ov) return;   // closed during the pause
    closeWheel();
    state.wheelPick = pick;
    openVenue(winner.id);
    if (!reduced) {
      const burst = document.createElement('div');
      burst.className = 'pick-confetti';
      document.body.appendChild(burst);
      confettiSvg().then(html => playOnceInto(burst, html, 3000));
      setTimeout(() => burst.remove(), 3100);
    }
  }, reduced ? 400 : PICK_REVEAL_MS);
}

// the top of a venue page that the wheel just picked. TODO(lao):
// 'ໄຟເລືອກໃຫ້ແລ້ວ!' ("Phai picked it for you!").
function pickBannerHtml(v) {
  const p = state.wheelPick;
  if (!p || p.id !== v.id) return '';
  return `<div class="pick-banner" role="status">
    <img class="pick-phai" src="assets/mascot/phai-delighted.svg" alt="" width="200" height="240" draggable="false">
    <div class="pick-text">
      <div class="pick-en">${tr('Phai picked this one')}</div>
    </div>
    <div class="pick-actions">
      ${p.shared ? '' : `<button type="button" class="pick-btn" data-pick-again>${tr('Spin again')}</button>`}
      <button type="button" class="pick-btn pick-btn-share" data-pick-share aria-label="${tr('Share the result')}">${icoShare(16)}</button>
    </div>
  </div>`;
}

function bindPickBanner() {
  const p = state.wheelPick;
  if (!p) return;
  document.querySelector('[data-pick-again]')?.addEventListener('click', () => {
    state.wheelPick = null;
    openWheel({ filter: p.filter });
  });
  document.querySelector('[data-pick-share]')?.addEventListener('click', () => {
    const v = venueById(p.id);
    const name = v ? (v.short_name || v.name) : '';
    return shareOrCopy({
      title: tr('Linshdee — the wheel picked'),
      text: tr('The wheel picked {name}. Same wheel, same answer:', { name }),
      url: wheelShareUrl(p.ids, p.seed),
      copied: tr('Link copied — paste it to the group'),
    });
  });
}

function wheelShareUrl(ids, seed) {
  return `${SITE_ORIGIN}/?wheel=${ids.map(encodeURIComponent).join(',')}&seed=${seed}`;
}

function shareWheel() {
  if (!wheelPop) return;
  const { pool, seed } = wheelPop;
  const url = wheelShareUrl(pool.map(v => v.id), seed);
  // TODO(lao): "ເລືອກບ່ອນໃດດີ?" is the phrasing given in the task, reused
  // here and in the overlay title and functions/index.js's og block so the
  // link, the preview and the page all say the same thing. Not yet checked
  // by a native speaker.
  const text = isNight() ? tr('Which one tonight? Spin the wheel:') : tr('Which one today? Spin the wheel:');
  return shareOrCopy({
    title: tr('Linshdee — spin the wheel'),
    text, url,
    copied: tr('Wheel link copied — paste it to the group'),
  });
}

/* ---------- Cloudinary URLs: build the delivery URL a slot actually renders at */
// venues.photos / events.photo store "<version>/<publicId>" (see
// scripts/export-venues.js, functions/api/venues/[id].js), not full URLs —
// this is the one place that turns that into something an <img> can load,
// so cloud name and transform live here once instead of being repeated (or
// baked into stored rows, which is what made switching providers/transforms
// mean rewriting every row in the first place). Always applies
// q_auto,f_auto,dpr_auto plus the requested width; never reads a transform
// out of the stored value. If `stored` is already a full URL (unconverted
// row, or anything not hosted on Cloudinary), it's returned unchanged — a
// bad row degrades instead of breaking.
const CLOUDINARY_CLOUD_NAME = 'dzxg1vyi8';
// what a converted row actually looks like (see the migration note on
// SCHEMA_NOTES in scripts/export-venues.js) — anything else reaching here
// is either an unconverted full URL (handled above) or a data bug.
const CLOUDINARY_STORED_RE = /^v\d+\/.+$/;
function cloudinaryUrl(stored, width) {
  if (typeof stored !== 'string') return stored;
  // venue photos the site hosts itself (assets/venues/<id>/<n>.jpg) have
  // smaller copies next to them, made Dec 26 2026: <n>-480.jpg and
  // <n>-900.jpg. A 124px list thumbnail used to download the full
  // 1200-1400px original (up to ~200KB each, ~1.7MB on a first visit).
  // scripts/check-data.js fails if a photo in the data lacks its copies.
  const own = /^(https:\/\/linshdee\.com)?(\/?assets\/venues\/[^?#]+)\.jpg$/i.exec(stored);
  if (own && width && width <= 600) return `${own[1] || ''}${own[2]}-${width <= 240 ? 480 : 900}.jpg`;
  if (/^https?:\/\//i.test(stored)) return stored;
  // shipped with the site (assets/welcome/*.webp, Dec 2026): already sized
  if (stored.startsWith('assets/')) return stored;
  if (!CLOUDINARY_STORED_RE.test(stored)) {
    console.warn('cloudinaryUrl: stored value is neither a full URL nor "v<digits>/<publicId>":', stored);
  }
  return `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/w_${width},q_auto,f_auto,dpr_auto/${stored}`;
}

// profile pictures only: square, centre-cropped to `size` — the circular
// mask itself is CSS (border-radius:50%, see .fl-avatar/#avatarSlot img), not
// baked into this transform, so the same stored photo works at any size
function cloudinaryAvatarUrl(stored, size) {
  if (typeof stored !== 'string') return stored;
  if (/^https?:\/\//i.test(stored)) return stored;
  return `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/c_fill,g_center,w_${size},h_${size},q_auto,f_auto,dpr_auto/${stored}`;
}

// dev-only guard for the bug class cloudinaryUrl() itself can't see: a call
// site that skips it entirely and drops a raw stored value straight into an
// <img src>, which the browser then resolves against our own origin instead
// of Cloudinary (exactly what happened to the On Fire / Tonight hero cards
// this was added for). data: is allowed — every no-photo placeholder tile
// (see venueTileUri()) is a data URI, not a bug. Reuses ?debug=1 rather than
// a separate flag (see DEBUG_GEO above).
if (DEBUG_GEO) {
  new MutationObserver(muts => {
    for (const m of muts) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        const imgs = node.matches('img') ? [node] : [...node.querySelectorAll('img')];
        for (const img of imgs) {
          const src = img.getAttribute('src') || '';
          if (!/^(https?:|data:|\/)/.test(src)) {
            console.error('bad <img> src — looks like it skipped cloudinaryUrl():', src, img);
          }
        }
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}

/* ---------- no-photo placeholder tile ---------- */
// shared by every no-photo spot in the app — list/collage/hcard thumbs, the
// venue sheet hero, event cards with no venue — plus reused as the
// onerror/timeout fallback for any venue <img> (see watchImgLoad) so a photo
// that fails to load reads the same as "no photos at all" instead of a
// blank grey box. Renders a type glyph (bar/cafe/venue) on a barely-tinted
// diagonal gradient with the initial small in the bottom-left, so it reads
// as a deliberate placeholder rather than missing data.
//
// Two aspect buckets (square vs. 16:9-ish "wide") rather than one shape
// stretched everywhere: object-fit:cover on a single square image would
// crop a bottom-anchored letter clean out of the widest slots (collage's
// big tile can hit ~2.4:1 depending on card width) — each bucket's letter
// position is kept inside the vertical band that survives cover-cropping
// at the aspect ratios these tiles actually render at.
const TILE_GLYPHS = {
  bar: '<polygon points="4,4 20,4 12,14"/><rect x="11" y="14" width="2" height="6"/><rect x="7" y="20" width="10" height="2" rx="1"/>',
  cafe: '<path d="M5 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5Z"/><path d="M16 11h2a2 2 0 0 1 0 4h-2" fill="none" stroke="currentColor" stroke-width="1.6"/><ellipse cx="11" cy="21.5" rx="8" ry="1.4"/>',
  venue: '<rect x="5" y="7" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5 7 12 3 19 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  // PROPOSED — fork and spoon, not chopsticks or a cloche: spoon-and-fork is
  // how a Lao table is actually laid, and a cloche reads as hotel dining.
  // Same construction as the three above: solid fills for mass, 1.6 strokes
  // for line, 24-unit box, nothing finer than the cafe cup's handle.
  restaurant: '<path d="M5 3v5a3 3 0 0 0 6 0V3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M8 3v5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="7.2" y="10.5" width="1.6" height="10.5" rx=".8"/><ellipse cx="16.5" cy="7" rx="3" ry="4.2"/><rect x="15.7" y="10.5" width="1.6" height="10.5" rx=".8"/>'
};

function mixHex(fromHex, toHex, amount) {
  const a = fromHex.replace('#', ''), b = toHex.replace('#', '');
  const chan = i => Math.round(parseInt(a.slice(i, i + 2), 16) + (parseInt(b.slice(i, i + 2), 16) - parseInt(a.slice(i, i + 2), 16)) * amount)
    .toString(16).padStart(2, '0');
  return `#${chan(0)}${chan(2)}${chan(4)}`;
}

/* Illustrated stand-ins for a venue with no photos yet (Kar's art,
   assets/art/): one scene per type, used everywhere the drawn tile below
   used to be — cards, the venue page header, the wheel, Your Vientiane.
   Deliberately generic (a bar counter, a café table, a riverside market),
   never a picture of any particular venue: it says "no photo yet", not
   "this is the place". Types without art (restaurant) keep the tile. */
const TYPE_COVER_ART = {
  bar: 'assets/art/cover-bar.webp',
  cafe: 'assets/art/cover-cafe.webp',
  venue: 'assets/art/cover-market.webp',
};

// art = false: the drawn tile even where art exists — for the stand-in a
// real photo is about to replace (collagePhotosHtml()'s lazy tiles), where
// loading a picture only to swap it out would be a wasted request and a flash
function venueTileUri(name, type, wide, showLetter = true, art = true) {
  if (art && TYPE_COVER_ART[type]) return TYPE_COVER_ART[type];
  const letter = (name || '?').charAt(0).toUpperCase();
  const glyphKey = Object.hasOwn(TILE_GLYPHS, type) ? type : 'venue';
  // one neutral ink for all three types. This was --teal / --flame / --violet
  // per type, which meant every venue without a photo printed a saturated
  // letter and glyph into the list — the same map-token borrowing the chip
  // dots and the mood cards were doing, and the one with the most instances
  // on screen. The glyph still differs by type (TILE_GLYPHS above), and the
  // card carries the venue's name and type in text beside it; on the map,
  // where a marker has neither, the pin colours are untouched.
  const cs = getComputedStyle(document.documentElement);
  const fg = cs.getPropertyValue('--mute').trim() || '#8A8494';
  // light theme gets a hardcoded tan rather than the (near-white) --ink3
  // token — matches the rest of the app's light-theme surface treatment
  const bg1 = state.theme === 'light' ? '#DFD4BC' : (cs.getPropertyValue('--ink3').trim() || '#241E31');
  const bg2 = mixHex(bg1, fg, 0.12);
  const w = wide ? 160 : 100, h = wide ? 90 : 100;
  const size = Math.min(w, h) * 0.34;
  const gx = (w - size) / 2, gy = (h - size) / 2;
  const fontSize = wide ? h * 0.2 : h * 0.22;
  const lx = w * (wide ? 0.06 : 0.08), ly = h * (wide ? 0.8 : 0.86);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#g)"/>` +
    `<g transform="translate(${gx} ${gy})" fill="${fg}" fill-opacity="0.18" stroke-opacity="0.18" color="${fg}">` +
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24">${TILE_GLYPHS[glyphKey]}</svg></g>` +
    (showLetter ? `<text x="${lx}" y="${ly}" font-family="Space Grotesk, sans-serif" font-weight="700" font-size="${fontSize}" fill="${fg}">${esc(letter)}</text>` : '') +
    `</svg>`;
  return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

/* ---------- shared loading indicator: flame-coloured expanding ring ---------- */
// the sweep (lring-sweep, on the arc) reads as progress, the widening
// (lring-spin rotating the whole ring while the arc's dashoffset breathes)
// as liveliness — see .lring rules in css/style.css. Inherits colour, so it
// needs a wrapper/ancestor with color set (var(--flame) unless the
// surrounding background is already flame-coloured, e.g. .btn-go, where it
// should inherit that button's existing --ink icon colour instead).
/* ---------- skeleton loading ----------
   Grey placeholder shapes in the layout of what's coming, with a soft
   light sweeping across them (.sk in css/style.css), instead of a spinner
   or "Loading…". The page looks almost ready straight away, and nothing
   jumps when the real content lands, because it lands in the same places.
   Photos get the same sweep on their own: any Cloudinary <img> shimmers
   until it has loaded (see markLoadedImages() below). */
function skLine(w, extra = '') { return `<div class="sk sk-line ${extra}" style="width:${w}%"></div>`; }
function skRow() {
  return `<div class="sk-row"><div class="sk sk-thumb"></div>
    <div class="sk-row-text">${skLine(55)}${skLine(35, 'sk-sm')}</div></div>`;
}
// the You screen while /api/me (and the bits that come with it) load:
// flame card, challenge card, then a short list, as on the real screen
function youSkeletonHtml() {
  return `<div class="fl-wrap sk-page" aria-busy="true" aria-label="${tr('Loading')}">
    <div class="fl-card sk-card sk-center">
      <div class="sk sk-circle"></div>${skLine(38, 'sk-lg')}${skLine(26, 'sk-sm')}${skLine(60)}
    </div>
    <div class="fl-card sk-card">${skLine(40, 'sk-sm')}${skLine(75, 'sk-lg')}<div class="sk sk-bar"></div></div>
    <div class="fl-card sk-card">${skRow()}${skRow()}${skRow()}</div>
  </div>`;
}

// marks every <img> once it has loaded (or failed), so the photo shimmer
// in css/style.css stops. One listener on the document: load and error
// don't bubble, but they do reach a capturing listener, so this covers
// every image the app ever renders without touching each template.
(function markLoadedImages() {
  const done = e => { if (e.target?.tagName === 'IMG') e.target.classList.add('ld'); };
  document.addEventListener('load', done, true);
  document.addEventListener('error', done, true);
})();

function loadingRing(size = 28) {
  return `<svg class="lring" width="${size}" height="${size}" viewBox="0 0 44 44" aria-hidden="true">
    <circle class="lring-track" cx="22" cy="22" r="18" fill="none"
            stroke="currentColor" stroke-width="3" opacity=".16"/>
    <circle class="lring-arc" cx="22" cy="22" r="18" fill="none"
            stroke="currentColor" stroke-width="3" stroke-linecap="round"
            stroke-dasharray="113" stroke-dashoffset="85"/>
  </svg>`;
}

// the photo-upload progress label (see wireVenuePhotoUpload()) wraps its
// live percentage in a loadingRing() rather than showing it as bare text
function uploadPctHtml(pct) {
  return `<span class="upload-pct">${loadingRing(22)}<span class="upload-pct-num">${pct}%</span></span>`;
}

/* ---------- photo lightbox ---------- */
// full-screen viewer shared by the venue sheet gallery and the owner edit
// form's photo thumbnails — a fresh, simple implementation (not the removed
// gallery overlay): natural aspect on a dark backdrop, swipe or arrow
// between photos, tap outside or × to close, Escape on desktop. Requests
// w_1600 (see cloudinaryUrl()) since this is the one place a photo needs to
// read at full size, not the thumbnail width every other call site uses.
let lightbox = null; // { photos, index, ov, track, pushed } while open, else null
// Dec 19 2026 rebuild: the photos sit side by side in a scroll-snap strip,
// so a swipe follows the finger and glides to the next photo (the old viewer
// swapped the src with no movement at all). Swipe down to close, tap the
// dark area to close, × to close, and on phones the back button closes just
// the photo (a history entry is pushed for it) rather than the venue under it.
// Photos load as they come near (current ±1), each fading in over a shimmer.
let lightboxSkipPop = false;

function lightboxLoad(i) {
  if (!lightbox) return;
  const img = lightbox.track.children[i]?.querySelector('img');
  if (!img || img.getAttribute('src')) return;
  img.src = cloudinaryUrl(lightbox.photos[i], 1600);
}

function lightboxRender() {
  const { photos, index, ov } = lightbox;
  const many = photos.length > 1;
  ov.querySelector('.lightbox-count').textContent = many ? `${index + 1} / ${photos.length}` : '';
  ov.querySelector('.lightbox-prev').hidden = !many || index === 0;
  ov.querySelector('.lightbox-next').hidden = !many || index === photos.length - 1;
  ov.querySelectorAll('.lb-dot').forEach((d, i) => d.classList.toggle('on', i === index));
  [index, index + 1, index - 1].forEach(lightboxLoad);
}

function lightboxStep(delta) {
  if (!lightbox) return;
  const i = Math.max(0, Math.min(lightbox.photos.length - 1, lightbox.index + delta));
  if (i === lightbox.index) return;
  const t = lightbox.track;
  t.scrollTo({ left: i * t.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function lightboxKeydown(e) {
  if (!lightbox) return;
  if (e.key === 'Escape') closeLightbox(true);
  else if (e.key === 'ArrowLeft') lightboxStep(-1);
  else if (e.key === 'ArrowRight') lightboxStep(1);
}

// byUser: closed by the person (×, backdrop, swipe down, Escape), so the
// history entry pushed for the viewer is taken back off too. Internal callers
// (leaveVenue, goHome, a re-open) pass nothing and leave history alone.
function closeLightbox(byUser) {
  if (!lightbox) return;
  const { ov, pushed } = lightbox;
  document.removeEventListener('keydown', lightboxKeydown);
  ov.classList.remove('show');
  setTimeout(() => ov.remove(), 220);
  lightbox = null;
  document.documentElement.classList.remove('lb-open');
  if (byUser === true && pushed && history.state?.psdPhoto) { lightboxSkipPop = true; history.back(); }
}

// the browser/hardware back button while the viewer is open: close just the
// viewer. Returns true when it handled the pop, so the venue's own popstate
// handler leaves the venue alone.
function lightboxOnPopstate() {
  if (lightboxSkipPop) { lightboxSkipPop = false; return true; }
  if (lightbox) { closeLightbox(); return true; }
  return false;
}

// photos: array of stored "<version>/<publicId>" values; index: which one
// to open on; title (optional): the venue's name, shown above the photo.
// Safe to call with an empty/missing array (no-ops) so a click handler
// doesn't need its own guard.
function openLightbox(photos, index, title) {
  if (!photos || !photos.length) return;
  closeLightbox(); // guard against a stray double-open
  index = Math.max(0, Math.min(photos.length - 1, index || 0));
  const ov = document.createElement('div');
  ov.className = 'lightbox';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', title || tr('Photos'));
  const many = photos.length > 1;
  ov.innerHTML = `
    <div class="lb-top">
      <div class="lb-title">${title ? esc(title) : ''}</div>
      <div class="lightbox-count" aria-live="polite"></div>
      <button type="button" class="lightbox-close" aria-label="${tr('Close')}">✕</button>
    </div>
    <div class="lb-track">${photos.map((_, i) => `
      <div class="lb-slide"><img class="lightbox-img" alt="${esc(tr('Photo {a} of {b}', { a: i + 1, b: photos.length }))}" decoding="async" draggable="false"></div>`).join('')}
    </div>
    <button type="button" class="lightbox-prev" aria-label="${tr('Previous photo')}">‹</button>
    <button type="button" class="lightbox-next" aria-label="${tr('Next photo')}">›</button>
    ${many && photos.length <= 12 ? `<div class="lb-dots" aria-hidden="true">${photos.map(() => '<span class="lb-dot"></span>').join('')}</div>` : ''}`;
  document.body.appendChild(ov);
  const track = ov.querySelector('.lb-track');
  lightbox = { photos, index, ov, track, pushed: false };
  document.documentElement.classList.add('lb-open');
  track.querySelectorAll('img').forEach(img => {
    const done = () => img.closest('.lb-slide')?.classList.add('ready');
    img.addEventListener('load', done);
    img.addEventListener('error', done);
  });
  track.scrollLeft = index * track.clientWidth;
  lightboxRender();
  if (isMobile()) {
    try { history.pushState({ ...(history.state || {}), psdPhoto: 1 }, ''); lightbox.pushed = true; } catch (e) {}
  }
  // double rAF — see showMoodIntro()'s comment; single rAF let this same
  // append+show sequence get stuck mid-transition
  requestAnimationFrame(() => requestAnimationFrame(() => {
    ov.classList.add('show');
    if (lightbox?.ov === ov) track.scrollLeft = index * track.clientWidth; // after layout settles
  }));

  // which photo is in view: whichever slide the strip is closest to
  let raf = 0;
  track.addEventListener('scroll', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (lightbox?.ov !== ov) return;
      const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      if (i !== lightbox.index && i >= 0 && i < photos.length) { lightbox.index = i; lightboxRender(); }
    });
  }, { passive: true });
  // rotating a phone or resizing a window: keep the same photo in view
  const onResize = () => { if (lightbox?.ov === ov) track.scrollLeft = lightbox.index * track.clientWidth; };
  window.addEventListener('resize', onResize);
  ov.addEventListener('transitionend', () => { if (!ov.isConnected) window.removeEventListener('resize', onResize); });

  // tap the dark area (anything that isn't the photo or a button) closes
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.classList.contains('lb-slide') || e.target === track || e.target.classList.contains('lb-top')) closeLightbox(true);
  });
  ov.querySelector('.lightbox-close').addEventListener('click', () => closeLightbox(true));
  ov.querySelector('.lightbox-prev').addEventListener('click', () => lightboxStep(-1));
  ov.querySelector('.lightbox-next').addEventListener('click', () => lightboxStep(1));
  document.addEventListener('keydown', lightboxKeydown);

  // swipe down (or up) to close. The strip is touch-action: pan-x, so the
  // browser handles sideways swipes itself and leaves vertical ones to us.
  // The direction is decided once, on the first 10px, so a sideways swipe
  // that drifts never starts dragging the photo down.
  let sx = 0, sy = 0, mode = null, dy = 0;
  const slideNow = () => track.children[lightbox?.index ?? 0];
  track.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { mode = 'multi'; return; }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; mode = null; dy = 0;
  }, { passive: true });
  track.addEventListener('touchmove', (e) => {
    if (mode === 'multi' || e.touches.length !== 1) { mode = 'multi'; return; }
    const x = e.touches[0].clientX - sx, y = e.touches[0].clientY - sy;
    if (!mode && Math.hypot(x, y) > 10) mode = Math.abs(y) > Math.abs(x) ? 'v' : 'h';
    if (mode !== 'v') return;
    dy = y;
    const s = slideNow();
    if (s) { s.style.transition = 'none'; s.style.transform = `translateY(${dy}px) scale(${1 - Math.min(Math.abs(dy) / 2000, .08)})`; }
    ov.style.setProperty('--lb-fade', String(Math.max(0.35, 1 - Math.abs(dy) / 500)));
  }, { passive: true });
  track.addEventListener('touchend', () => {
    if (mode === 'v') {
      const s = slideNow();
      if (Math.abs(dy) > 110) closeLightbox(true);
      else {
        if (s) { s.style.transition = ''; s.style.transform = ''; }
        ov.style.removeProperty('--lb-fade');
      }
    }
    mode = null; dy = 0;
  }, { passive: true });
}

// wires the fallback for one <img>: onerror swaps in the monogram
// immediately; a 6s watchdog covers requests that never fire load OR error
// (a stalled connection, a host that hangs) since a blank box is worse than
// a letter. onSettled(ok) — used by watchCollageCard() for hero promotion —
// fires once either way, after any monogram swap has already happened.
function watchImgLoad(img, v, onSettled) {
  // re-arms cleanly if called again on an img whose src just changed — the
  // venue sheet's collage tiles are re-rendered and re-watched on every
  // openVenue(), including a sticky re-open of the venue already showing
  delete img.dataset.settled;
  delete img.dataset.monogram;
  const finish = (ok) => {
    if (img.dataset.settled === '1') return;
    img.dataset.settled = '1';
    img.closest('.collage-tile')?.classList.remove('is-loading');
    if (!ok) {
      console.warn('[muan] image failed to load:', img.src);
      img.dataset.monogram = '1';
      img.onerror = null;
      const wide = img.classList.contains('big-thumb');
      img.src = venueTileUri(v.short_name || v.name, v.type, wide);
    }
    onSettled?.(ok);
  };
  img.addEventListener('load', () => finish(true), { once: true });
  img.addEventListener('error', () => finish(false), { once: true });
  setTimeout(() => { if (!img.complete || img.naturalWidth === 0) finish(false); }, 6000);
}

// collage-specific: if the big hero tile's photo fails but a smaller tile's
// photo is (or later becomes) available, promote that photo into the hero
// slot rather than leaving the hero on its monogram while a real photo sits
// unused in a small tile next to it. Runs on every image's settle (load
// order between tiles isn't guaranteed) so it catches whichever image
// resolves last, in either direction.
function watchCollageCard(cardEl, v) {
  const heroImg = cardEl.querySelector('.collage-tile-big img');
  const otherImgs = [...cardEl.querySelectorAll('.collage-tile:not(.collage-tile-big) img')];
  if (!heroImg) { otherImgs.forEach(img => watchImgLoad(img, v)); return; }

  const tryPromote = () => {
    if (heroImg.dataset.monogram !== '1' || heroImg.dataset.promoted === '1') return;
    const good = otherImgs.find(img => img.dataset.settled === '1' && img.dataset.monogram !== '1');
    if (!good) return;
    heroImg.dataset.promoted = '1';
    heroImg.src = good.src;
  };

  watchImgLoad(heroImg, v, tryPromote);
  otherImgs.forEach(img => watchImgLoad(img, v, tryPromote));
}

// swaps a card's tiles from their placeholder monogram src to their real
// (already width-rewritten, see cloudinaryUrl()) photo URL, then arms
// the load/error/timeout fallback for those real requests — called once per
// card, when that card's IntersectionObserver decides it's actually time to
// load it (observeCollageCards() for the Recommended café list, vibePopObserver
// in openVibePop() for the mood popup)
function loadCollageCardPhotos(cardEl, v) {
  cardEl.querySelectorAll('img[data-src]').forEach(img => {
    img.src = img.dataset.src;
    delete img.dataset.src;
    // shows the ring centred on the still-visible monogram until this
    // tile's real request settles (watchImgLoad()'s finish() clears it)
    img.closest('.collage-tile')?.classList.add('is-loading');
  });
  watchCollageCard(cardEl, v);
}

// pinned-state affordance for the sticky chip bar (see #sheet .chip-bar in
// style.css) — an IntersectionObserver on a 1px-tall sentinel placed just
// above it, rather than a scroll listener: no per-scroll-frame handler on
// exactly the phones this bar's pinning bug was reported on. When the
// sentinel scrolls out of view the bar has stuck; toggling .pinned adds the
// hairline that makes the stuck state read as intentional rather than a
// rendering glitch.
let chipPinObserver = null;
function observeChipPin() {
  chipPinObserver?.disconnect();
  const sentinel = document.getElementById('chipSentinel');
  if (!sentinel) return;
  chipPinObserver = new IntersectionObserver(([entry]) => {
    chipBarEl.classList.toggle('pinned', !entry.isIntersecting);
    alignWeave();
  }, { root: document.getElementById('sheet'), threshold: 0 });
  chipPinObserver.observe(sentinel);
}

// ~15 photo requests firing at once across five collage cards blew past the
// browser's per-host connection limit and most just sat at complete=false
// indefinitely (see the MEASURED note this was written for). Each card's
// <img> starts on a monogram placeholder with the real URL parked in
// data-src (see collagePhotosHtml()); this loads a card's real photos only
// once it's within ~200px of becoming visible. root must be #sheet, not the
// window — #sheet is the element that actually scrolls (see its overflow-y
// in style.css), so viewport-rooted intersection would report every card as
// always "visible". IntersectionObserver fires immediately for whatever's
// already in range when observe() is called, so the first card (or few,
// depending on sheet height) loads right away with no special-casing.
// Scoped to #sheet .collage-card, not every .collage-card in the document —
// the mood popup's own cards (vibePopObserver, see openVibePop()) live in
// document.body, outside #sheet, so an unscoped query here would also
// (harmlessly, since #sheet isn't their ancestor) try to observe those.
let collageObserver = null;
function observeCollageCards() {
  collageObserver?.disconnect();
  collageObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      collageObserver.unobserve(entry.target);
      const v = venueById(entry.target.dataset.openVenue);
      if (v) loadCollageCardPhotos(entry.target, v);
    }
  }, { root: document.getElementById('sheet'), rootMargin: '200px' });
  document.querySelectorAll('#sheet .collage-card').forEach(card => collageObserver.observe(card));
}

/* ---------- Photo-collage cards: shared by the Recommended café list and the mood popup ---------- */
// "closed" already says so on its own (openStatus() covers "closed today" /
// "closed" / "hours unconfirmed" / a venue's own hours_note); only the
// not-yet-open case ("opens 10 am") needs a "closed ·" prefix to read
// honestly at a glance
function collageStatusLine(v) {
  const st = openStatus(v);
  const statusPart = (st.open || !st.opensLater || !v.hours)
    ? st.label
    : `${tr('closed')} · ${st.label}`;
  // reachable in principle even for a pending venue (no confirmed lat/lng —
  // see CLAUDE.md's pin_status rule) reached via openVibePop()'s unfiltered
  // café list — same null-coordinate guard as venueLine()
  return (state.userPos && v.lat != null && v.lng != null)
    ? `${statusPart} · ${fmtDist(haversine(state.userPos, v))}`
    : statusPart;
}

// truncates the long description to ~80 chars at a word boundary — the
// full text belongs on the venue sheet, not this card
function collageDescLine(v) {
  const d = venueTextL(v, 'description').trim();
  if (!d) return '';
  return d.length <= 80 ? d : d.slice(0, 80).replace(/\s+\S*$/, '') + '…';
}

// 1 large photo across the top (~55%), up to 2 more side by side beneath
// (~45%) — degrades cleanly as photos run out: 2 photos = one large plus
// one wide beneath. A 4th+ photo folds into a "+N" badge on the last tile
// rather than growing the grid further.
//
// every tile starts on the venue's monogram as its actual src (a data URI —
// no request fires) with the real, size-rewritten photo URL parked in
// data-src; whichever IntersectionObserver owns this card (observeCollageCards()
// for the Recommended tab, vibePopObserver for the mood popup) swaps it in
// once the card is about to scroll into view (see loadCollageCardPhotos()),
// rather than every tile across every card requesting a photo the moment
// the list or popup opens.
function collagePhotosHtml(v, altName) {
  const photos = v.photos || [];
  // showLetter:false — this placeholder fills the whole "solo" tile
  // (object-fit:cover, no fixed aspect match), and object-fit:cover on a
  // wide 160:90 SVG crops/rescales the corner letter to wherever a given
  // card's actual rendered aspect puts it; at the popup's short card height
  // that lands the letter right on top of the real .collage-name/.collage-
  // status text below it (MEASURED: on Farsai/Drip 1920s, both photo-less).
  // The real venue name is already shown as text over this image, so the
  // decorative letter is redundant here — dropping it removes the collision
  // outright instead of chasing a safe position that only holds for one
  // specific card height. Every other venueTileUri() call site is
  // unaffected (showLetter defaults to true).
  const phBig = venueTileUri(v.short_name || v.name, v.type, true, false);
  if (!photos.length) {
    return `<div class="collage-photos"><div class="collage-tile collage-tile-big solo">
      <img src="${phBig}" alt="${esc(altName)}"></div></div>`;
  }
  const phSmall = venueTileUri(v.short_name || v.name, v.type, false, true, false);
  const n = Math.min(photos.length, 3);
  const extra = photos.length - 3;
  const ring = `<span class="tile-loading sk"></span>`;
  let html = `<div class="collage-photos">`;
  html += `<div class="collage-tile collage-tile-big${n === 1 ? ' solo' : ''}">
    <img src="${phBig}" data-src="${esc(cloudinaryUrl(photos[0], 600))}" alt="${esc(altName)}" loading="lazy" decoding="async" draggable="false">${ring}</div>`;
  if (n >= 2) {
    const more = n >= 3 && extra > 0 ? extra : null;
    html += `<div class="collage-row">
      <div class="collage-tile"><img src="${phSmall}" data-src="${esc(cloudinaryUrl(photos[1], 300))}" alt="" loading="lazy" decoding="async" draggable="false">${ring}</div>
      ${n >= 3 ? `<div class="collage-tile">
        <img src="${phSmall}" data-src="${esc(cloudinaryUrl(photos[2], 300))}" alt="" loading="lazy" decoding="async" draggable="false">
        ${ring}
        ${more ? `<span class="collage-more">+${more}</span>` : ''}
      </div>` : ''}
    </div>`;
  }
  html += `</div>`;
  return html;
}

// whole-card-tappable collage card, shared by the Cafes › Recommended tab
// and the mood popup's result list (see openVibePop()) — on the Recommended
// tab this is ordinary #sheet content, so [data-open-venue] just works via
// setSheet()'s delegation; the popup lives outside #sheet entirely, so
// openVibePop() wires that same attribute's click handling itself
function collageCardHtml(v) {
  const photos = v.photos || [];
  const descLine = collageDescLine(v);
  const facts = [];
  if (v.contact?.phone) facts.push('📞');
  if (v.parking?.note) facts.push('🅿');
  if (photos.length) facts.push(plural(photos.length, 'photo', 'photos'));
  // closed venues stay visible, just dimmed (item 1: never hide, someone
  // looking at 4pm for tonight still wants to see a bar that opens at 8)
  return `
    <div class="collage-card${openStatus(v).open ? '' : ' closed'}" data-open-venue="${v.id}">
      ${collagePhotosHtml(v, v.name)}
      ${statusPillHtml(v, true)}
      <div class="collage-scrim"></div>
      <div class="collage-info">
        <div class="collage-name${LANG === 'lo' && v.name_lo ? ' lao' : ''}">${esc(LANG === 'lo' && v.name_lo ? v.name_lo : (v.short_name || v.name))}</div>
        <div class="collage-status">${esc(collageStatusLine(v))}</div>
        ${ratingLineHtml(v)}
        ${descLine ? `<div class="collage-desc">${esc(descLine)}</div>` : ''}
        ${outdoorNoteHtml(v)}
        ${facts.length ? `<div class="collage-facts">${facts.map(f => `<span>${esc(f)}</span>`).join('')}</div>` : ''}
      </div>
    </div>`;
}

/* ---------- Mood chooser: first-open greeting + result popup ---------- */
// display copy for the fixed vocabulary in functions/api/_venue-validation.js
// VIBE_TAGS — kept as a separate array (not imported, this is a plain
// script with no module system) since it pairs each key with the label
// shown here; the allowed-values list itself lives server-side and is
// re-derived from whatever data actually shows up in state.venues, not
// hardcoded here, so a key mismatch would just show a 0-count tag rather
// than silently misbehave. label_lo stays null until Kar writes it himself —
// do not machine-translate (see CLAUDE.md).
// the label in the current language: label_lo where Kar wrote one, else the
// English through the dictionary (js/lo.js)
const labelL = o => LANG === 'lo' ? (o.label_lo || tr(o.label)) : o.label;

// a badge's name in the current language: the server's name_lo (Kar's own,
// migrations 003/019) where it came with one, else the dictionary
// A venue's tagline / description / parking note in the current language.
// The Lao lives in js/venues-lo.js with the English it was translated from;
// it is used only while the venue's English (D1, owner-editable) still
// matches, so an owner's edit shows their new English rather than a stale
// translation.
function venueTextL(v, field) {
  const en = field === 'parking' ? v.parking?.note : v[field];
  if (LANG !== 'lo' || !en) return en || '';
  const entry = (window.VENUE_LO || {})[v.id]?.[field];
  return entry && entry.en === en ? entry.lo : en;
}

const badgeNameL = b => LANG === 'lo' ? (b.name_lo || tr(b.name)) : b.name;

const VIBE_TAGS = [
  { key: 'under-trees', label: 'Under the trees', label_lo: null }, // TODO(Kar): Lao label
  { key: 'tucked-away', label: 'Small and quiet', label_lo: null }, // TODO(Kar): Lao label
  { key: 'for-coffee', label: 'For the coffee', label_lo: null }, // TODO(Kar): Lao label
  { key: 'settle-in', label: 'Stay a long time', label_lo: null }, // TODO(Kar): Lao label
];

// one flat, no-outline SVG per mood tag — every fill is a CSS custom
// property (see .mc-canopy/.mc-building/etc. in style.css and the --mc-*
// tokens near the top of that file), never a hardcoded hex, so these track
// the real theme correctly, in the mood popup and in the intro carousel
// alike (the carousel used to be pinned to the dark palette and is not any
// more — see the .mood-intro comment in style.css).
// Grouped elements (.mc-canopy-group, .mc-books) exist purely so their
// one-time entry animation (see the .mc-enter rules in style.css) can
// move/scale the whole cluster together rather than each shape animating
// from its own separate origin. Two stroked paths (the steam curls) are
// the only non-fill shapes here — see the CSS comment on why that's not
// the "no outlines" a flat icon border would be.
const MOOD_ILLUS = {
  'under-trees': `<svg viewBox="0 0 100 60" class="mc-illus" aria-hidden="true">
    <ellipse class="mc-dapple" cx="30" cy="54" rx="10" ry="3"/>
    <ellipse class="mc-dapple" cx="55" cy="56" rx="14" ry="3"/>
    <ellipse class="mc-dapple" cx="75" cy="53" rx="9" ry="2.5"/>
    <rect class="mc-trunk" x="27" y="34" width="3" height="20"/>
    <rect class="mc-trunk" x="52" y="30" width="3" height="24"/>
    <rect class="mc-trunk" x="72" y="36" width="3" height="18"/>
    <g class="mc-canopy-group">
      <circle class="mc-canopy mc-canopy-1" cx="73" cy="26" r="17"/>
      <circle class="mc-canopy mc-canopy-2" cx="28" cy="24" r="18"/>
      <circle class="mc-canopy" cx="52" cy="18" r="20"/>
    </g>
  </svg>`,
  'tucked-away': `<svg viewBox="0 0 100 60" class="mc-illus" aria-hidden="true">
    <rect class="mc-building" x="0" y="0" width="38" height="60"/>
    <rect class="mc-building" x="62" y="0" width="38" height="60"/>
    <rect class="mc-glow" x="42" y="34" width="16" height="26"/>
    <rect class="mc-sign-rod" x="44" y="15" width="12" height="1.6"/>
    <rect class="mc-sign" x="45" y="16.6" width="10" height="7"/>
  </svg>`,
  'for-coffee': `<svg viewBox="0 0 100 60" class="mc-illus" aria-hidden="true">
    <path class="mc-steam" d="M40 26 C36 22 44 18 40 14 C37 11 43 8 41 5"/>
    <path class="mc-steam" d="M50 24 C46 20 54 16 50 12 C47 9 53 6 51 3"/>
    <path class="mc-steam" d="M60 26 C56 22 64 18 60 14 C57 11 63 8 61 5"/>
    <ellipse class="mc-saucer" cx="50" cy="50" rx="30" ry="6"/>
    <path class="mc-cup" d="M28 30 H72 L65 48 Q50 55 35 48 Z"/>
    <path class="mc-cup" d="M71 33 Q86 33 86 40 Q86 47 71 44 Z"/>
  </svg>`,
  'settle-in': `<svg viewBox="0 0 100 60" class="mc-illus" aria-hidden="true">
    <g class="mc-books">
      <rect class="mc-book" x="76" y="46" width="20" height="6"/>
      <rect class="mc-book mc-book-2" x="78" y="40" width="16" height="6"/>
      <rect class="mc-book mc-book-3" x="77" y="34" width="18" height="6"/>
    </g>
    <rect class="mc-chair" x="16" y="8" width="22" height="38" rx="9" transform="rotate(-7 27 27)"/>
    <rect class="mc-chair" x="14" y="36" width="48" height="14" rx="6"/>
    <rect class="mc-chair" x="54" y="22" width="14" height="26" rx="7"/>
    <rect class="mc-chair" x="18" y="48" width="4" height="6" rx="1"/>
    <rect class="mc-chair" x="58" y="48" width="4" height="6" rx="1"/>
  </svg>`,
};

// step 1 of the mood slide (see showMoodIntro()) — which kind of place,
// asked before which mood. Kept as data rather than markup so restaurants
// and hotels are a line each here and not a redesign: the grid is a
// 2-column auto-fit (see .ms-type-cards in style.css), which lays 2 cards
// out side by side and 4 as a 2x2 with no other change.
//
// moods:false means this type has no vibe vocabulary yet, so a mood grid
// would be four 0-count cards and a dead end. Such a type gets the
// editorial lists instead (TYPE_LISTS below) as its step 2 — same slide,
// same card shell, same results popup. Only if those come back empty too
// does picking the type close the intro and drop the person into that
// type's own list, because an empty screen is worse than no screen. Flip
// moods to true the moment Kar starts tagging that type
// (migrations/013_vibe.sql) and the mood grid takes over on its own.
//
// label_lo here was written by Kar in the task that added this step, not
// machine-translated — see CLAUDE.md, and VIBE_TAGS above, whose own Lao
// labels are still waiting on him.
const MOOD_TYPES = [
  { key: 'cafe', label: 'Cafés', label_lo: 'ຄາເຟ', moods: true },
  { key: 'bar', label: 'Bars', label_lo: 'ບາຣ໌', moods: false },
];

// one illustration per type card, under the same rules as MOOD_ILLUS above:
// flat fills only, every colour a CSS custom property, nothing hardcoded.
// Cafés reuse the mood grid's cup verbatim — the type card just gives it
// more room (see .ms-type-card .vibe-card-illus). Bars get a bottle and a
// glass, drawn to match: same 100x60 viewBox, same ground-ellipse-plus-
// objects composition as the cup on its saucer.
const MOOD_TYPE_ILLUS = {
  cafe: MOOD_ILLUS['for-coffee'],
  bar: `<svg viewBox="0 0 100 60" class="mc-illus" aria-hidden="true">
    <ellipse class="mc-bar-floor" cx="50" cy="53" rx="36" ry="4.5"/>
    <g class="mc-bottle">
      <rect class="mc-bottle-cap" x="30" y="2" width="9" height="4.5" rx="1.5"/>
      <rect class="mc-bottle-neck" x="31.2" y="6" width="6.6" height="14"/>
      <path class="mc-bottle-body" d="M31.2 19 C31.2 24 23 27 23 35 V48 Q23 52 27 52 H42 Q46 52 46 48 V35 C46 27 37.8 24 37.8 19 Z"/>
      <rect class="mc-bottle-label" x="24" y="34" width="21" height="9"/>
    </g>
    <g class="mc-glass">
      <path class="mc-glass-body" d="M57 25 H83 L80 52 H60 Z"/>
      <path class="mc-drink" d="M58.6 39 H81.4 L80 52 H60 Z"/>
      <rect class="mc-ice" x="66" y="40" width="8" height="8" rx="1.5" transform="rotate(-14 70 44)"/>
      <rect class="mc-straw" x="76" y="16" width="2.6" height="20" rx="1.3" transform="rotate(15 77.3 26)"/>
    </g>
  </svg>`,
};

// re-runs a CSS entry animation on an element that may already be carrying
// the class — adding a class that is already present does not restart an
// animation, so it has to come off, force a reflow, and go back on. Was
// inline in showMoodIntro()'s scroll listener; now shared by that and by
// the two-step swap (showStep()), which needs the same trick.
function restartAnim(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

// Dec 19 2026 (Kar: "those are placeholder images, swap them out"): the
// type, mood and list cards show a picture in the welcome's picture-card
// style (assets/welcome/cards/<key>.webp, cropped to each card's shape)
// instead of the flat SVG icons. The SVGs stay as the fallback for any key
// without a picture, so a new mood or list still gets an icon.
const CARD_PICS = new Set(['cafe', 'bar', 'under-trees', 'tucked-away', 'for-coffee', 'settle-in', 'our-picks', 'newly-opened']);
function cardIllus(key, svg) {
  return CARD_PICS.has(key)
    ? `<span class="vibe-card-illus vc-has-pic"><img class="vc-pic" src="assets/welcome/cards/${key}.webp" alt="" draggable="false"></span>`
    : `<span class="vibe-card-illus">${svg || ''}</span>`;
}

// one card in the type grid — the same .vibe-card shell as vibeCardHtml()
// below, so border, press feedback, disabled state and the entry stagger
// all come from rules that grid already has; only the size and the bigger
// illustration are its own (.ms-type-card). The count is a plain count of
// that type in state.venues: real data, not a popularity figure (CLAUDE.md).
function typeCardHtml(t) {
  const count = state.venues.filter(v => v.type === t.key).length;
  return `<button type="button" class="vibe-card ms-type-card" data-mood-type="${t.key}" ${count === 0 ? 'disabled' : ''}>
    ${cardIllus(t.key, MOOD_TYPE_ILLUS[t.key])}
    <span class="vibe-card-body">
      <span class="vibe-card-label">${esc(labelL(t))}</span>
      <span class="vibe-card-count">${plural(count, 'place', 'places')}</span>
    </span>
  </button>`;
}

// one card in the mood grid — shared by showMoodIntro() below. A 0-match
// card stays visible but disabled (native [disabled], so it's inert
// without an extra click guard) rather than hidden. The illustration is
// fixed per mood tag (MOOD_ILLUS above), not per matching venue, so unlike
// the old photo-backed cards there's no per-venue lookup or photo-load
// fallback needed here any more. `venues` is the already-type-filtered pool
// the counts are taken from (see fillMoodStep() inside showMoodIntro()), so
// the same card serves cafés, bars, or whatever MOOD_TYPES grows next.
function vibeCardHtml(t, venues) {
  const count = venues.filter(v => (v.vibe || []).includes(t.key)).length;
  return `<button type="button" class="vibe-card" data-vibe-tag="${t.key}" ${count === 0 ? 'disabled' : ''}>
    ${cardIllus(t.key, MOOD_ILLUS[t.key])}
    <span class="vibe-card-body">
      <span class="vibe-card-label">${esc(labelL(t))}</span>
      <span class="vibe-card-count">${plural(count, 'place', 'places')}</span>
    </span>
  </button>`;
}

/* ---------- Step 2 for a type with no moods: editorial lists ---------- */
// Bars are the case that forced this: not one bar carries a vibe tag, so
// the mood grid would be four 0-count cards. These two lists take its
// place in the same slide, same card shell, same results popup.
//
// "Our picks" is deliberately NOT called "Trending". Phase 1 has no
// check-in volume, so a trending label would be a popularity claim with
// nothing behind it (CLAUDE.md). It is the same hand-curated picks.json
// list On Fire draws on, and the label says so.
//
// venues(type) returns the list already ordered, because the two orderings
// differ: picks are editorial and keep Kar's order among the open venues
// (sortEditorial(), same as On Fire), while newly-opened is a mechanical
// date filter and sorts open-then-nearest like any other list
// (sortForDisplay()).
//
// Pending venues: excluded from Our picks, which is editorial and covered
// by CLAUDE.md's pin_status rule; kept in Newly opened, which is a list
// section, and the same rule says those still show a pending submission.
const NEWLY_OPENED_MONTHS = 6;

const TYPE_LISTS = [
  {
    key: 'our-picks', label: 'Our picks', label_lo: 'ທີ່ພວກເຮົາເລືອກ',
    venues: (type) => sortEditorial((state.picks?.venue_ids || [])
      .map(venueById).filter(Boolean)
      .filter(v => v.type === type && !noPin(v))),
  },
  {
    key: 'newly-opened', label: 'Newly opened', label_lo: 'ເປີດໃໝ່',
    venues: (type) => sortForDisplay(state.venues
      .filter(v => v.type === type && openedWithinMonths(v, NEWLY_OPENED_MONTHS))),
  },
];

// "recently opened" reads an OPTIONAL `opened` field — "YYYY-MM" when only
// the month is known, "YYYY-MM-DD" when the day is. No venue carries it
// yet, so today this list comes back empty and its card is hidden (see
// typeListsFor()); it fills in by itself the moment Kar starts recording
// opening dates, with no other change here.
//
// `source` is NOT used for this and must not be. Its date is when Kar last
// looked at the listing ("Google Maps listing, 2026-07-25"), not when the
// place opened — reading one as the other would invent an opening date for
// every venue in the file, which is exactly what CLAUDE.md forbids. An
// unparseable or missing value is false, never a guess.
//
// A future date is false too: something that has not opened yet is not
// newly opened (the app has a separate status:'opening-soon' for that).
function openedWithinMonths(v, months) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(v.opened || '').trim());
  if (!m) return false;
  const opened = new Date(Date.UTC(+m[1], +m[2] - 1, +(m[3] || 1)));
  if (Number.isNaN(opened.getTime())) return false;
  const now = new Date();
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - months);
  return opened <= now && opened >= cutoff;
}

// the step-2 lists that actually have something in them, each paired with
// its venues so the card can show a real count without resolving twice. An
// empty list is dropped rather than shown as a 0 — a disabled 0-count card
// is honest for a mood (the tag exists, nothing carries it), but "Newly
// opened · 0" reads as a broken feature, and with only two cards here a
// dead one is half the screen.
function typeListsFor(type) {
  return TYPE_LISTS
    .map(def => ({ def, venues: def.venues(type) }))
    .filter(x => x.venues.length > 0);
}

// one illustration per list, under the same rules as MOOD_ILLUS above:
// flat fills only, every colour a CSS custom property, nothing hardcoded.
// Both reuse classes the existing drawings already define (.mc-bottle-*
// from the Bars type card, .mc-building/.mc-glow/.mc-sign from the
// tucked-away mood), so they track both themes with no new tokens.
const TYPE_LIST_ILLUS = {
  // three bottles, the middle one pulled forward: a few chosen out of the
  // shelf. No flame and no arrow — this is a curated shortlist, not a
  // popularity ranking, and the drawing should not claim otherwise.
  'our-picks': `<svg viewBox="0 0 100 60" class="mc-illus" aria-hidden="true">
    <ellipse class="mc-bar-floor" cx="50" cy="53" rx="38" ry="4.5"/>
    <g class="mc-pick-side">
      <rect class="mc-bottle-neck" x="14.5" y="17" width="5" height="10"/>
      <path class="mc-bottle-body" d="M14.5 26 C14.5 30 9 32.5 9 38.5 V49 Q9 52 12 52 H22 Q25 52 25 49 V38.5 C25 32.5 19.5 30 19.5 26 Z"/>
    </g>
    <g class="mc-pick-side">
      <rect class="mc-bottle-neck" x="80.5" y="17" width="5" height="10"/>
      <path class="mc-bottle-body" d="M80.5 26 C80.5 30 75 32.5 75 38.5 V49 Q75 52 78 52 H88 Q91 52 91 49 V38.5 C91 32.5 85.5 30 85.5 26 Z"/>
    </g>
    <g class="mc-pick-hero">
      <rect class="mc-bottle-cap" x="44" y="2" width="12" height="5" rx="1.6"/>
      <rect class="mc-bottle-neck" x="45.6" y="6.5" width="8.8" height="13.5"/>
      <path class="mc-bottle-body" d="M45.6 19.5 C45.6 25 36 28.5 36 37 V48 Q36 52 40 52 H60 Q64 52 64 48 V37 C64 28.5 54.4 25 54.4 19.5 Z"/>
      <rect class="mc-bottle-label" x="37.5" y="35" width="25" height="9.5"/>
    </g>
  </svg>`,
  // a lit doorway under a fresh sign, with two sparks: the lights just went
  // on here. Shares the tucked-away mood's building/glow/sign classes on
  // purpose — same visual language, one door instead of an alley.
  'newly-opened': `<svg viewBox="0 0 100 60" class="mc-illus" aria-hidden="true">
    <rect class="mc-building" x="19" y="11" width="62" height="49"/>
    <rect class="mc-sign-rod" x="15" y="11" width="70" height="3"/>
    <rect class="mc-sign" x="36" y="17" width="28" height="8"/>
    <rect class="mc-glow" x="40" y="31" width="20" height="29"/>
    <path class="mc-spark" d="M11 22 L13.4 28.6 L20 31 L13.4 33.4 L11 40 L8.6 33.4 L2 31 L8.6 28.6 Z"/>
    <path class="mc-spark mc-spark-2" d="M88 13 L89.6 17.4 L94 19 L89.6 20.6 L88 25 L86.4 20.6 L82 19 L86.4 17.4 Z"/>
  </svg>`,
};

// one card in the step-2 list grid. Same .ms-type-card shell as the type
// step's own two cards — border, press feedback and the entry stagger all
// come from rules that grid already has, and two cards laid out the way
// two cards were already laid out one step earlier. No disabled state: an
// empty list never reaches here (see typeListsFor()). The count is a plain
// count of the venues in the list, not a popularity figure (CLAUDE.md).
function listCardHtml(def, venues) {
  return `<button type="button" class="vibe-card ms-type-card" data-list-key="${def.key}">
    ${cardIllus(def.key, TYPE_LIST_ILLUS[def.key])}
    <span class="vibe-card-body">
      <span class="vibe-card-label">${esc(labelL(def))}</span>
      <span class="vibe-card-count">${plural(venues.length, 'place', 'places')}</span>
    </span>
  </button>`;
}

// true once any venue at all has a vibe tag — Kar fills these in by hand
// (see migrations/013_vibe.sql), so a fresh deploy starts with none. Gates
// both showMoodIntro() (no point greeting someone into a wall of 0-count
// disabled cards) and moodRelinkHtml()'s bottom-of-list link.
function anyVibeTagged() {
  return state.venues.some(v => (v.vibe || []).length > 0);
}

// The first-run flow: four welcome pages, then the "ຢາກໄປໃສດີ?" mood
// question as the last page when any venue carries a vibe tag.
//
// Each page teaches one thing the app actually does, in the order a new
// visitor needs it:
//   hello  — what this is
//   open   — hours are real, and teal means open right now (with a live
//            count read off the venues already loaded, never a made-up one)
//   near   — the location ask, primed here instead of cold the first time
//            someone taps Directions; "Not now" is always one tap away
//   flame  — check-ins, embers and Phai, and that sign-in can wait
//
// Photos are Cloudinary public IDs (same "v<digits>/<publicId>" shape as
// venue photos, rendered through cloudinaryUrl()). Two per page: a night
// set for the dark theme and a daytime set for light. The flame page has
// none on purpose — it is Phai's page.
//
// TODO(lao): titleLo on pages 2–4 (ເປີດຢູ່ບໍ່?, ໃກ້ຂ້ອຍ, ເຊັກອິນ) — the
// words are already used elsewhere in the app, but these exact headings
// want Kar's check.
const WELCOME_SLIDES = [
  {
    key: 'hello',
    // Dec 19 2026 (Kar): the three pages that still showed Phai on a photo
    // (this one, near, privacy) are picture cards now, each with its own
    // art — no page repeats another's picture. welcomeSlideHtml() renders
    // s.pic; the photo / phai fields below are no longer shown.
    pic: { img: 'hello', title: tr('Cafés, bars and what’s on in Vientiane'), line: tr('Every place added by hand, not scraped off the internet.') },
    photoDark: 'v1788009913/ChatGPT_Image_Aug_29_2026_06_31_59_PM_vivr57',
    photoLight: 'v1788348856/cafecard1_egqeb6',
    phai: 'phai-idle',
    titleLo: 'ຫຼິ້ນໃສດີ?',
    title: tr('Where should we hang out?'),
    body: tr('Cafés, bars and what’s on in Vientiane, every place added by hand, not scraped off the internet.'),
  },
  // Dec 19 2026 (Kar): the welcome should explain what the app does and
  // how it helps, not only check-ins — so a deck of picture cards about
  // the app comes first (appCards()), and the check-in deck comes later.
  // Replaced the single 'Know what's open' photo page.
  {
    key: 'app',
    titleLo: 'ຫຼິ້ນໃສດີ ຊ່ວຍຫຍັງແດ່?',
    title: tr('How Linshdee helps'),
    deck: 'app',
  },
  {
    key: 'near',
    pic: { img: 'near', title: tr('Sorted by distance, with directions'), line: tr('It stays on your phone. It only reaches us when you check in or ask for directions.') },
    photoDark: 'v1788009908/ChatGPT_Image_Aug_29_2026_06_38_56_PM_gmszju',
    photoLight: 'v1788348856/cafecard2_tuubpu',
    phai: 'phai-looking-over',
    titleLo: 'ໃກ້ຂ້ອຍ',
    title: tr('Close to you'),
    body: tr('Turn on location to sort places by distance and get directions. It stays on your phone, and only reaches us when you check in or ask for directions.'),
  },
  // Dec 19 2026: the check-in explanation is a deck of 8 picture cards,
  // each with a short headline the app writes over the picture (Kar: words
  // on pictures, swiped through, instead of a list). Same deck as the "Why
  // check in?" card on a venue page — checkinDeckHtml() / CHECKIN_CARDS.
  {
    key: 'checkin',
    titleLo: 'ເຊັກອິນໄປເພື່ອຫຍັງ?',
    title: tr('Why check in?'),
    deck: 'checkin',
  },
  // Nov 2026: what a person should know before they hand over location and
  // a Google account, and the one place the terms and privacy policy are
  // agreed to. Points match legal/privacy.html; change both together.
  // TODO(lao): ຂໍ້ມູນຂອງເຈົ້າ ("your data")
  {
    key: 'privacy',
    pic: { img: 'privacy', title: tr('Private by default'), line: tr('Places show how many people came, never who.') },
    phai: 'phai-looking-over',
    chip: tr('Private by default'),
    titleLo: 'ຂໍ້ມູນຂອງເຈົ້າ',
    title: tr('Your data stays yours'),
    points: [
      tr('Browsing needs no account.'),
      // Dec 19 2026: friends, reviews and the board show your username
      // (legal/privacy.html, "Your check-ins..." paragraph); keep in step
      tr('Check-ins are private. Friends see your latest one for 6 hours, unless you turn it off.'),
      tr('Signing in keeps your Google ID and a username. No email, no contacts.'),
    ],
  },
];

// The check-in explainer, in one place: the two welcome pages above and the
// "Why check in?" card on a venue page (openCheckinHelp()) both read it.
// Every claim here is a rule the server enforces — functions/api/checkin.js
// (radius, 4 hours per place, 6 a night, must be open, 25/5 embers),
// _challenges.js (+50), _regulars.js (5 visits) and the top-places list
// (people_30d) — so change them together.
function checkinRadiusShown() {
  // the server's own number once /api/venues has handed it over; before
  // that, the seeded default (schema.sql checkin_radius_m) — this is
  // wording only, the server still decides every check-in
  return state.checkinRadiusM || 150;
}
// The 8 cards, in the order they're swiped. Every claim is a rule the
// server enforces — functions/api/checkin.js (radius, 4 hours per place,
// 6 a night, must be open, 25 embers), _challenges.js (+50), _regulars.js
// (5 visits) and the top-places list (people_30d) — so change them together.
// Pictures: assets/welcome/spot-*.webp (generated Dec 19 2026, retro-poster
// style, no lettering in them; the words are always ours, in both languages).
// Dec 19 2026: the app tour at the start of the welcome — what Linshdee
// does and how it helps, in the same picture-card style as the check-in
// deck. Every claim is something the app really does: opening hours with
// the teal open-now status, the events list, reviews and the share button.
function appCards() {
  return [
    { scenes: [
      { img: 'when-closed', title: tr('Ever walked up to a shut door?'), line: tr('Some places close early, or don’t open every day.') },
      { img: 'when-open',   title: tr('Check the app first'),            line: tr('Real opening hours, so you know before you go. Green means open right now.') },
    ] },
    // Dec 19 2026 (Kar: keep the onboarding up with the new features):
    // Recommended, the wheel, friends and the board — see tourRecoHtml()
    // and friends. Each line is a rule the app keeps: recommendedVenues()
    // (open now, by time of day, where people head), openWheel() and its
    // shared link, functions/api/friends.js (6 hours) and board.js (opt-in)
    { scenes: [
      { img: 'reco-am', title: tr('Picks that follow the clock'), line: tr('Cafés in the morning, bars at night. Only places that are open now.') },
      { img: 'reco-pm', title: tr('Where people are heading'),    line: tr('Ranked by where people really go, plus places we’ve picked.') },
    ] },
    { img: 'events',  title: tr('See what’s on'),          line: tr('Live music, markets and events in Vientiane, by date.') },
    { img: 'wheel',   title: tr("Can't decide? Let Phai pick"), line: tr('Spin the wheel, or send it to friends so the group picks together.') },
    { img: 'reviews', title: tr('See what people think'),  line: tr('Read reviews, add your own, and share a place with friends.') },
    { scenes: [
      { img: 'friends', title: tr('Go out with friends'),          line: tr('Add friends by @username or a link, and see where they checked in tonight.') },
      { img: 'board',   title: tr('Who went out most this month'), line: tr('A monthly board with titles to earn. You’re only on it if you join.') },
    ] },
  ];
}
function checkinCards() {
  // Dec 19 2026 (Kar): the tap card opens the deck, the vote card is a
  // ranked list, and every scene of a two-scene card has its own words
  return [
    { img: 'tap',     title: tr('Check in where you go'),            line: tr('At a place? Tap Check in. First time? Sign in with Google from the You tab. It’s free.') },
    { img: 'vote',    title: tr('Your check-in is a vote'),          line: tr('Places climb the list by real check-ins, so everyone sees where people actually go.') },
    { img: 'embers',  title: tr('Your nights add up'),               line: tr('+25 embers for a new place. Level up and keep your flame lit.') },
    { img: 'regular', title: tr('Go back, become a regular'),        line: tr('5 check-ins at one place makes you a regular. Plus badges and a +50 monthly challenge.') },
    { scenes: [
      { img: 'private-open', title: tr('Go out, check in'),            line: tr('Check in at every stop with your friends.') },
      // Dec 19 2026: friends see your latest stop (on by default, switch
      // off on You), so "nobody sees" stopped being true — see friends.js
      { img: 'private',      title: tr('Only friends see where you went'), line: tr('Places only show how many people came, never names. Friends see your latest stop, unless you switch it off.') },
    ] },
    // the closed-then-open pair moved to the app tour (it's what the app
    // saves you from); this card has its own café scene
    { img: 'cafe', title: tr('Check in once you’re there'), line: tr('The place has to be open, and you have to really be there.') },
    { img: 'often',   title: tr('Once per place every 4 hours'),     line: tr('Up to 6 places a night. Bar-hopping counts.') },
    { img: 'where',   title: tr('Within {m} m of the place', { m: checkinRadiusShown() }), line: tr('Your phone checks that you’re really there.') },
  ];
}
// Dec 19 2026: each card acts out its own words with a small looping
// animation laid over the picture (Kar: "show animations so they can see
// the intention"). Pure CSS (.ci-fx in style.css); positions are % of the
// square picture, measured off the art in assets/welcome/spot-*.webp, and
// kept above the caption fade (bottom ~35%). Off for reduced motion.
function checkinFxHtml(key) {
  const tick = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const people = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="5.5" cy="5" r="2.3" fill="currentColor"/><circle cx="11" cy="5.5" r="2" fill="currentColor"/><path d="M1.5 14c0-2.8 1.8-4.6 4-4.6s4 1.8 4 4.6zM9.6 14c0-1.8-.4-3-1.1-3.9.8-.6 1.6-.9 2.5-.9 2 0 3.5 1.6 3.5 4.8z" fill="currentColor"/></svg>';
  const flame = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 3.5 5 6 5 11a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5.5.3 1.8 1.2 2.8 2.3 3.2C11 8 11.5 5 12 2z" fill="currentColor"/></svg>';
  const star = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5l1.9 4 4.4.5-3.3 3 .9 4.3L8 11.1l-3.9 2.2.9-4.3-3.3-3 4.4-.5z" fill="currentColor"/></svg>';
  const share = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 10V2.5M5 5.2 8 2.2l3 3M3 9v4h10V9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const el = (cls, x, y, inner = '', d = 0, dur = 0) =>
    `<span class="${cls}" style="left:${x}%;top:${y}%;--d:${d}s${dur ? `;--dur:${dur}s` : ''}">${inner}</span>`;
  // the five stamp spaces on the card, measured off spot-regular
  const stamps = [[24.1, 43.9], [38.6, 43.2], [53.0, 42.6], [67.4, 41.8], [81.8, 41.2]];
  const fx = {
    embers: [0, .3, .6, .9, 1.2].map((d, i) => el('fx-ember fx-fall', 46 + (i % 3) * 4, 4, '', d)).join('') + el('fx-glow fx-glow-sm', 50, 58, '', 1.4) + el('fx-chip fx-rise', 50, 30, '+25', 1.6),
    regular: stamps.map(([x, y], i) => el('fx-stamp', x, y, flame, i * .35, 6)).join('') + el('fx-chip fx-gold fx-badge', 72, 13, `${star} ${esc(tr('Regular'))}`, 2.0, 6),
    'private-open': el('fx-spark', 15, 25, '', .1) + el('fx-spark', 27, 20, '', .5) + el('fx-spark', 94, 34, '', 1.0),
    private: el('fx-chip fx-name', 70, 24, 'Noy', 0) + el('fx-chip fx-count', 70, 24, `${people} 4`, 0) + el('fx-ring fx-ring-sm', 70, 42, '', 1.1),
    hello: el('fx-spark', 30, 12, '', .1) + el('fx-spark', 62, 10, '', .7) + el('fx-spark', 86, 12, '', 1.3),
    near: el('fx-ring fx-ring-sm', 48.8, 18, '', .5) + el('fx-ring fx-ring-sm', 48.8, 18, '', 1.3),
    privacy: el('fx-ring fx-ring-sm', 45, 38, '', .2) + el('fx-spark', 22, 50, '', .8) + el('fx-spark', 76, 9, '', 1.4),
    cafe: el('fx-ring fx-ring-sm', 47.5, 36, '', .2) + el('fx-chip fx-pop', 70, 30, `${tick} ${esc(tr('Checked in!'))}`, .6),
    events: el('fx-chip fx-violet fx-pop', 52, 15, esc(tr('Tonight')), .2) + el('fx-note fx-rise', 64, 42, '♪', .5) + el('fx-note fx-rise', 47, 38, '♫', 1.1) + el('fx-note fx-rise', 60, 36, '♪', 1.7),
    reviews: el('fx-star', 57.9, 60, star, .5) + el('fx-chip fx-pop', 82, 19, `${share} ${esc(tr('Share'))}`, 1.1),
    'when-closed': el('fx-chip fx-pop fx-q', 81, 41, '?', .3) + el('fx-ring fx-ring-sm', 42, 65, '', .6),
    'when-open': el('fx-glow fx-win', 29.3, 38.8, '', 0) + el('fx-glow fx-win', 42, 38.8, '', .2) + el('fx-glow fx-win', 54.5, 38.8, '', .4) + el('fx-chip fx-teal fx-pop', 42, 52, esc(tr('Open')), .5) + el('fx-chip fx-tick fx-pop', 87, 44, tick, 1.0),
    often: el('fx-hand', 50, 24) + el('fx-chip fx-tick fx-pop', 19, 31, tick, .3) + el('fx-chip fx-tick fx-pop', 50, 31, tick, .9) + el('fx-chip fx-tick fx-pop', 81, 31, tick, 1.5),
    where: el('fx-ring', 50, 47, '', 0) + el('fx-ring', 50, 47, '', 1.1) + el('fx-chip fx-tick fx-pop', 63, 48, tick, 1.6),
    tap: el('fx-ring fx-ring-tap', 50.5, 44, '', 0) + el('fx-ring fx-ring-tap', 50.5, 44, '', .35) + el('fx-chip fx-pop', 50, 11, `${tick} ${esc(tr('Checked in!'))} +25`, .7),
  };
  return fx[key] ? `<div class="ci-fx ci-fx-${key}" aria-hidden="true">${fx[key]}</div>` : '';
}
// Dec 19 2026: each picture is also split into pieces (buildings, people,
// jar, moon, clock…) that slide, drop or pop into the frame when the card
// comes up (Kar: "sliding in to frame"), over an empty background plate.
// Cut from the same art by a script (see assets/welcome/layers/); numbers
// are [piece, left %, top %, width %, entrance, delay s]. The fx above
// start once the pieces have landed (.ci-fx delay in style.css).
const CHECKIN_LAYERS = {
  hello: [["0", 0.0, 8.47, 99.72, "up", 0], ["1", 48.06, 0.0, 8.61, "drop", 0.4]],
  near: [["0", 0.42, 11.25, 99.31, "unfold", 0], ["1", 29.03, 0.28, 36.94, "drop", 0.45]],
  privacy: [["0", 11.11, 2.5, 75.83, "pop", 0]],
  cafe: [["0", 1.81, 0.97, 95.14, "up", 0]],
  events: [["0", 3.06, 5.97, 94.17, "up", 0]],
  reviews: [["0", 26.53, 5.42, 39.03, "up", 0], ["1", 3.89, 16.25, 22.64, "pop", 0.4], ["2", 61.53, 27.08, 35.56, "right", 0.25]],
  vote: [["0", 17.5, 27.78, 22.08, "up", 0], ["1", 39.58, 20.42, 20.97, "up", 0.12], ["2", 60.56, 27.78, 21.94, "up", 0.24]],
  embers: [["0", 32.22, 16.81, 35.69, "drop", 0]],
  regular: [["0", 3.19, 18.61, 90.56, "drop", 0]],
  "private-open": [["0", 7.08, 24.17, 23.33, "pop", 0.1], ["1", 35.0, 30.69, 58.61, "left", 0.3]],
  private: [["0", 12.5, 20.0, 49.44, "up", 0], ["1", 63.89, 33.06, 13.06, "drop", 0.45], ["2", 55.83, 53.19, 28.89, "right", 0.2]],
  "when-closed": [["0", 38.19, 7.64, 9.31, "drop", 0.3], ["1", 18.33, 16.94, 47.22, "up", 0], ["2", 66.81, 47.5, 14.31, "right", 0.45]],
  "when-open": [["0", 38.19, 7.64, 9.31, "none", 0], ["1", 18.33, 16.94, 47.22, "none", 0], ["2", 66.53, 47.64, 14.58, "pop", 0.15]],
  often: [["0", 40.56, 14.58, 18.89, "drop", 0.5], ["1", 4.44, 30.97, 31.11, "left", 0], ["2", 35.56, 35.42, 29.03, "left", 0.12], ["3", 64.58, 32.36, 30.83, "left", 0.24]],
  where: [["0", 5.28, 19.44, 89.17, "unfold", 0]],
  tap: [["0", 18.19, 16.39, 53.61, "hand", 0]],
};
// the vote card: the app's own ranked list in a little panel. The bottom
// place gets a +1 and climbs to the top (.rk-* in style.css); the rank
// numbers stay put while the rows move. (cr-*: rk-* is the real
// rankings page's — don't share class names with it) Thumbnails are the vote art's
// shophouse pieces; the grey bars stand in for names (never invented).
function checkinRankHtml(lazy) {
  const flame = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 3.5 5 6 5 11a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5.5.3 1.8 1.2 2.8 2.3 3.2C11 8 11.5 5 12 2z" fill="currentColor"/></svg>';
  const row = (n, cls, extra = '') => `<div class="cr-row ${cls}"><img src="assets/welcome/layers/vote-${n}.webp" alt=""${lazy} draggable="false"><i></i><i></i><b>${flame}</b>${extra}</div>`;
  return `<div class="ci-layer lay-up ci-rank" style="left:8%;top:5%;width:84%;--ld:0s">
    <div class="cr-h">${flame}<span>${esc(tr('Where Vientiane went this month'))}</span></div>
    <div class="cr-list"><div class="cr-num"><span>1</span><span>2</span><span>3</span></div>
      ${row(1, 'cr-a')}${row(0, 'cr-b')}${row(2, 'cr-c', '<em class="fx-chip">+1</em>')}</div>
  </div>`;
}
// Dec 19 2026: the app tour's newer cards (Recommended, the wheel,
// friends and the board) are little panels of the app's own screens over
// a plain plate, like the vote card. Names are grey bars, never invented;
// the pictures are the type cards' art (assets/welcome/cards); the wheel
// is the real one (wheelFrameHtml) with real places on it. Fixed colours:
// they sit on the cream art in both themes. CSS: .tp-* in style.css.
const TOUR_SVG = {
  sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.6" fill="currentColor"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor"/></svg>',
  people: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="5.5" cy="5" r="2.3" fill="currentColor"/><circle cx="11" cy="5.5" r="2" fill="currentColor"/><path d="M1.5 14c0-2.8 1.8-4.6 4-4.6s4 1.8 4 4.6zM9.6 14c0-1.8-.4-3-1.1-3.9.8-.6 1.6-.9 2.5-.9 2 0 3.5 1.6 3.5 4.8z" fill="currentColor"/></svg>',
  person: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.6" r="3" fill="currentColor"/><path d="M2.6 15c0-3.3 2.4-5.4 5.4-5.4s5.4 2.1 5.4 5.4z" fill="currentColor"/></svg>',
  flame: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 3.5 5 6 5 11a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5.5.3 1.8 1.2 2.8 2.3 3.2C11 8 11.5 5 12 2z" fill="currentColor"/></svg>',
  crown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z" fill="currentColor"/></svg>',
};
function tourPanel(cls, head, rows, lazy, x = 8, y = 6, w = 84) {
  return `<div class="ci-layer lay-up tp ${cls}" style="left:${x}%;top:${y}%;width:${w}%;--ld:0s">
    <div class="tp-h">${head}</div>
    <div class="tp-list">${rows.join('')}</div>
  </div>`;
}
const tourAva = (n) => `<span class="tp-ava tp-ava-${n}">${TOUR_SVG.person}</span>`;
const tourThumb = (art, lazy) => `<img src="assets/welcome/cards/${art}.webp" alt=""${lazy} draggable="false">`;
function tourRecoHtml(pm, lazy) {
  const arts = pm ? ['bar', 'our-picks', 'tucked-away'] : ['cafe', 'for-coffee', 'under-trees'];
  const rows = arts.map((a, i) => `<div class="tp-row" style="--rd:${.35 + i * .18}s">${tourThumb(a, lazy)}<i></i><i></i><b class="tp-open">${esc(tr('Open'))}</b></div>`);
  const head = `<span class="tp-ico ${pm ? 'tp-moon' : 'tp-sun'}">${pm ? TOUR_SVG.moon : TOUR_SVG.sun}</span><span>${esc(tr('Recommended'))}</span><em>${esc(tr(pm ? 'for this evening' : 'open this morning'))}</em>`;
  return tourPanel('tp-reco', head, rows, lazy);
}
function tourFriendsHtml(lazy) {
  const rows = [['cafe', 1], ['bar', 2], ['under-trees', 3]].map(([a, h], i) =>
    `<div class="tp-row" style="--rd:${.35 + i * .18}s">${tourAva(i)}<i></i><span class="tp-ago">${esc(tr('{n} h ago', { n: h }))}</span>${tourThumb(a, lazy)}</div>`);
  return tourPanel('tp-friends', `<span class="tp-ico">${TOUR_SVG.people}</span><span>${esc(tr('Friends'))}</span>`, rows, lazy);
}
function tourBoardHtml(lazy) {
  const rows = [0, 1, 2].map(i =>
    `<div class="tp-row" style="--rd:${.35 + i * .18}s"><span class="tp-rank">${i + 1}</span>${tourAva(i + 3)}<i></i><b class="tp-fl">${TOUR_SVG.flame.repeat(3 - i)}</b></div>`);
  return tourPanel('tp-board', `<span class="tp-ico">${TOUR_SVG.crown}</span><span>${esc(tr('Monthly board'))}</span><em>${esc(tr('this month'))}</em>`, rows, lazy);
}
// the real wheel with six real places (photos first, so it's places people
// will recognise), spinning in a loop and landing on the first one. Empty
// when there aren't six places yet — the card then shows Phai alone.
function tourWheelHtml() {
  const live = state.venues.filter(v => !noPin(v) && v.status !== 'closed' && (v.type === 'cafe' || v.type === 'bar'));
  const pics = live.filter(v => v.photos?.length);
  const slices = (pics.length >= 6 ? pics : live).slice(0, 6);
  const phai = `<img class="ci-layer lay-drop tp-phai" src="assets/mascot/phai-delighted.svg" alt="" draggable="false" style="--ld:.35s">`;
  if (slices.length < 6) return phai;
  const win = slices[0];
  return `<div class="ci-layer lay-pop tp-wheel" style="--ld:0s"><svg class="wheel-dial wheel-idle" viewBox="0 0 200 200" aria-hidden="true">${wheelFrameHtml(wheelDialHtml(slices))}</svg></div>${phai}
    <span class="fx-chip tp-win">${esc(tr('Let’s go'))} · ${esc(win.short_name || win.name)}</span>`;
}
function checkinPicHtml(key, eager, fresh) {
  const lazy = eager ? '' : ' loading="lazy"';
  if (key === 'vote') return `<img src="assets/welcome/layers/vote-plate.webp" alt="" width="720" height="720"${lazy} draggable="false">${checkinRankHtml(lazy)}`;
  const tour = { 'reco-am': ['when-open', () => tourRecoHtml(false, lazy)], 'reco-pm': ['events', () => tourRecoHtml(true, lazy)],
    wheel: ['cafe', () => tourWheelHtml()], friends: ['private-open', () => tourFriendsHtml(lazy)], board: ['regular', () => tourBoardHtml(lazy)] }[key];
  if (tour) return `<img src="assets/welcome/layers/${tour[0]}-plate.webp" alt="" width="720" height="720"${lazy} draggable="false">${tour[1]()}`;
  const L = CHECKIN_LAYERS[key];
  if (!L) return `<img src="assets/welcome/spot-${key}.webp" alt="" width="720" height="720"${lazy} draggable="false">`;
  return `<img src="assets/welcome/layers/${key}-plate.webp" alt="" width="720" height="720"${lazy} draggable="false">` +
    L.map(([n, x, y, w, how, d], i) => `<img class="ci-layer lay-${how === 'none' && fresh ? (i ? 'up' : 'drop') : how}" src="assets/welcome/layers/${key}-${n}.webp" alt=""${lazy} draggable="false" style="left:${x}%;top:${y}%;width:${w}%;--ld:${d}s">`).join('');
}
function checkinDeckHtml(cards = checkinCards(), single = false) {
  return `<div class="ci-deck" data-ci-deck>
    <div class="ci-track" data-ci-track>${cards.map((c, i) => `
      <figure class="ci-pic${i ? '' : ' on'}" data-ci-i="${i}">${(c.scenes || [c]).map((sc, n) => `
        <div class="ci-scene${n ? '' : ' act'}">${checkinPicHtml(sc.img, i < 2, sc.fresh)}${checkinFxHtml(sc.img)}
          <figcaption><b>${esc(sc.title)}</b><span>${esc(sc.line)}</span></figcaption></div>`).join('')}
      </figure>`).join('')}
    </div>
    ${single ? '' : `<div class="ci-dots" aria-hidden="true">${cards.map((_, i) => `<span class="ci-dot${i ? '' : ' on'}"></span>`).join('')}</div>`}
  </div>`;
}
// wires one deck: dots follow the swipe; next() moves one card and returns
// false once it's on the last (so a Next button can move on past the deck)
function bindCheckinDeck(deck, onChange) {
  const track = deck.querySelector('[data-ci-track]');
  const dots = [...deck.querySelectorAll('.ci-dot')];
  const pics = [...deck.querySelectorAll('.ci-pic')];
  const count = dots.length;
  const index = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  // a card with two scenes plays them in turn while it's the one in view
  // (first scene 3.4s, second 4.6s, looping) and goes back to the first
  // when it leaves; the CSS restarts each scene's pieces and effects as it
  // becomes .act
  const SCENE_MS = [3400, 4600];
  const setOn = (f, on) => {
    const scenes = [...f.querySelectorAll(':scope > .ci-scene')];
    // the scroll handler calls this every frame: only act on a change
    if (on && f.classList.contains('on') && (scenes.length < 2 || f._sceneTimer)) return;
    if (!on && !f.classList.contains('on')) return;
    f.classList.toggle('on', on);
    clearTimeout(f._sceneTimer); f._sceneTimer = null;
    scenes.forEach((sc, n) => sc.classList.toggle('act', n === 0));
    if (!on || scenes.length < 2) return;
    let cur = 0;
    const step = () => {
      f._sceneTimer = setTimeout(() => {
        cur = (cur + 1) % scenes.length;
        scenes.forEach((sc, n) => sc.classList.toggle('act', n === cur));
        step();
      }, SCENE_MS[cur] || 4000);
    };
    step();
  };
  setOn(pics[0], true);
  let raf = null;
  track.addEventListener('scroll', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = null;
      const i = index();
      dots.forEach((d, n) => d.classList.toggle('on', n === i));
      // only the card in view animates, and it starts from the top each
      // time it comes back into view
      pics.forEach((f, n) => setOn(f, n === i));
      onChange?.(i, count);
    });
  }, { passive: true });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  return {
    count, index,
    // start the card in view over from its first scene — the welcome calls
    // this when a deck's page comes into view, so a two-scene card hasn't
    // already moved on while the page before it was showing
    restart() { const f = pics[index()]; if (f) { setOn(f, false); setOn(f, true); } },
    atEnd: () => index() >= count - 1,
    next() {
      const i = index();
      if (i >= count - 1) return false;
      track.scrollTo({ left: (i + 1) * track.clientWidth, behavior: reduced ? 'auto' : 'smooth' });
      return true;
    },
  };
}
// the same deck as a card, from the "Why check in?" link under a venue's
// Check in button: the welcome pages are shown once, and people who skipped
// them were the ones asking
function openCheckinHelp() {
  const ov = document.createElement('div');
  ov.className = 'celebrate ci-help';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', tr('Why check in?'));
  ov.innerHTML = `
    <div class="cel-card ci-card">
      <div class="ci-h">${tr('Why check in?')}</div>
      ${checkinDeckHtml()}
      <button class="btn cel-done" data-ci-next>${tr('Next')}</button>
    </div>`;
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
  const close = () => { ov.classList.remove('show'); setTimeout(() => ov.remove(), 250); };
  const btn = ov.querySelector('[data-ci-next]');
  const deck = bindCheckinDeck(ov.querySelector('[data-ci-deck]'), (i, n) => {
    btn.textContent = i >= n - 1 ? tr('Got it') : tr('Next');
  });
  btn.addEventListener('click', () => { if (!deck.next()) close(); });
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
}

// which of a page's two illustrations the current theme wants (null for a
// page with none). Reads state.theme — the resolved 'light'/'dark' the rest
// of the app renders from — so the flow cannot end up showing the night
// set on a cream page.
function welcomePhoto(s) {
  if (!s.photoDark) return null;
  return state.theme === 'light' ? s.photoLight : s.photoDark;
}

// "N places open right now", from the venues already in memory — the same
// openStatus() the list badges use, so the number can never disagree with
// what Home shows a second later. Pending venues are left out (no
// confirmed anything yet). Falls back to the plain total when nothing is
// open, rather than printing "0 open" at 5 am as if the app were broken.
function welcomeOpenLine() {
  const live = state.venues.filter(v => !noPin(v));
  const open = live.filter(v => openStatus(v).open).length;
  if (open > 0) {
    return `<div class="mi-live"><span class="mi-live-dot" aria-hidden="true"></span>${open === 1 ? tr('1 place is open right now') : tr('{n} places are open right now', { n: open })}</div>`;
  }
  return live.length ? `<div class="mi-live mi-live-quiet">${tr('Hours for all {n} places', { n: live.length })}</div>` : '';
}

// "Terms of Use and Privacy Policy", each opening its page in a new tab
// (legal/*.html, shipped with the website and the app's copy of it)
function legalLinks() {
  return `<a href="legal/terms.html" target="_blank" rel="noopener">${tr('Terms of Use')}</a> ${tr('and')} <a href="legal/privacy.html" target="_blank" rel="noopener">${tr('Privacy Policy')}</a>`;
}

function welcomeSlideHtml(s, i) {
  if (s.deck) return `<div class="mi-slide mi-slide-deck mi-slide-${s.key}" data-mi-index="${i}">
    <div class="mi-deck-copy"><div class="mi-title${LANG === 'lo' ? ' lao' : ''}">${esc(LANG === 'lo' ? s.titleLo : s.title)}</div></div>
    ${checkinDeckHtml(s.deck === 'app' ? appCards() : checkinCards())}
  </div>`;
  const extra0 = s.key === 'near' ? '<div class="mi-loc" data-mi-loc aria-live="polite"></div>'
    : s.key === 'privacy' ? `<p class="mi-agree">${tr('By using Linshdee you agree to the {links}.', { links: legalLinks() })}</p>`
    : '';
  // a page with one picture card: title, the card, then whatever the page
  // needs under it (the location answer, the privacy points and terms)
  if (s.pic) return `<div class="mi-slide mi-slide-deck mi-slide-pic mi-slide-${s.key}" data-mi-index="${i}">
    <div class="mi-deck-copy"><div class="mi-title${LANG === 'lo' ? ' lao' : ''}">${esc(LANG === 'lo' ? s.titleLo : s.title)}</div></div>
    ${checkinDeckHtml([s.pic], true)}
    ${s.points || extra0 ? `<div class="mi-pic-extra">${s.points ? `<ul class="mi-points">${s.points.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}${extra0}</div>` : ''}
  </div>`;
  const photo = welcomePhoto(s);
  const art = photo
    ? `<div class="mi-illus"><img src="${esc(cloudinaryUrl(photo, 800))}" alt="" loading="eager"></div>
       <img class="mi-phai" src="assets/mascot/${s.phai}.svg" alt="" width="200" height="240" draggable="false">`
    : `<div class="mi-stage" aria-hidden="true">
         <span class="mi-glow"></span>
         ${[0, 1, 2, 3, 4, 5].map(n => `<span class="mi-ember mi-ember-${n}"></span>`).join('')}
         <img class="mi-phai-big" src="assets/mascot/${s.phai}.svg" alt="" width="200" height="240" draggable="false">
         <span class="mi-chip${s.chip ? ' mi-chip-quiet' : ''}">${esc(s.chip || tr('+25 embers · first visit'))}</span>
       </div>`;
  const extra = s.key === 'open' ? welcomeOpenLine()
    : s.key === 'near' ? '<div class="mi-loc" data-mi-loc aria-live="polite"></div>'
    : s.key === 'privacy' ? `<p class="mi-agree">${tr('By using Linshdee you agree to the {links}.', { links: legalLinks() })}</p>`
    : '';
  return `<div class="mi-slide mi-slide-${s.key}" data-mi-index="${i}">
    <div class="mi-art">${art}</div>
    <div class="mi-copy">
      <div class="mi-title${LANG === 'lo' ? ' lao' : ''}">${esc(LANG === 'lo' ? s.titleLo : s.title)}</div>
      ${s.body ? `<p class="mi-sub">${esc(s.body)}</p>` : ''}
      ${extra}
    </div>
  </div>`;
}

// one row of page dots in the bottom bar, kept in sync by the scroll
// listener in showMoodIntro(). aria-hidden: the position is decoration,
// the pages themselves are what a screen reader walks.
function miDotsHtml(total, active) {
  return `<div class="mi-dots" aria-hidden="true">${
    Array.from({ length: total }, (_, i) =>
      `<span class="mi-dot${i === active ? ' on' : ''}" data-mi-dot="${i}"></span>`).join('')}</div>`;
}

// awaited from boot() before showMoodIntro() mounts, so no illustration can
// pop in mid-swipe on a slow connection. Raced against a timeout — a slow
// image must not hold the splash hostage. Only the current theme's set,
// plus the mascot files, which are tiny and same-origin.
function preloadWelcomeSlides() {
  const srcs = WELCOME_SLIDES.map(s => welcomePhoto(s)).filter(Boolean)
    .map(p => cloudinaryUrl(p, 800))
    .concat([...new Set(WELCOME_SLIDES.map(s => `assets/mascot/${s.phai}.svg`))]);
  const loaders = srcs.map(src => new Promise(resolve => {
    const img = new Image();
    img.onload = img.onerror = resolve;
    img.src = src;
  }));
  return Promise.race([
    Promise.all(loaders),
    new Promise(resolve => setTimeout(resolve, 4000)),
  ]);
}

const MOOD_INTRO_KEY = 'psd-mood-intro-seen';

// the half of shouldShowMoodIntro() that needs no network, so boot() can use
// it to decide whether the splash still has any reason to stay up. A "no"
// here is conclusive: the localStorage flag is written for everyone who
// dismisses the intro, signed in or not (see markMoodIntroSeen()), so a
// visitor carrying it can never be shown it again whatever /api/me says. A
// "yes" is only a maybe — shouldShowMoodIntro() still gets the final word
// once mePromise resolves.
function moodIntroPossible() {
  try { if (localStorage.getItem(MOOD_INTRO_KEY) === '1') return false; } catch (e) {}
  return true;
}

// gates the automatic first-open call in boot() to exactly once ever —
// mirrors users.intro_seen (migrations/004_intro_seen.sql) for the flame
// explainer, but with a localStorage fallback: most first-time visitors
// have no account yet, so there's no users row to check, and MOOD_INTRO_KEY
// is the only flag that can persist for them. Checked local-first so a
// visitor who dismissed it before signing in isn't shown it again just
// because the server flag hasn't caught up yet.
function shouldShowMoodIntro(me) {
  try { if (localStorage.getItem(MOOD_INTRO_KEY) === '1') return false; } catch (e) {}
  if (me?.ok && !me.signed_out && me.mood_intro_seen) return false;
  return true;
}

// best-effort, same philosophy as renderFlameIntro()'s "Got it" handler —
// an intro that reappears once (a failed POST) is milder than one that
// gets stuck. localStorage is written unconditionally, since it's what
// actually stops a repeat for the anonymous majority; the server call only
// changes anything for a signed-in visitor and 401s harmlessly for anyone
// else (see functions/api/mood-intro-seen.js).
function markMoodIntroSeen() {
  try { localStorage.setItem(MOOD_INTRO_KEY, '1'); } catch (e) {}
  apiFetch('/api/mood-intro-seen', { method: 'POST' }).catch(() => {});
}

// fire-and-forget log of one mood-chooser tap (migrations/015_mood_picks.sql,
// functions/api/mood-pick.js) — tag is the vibe key, or 'dismissed' for
// "Just show me around". Never awaited and never blocks opening the
// results: a failed log must not delay the thing the person actually
// tapped for.
function logMoodPick(tag) {
  apiFetch('/api/mood-pick', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag }),
  }).catch(() => {});
}

// Full-screen first-run flow: the four WELCOME_SLIDES pages, then the
// "ຢາກໄປໃສດີ?" mood question as the last page when any venue carries a
// vibe tag (no tags, no mood page — there would be nothing to pick from).
// One horizontal scroll-snap carousel (native swipe, momentum and
// rubber-banding; no manual transform for a touchcancel to leave stuck).
//
// The bottom bar carries the page dots and one clear primary button whose
// label follows the page: "Next", "Use my location" on the location page
// (with "Not now" beside it), and "Let's go" on the last page when there is
// no mood question. Skip stays in the top-right corner on every page.
//
// Shown automatically once, as the splash fades (see boot()). The quiet
// "ຢາກໄປໃສດີ?" link at the bottom of the Cafes list reopens it with
// startAtMood:true, straight onto the mood page.
//
// The mood page is itself two steps (see showStep() below): first which
// kind of place — Cafés or Bars, MOOD_TYPES — then the moods within it,
// sliding in from the right with a back arrow. Both steps live inside the
// one page, so step 2 can't be swiped to before a type is chosen.
function showMoodIntro({ startAtMood = false } = {}) {
  const hasMood = anyVibeTagged();
  if (startAtMood && !hasMood) return;
  const moodIndex = hasMood ? WELCOME_SLIDES.length : -1;
  const totalSlides = WELCOME_SLIDES.length + (hasMood ? 1 : 0);
  const lastIndex = totalSlides - 1;
  const nearIndex = WELCOME_SLIDES.findIndex(s => s.key === 'near');
  const startIndex = startAtMood ? moodIndex : 0;

  const moodSlideHtml = !hasMood ? '' : `
      <div class="mi-slide mi-slide-mood" data-mi-index="${moodIndex}">
        <div class="mood-intro-inner">
          <div class="mood-intro-brand" aria-hidden="true">${brandTagHtml()}</div>
          <div class="ms-steps" data-ms-steps>
            <div class="ms-step on" data-ms-step="type">
              <div class="vibe-chooser">
                <div class="vibe-chooser-h">
                  <div class="vibe-chooser-title${LANG === 'lo' ? ' lao' : ''}">${tr('Where do you feel like going?')}</div>
                  <div class="vibe-chooser-sub">${tr('Pick what you feel like.')}</div>
                </div>
                <div class="vibe-cards ms-type-cards">${MOOD_TYPES.map(typeCardHtml).join('')}</div>
                <button type="button" class="vibe-any" data-mood-intro-skip>${tr('Just show me around')}</button>
              </div>
            </div>
            <div class="ms-step" data-ms-step="mood">
              <div class="vibe-chooser">
                <div class="vibe-chooser-h ms-mood-h">
                  <button type="button" class="ms-back" data-ms-back aria-label="${tr('Back')}">‹</button>
                  <div>
                    <div class="vibe-chooser-title" data-ms-mood-title></div>
                    <div class="vibe-chooser-sub" data-ms-mood-sub></div>
                  </div>
                </div>
                <div class="vibe-cards" data-ms-mood-cards></div>
              </div>
            </div>
          </div>
        </div>
      </div>`;

  const ov = document.createElement('div');
  ov.className = 'mood-intro';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', tr('Welcome to Linshdee'));
  ov.innerHTML = `
    <div class="mi-viewport" data-mi-viewport>
      ${WELCOME_SLIDES.map((s, i) => welcomeSlideHtml(s, i)).join('')}
      ${moodSlideHtml}
    </div>
    ${langBtnHtml('mi-lang')}<button type="button" class="mi-skip" data-mi-skip>${tr('Skip')}</button>
    <div class="mi-controls">
      ${miDotsHtml(totalSlides, startIndex)}
      <div class="mi-actions">
        <button type="button" class="mi-btn mi-btn-2nd" data-mi-later hidden>${tr('Not now')}</button>
        <button type="button" class="mi-btn mi-btn-go" data-mi-next>${tr('Next')}</button>
      </div>
    </div>`;
  document.body.appendChild(ov);

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const viewport = ov.querySelector('[data-mi-viewport]');
  const dots = [...ov.querySelectorAll('.mi-dot')];
  const nextBtn = ov.querySelector('[data-mi-next]');
  const laterBtn = ov.querySelector('[data-mi-later]');
  const actions = ov.querySelector('.mi-actions');
  const locBox = ov.querySelector('[data-mi-loc]');
  // the check-in page's card deck: Next walks its cards before moving on
  // every deck page (the app tour, the check-in cards): Next walks its
  // cards before moving on
  const decks = {};
  WELCOME_SLIDES.forEach((s, i) => {
    const el = s.deck && ov.querySelector(`.mi-slide[data-mi-index="${i}"] [data-ci-deck]`);
    if (el) decks[i] = bindCheckinDeck(el);
  });

  const currentIndex = () => Math.round(viewport.scrollLeft / viewport.clientWidth);
  const goTo = (i) => viewport.scrollTo({ left: i * viewport.clientWidth, behavior: reduced ? 'auto' : 'smooth' });

  // location page state: 'idle' | 'asking' | 'on' | 'blocked' | 'failed'
  let locState = state.userPos ? 'on' : 'idle';
  const LOC_COPY = {
    on: '<span class="mi-loc-ok">✓</span> ' + tr('Location is on — places are sorted by distance.'),
    blocked: tr('Location is blocked for this site. You can allow it later in your browser settings — everything else still works.'),
    failed: tr('Couldn’t get a fix just now. You can try again any time from “near me”.'),
  };
  const renderLoc = () => {
    if (!locBox) return;
    locBox.innerHTML = LOC_COPY[locState] || '';
    locBox.classList.toggle('on', locState === 'on');
  };

  // the bottom bar follows the page it is on
  const syncControls = (idx) => {
    dots.forEach(d => d.classList.toggle('on', Number(d.dataset.miDot) === idx));
    const onMood = idx === moodIndex;
    actions.classList.toggle('mi-hidden', onMood);
    const asking = idx === nearIndex && (locState === 'idle' || locState === 'asking');
    laterBtn.hidden = !asking;
    nextBtn.disabled = locState === 'asking' && idx === nearIndex;
    nextBtn.textContent = asking
      ? (locState === 'asking' ? tr('Finding you…') : tr('Use my location'))
      : (idx === lastIndex ? tr('Let’s go') : tr('Next'));
  };

  // permission already granted (a returning browser, or a second device):
  // take the fix quietly so the page can say "on" instead of asking again.
  // Never triggers the browser prompt — that only happens on a tap.
  if (!state.userPos && nearIndex >= 0 && navigator.permissions && hasGeolocation()) {
    navigator.permissions.query({ name: 'geolocation' }).then(p => {
      if (p.state === 'granted') {
        requestLocation().then(pos => { if (pos) { locState = 'on'; renderLoc(); syncControls(currentIndex()); } });
      } else if (p.state === 'denied') {
        locState = 'blocked'; renderLoc(); syncControls(currentIndex());
      }
    }).catch(() => {});
  }
  renderLoc();

  let gotLocation = false;
  const askLocation = async () => {
    locState = 'asking'; syncControls(nearIndex);
    state.geoError = null;
    const pos = await requestLocation();
    if (pos) {
      locState = 'on'; gotLocation = true;
    } else {
      locState = state.geoError === 'blocked' ? 'blocked' : 'failed';
    }
    renderLoc();
    syncControls(currentIndex());
    // a granted fix moves on by itself after a beat, so the tick is seen
    if (pos && currentIndex() === nearIndex) setTimeout(() => { if (currentIndex() === nearIndex) goTo(nearIndex + 1); }, reduced ? 0 : 700);
  };

  // mood page wiring (only when it exists)
  let typeStep = null, moodStep = null, typeCardsEl = null, moodCardsEl = null, moodTitleEl = null, moodSubEl = null;
  if (hasMood) {
    typeStep = ov.querySelector('[data-ms-step="type"]');
    moodStep = ov.querySelector('[data-ms-step="mood"]');
    typeCardsEl = typeStep.querySelector('.vibe-cards');
    moodCardsEl = moodStep.querySelector('[data-ms-mood-cards]');
    moodTitleEl = moodStep.querySelector('[data-ms-mood-title]');
    moodSubEl = moodStep.querySelector('[data-ms-mood-sub]');
  }
  const activeCards = () => (moodStep?.classList.contains('on') ? moodCardsEl : typeCardsEl);
  // the mood page's two steps live in one grid cell and swap by class — see
  // the .ms-steps comment in style.css. dir: 'forward' slides in from the
  // right, 'back' from the left, null swaps silently (used when the page
  // has scrolled out of view and resets itself).
  const showStep = (name, dir) => {
    if (!hasMood) return;
    const enter = name === 'mood' ? moodStep : typeStep;
    const leave = name === 'mood' ? typeStep : moodStep;
    leave.classList.remove('on', 'ms-from-right', 'ms-from-left');
    enter.classList.remove('ms-from-right', 'ms-from-left');
    enter.classList.add('on');
    if (dir) {
      restartAnim(enter, dir === 'back' ? 'ms-from-left' : 'ms-from-right');
      restartAnim(name === 'mood' ? moodCardsEl : typeCardsEl, 'mc-enter');
    }
  };

  let wasOnMood = startIndex === moodIndex;
  if (wasOnMood) typeCardsEl.classList.add('mc-enter');
  if (startIndex > 0) viewport.scrollLeft = startIndex * viewport.clientWidth;
  // the page each slide's own entrance animation keys off (.mi-slide.in)
  let lastIn = -1;
  const markIn = (idx) => {
    ov.querySelectorAll('.mi-slide').forEach(s => s.classList.toggle('in', Number(s.dataset.miIndex) === idx));
    if (idx !== lastIn) { lastIn = idx; decks[idx]?.restart(); }
  };
  markIn(startIndex);
  syncControls(startIndex);

  let dotRaf = null;
  viewport.addEventListener('scroll', () => {
    if (dotRaf) return;
    dotRaf = requestAnimationFrame(() => {
      dotRaf = null;
      const idx = currentIndex();
      syncControls(idx);
      markIn(idx);
      const onMood = idx === moodIndex;
      if (onMood && !wasOnMood) restartAnim(activeCards(), 'mc-enter');
      // swiping back off the mood page resets it to step 1, silently
      if (!onMood && wasOnMood) showStep('type', null);
      wasOnMood = onMood;
    });
  }, { passive: true });

  ov.classList.add('show');

  // the illustrations come in a night set and a daytime set — if the theme
  // changes while the flow is open (the toggle, or the 60s interval that
  // re-resolves 'auto' at dusk), swap the <img> src. Watches the attribute
  // so no path that sets the theme has to remember the intro exists.
  const themeObserver = new MutationObserver(() => {
    WELCOME_SLIDES.forEach((s, i) => {
      const img = ov.querySelector(`.mi-slide[data-mi-index="${i}"] .mi-illus img`);
      const photo = welcomePhoto(s);
      if (!img || !photo) return;
      const src = cloudinaryUrl(photo, 800);
      if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    });
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  const keydown = (e) => {
    if (e.key === 'ArrowRight') goTo(Math.min(lastIndex, currentIndex() + 1));
    else if (e.key === 'ArrowLeft') goTo(Math.max(0, currentIndex() - 1));
  };
  document.addEventListener('keydown', keydown);

  const dismiss = () => {
    themeObserver.disconnect();
    document.removeEventListener('keydown', keydown);
    ov.classList.remove('show');
    ov.classList.add('hide');
    setTimeout(() => ov.remove(), reduced ? 0 : 280);
    // a fix taken during the flow re-sorts Home by distance underneath
    if (gotLocation && state.screen === 'home' && state.sheetView?.type !== 'venue') renderHomeSheet();
  };
  const finish = () => { markMoodIntroSeen(); dismiss(); };

  nextBtn.addEventListener('click', () => {
    const idx = currentIndex();
    if (idx === nearIndex && locState === 'idle') { askLocation(); return; }
    if (idx >= lastIndex) { logMoodPick('dismissed'); finish(); return; }
    if (decks[idx]?.next()) return;
    goTo(idx + 1);
  });
  laterBtn.addEventListener('click', () => goTo(nearIndex + 1));

  ov.querySelectorAll('[data-mood-intro-skip], [data-mi-skip]').forEach(el => el.addEventListener('click', () => {
    logMoodPick('dismissed');
    finish();
  }));

  if (!hasMood) return;

  // step 2's grid is built for whichever type was picked, and pre-built at
  // mount for the first type that has one, so both steps settle to a single
  // shared height (see .ms-steps) and the heading above can't jump.
  let moodType = null;
  const fillMoodStep = (t) => {
    if (moodType === t.key) return;
    moodType = t.key;
    moodTitleEl.innerHTML = esc(labelL(t));
    moodSubEl.textContent = t.moods ? tr('What kind of place?') : tr('What are you after?');
    moodCardsEl.classList.toggle('ms-type-cards', !t.moods);
    moodCardsEl.innerHTML = t.moods
      ? VIBE_TAGS.map(tag => vibeCardHtml(tag, state.venues.filter(v => v.type === t.key))).join('')
      : typeListsFor(t.key).map(x => listCardHtml(x.def, x.venues)).join('');
    moodCardsEl.querySelectorAll('[data-vibe-tag], [data-list-key]').forEach(el => {
      const key = el.dataset.vibeTag || el.dataset.listKey;
      el.addEventListener('click', () => {
        logMoodPick(el.dataset.listKey ? `list:${key}` : key);
        markMoodIntroSeen();
        dismiss();
        openVibePop(key, t.key);
      });
    });
  };

  const hasStepTwo = (t) => t.moods || typeListsFor(t.key).length > 0;

  const pickType = (t) => {
    logMoodPick(`type:${t.key}`);
    if (!hasStepTwo(t)) {
      markMoodIntroSeen();
      openTypeList(t.key);
      dismiss();
      return;
    }
    fillMoodStep(t);
    showStep('mood', 'forward');
  };

  ov.querySelector('[data-ms-back]').addEventListener('click', () => showStep('type', 'back'));
  typeCardsEl.querySelectorAll('[data-mood-type]').forEach(el => {
    const t = MOOD_TYPES.find(x => x.key === el.dataset.moodType);
    if (t) el.addEventListener('click', () => pickType(t));
  });
  const firstWithStepTwo = MOOD_TYPES.find(hasStepTwo);
  if (firstWithStepTwo) fillMoodStep(firstWithStepTwo);
}

// quiet route back to the mood chooser once it's been dismissed for good —
// plain text, not a card or button, deliberately easy to miss unless
// someone's looking for it
function moodRelinkHtml() {
  if (!anyVibeTagged()) return '';
  return `<button type="button" class="mood-relink${LANG === 'lo' ? ' lao' : ''}" data-mood-relink>${tr('Where do you feel like going?')}</button>`;
}

// drops someone on the home list already filtered to one venue type — used
// by the intro's type step for a type that has no moods yet (see
// MOOD_TYPES). Clicks the real filter chip rather than re-implementing what
// tapping it does: bindChips() wires the static chips in index.html once at
// boot, so the chip is always present, and its handler already carries the
// whole behaviour (filter, markers, selection, route clearing, re-render,
// keeping the chip itself in view) with no second copy here to drift out of
// step. A MOOD_TYPES key with no matching chip is a no-op, which leaves
// whatever screen was underneath the intro — the same place "Just show me
// around" leaves you.
function openTypeList(type) {
  // chipBarEl, not document: on mobile All the bar is not in the page (the
  // category tiles replace it), and a document lookup would find nothing
  chipBarEl.querySelector(`.chip[data-filter="${type}"]`)?.click();
}

// { ov, sheetEl } while open, else null — a fresh overlay element created
// per open and fully removed on close (same lifecycle as openLightbox()/
// closeLightbox()), not a permanent hidden DOM node, so there's nothing
// left behind for elementFromPoint to snag on once ov.remove() has run.
let vibePop = null;
let vibePopObserver = null;

function vibePopKeydown(e) {
  if (e.key === 'Escape') closeVibePop();
}

function closeVibePop() {
  if (!vibePop) return;
  const { ov, sheetEl } = vibePop;
  document.removeEventListener('keydown', vibePopKeydown);
  vibePopObserver?.disconnect();
  vibePopObserver = null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  ov.classList.remove('show');
  // hard reset regardless of how far a drag-to-dismiss got — touchcancel
  // included (wired below), so no inline transform can survive a close
  sheetEl.style.transition = '';
  sheetEl.style.transform = '';
  vibePop = null;
  setTimeout(() => ov.remove(), reduced ? 0 : 280);
}

// tagKey: one of VIBE_TAGS' keys, or a TYPE_LISTS key (the step-2 cards for
// a type with no moods — see typeListsFor()), or 'any' for that type's
// unfiltered list. One popup serves all three: a list brings its own
// ordering with it, a vibe tag filters the type's distance-sorted pool.
// type: the venue type the mood was chosen for (a MOOD_TYPES key) — defaults
// to 'cafe', which is what this popup meant before the chooser grew a type
// step in front of it, and what every caller outside that step still means.
function openVibePop(tagKey, type = 'cafe') {
  closeVibePop(); // guard against a stray double-open, same as openLightbox()
  const listDef = TYPE_LISTS.find(l => l.key === tagKey);
  const pool = sortForDisplay(state.venues.filter(v => v.type === type));
  const matches = listDef ? listDef.venues(type)
    : tagKey === 'any' ? pool
    : pool.filter(v => (v.vibe || []).includes(tagKey));
  const def = VIBE_TAGS.find(t => t.key === tagKey);
  const titleHtml = esc(listDef ? labelL(listDef) : def ? labelL(def) : tr('Anything'));

  const ov = document.createElement('div');
  ov.className = 'vibe-pop';
  ov.innerHTML = `
    <div class="vibe-pop-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="vibe-pop-grip"></div>
      <div class="vibe-pop-head">
        <span class="vibe-pop-title">${titleHtml} <span class="vibe-pop-count">· ${matches.length}</span></span>
        <button type="button" class="vibe-pop-close" aria-label="${tr('Close')}">✕</button>
      </div>
      <div class="vibe-pop-body">
        ${matches.length
          ? matches.map(v => collageCardHtml(v)).join('')
          : `<div class="sec-empty">${tr('Nothing here right now.')}</div>`}
        <button type="button" class="vibe-pop-all" data-vibe-see-all>${tr('See all')}</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const sheetEl = ov.querySelector('.vibe-pop-sheet');
  const bodyEl = ov.querySelector('.vibe-pop-body');
  vibePop = { ov, sheetEl };
  // double rAF — see showMoodIntro()'s comment; single rAF let this same
  // append+show sequence get stuck mid-transition
  requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('show')));

  ov.addEventListener('click', (e) => { if (e.target === ov) closeVibePop(); });
  ov.querySelector('.vibe-pop-close').addEventListener('click', closeVibePop);
  // the way out of a narrowed set and into the whole type — closes the
  // popup, then the intro behind it if it is somehow still up, then clicks
  // the real type chip (openTypeList()). Present even on an empty result,
  // where it is the only thing left to do. The intro removal is a safety
  // net rather than the normal path: every caller today dismisses the intro
  // before opening this popup, but a popup that outlived it would leave a
  // full-screen overlay sitting on top of the list this just opened.
  ov.querySelector('[data-vibe-see-all]').addEventListener('click', () => {
    closeVibePop();
    document.querySelector('.mood-intro')?.remove();
    openTypeList(type);
  });
  // tapping a card closes the popup and opens that venue, same order as
  // every other [data-open-venue] tap elsewhere in the app expects
  bodyEl.querySelectorAll('[data-open-venue]').forEach(el =>
    el.addEventListener('click', () => { closeVibePop(); openVenue(el.dataset.openVenue); }));
  document.addEventListener('keydown', vibePopKeydown);

  // scoped to bodyEl, NOT #sheet — this popup lives outside #sheet entirely,
  // and an IntersectionObserver's root must be an ancestor of what it
  // observes or it never fires
  vibePopObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      vibePopObserver.unobserve(entry.target);
      const v = venueById(entry.target.dataset.openVenue);
      if (v) loadCollageCardPhotos(entry.target, v);
    }
  }, { root: bodyEl, rootMargin: '200px' });
  bodyEl.querySelectorAll('.collage-card').forEach(card => vibePopObserver.observe(card));

  // drag-to-dismiss from the grip only — the body scrolls its own card
  // list, so a swipe starting there must stay a scroll, not a close
  let dragStartY = null, dragDy = 0, dragging = false;
  const grip = ov.querySelector('.vibe-pop-grip');
  const dragReset = () => {
    dragging = false; dragDy = 0;
    sheetEl.style.transition = '';
    sheetEl.style.transform = '';
  };
  grip.addEventListener('touchstart', (e) => {
    dragStartY = e.touches[0].clientY; dragging = true;
    sheetEl.style.transition = 'none';
  }, { passive: true });
  grip.addEventListener('touchmove', (e) => {
    if (!dragging) return;
    dragDy = Math.max(0, e.touches[0].clientY - dragStartY);
    sheetEl.style.transform = `translateY(${dragDy}px)`;
  }, { passive: true });
  grip.addEventListener('touchend', () => {
    if (!dragging) return;
    sheetEl.style.transition = '';
    if (dragDy > 70) closeVibePop();
    else sheetEl.style.transform = '';
    dragging = false; dragDy = 0;
  });
  // treated as a hard reset, not a settle — see CLAUDE.md's history of
  // stray inline transforms surviving an interrupted gesture in this app
  grip.addEventListener('touchcancel', dragReset);
}

// funnel for any "go to home" action that isn't an explicit back/close —
// a sticky routed venue (state.routeVenueId) wins over an incidental
// re-render, per clearRoute()'s comment on when a route is allowed to die
function goHome() {
  if (typeof edBlocksLeave === 'function' && edBlocksLeave(goHome)) return;
  // the lightbox is appended to document.body, not to #sheet, so re-rendering
  // the sheet underneath leaves it covering the fresh content (see
  // openLightbox()). closeLightbox() is a guarded no-op when nothing is open,
  // so it costs nothing on the paths that never had one. Deliberately here
  // and NOT by routing this function through leaveVenue(): the sticky-route
  // branch below re-opens a venue rather than leaving one, so goHome() is not
  // always a close and must not run leaveVenue()'s full teardown. Callers
  // reaching this: the map background tap (the post-check-in celebration
  // used to be one too; it opens You now) — see the same call in bindChips().
  closeLightbox();
  // the wheel is appended to document.body too, for the same reason and with
  // the same consequence — re-rendering the sheet underneath would leave it
  // floating over fresh content. Also a guarded no-op when nothing is open.
  closeWheel();
  if (state.routeVenueId) { openVenue(state.routeVenueId); return; }
  renderHomeSheet();
}

/* ---------- Home hero images ----------
   The hero shows ONE of these, picked when app.js is parsed — i.e. once per
   app open — and then held for the whole session in HOME_HERO below. Not
   picked inside homeDiscoverHeaderHtml(): that function re-runs on every
   Home render (a chip/filter change, a search keystroke, coming back from a
   venue), and picking there would reshuffle the hero under the user several
   times a minute. No crossfade, no timer, no second image preloaded — the
   image is a constant for the session and the only thing that ever changes
   it is a fresh load of the page.

   Every entry is a day/night pair, so the two kinds of image here are the
   same shape at the call site (see heroVariant()): the illustration has a
   genuine light and dark version, the photo repeats one id in both fields.

   veilDark/veilLight are that variant's scrim alpha — how much of
   .home-hero-scrim's near-black is laid over the image behind the text.
   Per variant, not one global number, because the three variants are not
   remotely equally bright: the night photo's sky and the night
   illustration carry text on their own, the daytime illustration's
   near-white sky does not. Measured, not eyeballed — each is the lowest
   value at which all four pieces of hero text clear WCAG AA on the image's
   real pixels, at 320x210 / 390x270 / 409x256 / 409x210, plus a margin:

     variant             veil   worst measured ratio (logo / PAISAIDEE / ໄປໃສດີ / question)
     photo, either theme  .62    3.44  9.25  7.01  5.29
     illustration night   .74    3.37 10.20  9.28  6.94
     illustration day     .80    3.46  9.52  9.23  8.03

   Thresholds: 4.5:1 for PAISAIDEE and the question (both 15px, so not
   WCAG "large text"), 3:1 for ໄປໃສດີ at 38px and for the logo droplet as
   a graphic. Lowering a veil without re-measuring that variant's pixels
   is how this silently breaks.

   objectPosition is per image because the two do not crop the same way.
   The hero is clamp(210px, 32vh, 270px) tall and as wide as the sheet, and
   both ends of that clamp are reachable, so the box ratio ranges from 1.44
   to 1.95 — object-fit: cover therefore crops these two images on opposite
   axes depending on the window. Measured boxes, and what each loses at
   50% 50% (the browser's own default, written out here so it is a decision
   rather than an omission):

     box                      ratio   16:9 photo        3:2 illustration
     320x210 phone            1.52    7.1% a side       0.8% top+bottom
     390x270 phone            1.44    9.3% a side       1.9% a side
     409x256 desktop          1.60    5.0% a side       3.1% top+bottom
     409x210 short desktop    1.95    4.5% top+bottom   11.5% top+bottom

   Centred is right for both. The photo's subject (the stupa, 64% across)
   and the palm that frames it at the left edge both survive the widest
   side crop; nothing in the illustration lives in the outer 2%. The one
   case with a real vertical crop is a short desktop window, and there
   both images lose sky at the top and paving at the bottom, neither of
   which is the subject — pulling either image up or down to protect
   something would only move the loss onto content that matters more.
   Checked at all four boxes rather than assumed.

   (409, not 420: the desktop sheet is 420px wide and its scrollbar takes
   the rest. A phone's overlay scrollbar takes nothing, which is why the
   phone rows are the full 320/390.)

   The field is per image because the next one appended here will not
   necessarily be either ratio. */
const HOME_HERO_IMAGES = [
  // That Luang at sunset. A photograph, not an illustration, so there is no
  // day/night pair to pick from — the same id in both fields is the honest
  // encoding of "this image is used in both themes", and it keeps
  // heroVariant() free of a has-a-light-variant branch. Its sky is already
  // dark at the top, so it needs the least veil of the three variants.
  {
    photoDark:  'v1789486872/ChatGPT_Image_Sep_15_2026_10_39_23_PM_mnfpiq',
    photoLight: 'v1789486872/ChatGPT_Image_Sep_15_2026_10_39_23_PM_mnfpiq',
    veilDark: .62, veilLight: .62,
    objectPosition: '50% 50%',
  },
  // the welcome carousel's first illustration, read from WELCOME_SLIDES[0]
  // rather than copied, so it stays theme-matched to the intro if either of
  // those two ids is ever changed. The daytime one is a cream street scene
  // whose top third is near-white sky, which is why its veil is the
  // heaviest here: bone text on cream needs it.
  {
    photoDark:  WELCOME_SLIDES[0].photoDark,
    photoLight: WELCOME_SLIDES[0].photoLight,
    veilDark: .74, veilLight: .80,
    objectPosition: '50% 50%',
  },
];
const HOME_HERO = HOME_HERO_IMAGES[Math.floor(Math.random() * HOME_HERO_IMAGES.length)];

/* The same hero, per filter tab. Entries have the EXACT shape of a
   HOME_HERO_IMAGES entry (photoDark/photoLight/veilDark/veilLight/
   objectPosition) and go through the same heroVariant() and the same
   .home-hero markup, so a tab's hero is not a second implementation of the
   All hero — appending another photo to a tab is a one-line change here and
   nothing else.

   photoDark === photoLight on every entry: these are photographs, not the
   illustration pair, so there is no day/night variant to choose between.
   Writing the same id twice is the honest encoding of "this image is used in
   both themes" — the same call HOME_HERO_IMAGES' That Luang entry makes.

   A tab with no entry here (restaurant today) is NOT broken by this: the
   header falls back to the greeting block it has always had — see
   renderHomeSheet(). Adding a restaurant hero means adding a key, nothing
   more.

   Veils are per image and MEASURED against that image's own pixels under
   each of the three text lines, at 320/390/desktop, both themes — the table
   is in the report for this change. The three lines all end by y=117px and
   .home-hero-scrim holds a flat veil to 124px, so one number covers the
   whole text block at every hero height (see the note on .home-hero-scrim in
   style.css). */
const TYPE_HERO_IMAGES = {
  bar: [
    // MADAME's red velvet lounge, in place of 7th Heaven's rooftop. 7th
    // Heaven's sky ran straight through the band where the text sits at
    // EVERY crop (a 0%–100% object-position sweep moved the required veil
    // only from .85 to .79), so AA cost .84, and at .84 the sunset it was
    // chosen for was gone — it read as a dim terrace.
    //
    // This one is the opposite problem to have: a curtained room lit in
    // near-black reds, whose darkest content sits exactly where the text
    // does. It clears AA at a veil of ZERO — measured, all four lines, all
    // four boxes. .30 is shipped as margin, not as a requirement: it holds
    // the text on the same kind of surface the other entries give it and
    // still leaves every line at 8:1 or better, against a 3:1/4.5:1
    // threshold. Nothing here is near the edge, so the red survives intact.
    //
    // Centre crop, though the source is the only PORTRAIT image in this
    // list (900x1125) and so loses the most to cover: a hero shows 41–55%
    // of its height. The middle is the half worth keeping — shell chair,
    // MADAME poster, the gold lamp — and the sweep has two troughs either
    // side of it (.58 at 15%, .24 at 65%), so a nudge off centre is not
    // free. Confirmed by opening the rendered crop, not by trusting the id.
    { photoDark: 'v1789470832/madam5_dgrva1', photoLight: 'v1789470832/madam5_dgrva1',
      veilDark: .30, veilLight: .30, objectPosition: '50% 50%' },
    // Tipsy Elephant, neon-lit room. Its own "Tipsy Elephant" neon sits
    // upper-left in the source, which is where this hero puts its own text —
    // a centre crop moves it out of frame, so the two never overlap. .70 is
    // the floor of a sharp trough in the crop sweep (.83 at 35%, .70 at
    // 50-55%, .83 again by 75%), so this one is worth re-measuring if the
    // crop is ever nudged.
    { photoDark: 'v1789470830/tipsy1_gnwzff', photoLight: 'v1789470830/tipsy1_gnwzff',
      veilDark: .70, veilLight: .70, objectPosition: '50% 50%' },
    // Wind West, band on stage — confirmed by opening the asset, not by
    // trusting the filename: three musicians mid-set under the WIND WEST
    // sign. 70%, not centre: the source is barely taller than the hero, so
    // the whole crop range moves the framing by only ~50px and the band
    // stays in shot either way, but it lifts a lamp out from under the brand
    // line and takes the required veil from .62 to .48. Shipped at .50 for a
    // little margin — it is the only image here light enough to read as a
    // photograph rather than a texture.
    { photoDark: 'v1789470837/windwest2_bfjgyb', photoLight: 'v1789470837/windwest2_bfjgyb',
      veilDark: .50, veilLight: .50, objectPosition: '50% 70%' },
  ],
  cafe: [
    // Anthophile: canopy above, glass front and pool below. A centre crop is
    // the only one that holds all three — 90% measured marginally lighter
    // (.66 vs .69) but drops the canopy out of frame, which is half of why
    // the photo is worth using. Subject won; .70 shipped.
    { photoDark: 'v1785599071/anfront_ycq5p6', photoLight: 'v1785599071/anfront_ycq5p6',
      veilDark: .70, veilLight: .70, objectPosition: '50% 50%' },
  ],
  event: [
    // PLACEHOLDER, until Kar has an Events photograph of his own: this is
    // the All tab's That Luang sunset, the same id HOME_HERO_IMAGES uses,
    // at the same .62. It replaced the night market, which carried a
    // visible "(C)AsiaWebDirect" watermark — a third party's press photo,
    // which the project's photo rule does not allow however it is cropped.
    //
    // .62 is the All hero's number, not a separately tuned one, and that is
    // deliberate. The Events hero is the SAME box as the All hero
    // (clamp(210px, 32vh, 270px) — there is no per-tab size) over the same
    // pixels; only the text differs, and "ອີເວັ່ນ / Events in Vientiane" is
    // strictly narrower than "ໄປໃສດີ / Where should we go tonight?", so it
    // covers a subset of what the All measurement already covered. Measured
    // for this crop anyway: the Events strings alone clear AA from .53, so
    // .62 carries ~.09 of headroom, and one number for one photograph
    // cannot drift away from the other.
    { photoDark: 'v1789486872/ChatGPT_Image_Sep_15_2026_10_39_23_PM_mnfpiq',
      photoLight: 'v1789486872/ChatGPT_Image_Sep_15_2026_10_39_23_PM_mnfpiq',
      veilDark: .62, veilLight: .62, objectPosition: '50% 50%' },
  ],
};

/* One pick per tab per app open, exactly like HOME_HERO above: module-level
   consts, evaluated once. renderHomeSheet() runs again on every filter
   switch, every search keystroke and every return from a venue, and reading
   Math.random() inside it would reshuffle the hero each time — the bug the
   All hero already had and fixed. */
const TYPE_HERO = {
  bar:   TYPE_HERO_IMAGES.bar[Math.floor(Math.random() * TYPE_HERO_IMAGES.bar.length)],
  cafe:  TYPE_HERO_IMAGES.cafe[Math.floor(Math.random() * TYPE_HERO_IMAGES.cafe.length)],
  event: TYPE_HERO_IMAGES.event[Math.floor(Math.random() * TYPE_HERO_IMAGES.event.length)],
};

/* English sub-line per tab. Written out rather than derived from
   VENUE_TYPE_META[f].label because that label is "Cafes" and the hero wants
   the accented "Cafés". The LAO line is NOT written here — it is read from
   the same VENUE_TYPE_META[f].label_lo the chips and the category buttons
   already use, so there is no second translation of a word the app has
   already translated. */
const TYPE_HERO_EN = {
  bar:   'Bars in Vientiane',
  cafe:  'Cafés in Vientiane',
  event: 'Events in Vientiane',
};

// the image AND its veil for the theme being rendered, picked by one branch
// on purpose: a photo chosen for night under a veil chosen for day is
// exactly the illegible pairing the veils exist to prevent, and two separate
// ternaries reading state.theme are two things that can drift apart.
// Returns veil: undefined for an entry that declares none, which the call
// site turns into "no inline --hero-veil" so .home-hero-scrim's own default
// (the heaviest value, see style.css) applies — a new image is veiled too
// much until someone measures it, never too little.
function heroVariant(h) {
  const light = state.theme === 'light';
  return {
    photo: light ? h.photoLight : h.photoDark,
    veil:  light ? h.veilLight  : h.veilDark,
  };
}

// mobile Home only (see style.css's .surprise-btn) — CSS hides it on
// desktop. Bars/Cafes only: "surprise me" from every venue was too broad on
// All (the whole point of the other sections) and meaningless on Events (no
// venue-driven pick to make), so renderHomeSheet() only calls this from its
// f === 'bar' || 'cafe' branch now — All/Events render nothing here at all,
// not a hidden button. `filter` is always a chip type for that reason;
// wheelCandidates() scopes its pool the same way.
//
// The wheel inherits that placement unchanged — it replaced the button in
// place rather than moving it. One consequence worth knowing: the ENTRY
// button is still mobile-only, so a desktop visitor can only reach the wheel
// through a shared ?wheel= link. The overlay itself is built to work at
// every width precisely because that is where shared links get opened.
/* ---------- Home / Discover (the All tab) ----------
   Built to screen 1 of Kar's design mockup: a photo hero carrying the
   brand, a search bar sitting on the hero's bottom edge, a row of round
   category buttons, then On fire as a carousel and "What's happening".
   What the mockup has that this does NOT build, and why, is in the report:
   star ratings and review counts (no reviews exist — ratingLineHtml()
   renders nothing until they do), "Trending" as a measured thing (no
   footfall data; the slot keeps its honest name, On fire, which is Kar's
   own picks), the heart / Saved (no saved-places feature), "More" (no
   further categories), and the search filter icon (no filters to open
   from here). The other tabs keep their list header and the chip row.

   The hero image is picked from HOME_HERO_IMAGES, once per app open. */
function homeDiscoverHeaderHtml() {
  // Nov 2026 redesign: the photo hero took nearly half the screen before
  // any place showed. Now a slim brand row (weather on the right), the
  // question in Lao with English under it, then a flat search bar that
  // sticks to the top when you scroll (.home-search-bar), then the category
  // row. HOME_HERO / heroVariant() are unused here now; kept so the photo
  // header can come back without digging through history.
  const night = isNight();
  return `
    <div class="s-subrow home-top">
      <div class="home-top-brand">${brandTagHtml()}</div>
      ${weatherWidgetHtml()}
      ${langBtnHtml()}
    </div>
    <h1 class="home-q"><span class="home-q-lo${LANG === 'lo' ? ' lao' : ''}">${night ? tr('Where should we hang out tonight?') : tr('Where should we hang out today?')}</span></h1>
    <div id="homeSearchSentinel"></div>
    <div class="home-search-bar">
      <label class="home-search" role="search">
        <span class="home-search-ico">${icoSearch(18)}</span>
        <input id="homeSearch" type="search" autocomplete="off" enterkeyhint="search"
          placeholder="${tr('Search places & events')}" aria-label="${tr('Search places and events')}">
        <button type="button" class="home-search-clear" aria-label="${tr('Clear search')}" hidden>✕</button>
      </label>
    </div>
    <div id="homeBody">
      ${homeCategoriesHtml()}
      ${featureBannerHtml()}`;
}

/* The Bars / Cafes / Events hero. Same <section class="home-hero"> as
   homeDiscoverHeaderHtml() above — same scrim, same text block, same
   per-image veil and object-position — with two differences, both of them
   the point of the tab:
     - the large line is the TYPE in Lao and the small line names it in
       English, where All carries the brand question.
     - there is no search bar under it. Search belongs to All; a search box
       on the Bars tab would either search bars only (a second, narrower
       search with no way to say so) or search everything (in which case it
       is All's, on the wrong screen).
   The brand mark stays on every tab: it is the one thing that should not
   change between them.
   Returns '' for a filter with no TYPE_HERO entry, which renderHomeSheet()
   reads as "keep the greeting block" rather than "render nothing". */
function typeHeroHeaderHtml(f) {
  const entry = TYPE_HERO[f];
  if (!entry) return '';
  // Nov 2026: the slim header, same as All's (homeDiscoverHeaderHtml()),
  // with the type as the title. The photo heroes (TYPE_HERO) are unused for
  // now and kept so they can come back.
  const lo = f === 'event' ? 'ອີເວັ່ນ' : VENUE_TYPE_META[f]?.label_lo || '';
  const en = TYPE_HERO_EN[f] || '';
  return `
    <div class="s-subrow home-top">
      <div class="home-top-brand">${brandTagHtml()}</div>
      ${langBtnHtml()}
    </div>
    <h1 class="home-q"><span class="home-q-lo${LANG === 'lo' ? ' lao' : ''}">${esc(LANG === 'lo' ? lo : en)}</span></h1>`;
}

// round category buttons, one per filter the chip row offers — Bars, Cafes,
// Events today, Restaurants the moment its chip is visible (syncTypeChips()).
// A tap clicks that chip, so there is one filter path. These replace the
// photo tiles from the previous change, which came from the mockup's
// Explore screen (2), not Home (1). Neutral discs, not the mockup's four
// colours: coral stays the one accent, and it marks actions, not categories.
// Home category icons (homeCategoriesHtml()): 48-unit line drawings in the
// current text colour with ONE coral accent shape each — the coral is the
// only saturated colour these may carry (colour-restraint rule), and it
// always marks the "good part": the drink, the crema, the broth, the star.
// Stroke 2.6 so they hold at the 30px they render at; no detail finer than
// that. Kept separate from TILE_GLYPHS (the generated venue tile glyphs),
// which stay solid fills because they are drawn small on a coloured tile.
const CAT_ICONS = {
  bar: `
    <path class="ci-acc" d="M13.5 13h21L24 25.5z"/>
    <path d="M9 9h30L24 27z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M24 27v12M16.5 39.5h15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M31 4.5 27 13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="32" cy="4.6" r="2.6" fill="currentColor"/>`,
  cafe: `
    <ellipse class="ci-acc" cx="21" cy="21.5" rx="11" ry="2.6"/>
    <path d="M9 19h24v9a10 10 0 0 1-10 10h-4a10 10 0 0 1-10-10z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M33 22.5h2.5a4.5 4.5 0 0 1 0 9H32" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M6 42.5h30" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M16 13c-2-2.2 2-3.8 0-6.5M24 13c-2-2.2 2-3.8 0-6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
  restaurant: `
    <path class="ci-acc" d="M8.5 24h31a15.5 15.5 0 0 1-31 0z"/>
    <path d="M6 24h36M8.5 24a15.5 15.5 0 0 0 31 0" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M18 39.5h12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M29 20 38 5M33.5 20.5 41 8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M14 17c-1.6-2 1.6-3.4 0-5.8M21 17c-1.6-2 1.6-3.4 0-5.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
  event: `
    <path d="M7 14a3 3 0 0 1 3-3h28a3 3 0 0 1 3 3v5a5 5 0 0 0 0 10v5a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-5a5 5 0 0 0 0-10z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M30 13v22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-dasharray="2.5 3" stroke-linecap="round"/>
    <path class="ci-acc" d="m19 16.5 2.3 4.7 5.2.8-3.8 3.6.9 5.1-4.6-2.4-4.6 2.4.9-5.1-3.8-3.6 5.2-.8z"/>`,
  // two mountains and a sun: "go somewhere else in Laos"
  province: `
    <circle class="ci-acc" cx="34" cy="13" r="5"/>
    <path d="M4 39 17.5 18l8 12 5.5-7.5L44 39z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M13.5 24.5 17.5 28l3.5-3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  wheel: `
    <path class="ci-acc" d="M24 25V9.5A15.5 15.5 0 0 1 39.5 25zM24 25v15.5A15.5 15.5 0 0 1 8.5 25z"/>
    <circle cx="24" cy="25" r="15.5" fill="none" stroke="currentColor" stroke-width="2.6"/>
    <path d="M24 9.5v31M8.5 25h31" fill="none" stroke="currentColor" stroke-width="2"/>
    <circle cx="24" cy="25" r="3.2" fill="currentColor"/>
    <path d="M19.5 3.5h9L24 9.5z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>`,
};

// one rounded tile per filter the chip row offers (Bars, Cafes, Events,
// Restaurants once any exist). The wheel used to be a fifth tile here, but
// in a row of categories it read as a prize game, not a way to choose a
// place; it lives in decideCardHtml() on Home and on each type tab now.
function homeCategoriesHtml() {
  const keys = FILTER_ORDER.filter(k => k !== 'all' && !chipBarEl.querySelector(`.chip[data-filter="${k}"]`)?.hidden);
  const label = k => k === 'event'
    ? { lo: 'ອີເວັ່ນ', en: 'Events' }
    : { lo: VENUE_TYPE_META[k].label_lo, en: VENUE_TYPE_META[k].label_en || VENUE_TYPE_META[k].label };
  const tile = (attrs, icon, lo, en) => `<button type="button" class="home-cat" ${attrs}>
        <span class="home-cat-disc"><svg viewBox="0 0 48 48" aria-hidden="true">${icon}</svg></span>
        <span class="home-cat-lo${LANG === 'lo' ? ' lao' : ''}">${esc(LANG === 'lo' ? lo : en)}</span>
      </button>`;
  return `<div class="home-cats">${keys.map(k => {
    const l = label(k);
    return tile(`data-cat="${k}"`, CAT_ICONS[k] || CAT_ICONS.event, l.lo, l.en);
  }).join('')}${tile('data-provinces', CAT_ICONS.province, 'ແຂວງ', 'Provinces')}</div>`;
}

/* "Can't decide?" — the wheel's way in from Home (and the only one on
   desktop, where the type tabs' Spin button is hidden). Worded as help
   choosing where to go, with the number of places it will choose from, so
   it can't be mistaken for a spin-to-win. Hidden when fewer than two places
   are open: a wheel with one slice isn't a choice. TODO(lao):
   'ເລືອກບໍ່ຖືກບໍ?' and 'ໃຫ້ໄຟເລືອກ'. */
function decideCardHtml() {
  const n = wheelCandidates('all').length;
  if (n < 2) return '';
  return `<div class="decide-card">
    <img class="decide-phai" src="assets/mascot/phai-wink.svg" alt="" width="64" height="77" draggable="false">
    <div class="decide-body">
      <div class="decide-lo${LANG === 'lo' ? ' lao' : ''}">${tr("Can't decide?")}</div>
      <div class="decide-sub">${tr('Phai picks one of the {n} places open right now.', { n })}</div>
    </div>
    <button type="button" class="decide-go" data-wheel>
      ${icoSurprise(18)}<span>${tr('Let Phai pick')}</span>
    </button>
  </div>`;
}

/* ---------- Top lists ----------
   "Which bars are good?" answered up front, per type. The order comes from
   real check-ins once a place has enough of them — DIFFERENT people in the
   last 30 days (/api/venues people_30d), so one regular can't carry a venue
   — and until then from Kar's own picks (data/picks.json "top"). Each row
   says which it is ("12 people this month" / "our pick"), so a pick is
   never presented as a count. No Google or other borrowed numbers (see
   migrations/017_why_rating.sql). A type with neither has no list at all. */
const TOP_MIN_PEOPLE = 3;
const TOP_SIZE = 5;
const TOP_TYPES = ['bar', 'cafe', 'restaurant'];

function topListFor(type) {
  const live = state.venues.filter(v => v.type === type && !noPin(v));
  const counted = live.filter(v => (v.people_30d || 0) >= TOP_MIN_PEOPLE)
    .sort((a, b) => b.people_30d - a.people_30d);
  const seen = new Set(counted.map(v => v.id));
  const picks = (state.picks?.top?.[type] || []).map(venueById)
    .filter(v => v && v.type === type && !noPin(v) && !seen.has(v.id));
  return [...counted.map(v => ({ v, by: 'visits' })), ...picks.map(v => ({ v, by: 'pick' }))]
    .slice(0, TOP_SIZE);
}

function topRowHtml({ v, by }, i) {
  const st = openStatus(v);
  const d = distanceTo(v);
  const thumb = v.photos?.length
    ? `<img src="${esc(cloudinaryUrl(v.photos[0], 160))}" alt="" loading="lazy" decoding="async">`
    : `<img src="${venueTileUri(v.short_name || v.name, v.type, false)}" alt="" loading="lazy" decoding="async">`;
  const why = by === 'visits'
    ? tr('{n} this month', { n: plural(v.people_30d, 'person', 'people') })
    : tr('our pick');
  return `<button type="button" class="top-row${st.open ? '' : ' closed'}" data-open-venue="${esc(v.id)}">
    <span class="top-rank">${i + 1}</span>
    <span class="top-thumb">${thumb}</span>
    <span class="top-body">
      <span class="top-name">${esc(v.short_name || v.name)}${state.myCounts?.[v.id] ? `<span class="top-been">${tr('been')}</span>` : ''}</span>
      <span class="top-why${by === 'visits' ? ' counted' : ''}">${why}</span>
      <span class="top-hours${st.open ? ' open' : ''}">${esc(st.label)}${d != null ? ` · ${fmtDist(d)}` : ''}</span>
    </span>
  </button>`;
}

function topNoteHtml(lists) {
  const anyCounted = lists.some(l => l.some(x => x.by === 'visits'));
  // "You've been to 2 of 5" — a list you can tick off (signed in only)
  const all = lists.flat();
  const been = state.myCounts ? all.filter(x => state.myCounts[x.v.id]).length : null;
  const tally = been !== null && all.length
    ? `<div class="top-tally">${tr("You've been to {a} of {b}", { a: `<b>${been}</b>`, b: all.length })}</div>` : '';
  return tally + `<div class="top-note">${anyCounted
    ? tr('Ranked by how many people checked in this month, then our picks.')
    : tr('Our picks for now. As people check in, real visits take over the order.')}</div>`;
}

// Home (All): one list at a time, with a switch between the types that
// have one. TODO(lao): 'ອັນດັບ' (and the type tabs' 'ອັນດັບ' + type).
function homeTopListsHtml(secH) {
  const types = TOP_TYPES.filter(t => topListFor(t).length);
  if (!types.length) return '';
  const cur = types.includes(state.topType) ? state.topType : types[0];
  const list = topListFor(cur);
  const seg = types.length > 1
    ? `<div class="seg top-seg" role="tablist">${types.map(t => `
        <button class="seg-btn ${t === cur ? 'on' : ''}" data-top-type="${t}" role="tab" aria-selected="${t === cur}">${esc(VENUE_TYPE_META[t].label)}</button>`).join('')}
      </div>`
    : '';
  return secH(tr('Top lists')) + seg +
    `<div class="top-list">${list.map(topRowHtml).join('')}</div>` + topNoteHtml([list]);
}

// a type tab (Bars, Cafés…): its own list above the full one
function typeTopListHtml(type, secH) {
  const list = topListFor(type);
  if (!list.length) return '';
  const meta = VENUE_TYPE_META[type];
  return secH(LANG === 'lo' ? `ອັນດັບ${meta.label_lo}` : `Top ${meta.label.toLowerCase()}`) +
    `<div class="top-list">${list.map(topRowHtml).join('')}</div>` + topNoteHtml([list]);
}

/* ---------- Themed lists (Home "Lists" row, openThemeList()) ----------
   "Where's a rooftop?" "Where's live music tonight?" — the questions people
   actually ask, answered as short lists. Two kinds:
     - Kar's: data/picks.json "themes", each a title and venue ids, edited
       by hand. Seeded only with venues whose OWN description says it
       (rooftop, live music) — never guessed from a name or a photo.
     - worked out from real data: open past 1 am (today's hours), by the
       river (the same RIVERSIDE list the badge uses), settle-in cafés (the
       vibe tags).
   A list with fewer than 2 places isn't shown. TODO(lao): the list titles. */
const COMPUTED_THEMES = [
  { id: 'late', title: 'Open till 1 am or later', title_lo: 'ເປີດຮອດຕີໜຶ່ງ',
    venues: () => state.venues.filter(v => v.hours && (parseHours(v.hours[DAYS[new Date().getDay()]])?.close ?? 0) >= 1500) },
  { id: 'river', title: 'By the river', title_lo: 'ແຄມຂອງ',
    venues: () => RIVERSIDE.map(venueById).filter(Boolean) },
  { id: 'settle-in', title: 'Cafés to settle into', title_lo: 'ຄາເຟນັ່ງດົນໆ',
    venues: () => state.venues.filter(v => v.type === 'cafe' && (v.vibe || []).some(t => t === 'settle-in' || t === 'for-coffee')) },
];

function allThemes() {
  const kar = (state.picks?.themes || []).map(t => ({
    id: t.id, title: t.title, title_lo: t.title_lo,
    venues: () => (t.venue_ids || []).map(venueById).filter(Boolean),
  }));
  return [...kar, ...COMPUTED_THEMES]
    .map(t => ({ ...t, list: t.venues().filter(v => !noPin(v)) }))
    .filter(t => t.list.length >= 2);
}

function themeCardHtml(t) {
  const pics = t.list.slice(0, 3).map(v => v.photos?.length
    ? cloudinaryUrl(v.photos[0], 240) : venueTileUri(v.short_name || v.name, v.type, false));
  const been = state.myCounts ? t.list.filter(v => state.myCounts[v.id]).length : null;
  return `<button type="button" class="theme-card" data-theme-list="${esc(t.id)}">
    <span class="theme-pics">${pics.map(p => `<img src="${esc(p)}" alt="" loading="lazy" decoding="async">`).join('')}</span>
    <span class="theme-title">${esc(pickLang(t.title, t.title_lo))}</span>
    <span class="theme-sub">${plural(t.list.length, 'place', 'places')}${been ? ` · ${tr('been to {n}', { n: been })}` : ''}</span>
  </button>`;
}

function homeThemesHtml(secH) {
  const themes = allThemes();
  if (!themes.length) return '';
  return secH(tr('Lists')) + `<div class="theme-rail">${themes.map(themeCardHtml).join('')}</div>`;
}

function openThemeList(id) {
  const t = allThemes().find(x => x.id === id);
  if (!t) return;
  const list = sortForDisplay(t.list);
  const been = state.myCounts ? list.filter(v => state.myCounts[v.id]).length : null;
  setSheetView({ type: 'theme', venueId: null });
  setSheet(`
    <div class="pg-head">
      <button type="button" class="vd-round pg-back" data-back aria-label="${tr('Back')}">${icoBack(17)}</button>
      <div><div class="pg-title${LANG === 'lo' ? ' lao' : ''}">${esc(pickLang(t.title, t.title_lo))}</div></div>
    </div>
    ${been !== null ? `<div class="top-tally" style="margin:0 0 12px;">${tr("You've been to {a} of {b}", { a: `<b>${been}</b>`, b: list.length })}</div>` : ''}
    ${list.map(v => isMobile() ? rowCard(v) : plainListCardHtml(v)).join('')}
    <div class="btn-row"><button class="btn btn-back" data-back style="flex:1;">${tr('Back')}</button></div>`);
  const sh = document.getElementById('sheet');
  if (sh) sh.scrollTop = 0;
  document.querySelectorAll('#sheetInner [data-back]').forEach(b => b.addEventListener('click', () => {
    state.filter = 'all';
    renderHomeSheet();
  }));
}

/* ---------- Featured banner (top of Home, under the category row) ----------
   One wide swipeable banner, 3–6 slides, moving on by itself every 6s
   (never with reduced motion, and never while someone is touching it).
   Two kinds of slide:
     - picks.json "featured": places Kar chooses to feature, first in line.
       Each is { "venue": "<id>", "line": "...", "line_lo": "...",
       "photo": "<cloudinary id, optional>" }. Empty for now.
     - the app's own slides (below): the map, your flame, this month's
       challenge, the wheel, badges, Top lists. These teach people what the
       app does, need no venue photos, and use real data where they can
       (your challenge progress, how many places are open).
   Wording rule: nothing here is a prize. Embers and badges are "collect" /
   "unlock", never "win". A paid feature would have to say "Sponsored".
   The art is placeholder (Phai) until the new mascot exists.
   TODO(lao): every Lao line on these slides. */
const FEAT_ICON_FLAG = `<svg viewBox="0 0 48 48" width="64" height="64" aria-hidden="true">
  <path d="M12 42V7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
  <path d="M12 8h24l-5 8 5 8H12z" fill="var(--flame)" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></svg>`;

function featureSlides() {
  const me = state.me && !state.me.signed_out ? state.me : null;
  const slides = [];
  // December and January: the year in review comes first
  const yr = me?.year_recap;
  if (yr) slides.push({ kind: 'art', tone: 'flame', act: 'year',
    art: `<img src="assets/mascot/phai-delighted.svg" alt="" width="92" height="110" draggable="false">`,
    eyebrow: tr('Your year'), title: tr('Your {year} in Vientiane is ready', { year: yr.year }),
    sub: `${plural(yr.nights, 'night out', 'nights out')} · ${plural(yr.places, 'place', 'places')}`, cta: tr('See your year') });
  for (const f of state.picks?.featured || []) {
    const v = venueById(f.venue);
    if (!v || noPin(v)) continue;
    const photo = f.photo || v.photos?.[0];
    if (!photo) continue;
    slides.push({ kind: 'photo', act: 'venue:' + v.id, photo: cloudinaryUrl(photo, 900),
      eyebrow: tr('Featured'), title: v.short_name || v.name, sub: pickLang(f.line || '', f.line_lo) });
  }
  const live = state.venues.filter(v => !noPin(v)).length;
  const { photo } = heroVariant(HOME_HERO);
  slides.push({ kind: 'photo', act: 'map', photo: photo ? cloudinaryUrl(photo, 900) : '',
    eyebrow: tr('Vientiane'), title: tr('{n} places on one map', { n: live }), cta: tr('Open the map') });
  // the weather, right after That Luang (Dec 19 2026) — only once
  // /api/weather has answered; refreshFeatureBanner() re-draws when it does
  if (state.weather) slides.push({ kind: 'weather' });
  slides.push({ kind: 'art', tone: 'flame', act: 'you', art: `<img src="assets/mascot/phai-delighted.svg" alt="" width="92" height="110" draggable="false">`,
    title: tr('Your flame grows every time you go out'),
    cta: me ? tr('See your flame') : tr('Start your flame') });
  const ch = me?.challenge;
  slides.push({ kind: 'art', tone: 'gold', act: me ? 'progress' : 'you', art: FEAT_ICON_FLAG,
    eyebrow: tr("This month's challenge"),
    title: ch ? pickLang(ch.title, ch.title_lo) : tr('A new challenge every month'),
    sub: ch ? (ch.done ? tr('Done · +50 embers added') : tr('{a} of {b} done · +{n} embers', { a: ch.have, b: ch.need, n: ch.embers })) : tr('Finish it for +50 embers'),
    progress: ch && !ch.done ? Math.min(1, ch.have / ch.need) : null });
  const open = wheelCandidates('all').length;
  if (open >= 2) slides.push({ kind: 'art', tone: 'ink', act: 'wheel',
    art: `<svg viewBox="0 0 48 48" width="70" height="70" aria-hidden="true" class="feat-wheel">${CAT_ICONS.wheel}</svg>`,
    title: tr("Can't decide? Let Phai pick"), sub: tr('One of the {n} places open right now', { n: open }) });
  slides.push({ kind: 'art', tone: 'gold', act: me ? 'progress' : 'you',
    art: `<span class="feat-badges">${['night-owl', 'bar-hopper', 'sunset'].map(id => `<span>${badgeIcon({ id }, 26)}</span>`).join('')}</span>`,
    title: tr('13 badges to unlock'), sub: `${tr('Night Owl')}, ${tr('Bar Hopper')}, ${tr('Sunset')}…` });
  // only when the Top lists section it scrolls to is actually on the page
  // (homeTopListsHtml(): real check-ins from 3+ people, or Kar's top picks).
  // With neither, the slide scrolled to nothing — a dead tap (Dec 19 2026).
  if (TOP_TYPES.some(t => topListFor(t).length)) slides.push({ kind: 'art', tone: 'ink', act: 'top',
    art: `<span class="feat-rank"><b>1</b><b>2</b><b>3</b></span>`,
    title: tr('Where Vientiane went this month'), sub: tr('Top bars and cafés, by real check-ins') });
  return slides;
}

function featureBannerHtml() {
  const slides = featureSlides();
  if (!slides.length) return '';
  const slide = (x, i) => {
    if (x.kind === 'weather') return weatherSlideHtml();
    const text = `<span class="feat-text">
        ${x.eyebrow ? `<span class="feat-eyebrow">${esc(x.eyebrow)}</span>` : ''}
        ${x.lo ? `<span class="feat-lo lao">${esc(x.lo)}</span>` : ''}
        <span class="feat-title">${esc(x.title)}</span>
        ${x.sub ? `<span class="feat-sub">${esc(x.sub)}</span>` : ''}
        ${x.progress != null ? `<span class="feat-bar"><i style="width:${Math.round(x.progress * 100)}%"></i></span>` : ''}
        ${x.cta ? `<span class="feat-cta">${esc(x.cta)} ›</span>` : ''}
      </span>`;
    return x.kind === 'photo'
      ? `<button type="button" class="feat-slide feat-photo" data-feat="${esc(x.act)}" aria-label="${esc(x.title)}">
          ${x.photo ? `<img src="${esc(x.photo)}" alt="" draggable="false"${i ? ' loading="lazy"' : ''}>` : ''}<span class="feat-scrim"></span>${text}</button>`
      : `<button type="button" class="feat-slide feat-${x.tone}" data-feat="${esc(x.act)}" aria-label="${esc(x.title)}">
          ${text}<span class="feat-art">${x.art}</span></button>`;
  };
  return `<div class="feat" aria-roledescription="carousel" aria-label="${tr('Featured')}">
    <div class="feat-rail">${slides.map(slide).join('')}</div>
    <div class="feat-dots" aria-hidden="true">${slides.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>
  </div>`;
}

/* ---------- the weather slide (Dec 19 2026) ----------
   A small animated sky behind the reading: sun with turning rays, a moon
   with twinkling stars, drifting clouds, falling rain, or rain with a
   lightning flash, picked from the same weatherCategory()/rainState() the
   header widget uses so the two never disagree. CSS-only animation (see
   .feat-wx in style.css), still under prefers-reduced-motion. */
function weatherScene() {
  const w = state.weather;
  const cat = weatherCategory(w.code);
  if (cat === 'thunder') return 'storm';
  if (cat === 'rain') return 'rain';
  if (cat === 'cloudy') return w.is_day ? 'cloud' : 'cloud-night';
  if (cat === 'partly-cloudy') return w.is_day ? 'sun-cloud' : 'moon-cloud';
  return w.is_day ? 'sun' : 'moon';
}
const WX_CLOUD = '<path d="M30 70h58a16 16 0 0 0 0-32 22 22 0 0 0-42-6 15 15 0 0 0-16 38z"/>';
function weatherArtSvg(scene) {
  const sun = `<g class="wx-sun"><g class="wx-rays">${[0, 45, 90, 135, 180, 225, 270, 315].map(a =>
    `<rect x="58" y="8" width="4" height="12" rx="2" transform="rotate(${a} 60 45)"/>`).join('')}</g><circle cx="60" cy="45" r="17"/></g>`;
  const moon = '<g class="wx-moon"><path d="M70 24a24 24 0 1 0 14 40 20 20 0 0 1-14-40z"/></g>';
  const cloud = (cls, tx = 0, ty = 0, sc = 1) => `<g class="wx-cloud ${cls}" transform="translate(${tx} ${ty}) scale(${sc})">${WX_CLOUD}</g>`;
  const drops = [22, 38, 54, 70, 86, 46, 78].map((x, i) =>
    `<line class="wx-drop" x1="${x}" y1="76" x2="${x - 4}" y2="88" style="animation-delay:${(i * 0.17).toFixed(2)}s"/>`).join('');
  const bolt = '<path class="wx-bolt" d="M62 70l-10 16h9l-5 14 16-20h-9l6-10z"/>';
  const art = {
    sun, moon,
    'sun-cloud': sun + cloud('wx-c1', 6, 14, .85),
    'moon-cloud': moon + cloud('wx-c1', 2, 18, .8),
    cloud: cloud('wx-c2', -16, -6, .8) + cloud('wx-c1', 4, 8),
    'cloud-night': cloud('wx-c2', -16, -6, .8) + cloud('wx-c1', 4, 8),
    rain: cloud('wx-c1', 0, -10) + drops,
    storm: cloud('wx-c1', 0, -10) + drops + bolt,
  }[scene];
  return `<svg viewBox="0 0 120 100" width="112" height="94" aria-hidden="true">${art}</svg>`;
}
function weatherSlideHtml() {
  const w = state.weather;
  if (!w) return '';
  const scene = weatherScene();
  const cat = weatherCategory(w.code);
  const rain = rainState();
  const cond = cat === 'thunder' ? tr('storms around') : cat === 'rain' ? tr('rain around')
    : (LANG === 'lo' ? WEATHER_LABELS_LO[cat] : WEATHER_LABELS_EN[cat]) || '';
  let sub;
  if (rain === 'likely') {
    const from = rainFromHour();
    sub = from == null ? tr('rain around later') : from === new Date().getHours() ? tr('rain around soon')
      : tr('rain around {when}', { when: rainPartOfDay(from) });
  } else if (rain === 'now') sub = tr('bring an umbrella, or pick somewhere indoors');
  else sub = weatherReadHtml(cat, w.temp_c, w.is_day);
  const title = `${Math.round(w.temp_c)}° · ${cond}`;
  const stars = (scene.startsWith('moon') || scene === 'cloud-night')
    ? `<span class="wx-stars">${[[12, 18], [30, 62], [52, 30], [70, 74], [84, 22], [64, 12], [40, 84]].map(([x, y], i) =>
        `<i style="left:${x}%;top:${y}%;animation-delay:${(i * 0.45).toFixed(2)}s"></i>`).join('')}</span>` : '';
  return `<div class="feat-slide feat-wx wxs-${scene}" role="group" aria-label="${esc(`${tr('Weather in Vientiane')}: ${title}. ${sub}`)}">
      ${stars}
      <span class="feat-text">
        <span class="feat-eyebrow">${tr('Weather in Vientiane')}</span>
        <span class="feat-title">${esc(title)}</span>
        <span class="feat-sub">${esc(sub)}</span>
      </span>
      <span class="feat-art wx-art">${weatherArtSvg(scene)}</span>
    </div>`;
}
// called when /api/weather answers after Home has already drawn: put the
// weather slide in without resetting anything else on the page
function refreshFeatureBanner() {
  const inner = document.getElementById('sheetInner');
  const feat = inner?.querySelector('.feat');
  if (!feat || feat.querySelector('.feat-wx')) return;
  const rail = feat.querySelector('.feat-rail');
  const left = rail ? rail.scrollLeft : 0;
  const tmp = document.createElement('div');
  tmp.innerHTML = featureBannerHtml();
  const fresh = tmp.firstElementChild;
  if (!fresh) return;
  feat.replaceWith(fresh);
  const newRail = fresh.querySelector('.feat-rail');
  if (newRail) newRail.scrollLeft = left;
  initFeatureBanner(inner);
}

let featTimer = null;
function initFeatureBanner(root) {
  clearInterval(featTimer); featTimer = null;
  const rail = root.querySelector('.feat-rail');
  if (!rail) return;
  const dots = [...root.querySelectorAll('.feat-dots i')];
  const n = rail.children.length;
  const current = () => Math.round(rail.scrollLeft / (rail.children[0]?.offsetWidth + 10 || 1));
  let raf = 0;
  rail.addEventListener('scroll', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { const c = current(); dots.forEach((d, i) => d.classList.toggle('on', i === c)); });
  }, { passive: true });
  let pausedUntil = 0;
  const pause = () => { pausedUntil = Date.now() + 10000; };
  rail.addEventListener('pointerdown', pause, { passive: true });
  rail.addEventListener('touchstart', pause, { passive: true });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && n > 1) {
    featTimer = setInterval(() => {
      if (!rail.isConnected) { clearInterval(featTimer); return; }
      if (document.hidden || Date.now() < pausedUntil) return;
      const r = rail.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;           // scrolled out of view
      const next = (current() + 1) % n;
      rail.scrollTo({ left: rail.children[next].offsetLeft - rail.children[0].offsetLeft, behavior: 'smooth' });
    }, 6000);
  }
  rail.querySelectorAll('[data-feat]').forEach(b => b.addEventListener('click', () => {
    const a = b.dataset.feat;
    if (a.startsWith('venue:')) return openVenue(a.slice(6));
    if (a === 'map') return document.querySelector('#bottomNav [data-nav="map"]')?.click();
    if (a === 'you') return openFlameSheet();
    if (a === 'progress') return state.me ? openProgressSheet(state.me) : openFlameSheet();
    if (a === 'wheel') return openWheel({ filter: 'all' });
    if (a === 'year') return openYearRecap(state.me);
    if (a === 'top') {
      const t = document.querySelector('#sheetInner .top-list');
      const sh = document.getElementById('sheet');
      if (t && sh) sh.scrollTo({ top: sh.scrollTop + t.getBoundingClientRect().top - 180, behavior: 'smooth' });
    }
  }));
}

/* ---------- Provinces ----------
   The start of "places worth visiting in every province". All 18, by
   region; Vientiane Capital is what the app covers today, the rest say
   soon. Nothing is listed for a province until its places are real and
   sourced (CLAUDE.md data rules), so this page has no made-up content.
   TODO(lao): Kar to check every Lao name. */
const PROVINCES = [
  { region: 'north', en: 'Phongsaly',          lo: 'ຜົ້ງສາລີ' },
  { region: 'north', en: 'Luang Namtha',       lo: 'ຫຼວງນ້ຳທາ' },
  { region: 'north', en: 'Oudomxay',           lo: 'ອຸດົມໄຊ' },
  { region: 'north', en: 'Bokeo',              lo: 'ບໍ່ແກ້ວ' },
  { region: 'north', en: 'Luang Prabang',      lo: 'ຫຼວງພະບາງ' },
  { region: 'north', en: 'Houaphanh',          lo: 'ຫົວພັນ' },
  { region: 'north', en: 'Xayaboury',          lo: 'ໄຊຍະບູລີ' },
  { region: 'north', en: 'Xieng Khouang',      lo: 'ຊຽງຂວາງ' },
  { region: 'central', en: 'Vientiane Capital', lo: 'ນະຄອນຫຼວງວຽງຈັນ', live: true },
  { region: 'central', en: 'Vientiane Province', lo: 'ແຂວງວຽງຈັນ' },
  { region: 'central', en: 'Xaisomboun',       lo: 'ໄຊສົມບູນ' },
  { region: 'central', en: 'Bolikhamxay',      lo: 'ບໍລິຄຳໄຊ' },
  { region: 'central', en: 'Khammouane',       lo: 'ຄຳມ່ວນ' },
  { region: 'central', en: 'Savannakhet',      lo: 'ສະຫວັນນະເຂດ' },
  { region: 'south', en: 'Salavan',            lo: 'ສາລະວັນ' },
  { region: 'south', en: 'Sekong',             lo: 'ເຊກອງ' },
  { region: 'south', en: 'Champasak',          lo: 'ຈຳປາສັກ' },
  { region: 'south', en: 'Attapeu',            lo: 'ອັດຕະປື' },
];
const REGIONS = [
  { id: 'central', en: 'Central', lo: 'ພາກກາງ' },
  { id: 'north', en: 'North', lo: 'ພາກເໜືອ' },
  { id: 'south', en: 'South', lo: 'ພາກໃຕ້' },
];

function openProvinces() {
  setSheetView({ type: 'provinces', venueId: null });
  const live = state.venues.filter(v => !noPin(v)).length;
  const card = p => p.live
    ? `<button type="button" class="prov-card live" data-prov-live>
        <span class="prov-lo${LANG === 'lo' ? ' lao' : ''}">${esc(pickLang(p.en, p.lo))}</span>
        <span class="prov-status">${plural(live, 'place', 'places')}</span></button>`
    : `<div class="prov-card" aria-disabled="true">
        <span class="prov-lo${LANG === 'lo' ? ' lao' : ''}">${esc(pickLang(p.en, p.lo))}</span>
        <span class="prov-status">${tr('soon')}</span></div>`;
  setSheet(`
    <div class="pg-head">
      <button type="button" class="vd-round pg-back" data-back aria-label="${tr('Back')}">${icoBack(17)}</button>
      <div><div class="pg-title${LANG === 'lo' ? ' lao' : ''}">${tr('Provinces')}</div></div>
    </div>
    <p class="prov-intro">${tr('Places worth going to in every province, picked by us. Vientiane Capital is here now, more provinces are on the way.')}</p>
    ${REGIONS.map(r => `
      <div class="prov-region">${esc(pickLang(r.en, r.lo))}</div>
      <div class="prov-grid">${PROVINCES.filter(p => p.region === r.id).map(card).join('')}</div>`).join('')}
    <div class="btn-row"><button class="btn btn-back" data-back style="flex:1;">${tr('Back')}</button></div>`);
  const sh = document.getElementById('sheet');
  if (sh) sh.scrollTop = 0;
  const home = () => { state.filter = 'all'; renderHomeSheet(); };
  document.querySelectorAll('#sheetInner [data-back], #sheetInner [data-prov-live]').forEach(b => b.addEventListener('click', home));
}

/* ---------- the woven ground (Dec 19 2026) ----------
   #sheet paints --weave with background-attachment: local, so the pattern
   moves with the content. The sticky bars (Home's search bar, the chip bar,
   #sheetTopCover) paint their own copy to stay opaque when pinned; without
   this, each copy starts at its own top-left corner and shows as a seam
   while the bar still scrolls with the page. This shifts each copy by the
   bar's place in the content so it lines up with the sheet's. Once a bar
   is pinned the content slides under it and its hairline marks the edge.
   offsetTop chains, not getBoundingClientRect: #sheetInner animates in with
   a transform, and offsets ignore transforms and scrolling. The bars'
   sentinels give their natural (unstuck) place. */
function contentOffset(el, root) {
  let x = 0, y = 0;
  while (el && el !== root) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
  return el === root ? { x, y } : null;
}
function alignWeave() {
  const sheet = document.getElementById('sheet');
  if (!sheet) return;
  const put = (bar, ref) => {
    if (!bar || !ref || !sheet.contains(bar)) return;
    const b = contentOffset(bar, sheet), r = contentOffset(ref, sheet);
    if (!b || !r) return;
    bar.style.backgroundPosition = `${-b.x}px ${-(r.y + ref.offsetHeight)}px`;
  };
  const search = document.querySelector('#sheetInner .home-search-bar');
  put(search, document.getElementById('homeSearchSentinel'));
  put(chipBarEl, document.getElementById('chipSentinel'));
  // the thin strip above the bars: while a bar is pinned the two sit stuck
  // together, so the strip carries on the bar's pattern (the tile origin
  // has to land at the same screen y in both); otherwise it matches the
  // content at the top of the page, worked out when the sheet is at 0
  const cover = document.getElementById('sheetTopCover');
  if (!cover) return;
  const pinned = [search, chipBarEl].find(b => b && sheet.contains(b) && b.classList.contains('pinned'));
  if (pinned) {
    const [bx, by] = (pinned.style.backgroundPosition || '0px 0px').split(' ').map(parseFloat);
    const br = pinned.getBoundingClientRect(), cr = cover.getBoundingClientRect();
    cover.style.backgroundPosition = `${bx + br.left - cr.left}px ${by + br.top - cr.top}px`;
  } else if (sheet.scrollTop === 0) {
    const c = contentOffset(cover, sheet);
    if (c) cover.style.backgroundPosition = cover.dataset.weaveRest = `${-c.x}px ${-c.y}px`;
  } else if (cover.dataset.weaveRest) cover.style.backgroundPosition = cover.dataset.weaveRest;
}
let weaveRO = null;
function watchWeave() {
  alignWeave();
  const sheet = document.getElementById('sheet');
  if (!sheet || weaveRO || !('ResizeObserver' in window)) return;
  // fonts, images and banners inside the content, plus #mapWarning and
  // #staleWarning, which sit above #sheetInner and can appear after the
  // first render, pushing every bar down
  weaveRO = new ResizeObserver(() => alignWeave());
  [...sheet.children].forEach(el => weaveRO.observe(el));
}

// a hairline under the search bar only while it's stuck to the top, the
// same signal the pinned chip bar gives (observeChipPin())
let searchPinObs = null;
function observeSearchPin() {
  searchPinObs?.disconnect();
  const s = document.getElementById('homeSearchSentinel');
  const bar = document.querySelector('#sheetInner .home-search-bar');
  if (!s || !bar || !('IntersectionObserver' in window)) return;
  searchPinObs = new IntersectionObserver(([e]) => { bar.classList.toggle('pinned', !e.isIntersecting && e.boundingClientRect.top < 0); alignWeave(); },
    { root: document.getElementById('sheet'), threshold: 0 });
  searchPinObs.observe(s);
}

/* ---------- "When people go" (venue page) ----------
   From /api/venue-stats: real check-ins over 90 days by weekday, in
   Vientiane time. The server only sends numbers once a venue has enough
   check-ins from enough different people; otherwise nothing is drawn (no
   "not enough data" box). */
const DAY_SHORT = LANG === 'lo' ? DAYS_LO.slice(1).concat(DAYS_LO[0]) : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function busyPeakHours(byHour) {
  // the busiest three-hour stretch, which reads better than one hour
  let best = 0, at = 0;
  for (let h = 0; h < 24; h++) {
    const sum = byHour[h] + byHour[(h + 1) % 24] + byHour[(h + 2) % 24];
    if (sum > best) { best = sum; at = h; }
  }
  return best ? `${fmtTime(at * 60)}–${fmtTime(((at + 3) % 24) * 60)}` : '';
}

function venueBusyHtml(stats) {
  if (!stats?.enough || !Array.isArray(stats.by_day)) return '';
  const max = Math.max(...stats.by_day, 1);
  const today = (new Date().getDay() + 6) % 7;
  const top = Math.max(...stats.by_day);
  const busiest = DAY_SHORT.filter((_, i) => stats.by_day[i] === top);
  const hours = busyPeakHours(stats.by_hour || []);
  return `<div class="busy-card">
    <div class="busy-h">${tr('When people go')} <span>· ${tr('last 3 months')}</span></div>
    <div class="busy-bars" role="img" aria-label="${tr('Busiest on {days}', { days: busiest.join(` ${tr('and')} `) })}">
      ${stats.by_day.map((n, i) => `<div class="busy-col${i === today ? ' today' : ''}">
        <span class="busy-track"><span class="busy-bar" style="height:${Math.max(6, Math.round(n / max * 100))}%"></span></span>
        <span class="busy-day">${DAY_SHORT[i]}</span>
      </div>`).join('')}
    </div>
    <div class="busy-sub">${tr('Busiest on {days}', { days: busiest.join(` ${tr('and')} `) })}${hours ? tr(', mostly {hours}', { hours }) : ''} · ${tr('check-ins by {n}', { n: plural(stats.people, 'person', 'people') })}</div>
  </div>`;
}

/* ---- TikTok clips on the venue page (data/clips.json, Dec 2026) ----
   Short videos about the place, posted on TikTok by the venue itself or by
   people who went. Shown with TikTok's own embed player and nothing else:
   no video is downloaded or re-uploaded here, and none of TikTok's code or
   cookies load until someone taps a clip. Only entries Kar has watched and
   marked approved: true appear; a creator or venue who says no gets their
   entry deleted (the "your video?" line routes them to Support).
   The tile is plain on purpose — no thumbnail, since a still from someone
   else's video would be exactly the hotlinked image the data rules forbid. */
let clipsData = null;
function venueClips(id) {
  return (clipsData?.clips?.[id] || []).filter(c => c && c.approved === true && /^\d{6,25}$/.test(c.id) && /^@[\w.]+$/.test(c.by || ''));
}
async function loadVenueClips(v) {
  if (!clipsData) {
    try { clipsData = await fetch('data/clips.json').then(r => r.ok ? r.json() : { clips: {} }); }
    catch (e) { clipsData = { clips: {} }; }
  }
  const box = document.getElementById('vdClips');
  if (!box || state.sheetView?.venueId !== v.id) return;
  const list = venueClips(v.id).slice(0, 3);
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = `
    <div class="rv-h">${tr('On TikTok')}</div>
    <div class="clip-row">
      ${list.map((c, i) => `
        <button type="button" class="clip-tile" data-clip="${i}" aria-label="${esc(tr('Play the video by {who}', { who: c.by }))}">
          <span class="clip-play" aria-hidden="true">${icoPlay(22)}</span>
          <span class="clip-by">${esc(c.by)}</span>
          <span class="clip-from">${c.from === 'venue' ? tr('From the venue') : tr('From a visitor')}</span>
        </button>`).join('')}
    </div>
    <div class="clip-foot">${tr('Videos belong to the people who posted them.')} <button type="button" class="clip-takedown" data-clip-takedown>${tr('Your video? Ask us to take it down')}</button></div>`;
  box.querySelectorAll('[data-clip]').forEach(b => b.addEventListener('click', () => openClip(list[+b.dataset.clip], v)));
  box.querySelector('[data-clip-takedown]')?.addEventListener('click', e =>
    withChunk('support', () => openSupportCompose({ topic: 'photo', venue: v }), e.currentTarget));
}
function icoPlay(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>`;
}
// TikTok's player in a dark overlay. The iframe is created here, on the
// tap, so the player (and its cookies) never load for anyone who doesn't.
function openClip(c, v) {
  closeClip();
  const ov = document.createElement('div');
  ov.className = 'clip-ov';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', tr('Video by {who}', { who: c.by }));
  const page = `https://www.tiktok.com/${c.by}/video/${c.id}`;
  ov.innerHTML = `
    <div class="clip-box">
      <div class="clip-top">
        <span class="clip-cap">${esc(tr('Video by {who} on TikTok', { who: c.by }))}</span>
        <button type="button" class="clip-close" aria-label="${tr('Close')}">✕</button>
      </div>
      <div class="clip-frame"><iframe src="https://www.tiktok.com/player/v1/${c.id}?autoplay=1&rel=0&music_info=1&description=1"
        title="${esc(tr('Video by {who}', { who: c.by }))}" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen
        referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
      <a class="clip-open" href="${esc(page)}" target="_blank" rel="noopener">${tr('Open in TikTok')}</a>
    </div>`;
  ov.addEventListener('click', e => { if (e.target === ov) closeClip(); });
  ov.querySelector('.clip-close').addEventListener('click', closeClip);
  document.addEventListener('keydown', clipKeydown);
  document.body.appendChild(ov);
  requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('show')));
}
function clipKeydown(e) { if (e.key === 'Escape') closeClip(); }
function closeClip() {
  document.removeEventListener('keydown', clipKeydown);
  document.querySelectorAll('.clip-ov').forEach(el => el.remove());
}

async function loadVenueBusy(v) {
  const box = document.getElementById('vdBusy');
  if (!box) return;
  try {
    const r = await apiFetch(`/api/venue-stats?id=${encodeURIComponent(v.id)}`);
    if (!r.ok) return;
    const stats = await r.json();
    // still on the same venue?
    if (state.sheetView?.type !== 'venue' || state.sheetView.venueId !== v.id) return;
    box.innerHTML = venueBusyHtml(stats) + regularsListHtml(stats.regulars, v);
  } catch (e) { /* no chart is the right answer when there's no data */ }
}

/* ---------- Reviews (migrations/021_reviews.sql) ----------
   Stars and an optional comment, one per person per place, at the bottom of
   every placed venue's page. Anyone signed in can post; owners can't review
   their own place (the server says so in why_not). "checked in here" next to
   a name is from real check-ins, so a reader can tell a visit from hearsay.
   The first REVIEWS_SHOWN show; the rest sit behind "Show all". */
const REVIEWS_SHOWN = 5;
const starsText = n => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
const reviewDate = iso => {
  try { return fmtDateL(new Date(iso), { year: true }); }
  catch (e) { return ''; }
};

async function loadVenueReviews(v, opts = {}) {
  const box = document.getElementById('vdReviews');
  if (!box) return;
  try {
    const r = await apiFetch(`/api/reviews?venue=${encodeURIComponent(v.id)}`);
    const data = await r.json();
    if (!data.ok) return;
    if (state.sheetView?.type !== 'venue' || state.sheetView.venueId !== v.id) return;
    state.reviewData = { venueId: v.id, ...data };
    renderVenueReviews(v, { showAll: !!opts.showAll, editing: !!opts.editing });
  } catch (e) { /* no reviews section beats a broken one */ }
}

function reviewAvatarHtml(rv) {
  if (rv.avatar_url) return `<img class="rv-av" src="${esc(cloudinaryAvatarUrl(rv.avatar_url, 64))}" alt="" loading="lazy" decoding="async">`;
  const ch = (rv.handle || '?').trim().charAt(0).toUpperCase();
  return `<span class="rv-av rv-av-initial" aria-hidden="true">${esc(ch)}</span>`;
}

function reviewItemHtml(rv, d) {
  const edited = rv.updated_at && rv.created_at && rv.updated_at.slice(0, 16) !== rv.created_at.slice(0, 16);
  const actions = [];
  if (rv.own) {
    actions.push(`<button type="button" class="rv-link" data-rv-edit>${tr('Edit')}</button>`);
    actions.push(`<button type="button" class="rv-link" data-rv-delete>${tr('Delete')}</button>`);
  } else if (d.handle) {
    actions.push(rv.reported
      ? `<span class="rv-done">${tr('Reported')}</span>`
      : `<button type="button" class="rv-link" data-rv-report="${rv.id}">${tr('Report')}</button>`);
  }
  if (d.is_admin) {
    actions.push(`<button type="button" class="rv-link" data-rv-mod="${rv.id}" data-hide="${rv.hidden ? 0 : 1}">${rv.hidden ? tr('Unhide') : tr('Hide')}</button>`);
  }
  return `
    <div class="rv-item${rv.own ? ' rv-own' : ''}${rv.hidden ? ' rv-hidden' : ''}">
      <div class="rv-top">
        ${reviewAvatarHtml(rv)}
        <div class="rv-who">
          <div class="rv-name">${esc(rv.handle)}${rv.own ? ` <span class="rv-you">${tr('you')}</span>` : ''}</div>
          <div class="rv-meta"><span class="rv-stars" aria-label="${tr('{n} out of 5', { n: rv.stars })}">${starsText(rv.stars)}</span> · ${esc(reviewDate(rv.updated_at))}${edited ? ` · ${tr('edited')}` : ''}${rv.visited ? ` · <span class="rv-visited">✓ ${tr('checked in here')}</span>` : ''}</div>
        </div>
      </div>
      ${rv.hidden ? `<div class="rv-hidden-note">${rv.own ? tr('Hidden after reports. Only you can see it.') : tr('Hidden')}</div>` : ''}
      ${rv.body ? `<p class="rv-body">${esc(rv.body)}</p>` : ''}
      ${actions.length ? `<div class="rv-actions">${actions.join('')}</div>` : ''}
    </div>`;
}

function reviewFormHtml(d, mine) {
  const stars = mine ? mine.stars : 0;
  return `
    <form class="rv-form" id="rvForm" novalidate>
      <div class="rv-form-h">${mine ? tr('Edit your review') : tr('Your review')}</div>
      <div class="rv-pick" role="radiogroup" aria-label="${tr('Your rating')}">
        ${[1, 2, 3, 4, 5].map(n => `<button type="button" class="rv-star${n <= stars ? ' on' : ''}" data-star="${n}" role="radio" aria-checked="${n === stars}" aria-label="${plural(n, 'star', 'stars')}">★</button>`).join('')}
      </div>
      <textarea class="rv-text" id="rvText" maxlength="500" rows="3" placeholder="${tr("What's it like? (optional)")}">${esc(mine?.body || '')}</textarea>
      <div class="rv-form-foot">
        <span class="rv-note">${tr('Shows publicly as {name}', { name: `<b>${esc(d.handle)}</b>` })} · <span id="rvCount">${(mine?.body || '').length}</span>/500</span>
        <span class="rv-form-btns">
          <button type="button" class="rv-cancel" id="rvCancel">${tr('Cancel')}</button>
          <button type="submit" class="rv-post" id="rvPost" ${stars ? '' : 'disabled'}>${mine ? tr('Save') : tr('Post')}</button>
        </span>
      </div>
    </form>`;
}

function renderVenueReviews(v, { showAll = false, editing = false } = {}) {
  const box = document.getElementById('vdReviews');
  const d = state.reviewData;
  if (!box || !d || d.venueId !== v.id) return;
  const mine = d.reviews.find(r => r.own) || null;
  const others = d.reviews.filter(r => !r.own);

  let summary;
  if (d.count) {
    const max = Math.max(...d.dist, 1);
    summary = `
      <div class="rv-sum">
        <div class="rv-avg">
          <div class="rv-avg-n">${d.avg.toFixed(1)}</div>
          <div class="rv-stars rv-avg-stars" aria-hidden="true">${starsText(Math.min(5, Math.floor(d.avg + 0.25)))}</div>
          <div class="rv-avg-c">${plural(d.count, 'review', 'reviews')}</div>
        </div>
        <div class="rv-bars">
          ${[5, 4, 3, 2, 1].map(n => `
            <div class="rv-bar"><span>${n}</span><i><b style="width:${Math.round(d.dist[n - 1] / max * 100)}%"></b></i><em>${d.dist[n - 1]}</em></div>`).join('')}
        </div>
      </div>`;
  } else {
    summary = `<p class="rv-empty">${tr("No reviews yet. Been here? Say what it's like.")}</p>`;
  }

  let cta = '';
  if (editing && d.can_review) cta = reviewFormHtml(d, mine);
  else if (!mine) {
    if (d.why_not === 'sign_in') cta = `<button type="button" class="rv-write" data-rv-signin>${tr('Sign in to write a review')}</button>`;
    else if (d.why_not === 'owner') cta = `<p class="rv-empty">${tr("You run this place, so you can't review it.")}</p>`;
    else if (d.can_review) cta = `<button type="button" class="rv-write" data-rv-write>★ ${tr('Write a review')}</button>`;
  }

  const list = (mine && !editing ? [mine] : []).concat(others);
  const shown = showAll ? list : list.slice(0, REVIEWS_SHOWN);
  box.innerHTML = `
    <div class="rv-h">${tr('Reviews')}</div>
    ${summary}
    ${cta}
    <div class="rv-list">${shown.map(rv => reviewItemHtml(rv, d)).join('')}</div>
    ${list.length > shown.length ? `<button type="button" class="rv-more" data-rv-all>${tr('Show all {n} reviews', { n: list.length })}</button>` : ''}`;
  bindVenueReviews(v, { showAll, editing });
}

function applyReviewAggregate(v, agg) {
  if (!agg) return;
  const venue = venueById(v.id);
  if (!venue) return;
  if (agg.review_count > 0 && agg.rating != null) { venue.rating = agg.rating; venue.review_count = agg.review_count; }
  else { delete venue.rating; venue.review_count = 0; }
  // the rating line under the name, without re-rendering (and re-scrolling)
  // the whole page
  const line = document.querySelector('#sheetInner .vd-rating');
  const html = ratingLineHtml(venue, 'vd-rating');
  if (line) { if (html) line.outerHTML = html; else line.remove(); }
  else if (html) document.querySelector('#sheetInner .vd-actions')?.insertAdjacentHTML('beforebegin', html);
  bindRatingJump();
}

function bindRatingJump() {
  const line = document.querySelector('#sheetInner .vd-rating');
  if (!line || line.dataset.bound) return;
  line.dataset.bound = '1';
  line.setAttribute('role', 'button');
  line.tabIndex = 0;
  line.title = tr('See reviews');
  const go = () => document.getElementById('vdReviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  line.addEventListener('click', go);
  line.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
}

function bindVenueReviews(v, { showAll, editing }) {
  const box = document.getElementById('vdReviews');
  if (!box) return;
  const rerender = o => renderVenueReviews(v, { showAll, editing, ...o });
  box.querySelector('[data-rv-signin]')?.addEventListener('click', () => openFlameSheet());
  box.querySelector('[data-rv-write]')?.addEventListener('click', () => rerender({ editing: true }));
  box.querySelector('[data-rv-edit]')?.addEventListener('click', () => rerender({ editing: true }));
  box.querySelector('[data-rv-all]')?.addEventListener('click', () => rerender({ showAll: true }));

  const del = box.querySelector('[data-rv-delete]');
  del?.addEventListener('click', async () => {
    // two taps instead of a confirm() dialog
    if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = tr('Tap again to delete'); return; }
    del.disabled = true;
    try {
      const r = await apiFetch(`/api/reviews?venue=${encodeURIComponent(v.id)}`, { method: 'DELETE' });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error);
      applyReviewAggregate(v, data);
      showToast(tr('Review deleted'));
      loadVenueReviews(v, { showAll });
    } catch (e) { del.disabled = false; showToast(tr("Couldn't delete it — try again")); }
  });

  box.querySelectorAll('[data-rv-report]').forEach(b => b.addEventListener('click', async () => {
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = tr('Report as inappropriate?'); return; }
    b.disabled = true;
    try {
      const r = await apiFetch('/api/reviews/report', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: Number(b.dataset.rvReport) }),
      });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error);
      b.outerHTML = `<span class="rv-done">${tr('Reported — thanks')}</span>`;
    } catch (e) { b.disabled = false; showToast(tr("Couldn't send the report — try again")); }
  }));

  box.querySelectorAll('[data-rv-mod]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const r = await apiFetch('/api/reviews/moderate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: Number(b.dataset.rvMod), hidden: b.dataset.hide === '1' }),
      });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error);
      applyReviewAggregate(v, data);
      loadVenueReviews(v, { showAll });
    } catch (e) { b.disabled = false; showToast(tr("Couldn't update it")); }
  }));

  const form = box.querySelector('#rvForm');
  if (!form) return;
  let stars = form.querySelectorAll('.rv-star.on').length;
  const post = form.querySelector('#rvPost');
  const text = form.querySelector('#rvText');
  form.querySelectorAll('.rv-star').forEach(s => s.addEventListener('click', () => {
    stars = Number(s.dataset.star);
    form.querySelectorAll('.rv-star').forEach(x => {
      const n = Number(x.dataset.star);
      x.classList.toggle('on', n <= stars);
      x.setAttribute('aria-checked', String(n === stars));
    });
    post.disabled = false;
  }));
  text.addEventListener('input', () => { form.querySelector('#rvCount').textContent = text.value.length; });
  form.querySelector('#rvCancel').addEventListener('click', () => rerender({ editing: false }));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!stars) return;
    post.disabled = true; post.textContent = tr('Posting…');
    try {
      const r = await apiFetch('/api/reviews', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ venue_id: v.id, stars, body: text.value }),
      });
      const data = await r.json();
      if (r.status === 401 || data.need_auth) { openFlameSheet(); return; }
      if (!data.ok) throw new Error(data.error || 'failed');
      applyReviewAggregate(v, data);
      showToast(tr('Review posted — thank you'));
      loadVenueReviews(v, { showAll });
    } catch (err) {
      post.disabled = false; post.textContent = tr('Post');
      showToast(err.message && err.message !== 'failed' ? tr(err.message) : tr("Couldn't post it — try again"));
    }
  });
  text.focus({ preventScroll: true });
}

/* ---------- Saved places ----------
   The heart on a venue page. Kept on this device (localStorage) so it works
   before anyone signs in — no account, no server, no migration. Newest
   first, capped at 50. Syncing to an account is a later step (it would
   need a saved_venues table); until then a saved list belongs to the phone
   it was made on, and the copy says nothing that promises otherwise. */
const SAVED_KEY = 'psd-saved';
function savedIds() {
  try {
    const a = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    return Array.isArray(a) ? a.filter(x => typeof x === 'string') : [];
  } catch (e) { return []; }
}
function isSaved(id) { return savedIds().includes(id); }
function toggleSaved(id) {
  const now = savedIds();
  const on = !now.includes(id);
  const next = on ? [id, ...now] : now.filter(x => x !== id);
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(next.slice(0, 50))); } catch (e) {}
  return on;
}
// saved venues that still exist and are listable, in saved order
function savedVenues() {
  return savedIds().map(venueById).filter(v => v && !noPin(v));
}
function icoHeart(size, filled) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"
    fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
    <path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg>`;
}
/* "info updated 3 Oct" under the hours. The selling point is accurate
   hours, and nothing on the page said how fresh they were. This is the
   venue row's own updated_at (any edit by Kar or the owner), so it says
   exactly that — when the listing was last changed — and never "checked"
   or "confirmed", which it can't know. Absent when the field is missing
   (an older data/venues.json mirror). */
function updatedLineHtml(v) {
  if (!v.updated || !/^\d{4}-\d{2}-\d{2}/.test(v.updated)) return '';
  const d = new Date(v.updated.slice(0, 10) + 'T00:00');
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const label = fmtDateL(d, { year: !sameYear });
  return `<div class="vd-updated">${tr('info updated {date}', { date: esc(label) })}</div>`;
}
function saveBtnHtml(v) {
  const on = isSaved(v.id);
  return `<button class="vd-round vd-save${on ? ' on' : ''}" data-save="${esc(v.id)}"
    aria-pressed="${on}" aria-label="${on ? tr('Remove from saved') : tr('Save this place')}">${icoHeart(18, on)}</button>`;
}

// On fire's carousel card, to the mockup's shape: photo on top, then name and
// one "Type · distance" line (the area when there is no fix). The line where
// the mockup prints stars is ratingLineHtml(), which prints nothing until
// Paisaidee has reviews of its own. No heart: there is no Saved feature.
function railCardHtml(v) {
  const photo = v.photos?.length ? v.photos[0] : null;
  const media = photo
    ? `<img class="big-thumb" src="${esc(cloudinaryUrl(photo, 600))}" alt="" loading="lazy" decoding="async">`
    : `<img class="big-thumb" src="${venueTileUri(v.short_name || v.name, v.type, true)}" alt="" loading="lazy" decoding="async">`;
  const d = distanceTo(v);
  const line = [VENUE_TYPE_META[v.type]?.one, d != null ? fmtDist(d) : venueTextL(v, 'area')].filter(Boolean).map(esc).join(' · ');
  return `<div class="card rail-card${openStatus(v).open ? '' : ' closed'}" data-open-venue="${v.id}">
    ${photoWrap(media, v, true)}
    <div class="rail-card-body">
      <div class="rail-card-name">${esc(shownName(v))}</div>
      ${line ? `<div class="rail-card-sub">${line}</div>` : ''}
      ${ratingLineHtml(v)}
    </div>
  </div>`;
}

// one event row for "What's happening" (and search results): thumbnail,
// title, "Tonight · 8 pm" or the date, the venue, and a chevron only when
// there is a venue to open. Photo: the event's own, else its venue's lead,
// else the neutral placeholder. "unconfirmed" stays for an unverified event.
function eventRowHtml(ev) {
  const v = venueById(ev.venue_id);
  const photo = ev.photo || (v?.photos?.length ? v.photos[0] : null);
  const thumb = photo
    ? `<img class="thumb" src="${esc(cloudinaryUrl(photo, 300))}" alt="" loading="lazy" decoding="async">`
    : `<img class="thumb" src="${venueTileUri(ev.title, 'venue', false)}" alt="" loading="lazy" decoding="async">`;
  const date = eventDate(ev);
  const when = (date === todayISO() ? tr('Tonight') : fmtDate(date)) + (ev.start_time ? ` · ${fmtTime(toMins(ev.start_time))}` : '');
  const where = v ? esc(shownName(v)) : (ev.short ? esc(pickLang(ev.short, ev.short_lo)) : '');
  // Dec 30 2026: the row opens the event (openEventSheet()), not its venue —
  // rows with no pinned venue (Patuxay, Kolao...) used to do nothing at all
  return `<div class="card row-card event-row" data-open-event="${esc(ev.id)}" role="button" tabindex="0">
    <div class="photo-wrap">${thumb}</div>
    <div class="card-body">
      <span class="t-name">${esc(pickLang(ev.title, ev.title_lo))}</span>
      <div class="t-sub">${esc(when)}${ev.verified ? '' : ` · ${tr('unconfirmed')}`}</div>
      ${where ? `<div class="t-sub">${where}</div>` : ''}
    </div>
    <span class="event-row-chev" aria-hidden="true">›</span>
  </div>`;
}

/* ---------- Event page (Dec 30 2026) ----------
   Tapping an event anywhere opens this: the poster (or the venue's photo),
   the title, when, price, the organiser's line, where, and the source.
   Only fields data/events.json actually has; nothing is filled in. An event
   with no pinned venue (Patuxay, Kolao Square...) gets no Directions — it
   has no coordinates of ours, and a guessed pin is worse than none. */
const EV_DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const EV_DAYS_LO = ['ວັນອາທິດ', 'ວັນຈັນ', 'ວັນອັງຄານ', 'ວັນພຸດ', 'ວັນພະຫັດ', 'ວັນສຸກ', 'ວັນເສົາ'];
let evSheet = null;      // { ov, pushed }
let evSheetAfterPop = null; // true = swallow our own history.back(); a function = run it then
function openEventSheet(id) {
  const ev = state.events.find(e => e.id === id);
  if (!ev) return;
  closeEventSheet(false);
  const v = venueById(ev.venue_id);
  const photo = ev.photo || (v?.photos?.length ? v.photos[0] : null);
  const date = eventDate(ev);
  const days = repeatDays(ev);
  const whenDay = days.length
    ? (days.length === 7 ? tr('Every day') : tr('Every {d}', { d: days.map(d => (LANG === 'lo' ? EV_DAYS_LO : EV_DAYS_EN)[d]).join(', ') })) +
      (date ? ` · ${tr('next')} ${date === todayISO() ? tr('Tonight') : fmtDate(date)}` : '')
    : (date === todayISO() ? tr('Tonight') : date ? fmtDate(date) : '');
  const when = whenDay + (ev.start_time ? ` · ${fmtTime(toMins(ev.start_time))}` : '');
  const placed = v && !noPin(v) && v.lat != null && v.lng != null;
  const where = v ? `${esc(shownName(v))}${venueTextL(v, 'area') ? ` · ${esc(venueTextL(v, 'area'))}` : ''}` : '';
  let host = '';
  try { host = ev.source_url ? new URL(ev.source_url).hostname.replace(/^www\./, '') : ''; } catch (e) {}
  const row = (ico, html) => html ? `<div class="ev-row"><span class="ev-ico" aria-hidden="true">${ico}</span><span>${html}</span></div>` : '';
  const ov = document.createElement('div');
  ov.className = 'ev-ov';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', pickLang(ev.title, ev.title_lo));
  ov.innerHTML = `
    <div class="ev-box">
      <button type="button" class="ev-close" aria-label="${tr('Close')}">✕</button>
      ${photo ? `<button type="button" class="ev-media${ev.photo ? ' ev-poster' : ''}" aria-label="${tr('Photos')}">
        ${ev.photo ? `<img class="ev-blur" src="${esc(cloudinaryUrl(photo, 480))}" alt="" aria-hidden="true">` : ''}
        <img class="ev-img" src="${esc(cloudinaryUrl(photo, 900))}" alt="" decoding="async"></button>` : ''}
      <div class="ev-body">
        <h2 class="ev-title${LANG === 'lo' && ev.title_lo ? ' lao' : ''}">${esc(pickLang(ev.title, ev.title_lo))}</h2>
        ${ev.verified ? '' : `<div class="ev-unconf">${tr('Not confirmed yet — check with the organiser before you go')}</div>`}
        ${row(icoClock(16), esc(when))}
        ${row(icoTicket(16), esc(fmtPrice(ev.price)))}
        ${row(icoPin(16), where)}
        ${ev.short ? `<p class="ev-short">${esc(pickLang(ev.short, ev.short_lo))}</p>` : ''}
        <div class="vd-actions">
          ${v ? `<button type="button" class="vd-btn vd-btn-primary" data-ev-venue>${tr('See the place')}</button>` : ''}
          ${placed ? `<a class="vd-btn vd-btn-secondary" href="${esc(v.links?.maps || `https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}`)}" target="_blank" rel="noopener">${tr('Directions')}</a>` : ''}
          ${ev.source_url ? `<a class="vd-btn vd-btn-secondary" href="${esc(ev.source_url)}" target="_blank" rel="noopener">${tr('Organiser’s page')}</a>` : ''}
        </div>
        ${host ? `<div class="ev-src">${tr('Details from {site}', { site: esc(host) })}</div>` : ''}
      </div>
    </div>`;
  ov.addEventListener('click', e => { if (e.target === ov) closeEventSheet(true); });
  ov.querySelector('.ev-close').addEventListener('click', () => closeEventSheet(true));
  ov.querySelector('.ev-media')?.addEventListener('click', () => openLightbox([photo], 0, pickLang(ev.title, ev.title_lo)));
  ov.querySelector('[data-ev-venue]')?.addEventListener('click', () => {
    // leave our history entry first, then open the venue once the browser
    // has popped it — opening straight away let the pop land on the venue's
    if (evSheet?.pushed && history.state?.psdEvent) { closeEventSheet(false, () => openVenue(v.id)); }
    else { closeEventSheet(false); openVenue(v.id); }
  });
  document.addEventListener('keydown', evSheetKeydown);
  document.body.appendChild(ov);
  evSheet = { ov, pushed: false };
  if (isMobile()) {
    try { history.pushState({ ...(history.state || {}), psdEvent: 1 }, ''); evSheet.pushed = true; } catch (e) {}
  }
  requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('show')));
}
function evSheetKeydown(e) { if (e.key === 'Escape' && !lightbox) closeEventSheet(true); }
// byUser: the ✕, the backdrop or Escape — also step back over the history
// entry we pushed. then: run after that pop (opening the venue).
function closeEventSheet(byUser, then) {
  if (!evSheet) return;
  const { ov, pushed } = evSheet;
  evSheet = null;
  document.removeEventListener('keydown', evSheetKeydown);
  ov.classList.remove('show');
  setTimeout(() => ov.remove(), 200);
  if ((byUser === true || then) && pushed && history.state?.psdEvent) {
    evSheetAfterPop = then || true;
    history.back();
  } else if (then) then();
}
function eventSheetOnPopstate() {
  if (evSheetAfterPop) {
    const f = evSheetAfterPop; evSheetAfterPop = null;
    if (typeof f === 'function') f();
    return true;
  }
  if (evSheet) { closeEventSheet(false); return true; }
  return false;
}
/* Fresh code after a long break (Dec 30 2026). Kar's phone showed the Bars
   tab as it was before Dec 19 — a Safari tab left open keeps the page it
   loaded, for days. When the app comes back after 15+ minutes away, ask the
   server for js/app.js's ETag; if it changed since this page loaded, a new
   version is live, so reload — but only on Home or the map with nothing
   open or being typed, so nobody loses a half-written review. No ETag (the
   Android build serves its own files) means this never fires. */
let bootEtag = null, hiddenAt = 0;
const appEtag = () => fetch('js/app.js', { method: 'HEAD', cache: 'no-store' })
  .then(r => r.ok ? r.headers.get('etag') : null).catch(() => null);
appEtag().then(t => { bootEtag = t; });
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!bootEtag || !hiddenAt || Date.now() - hiddenAt < 15 * 60e3) return;
  const now = await appEtag();
  const busy = evSheet || lightbox || document.querySelector('.clip-ov, dialog[open]') ||
    (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) ||
    state.sheetView?.type === 'venue';
  if (now && now !== bootEtag && !busy) location.reload();
});

// one listener for every [data-open-event], wherever it is drawn (Home,
// the Events tab, search results, a venue's own page)
document.addEventListener('click', e => {
  const el = e.target.closest('[data-open-event]');
  if (el) openEventSheet(el.dataset.openEvent);
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-open-event]')) {
    e.preventDefault(); openEventSheet(e.target.dataset.openEvent);
  }
});

// search on the Discover header. Client-side over what the app already
// holds: venue names (English and Lao), short name, area, tagline and type;
// event titles (English and Lao), their line and venue. Every word typed
// must match, accents ignored. Results replace #homeBody until the box is
// cleared; the query survives a re-render of Home (a live data refresh, a
// location fix), though focus does not.
const searchNorm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// other words people type for a type, in both languages, so "ກາເຟ" finds
// every café and not only the ones whose name happens to contain it
const SEARCH_TYPE_WORDS = {
  cafe: 'cafe café coffee ກາເຟ ຄາເຟ ຄາເຟ່ ຮ້ານກາເຟ',
  bar: 'bar bars pub ບາ ບາຣ໌ ບາ໌ ຜັບ',
  restaurant: 'restaurant food ຮ້ານອາຫານ ອາຫານ',
};
function wireHomeSearch() {
  const input = document.getElementById('homeSearch');
  if (!input) return;
  input.value = state.homeQuery || '';
  const clear = document.querySelector('.home-search-clear');
  const run = () => {
    state.homeQuery = input.value; renderHomeSearchResults();
    if (clear) clear.hidden = !input.value;
  };
  input.addEventListener('input', run);
  // our own clear button: the browser's built-in one was a blue × on Android
  clear?.addEventListener('click', (e) => { e.preventDefault(); input.value = ''; run(); input.focus(); });
  if (clear) clear.hidden = !input.value;
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { input.value = ''; run(); }
    if (e.key === 'Enter') input.blur();
  });
  if (state.homeQuery) renderHomeSearchResults();
}
function renderHomeSearchResults() {
  const body = document.getElementById('homeBody');
  const box = document.getElementById('homeResults');
  if (!body || !box) return;
  const q = searchNorm(state.homeQuery).trim();
  if (!q) { box.hidden = true; box.innerHTML = ''; body.hidden = false; return; }
  const terms = q.split(/\s+/);
  const hit = parts => { const h = searchNorm(parts.join(' ')); return terms.every(t => h.includes(t)); };
  const venues = sortForDisplay(state.venues.filter(v => hit([
    v.name, v.short_name, v.name_lo, v.area, venueTextL(v, 'area'), v.short, venueTextL(v, 'short'), VENUE_TYPE_META[v.type]?.label, VENUE_TYPE_META[v.type]?.label_lo,
    SEARCH_TYPE_WORDS[v.type],
  ])));
  const events = state.events.filter(ev => hit([ev.title, ev.title_lo, ev.short, ev.short_lo, venueById(ev.venue_id)?.name]));
  const count = [venues.length && plural(venues.length, 'place', 'places'), events.length && plural(events.length, 'event', 'events')].filter(Boolean).join(' · ');
  box.innerHTML = (venues.length || events.length)
    ? `<div class="home-results-count">${count}</div>${venues.map(v => isMobile() ? rowCard(v) : plainListCardHtml(v)).join('')}${events.map(eventRowHtml).join('')}`
    // Phai looking over, not the 404 illustration: a search that found
    // nothing is not an error, and this is the one empty state the user
    // caused themselves by typing. No data-empty-svg here, so
    // injectEmptyIcons() below simply finds nothing to fill in.
    : `<div class="sec-empty">${mascotHtml('looking-over', 'sec-empty-phai')}${tr('Nothing matches “{q}”.', { q: esc(state.homeQuery.trim()) })}</div>`;
  box.querySelectorAll('[data-open-venue]').forEach(el => el.addEventListener('click', () => openVenue(el.dataset.openVenue)));
  body.hidden = true;
  box.hidden = false;
  injectEmptyIcons();
}

/* ---------- type lists: distance filter ---------- */
// Any · 500m · 1km · 3km · 5km above the list on Bars / Cafes / Restaurants.
// Only drawn when there is a location fix — a distance filter with no
// position to measure from would be a row of dead buttons. It FILTERS the
// list and never re-sorts it: sortForDisplay() already orders by open-then-
// distance, and a filter that also reordered would move cards under a
// finger. While a distance is chosen, a venue with no confirmed location
// (pending) is hidden, since it cannot be shown to be within anything. The
// choice persists across the type tabs; it is ignored — not cleared — while
// there is no fix, and comes back when one arrives. The map's markers are
// not filtered: this is the list's filter, the map already shows distance.
const DISTANCE_FILTERS = [null, 500, 1000, 3000, 5000];
const distanceLabel = m => (m == null ? tr('Any') : m < 1000 ? tr('{n} m', { n: m }) : tr('{n} km', { n: m / 1000 }));
const distanceFilterActive = () => state.distanceFilterM != null && !!state.userPos;
function withinDistance(v) {
  if (!distanceFilterActive()) return true;
  const d = distanceTo(v);
  return d != null && d <= state.distanceFilterM;
}
/* "Open now": one toggle that narrows a list to places open this minute,
   for the person who just wants to go somewhere now. The count is how many
   in this list are open, from the same openStatus() the badges use. Venues
   with unconfirmed hours are not "open" here — the toggle only shows what
   the app can actually vouch for. */
function passesFilters(v) {
  return withinDistance(v) && (!state.openOnly || openStatus(v).open);
}
function openToggleHtml(list) {
  const n = list.filter(v => openStatus(v).open).length;
  const on = state.openOnly;
  return `<button type="button" class="open-toggle${on ? ' on' : ''}" data-open-only aria-pressed="${on}">
    <span class="open-toggle-dot" aria-hidden="true"></span>${tr('Open now')}<span class="open-toggle-n">${n}</span></button>`;
}
function openOnlyEmptyHtml() {
  return `<div class="sec-empty">${mascotHtml('looking-over', 'sec-empty-phai')}${tr('Nothing in this list is open right now.')} ` +
    `<button type="button" class="sec-empty-action" data-open-only>${tr('Show everything')}</button></div>`;
}

function distanceRowHtml() {
  if (!state.userPos) return '';
  return `<div class="dist-row" role="group" aria-label="${tr('Distance')}">${DISTANCE_FILTERS.map(m => {
    const on = state.distanceFilterM === m;
    return `<button type="button" class="dist-btn${on ? ' on' : ''}" data-dist="${m ?? ''}" aria-pressed="${on}">${distanceLabel(m)}</button>`;
  }).join('')}</div>`;
}
// the empty state for a type list. When a distance is what emptied it, say
// so and offer the one tap that undoes it, rather than the generic line —
// "Nothing here right now" would read as "there are no bars".
function typeListEmptyHtml() {
  // Phai looking over for the distance case only — same reasoning as the
  // search state: the user set a radius and there is simply nothing inside
  // it, which is an answer, not a failure. The generic branch keeps
  // assets/404.svg (and its data-empty-svg placeholder for
  // injectEmptyIcons()) because that one really can mean something is wrong.
  if (distanceFilterActive()) {
    return `<div class="sec-empty">${mascotHtml('looking-over', 'sec-empty-phai')}` +
      `${tr('Nothing within {d} of you.', { d: distanceLabel(state.distanceFilterM) })} ` +
      `<button type="button" class="sec-empty-action" data-dist="">${tr('Show any distance')}</button></div>`;
  }
  return `<div class="sec-empty"><div class="sec-empty-ico" data-empty-svg></div>${tr('Nothing here right now — try another filter.')}</div>`;
}

/* The wheel's entry point, in the slot "Surprise me" used to occupy — same
   button, same class, same place on the page, same icon. Renamed because it
   now does something visible: "Surprise me" promised a surprise and gave you
   a venue page, which is the one outcome a surprise is not.

   '<type>ໃດກໍໄດ້' is Kar's own pattern from the bar and café buttons and is
   kept — "any bar at all" is still exactly what the wheel offers.
   TODO(lao): the restaurant one ('ຮ້ານອາຫານໃດກໍໄດ້') is that pattern
   applied, not something Kar wrote — check it reads naturally. */
function wheelButtonHtml(filter) {
  const label = LANG === 'lo' ? `${VENUE_TYPE_META[filter].label_lo}ໃດກໍໄດ້` : `Spin the wheel`;
  return `<button class="surprise-btn" data-wheel>
    ${icoSurprise(20)}<span class="surprise-label">${label}</span>
  </button>`;
}

/* Sleek item 24: On fire is a horizontal carousel on mobile again — ~262px
   cards with the next one peeking past the right edge (.fire-rail in
   style.css). Pass 2 of the mobile redesign had replaced that carousel with
   a vertical stack; that code is still the only other branch below, so
   flipping this one constant to false restores it exactly, with nothing to
   put back. Mobile only either way — desktop's On fire section is unchanged
   and never reads this. */
const ON_FIRE_CAROUSEL = true;

// see the All list at the bottom of renderHomeSheet()
const ALL_LIST_SKIPS_SHOWN = false;

function renderHomeSheet() {
  // the map's places-in-view row follows the same filter
  requestAnimationFrame(updateMapPeek);
  state.selectedId = null; if (state.map) updateSelection();
  setSheetView({ type: 'home', venueId: null });
  setMobileScreen('home');
  // does NOT clear the route — a route should only clear when the venue
  // sheet is explicitly closed (see the data-home handler below), a
  // different venue opens, or Directions is toggled off, never just because
  // the map was clicked or the sheet re-rendered for some other reason
  // every comparison here goes through eventDate(), never ev.date — for a
  // repeating event the two are different and only eventDate() is the night
  // being advertised. `today` is re-derived on every render (it always was),
  // so a tab held open across midnight re-sorts itself.
  const on = ev => eventDate(ev);
  const byTime = (a,b) => (on(a) === on(b))
    ? ((a.start_time || '99:99') < (b.start_time || '99:99') ? -1 : 1)
    : (on(a) < on(b) ? -1 : 1);
  const today = todayISO();
  const tonight = state.events.filter(ev => on(ev) === today).sort(byTime);
  const upcoming = state.events.filter(ev => on(ev) > today).sort(byTime);

  const f = state.filter || 'all';
  const matchType = v => f === 'all' || v.type === f;
    // 'event' filter shows no venue-driven sections; handled via showEvents/showVenueSections

  const late = state.venues.filter(v => opensLate(v) && matchType(v) && v.status !== 'opening-soon');
  // On fire / Busy spots are editorial (Kar's picks, state.picks.*) — a
  // pending venue (no confirmed location yet) is excluded even if it
  // somehow ended up in picks.json
  const notPending = v => !noPin(v);
  const pickVenues = (state.picks?.venue_ids || []).map(venueById).filter(Boolean).filter(matchType).filter(notPending);
  const busyVenues = (state.picks?.busy_venue_ids || []).map(venueById).filter(Boolean).filter(matchType).filter(notPending);
  const openingSoon = state.venues.filter(v => v.status === 'opening-soon' && matchType(v));

  const showEvents = (f === 'all' || f === 'event');
  const showVenueSections = (f !== 'event');

  /* Section headers are two lines on phone: the Lao label leads at 21px, the
     English sits beneath at 13px (see .sec-h in style.css). Every label
     passed in below has the shape "English · Lao", so the split happens here
     rather than at the eight call sites — one place that knows the shape.
     A label with no " · " (none today) keeps its single line rather than
     rendering an empty Lao line above it, and only gets the `lao` font class
     when the leading text is actually Lao.
     Took a `color` token name as its first argument until the accent pass:
     flame on On fire/Busy spots, violet on Tonight/Coming up/Opening soon,
     teal on Open late and on the Cafes list — four hues down one scroll, on
     a mark that is a bullet rather than a key (the section's name is right
     next to it). The dot is neutral in CSS now (see .sec-h .dot in
     style.css), so the parameter is gone rather than left in place ignored,
     which is how a colour argument quietly grows a caller again.
     An `icon` argument outranking the dot went the same way, and for the
     same reason. Its only caller was On fire, which passed miniFlame() — an
     18x22px render of a 72x88 drawing whose whole construction is a gold
     core path overlapping a coral outer path, so at that size the two
     collapse into one another and the detail turns to mush. The header says
     "On fire" in words; the flame was the only section mark in the app that
     differed from the rest, and a mark that differs is a mark that has to be
     read. Every header takes the same dot now. */
  const secH = (label, note) => {
    // 'English · ລາວ' labels show one side, by language (js/i18n.js)
    const [en, lo] = label.split(' · ');
    const lead = LANG === 'lo' ? (lo || (/[A-Za-z]/.test(en) ? tr(en) : en)) : en;
    const mark = `<span class="dot"></span>`;
    return `<div class="sec-h">`
      + `<span class="sec-h-lo${LANG === 'lo' ? ' lao' : ''}">${mark}${lead}</span>`
      + (note ? `<span class="sec-note">${note}</span>` : '')
      + `</div>`;
  };

  // Lao only. Sleek item 10 had paired this with an English restatement
  // ("· Where shall we go tonight?"), which made it the longest line on the
  // screen and said nothing the headline directly above it hadn't already
  // established — dropped so the header reads as two lines plus weather
  // rather than four stacked full-width paragraphs. The `lao` font class
  // stays on the span rather than moving back onto the .s-sub wrapper: that
  // wrapper now shares a flex row with the weather widget (.s-subrow in
  // style.css), whose English label must not inherit Noto Sans Lao.
  const sub = isNight() ? tr('Where should we hang out tonight?') : tr('Where should we hang out today?');

  /* The header above the chip row on a NON-All tab. A tab with a hero shows
     it in place of the greeting; a tab without one (restaurant, until a
     photo is chosen for it) keeps the greeting exactly as it was, so adding
     a type never lands it on a headerless screen.
     The weather row survives either way. It is not part of the greeting —
     rain is the one thing that changes whether an open-air bar is a good
     idea tonight (see outdoorNoteHtml()), and it is just as relevant on the
     Bars tab as on All. On All it already sits in its own .s-subrow
     .home-weather below the hero; this puts it in the same place here.
     The chip row is NOT moved by any of this: it still follows this block,
     which is what makes it the way back to All. */
  const tabHeaderHtml = (filter) => TYPE_HERO[filter]
    ? `${typeHeroHeaderHtml(filter)}
      <div class="s-subrow home-weather">${weatherWidgetHtml()}</div>`
    : `${greetEyebrowHtml()}
      <div class="s-title s-greet">${dayGreeting()}, ${tr('Vientiane')}</div>
      <div class="s-subrow"><div class="s-sub">${sub}</div>${weatherWidgetHtml()}</div>`;

  if (VENUE_TYPE_META[f]?.chip) {
    const label = `${VENUE_TYPE_META[f].label} · ${VENUE_TYPE_META[f].label_lo}`;
    let html = `
      ${tabHeaderHtml(f)}
      ${wheelButtonHtml(f)}
      <div id="chipSentinel"></div>
      <div id="chipSlot"></div>`;
    html += typeTopListHtml(f, secH);
    html += secH(label);

    // Cafés and Bars both open on a photo view (big collage cards) with a
    // switch to the plain list of every place of that type
    const photoTypes = { cafe: 'cafeTab', bar: 'barTab' };
    const tabKey = photoTypes[f];
    const photoTab = tabKey ? (state[tabKey] || 'recommended') : 'all';
    if (tabKey) {
      const allLabel = f === 'cafe' ? tr('All cafés') : tr('All bars');
      html += `
        <div class="seg" role="tablist">
          <button class="seg-btn ${photoTab === 'recommended' ? 'on' : ''}" data-photo-tab="recommended" data-tab-key="${tabKey}" role="tab" aria-selected="${photoTab === 'recommended'}">${tr('Photo view')}</button>
          <button class="seg-btn ${photoTab === 'all' ? 'on' : ''}" data-photo-tab="all" data-tab-key="${tabKey}" role="tab" aria-selected="${photoTab === 'all'}">${allLabel}</button>
        </div>`;
    }
    const typePool = state.venues.filter(v => v.type === f && withinDistance(v));
    html += `<div class="filter-row">${openToggleHtml(typePool)}</div>`;
    html += distanceRowHtml();

    if (tabKey && photoTab === 'recommended') {
      // places with enough photos for a collage card to be worth showing —
      // pending venues excluded, same as On fire/Busy spots above. The rest
      // are on the "All" switch.
      // Dec 26 2026: one photo is enough (collagePhotosHtml() draws it as a
      // single "solo" tile). Kong View lost its two poster graphics and,
      // at >= 2, vanished from the photo view; one good photo beats a
      // poster kept only to reach a count.
      const cafeGallery = sortForDisplay(state.venues
        .filter(v => v.type === f && !noPin(v) && (v.photos?.length || 0) >= 1 && passesFilters(v))
        .sort((a, b) => (b.photos.length - a.photos.length) ||
          (a.short_name || a.name).localeCompare(b.short_name || b.name)));
      if (!cafeGallery.length) {
        html += state.openOnly && !distanceFilterActive() ? openOnlyEmptyHtml() : typeListEmptyHtml();
      } else {
        html += cafeGallery.map(v => collageCardHtml(v)).join('');
      }
    } else {
      const typeVenues = sortForDisplay(state.venues.filter(v => v.type === f && passesFilters(v))
        .sort((a, b) => (a.short_name || a.name).localeCompare(b.short_name || b.name)));
      if (!typeVenues.length) {
        html += state.openOnly && !distanceFilterActive() ? openOnlyEmptyHtml() : typeListEmptyHtml();
      } else if (isMobile()) {
        html += typeVenues.map(v => rowCard(v)).join('');
      } else {
        html += typeVenues.map(plainListCardHtml).join('');
      }
    }
    if (f === 'cafe') html += moodRelinkHtml();
    setSheet(html);
    injectEmptyIcons();
    observeCollageCards();
    history.replaceState(null, '', location.pathname);
    const sh = document.getElementById('sheet');
    sh.classList.remove('sheet-anim'); void sh.offsetWidth; sh.classList.add('sheet-anim');
    return;
  }

  // All is the Discover screen (homeDiscoverHeaderHtml()); Events, the other
  // filter this branch draws, keeps the list header and the chip row, since
  // the chip row is the way back
  let html = f === 'all' ? homeDiscoverHeaderHtml() : `
    ${tabHeaderHtml(f)}
    <div id="chipSentinel"></div>
    <div id="chipSlot"></div>`;
  let rendered = false;
  const mobile = isMobile();
  // horizontal-scroll carousel (desktop, unchanged) vs. a vertical list of
  // row cards (mobile Pass 2) — every non-hero section below picks between
  // these the same way
  const sectionWrap = cardsHtml => mobile ? cardsHtml : `<div class="hcards">${cardsHtml}</div>`;

  if (f === 'event' && tonight.length) {
    rendered = true;
    html += secH('Tonight · ຄືນນີ້');
    for (const ev of tonight) {
      const v = venueById(ev.venue_id);
      const evLine = `${ev.start_time ? fmtTime(toMins(ev.start_time)) + ' · ' : ''}${fmtPrice(ev.price)}`;
      if (!v) {
        const media = ev.photo
          ? `<img class="big-thumb" src="${esc(cloudinaryUrl(ev.photo, 900))}" alt="" loading="lazy" decoding="async">`
          : `<img class="big-thumb" src="${venueTileUri(ev.title, 'venue', true)}" alt="" loading="lazy" decoding="async">`;
        html += `
          <div class="card card-big" data-open-event="${esc(ev.id)}" role="button" tabindex="0">
            ${media}
            <div class="card-body">
              <div class="cb-name">${esc(pickLang(ev.title, ev.title_lo))}</div>
              <div class="t-sub">${evLine}${ev.short ? ' · ' + esc(pickLang(ev.short, ev.short_lo)) : ''}${ev.verified ? '' : ` · ${tr('unconfirmed')}`}</div>
            </div>
          </div>`;
        continue;
      }
      const tonightPhoto = ev.photo || ((v.photos && v.photos.length) ? v.photos[0] : null);
      const media = tonightPhoto
        ? `<img class="big-thumb" src="${esc(cloudinaryUrl(tonightPhoto, 900))}" alt="" loading="lazy" decoding="async">`
        : `<img class="big-thumb" src="${venueTileUri(v.short_name || v.name, v.type, true)}" alt="" loading="lazy" decoding="async">`;
      // status+distance is already folded into this sub-line via venueLine()
      // (falls back to the area name with no location) — every card here
      // already had it before Pass 2, nothing to add. This card previously
      // had no .closed dimming or status pill at all — item 3 asked for
      // the same open/closed treatment everywhere a venue appears, and a
      // Tonight event is still tied to a real venue with its own hours.
      html += `
        <div class="card card-big${openStatus(v).open ? '' : ' closed'}" data-open-event="${esc(ev.id)}" role="button" tabindex="0">
          ${photoWrap(media, v, true)}
          <div class="card-body">
            <div class="cb-name">${esc(pickLang(ev.title, ev.title_lo))} — ${esc(shownName(v))}</div>
            <div class="t-sub">${evLine} · ${venueLine(v, esc(venueTextL(v, 'area')))}${ev.verified ? '' : ` · ${tr('unconfirmed')}`}</div>
          </div>
        </div>`;
    }
  }

  if (f === 'event' && !tonight.length && !upcoming.length) {
    rendered = true;
    /* two different facts, two different sentences. "Nothing verified yet"
       is a statement about the week's curation and is only true when
       data/events.json actually loaded and had nothing current in it. When
       the file could not be read, state.events is [] for a completely
       different reason, and printing the curation line there tells someone
       there is nothing on tonight when we simply do not know. */
    html += secH('Tonight · ຄືນນີ້') +
      (state.eventsFailed
        ? `<div class="sec-empty"><div class="sec-empty-ico" data-empty-svg></div>${tr("Couldn't load what's on — check your connection and reload. The venues below still work.")}</div>`
        : `<div class="sec-empty"><div class="sec-empty-ico" data-empty-svg></div>${tr('Nothing verified yet — new list every Thursday.')}</div>`);
  }

  // Saved — the person's own hearts, first on All because they are the
  // places they already said they want. Not shown when empty: no
  // "save something!" nag box. TODO(lao): 'ບັນທຶກໄວ້'.
  // friends out now (fillFriendsOut() fills it once /api/friends answers)
  if (f === 'all' && !state.homeQuery && state.me && !state.me.signed_out) {
    html += `<div id="friendsOutSlot">${friendsOutHtml()}</div>`;
    setTimeout(fillFriendsOut, 0);
  }
  const saved = f === 'all' && !state.homeQuery ? savedVenues() : [];
  if (showVenueSections && saved.length) {
    rendered = true;
    const railed = mobile && ON_FIRE_CAROUSEL;
    const cards = saved.map(v => railed ? railCardHtml(v) : rowCard(v)).join('');
    html += secH('Saved · ບັນທຶກໄວ້', plural(saved.length, 'place', 'places')) +
      (railed ? `<div class="fire-rail">${cards}</div>` : cards);
  }

  // Recommended follows the clock and where people head (recommendedVenues()
  // above); Kar's picks are the fallback when too few places are open
  const reco = showVenueSections ? recommendedVenues(matchType) : [];
  const pickVenuesQ = reco.length ? reco : sortEditorial(pickVenues);
  if (showVenueSections && pickVenuesQ.length) {
    rendered = true;
    const railed = mobile && ON_FIRE_CAROUSEL;
    const fireCards = pickVenuesQ.map(v => railed ? railCardHtml(v) : bigCard(v, venueLine(v, esc(venueTextL(v, 'area'))))).join('');
    // was 'On fire · ໄຟລຸກ'; renamed ແນະນຳ (recommended) on 13 Nov 2026 at Kar's call
    const recoNote = reco.length ? tr(RECO_NOTE[dayPart()]) : esc(pickLang(state.picks?.note_en || '', state.picks?.note_lo));
    html += secH('Recommended · ແນະນຳ', recoNote) +
      (railed ? `<div class="fire-rail">${fireCards}</div>` : fireCards) +
      `<div style="font-size:10.5px;color:var(--secondary);margin-top:8px;">${tr(reco.length ? 'changes with the time of day and where people are heading' : 'picked by us, not ranked by check-ins')}</div>`;
  }

  // Cafés and Bars right under Recommended (Dec 19 2026), as two rails with
  // See all. Which comes first follows the clock: cafés by day, bars from
  // late afternoon. Open places first, then where people head and photos;
  // anything already in Recommended is left out so the rails show more.
  if (f === 'all' && !state.homeQuery) {
    const shown = new Set(pickVenuesQ.map(v => v.id));
    const rail = (type, label) => {
      const list = state.venues.filter(v => v.type === type && !noPin(v) && v.status !== 'closed' && !shown.has(v.id))
        .map(v => {
          const st = openStatus(v), n = (v.photos || []).length;
          return [(st.open ? 6 : st.openingSoon ? 3 : 0) + 1.6 * Math.log2(1 + (v.taps_30d || 0)) +
            2 * Math.log2(1 + (v.people_30d || 0)) + (n >= 2 ? 1 : n ? 0 : -3), v];
        })
        .sort((a, b) => b[0] - a[0]).slice(0, 10).map(x => x[1]);
      if (list.length < 3) return '';
      const seeAll = `<button type="button" class="sec-see-all" data-see-all="${type}">${tr('See all')}</button>`;
      return secH(label, seeAll) + `<div class="fire-rail">${list.map(railCardHtml).join('')}</div>`;
    };
    const cafes = rail('cafe', 'Cafés · ຄາເຟ'), bars = rail('bar', 'Bars · ບາຣ໌');
    const dayFirst = ['morning', 'afternoon'].includes(dayPart());
    const both = dayFirst ? cafes + bars : bars + cafes;
    if (both) { rendered = true; html += both; }
    // the monthly board (fillBoardHome() fills it once /api/board answers)
    html += `<div id="boardSlot">${boardHomeHtml()}</div>`;
    setTimeout(fillBoardHome, 0);
  }

  if (f === 'all' && !state.homeQuery) {
    const top = homeTopListsHtml(secH);
    if (top) { rendered = true; html += top; }
    const themes = homeThemesHtml(secH);
    if (themes) { rendered = true; html += themes; }
    html += decideCardHtml();
  }

  /* What's happening — the mockup's second section, on All only: the
     soonest few events (tonight first) as rows, and See all to the Events
     tab, which keeps the fuller Tonight / Coming up layout. Lao is ອີເວັ່ນ,
     the Events chip's own word, not a new phrase.

     THREE CASES, because the section was telling two different untruths:

     1. Events failed to load. Unchanged: say so, keep the header, because a
        missing section would read as "nothing on" when we simply do not know.

     2. Nothing at all. The section is NOT rendered — no header, no empty
        box. It used to render a full-height .sec-empty saying "Nothing
        verified yet — new list every Thursday", which is a section-shaped
        apology plus a promise about a curation rhythm. Home has real venue
        content either side of it; a header over an empty box is the app
        making a thing of its own emptiness.

     3. Everything live is a weekly fixture, which is what TODAY looks like:
        every one-off dated event in data/events.json has expired, and the
        only two left are the open-ended repeats (Make Friends on Thursdays
        at Corebeer, the Felicia X lineup Fri/Sat/Sun at Status). Those are
        true and worth showing — but calling them "What's happening" under a
        "new list every Thursday" promise presents a standing fixture as
        this week's news, which is the dishonest version. Same rows, honest
        header: they ARE what runs every week, so say that.

     The repeat test is repeatDays(ev).length, the same function eventDate()
     uses to decide the date in the first place — not a second idea of what
     a repeat is. */
  if (f === 'all') {
    const HAPPENING_MAX = 3;
    const happening = [...tonight, ...upcoming];
    if (state.eventsFailed) {
      rendered = true;
      html += secH("What's happening · ອີເວັ່ນ") +
        `<div class="sec-empty"><div class="sec-empty-ico" data-empty-svg></div>${tr("Couldn't load what's on — check your connection and reload. The venues below still work.")}</div>`;
    } else if (happening.length) {
      rendered = true;
      // TODO(lao): ທຸກອາທິດ is "every week" applied, not something Kar
      // wrote — same flag as wheelButtonHtml()'s restaurant label.
      const repeatsOnly = happening.every(ev => repeatDays(ev).length > 0);
      const heading = repeatsOnly ? 'Every week · ທຸກອາທິດ' : "What's happening · ອີເວັ່ນ";
      const seeAll = `<button type="button" class="sec-see-all" data-see-all="event">${tr('See all')}</button>`;
      html += secH(heading, seeAll) + happening.slice(0, HAPPENING_MAX).map(eventRowHtml).join('');
    }
  }

  const busyVenuesQ = sortEditorial(busyVenues);
  if (showVenueSections && busyVenuesQ.length) {
    rendered = true;
    html += secH('Busy spots · ບ່ອນຄົນຫຼາຍ', esc(pickLang(state.picks?.busy_note_en || '', state.picks?.busy_note_lo))) +
      sectionWrap(busyVenuesQ.map(v => mobile ? rowCard(v) : sectionCard(v, venueLine(v, esc(venueTextL(v, 'area'))))).join('')) +
      `<div style="font-size:10.5px;color:var(--secondary);margin-top:8px;">${tr('our picks, not live counts')}</div>`;
  }

  if (f === 'event' && upcoming.length) {
    rendered = true;
    html += secH('Coming up · ອີເວັ່ນຕໍ່ໄປ') + sectionWrap(upcoming.map(ev => {
      const v = venueById(ev.venue_id);
      const evSub = `${fmtDate(eventDate(ev))} · ${esc(ev.title)}`;
      if (!v) {
        return mobile
          // .row-card + .photo-wrap so an event with no pinned venue sits in
          // the same list as rowCard()'s venues instead of being the one
          // card left with an inset thumbnail once Sleek item 30 made the
          // rest flush. No .photo-wrap status pill: there is no venue here
          // to have hours, which is the whole reason this branch exists.
          ? `<div class="card row-card" data-open-event="${esc(ev.id)}" role="button" tabindex="0"><div class="photo-wrap"><img class="thumb" src="${esc(ev.photo ? cloudinaryUrl(ev.photo, 300) : venueTileUri(ev.title, 'venue', false))}" alt="" loading="lazy" decoding="async"></div>
              <div class="card-body"><span class="t-name">${esc(pickLang(ev.title, ev.title_lo))}</span>
              <div class="t-sub">${fmtDate(eventDate(ev))}${ev.short ? ' · ' + esc(pickLang(ev.short, ev.short_lo)) : ''}</div></div></div>`
          : `<div class="hcard" data-open-event="${esc(ev.id)}" role="button" tabindex="0">
            ${ev.photo ? `<img class="thumb" src="${esc(cloudinaryUrl(ev.photo, 200))}" alt="" loading="lazy" decoding="async">` : `<img class="thumb" src="${venueTileUri(ev.title, 'venue', false)}" alt="" loading="lazy" decoding="async">`}
            <div>
              <div style="font-size:12.5px;font-weight:700;">${esc(pickLang(ev.title, ev.title_lo))}</div>
              <div class="hc-sub" style="font-size:11px;color:var(--mute);">${fmtDate(eventDate(ev))}${ev.short ? ' · ' + esc(pickLang(ev.short, ev.short_lo)) : ''}</div>
            </div>
          </div>`;
      }
      // same cards as before, pointed at the event instead of the venue
      const card = mobile ? rowCard(v, evSub) : sectionCard(v, evSub, ev.photo, venueLine(v, ''));
      return card.replace(`data-open-venue="${v.id}"`, `data-open-event="${esc(ev.id)}"`);
    }).join(''));
  }

  const openingSoonQ = sortForDisplay(openingSoon);
  if (showVenueSections && openingSoonQ.length) {
    rendered = true;
    html += secH('Opening soon · ກຳລັງຈະເປີດ') +
      sectionWrap(openingSoonQ.map(v => mobile ? rowCard(v) : sectionCard(v, venueLine(v, esc(venueTextL(v, 'area'))))).join(''));
  }

  const lateQ = sortForDisplay(late);
  if (showVenueSections && lateQ.length) {
    rendered = true;
    /* a swipe row on phones, like On fire: with 50+ venues this list grew
       to a dozen-plus full-width cards and pushed All places a screen and a
       half further down. Everything is still here, one swipe away. */
    const railed = mobile && ON_FIRE_CAROUSEL;
    html += secH('Open late · ເປີດເດິກ', railed ? plural(lateQ.length, 'place', 'places') : '') +
      (railed
        ? `<div class="fire-rail">${lateQ.map(v => railCardHtml(v)).join('')}</div>`
        : sectionWrap(lateQ.map(v => mobile ? rowCard(v) : sectionCard(v, venueLine(v, openStatus(v).label))).join('')));
  }

  /* Every venue, beneath the editorial sections. All used to be ONLY those
     sections (Kar's picks, busy spots, what's on, opening soon, open late),
     so a venue that was none of them — 17 of the 30 on 2026-09-15 — could
     only be found by changing the filter, and nothing on All said the
     list was partial. Sorted exactly the way the type lists sort: by name,
     then sortForDisplay() — open first, nearest first when location is
     known, closed sinking. Same cards as the type lists too (rowCard() on
     a phone, plainListCardHtml() on desktop), vertical on both: 30 cards in
     desktop's side-scroll carousel would hide the list all over again.
     Pending venues are in it, as they are in the type lists (CLAUDE.md).
     The count in the header is a plain count, not a popularity figure.
     ALL_LIST_SKIPS_SHOWN: false lists every venue, so one already in a
     section above appears twice — the list is predictable (everything,
     once each, in one order) at the cost of repeats. true lists only the
     venues not already on screen. Kar's call; see autonomous-run.md. */
  // "List it free" (Dec 19 2026): the way in for owners, who used to have
  // to find "+ List your venue" at the bottom of the You screen
  if (f === 'all' && !state.homeQuery) {
    html += `<button type="button" class="list-free-card" data-list-free>
        <span class="list-free-ico" aria-hidden="true">+</span>
        <span class="list-free-txt"><b>${tr('Own a café or bar?')}</b><span>${tr('List it on Linshdee for free. We check it, then it’s in the app.')}</span></span>
        <span class="list-free-go" aria-hidden="true">›</span>
      </button>`;
  }

  if (f === 'all' && state.venues.length) {
    const shownAbove = new Set([
      ...pickVenuesQ, ...busyVenuesQ, ...openingSoonQ, ...lateQ,
      ...tonight.map(ev => venueById(ev.venue_id)), ...upcoming.map(ev => venueById(ev.venue_id)),
    ].filter(Boolean).map(v => v.id));
    const everyVenue = sortForDisplay(state.venues
      .filter(v => !ALL_LIST_SKIPS_SHOWN || !shownAbove.has(v.id))
      .sort((a, b) => (a.short_name || a.name).localeCompare(b.short_name || b.name)));
    if (everyVenue.length) {
      rendered = true;
      const shown = state.openOnly ? everyVenue.filter(v => openStatus(v).open) : everyVenue;
      html += `<div id="allPlaces"></div>` + secH('All places · ທັງໝົດ', plural(shown.length, 'place', 'places')) +
        `<div class="filter-row">${openToggleHtml(everyVenue).replace('data-open-only', 'data-open-only data-anchor="allPlaces"')}</div>` +
        (!shown.length ? openOnlyEmptyHtml()
          : mobile ? shown.map(v => rowCard(v)).join('') : shown.map(plainListCardHtml).join(''));
    }
  }


  if (!rendered) {
    html += `<div class="sec-empty"><div class="sec-empty-ico" data-empty-svg></div>${tr('Nothing here right now — try another filter.')}</div>`;
  }

  if (f === 'all') html += `</div><div id="homeResults" class="home-results" hidden></div>`;
  html += weatherAttributionHtml();
  setSheet(html);
  injectEmptyIcons();
  if (f === 'all') wireHomeSearch();
  history.replaceState(null, '', location.pathname);
  const sh = document.getElementById('sheet');
  sh.classList.remove('sheet-anim'); void sh.offsetWidth; sh.classList.add('sheet-anim');
}

/* the venue sheet's distance line (#travelLine, in the name/tagline row).
   Pure: everything it needs is `v` plus live state, so it can be re-asked
   at any time rather than only at openVenue() time.

   THE BUG this was extracted for: openVenue() computed this once, inline,
   into the sheet's HTML string. updateCheckinButton() below reads the same
   state.userPos but runs again on every fix (refineLocation(), the "near
   me" pill, toggleRoute()). So a fix that arrived AFTER the sheet opened —
   which is the normal case, since openVenue() itself kicks off
   warmLocation() — relabelled the button and left this line untouched, and
   the sheet said 'tap "near me" for distance' directly above a button
   saying "18.0 km away — get closer". Nothing about it was Go Dunk's: any
   venue opened before the first fix landed read the same way, and the two
   lines disagreed for as long as the sheet stayed open.

   Every caller now goes through refreshVenueLocationUi() so the two cannot
   be updated separately again. The pending/sticky-route cases are
   recomputed from state here rather than taken as arguments for the same
   reason — a caller cannot hand this a stale answer. */
function travelLineHtml(v) {
  // owner-submitted venue awaiting Kar's pin (migrations/009_pin_status.sql)
  // — no confirmed lat/lng, so there is no distance to state
  if (noPin(v)) return v.pin_status === 'listed' ? tr('Not on our map yet') : tr('Location being confirmed');
  // a route drawn to THIS venue owns the line (see toggleRoute()); its
  // routed distance/time is better than our straight line, so keep it
  if (state.routeVenueId === v.id && state.currentRouteGeometry && state.routeLabel) {
    return state.routeLabel;
  }
  if (state.userPos) return tr('{d} away', { d: fmtDist(haversine(state.userPos, v)) });
  if (state.geoError === 'unsupported') {
    // nothing to tap and nothing to turn on — do not send someone to a
    // control that cannot help them
    return `<span class="vd-dim">${tr('distance unavailable here')}</span>`;
  }
  if (state.geoError === 'blocked') {
    // "tap near me" is still the right next step (the pill explains how to
    // unblock), but it must not pretend the tap will produce a distance
    return `<span class="vd-dim">${tr('location off — tap "near me" to fix')}</span>`;
  }
  return `<span class="vd-dim">${tr('tap "near me" for distance')}</span>`;
}

/* the ONE entry point for "state.userPos (or state.geoError) changed while a
   venue sheet is open". Both the check-in button and the distance line read
   the same state, so they are refreshed together — call this, never
   updateCheckinButton() alone, or they drift apart again. */
function refreshVenueLocationUi(v) {
  updateCheckinButton(v);
  const travelEl = document.getElementById('travelLine');
  // toggleRoute() owns this element while a route is being measured (it
  // writes "straight line · measuring route…" there and replaces it with
  // the routed label when the fetch lands). A fix arriving mid-measure must
  // not wipe that progress line, so it marks the element and we leave it be.
  if (travelEl && travelEl.dataset.measuring !== '1') {
    travelEl.innerHTML = travelLineHtml(v);
  }
}

/* re-labels the check-in button from current state.userPos — must be called
   after ANY change to state.userPos while a venue sheet is open (not just
   inside openVenue()), or the button goes stale even though other
   userPos-dependent features (like Directions) read live state and work
   fine. Reached through refreshVenueLocationUi() above, which also refreshes
   the distance line this button used to be able to contradict. */
function updateCheckinButton(v) {
  const cbtn = document.getElementById('checkinBtn');
  const lbl = document.getElementById('checkinLabel');
  if (!cbtn || !lbl) return;
  cbtn.disabled = true;
  cbtn.classList.remove('ready');
  if (!state.userPos) {
    // same six-value set as LOCATE_LABELS — see requestLocation(). The last
    // branch is the no-error case ("we have not asked yet"), so anything
    // that IS an error has to be named above it: 'failed' used to land there
    // and told someone to enable a permission they had already granted, and
    // 'unsupported' told them to enable one that does not exist here.
    lbl.textContent =
        state.geoError === 'blocked'     ? tr('Location blocked')
      : state.geoError === 'unsupported' ? tr('Location not available here')
      : (state.geoError === 'timeout' || state.geoError === 'unavailable'
         || state.geoError === 'failed') ? tr("Can't find you")
      : tr('Enable location to check in');
  } else {
    /* the radius is the SERVER's (state.checkinRadiusM, from /api/venues —
       see functions/api/_checkin-config.js). This was a hardcoded 150 that
       had to agree with a D1 config row by hand. Not known yet (booted off
       the bundled mirror, live response not in): the button is offered
       without claiming "you're here", and the server decides — a too_far
       reply also teaches us its radius (see doCheckin()). */
    const d = haversine(state.userPos, v);
    const radius = state.checkinRadiusM;
    if (radius == null || d <= radius) {
      cbtn.disabled = false;
      cbtn.classList.add('ready');
      lbl.textContent = radius == null ? tr('Check in') : tr("You're here — check in");
    } else {
      lbl.textContent = tr('{d} away — get closer', { d: fmtDist(d) });
    }
  }
  // there is exactly one primary action on the page, and it is never a
  // disabled one: when check-in isn't available (too far, no fix, blocked)
  // the flame fill moves to Directions, which always works from here.
  // Both classes are set on both buttons every time — toggling only the
  // primary would leave whichever button lost it wearing neither.
  const ready = cbtn.classList.contains('ready');
  cbtn.classList.toggle('vd-btn-primary', ready);
  cbtn.classList.toggle('vd-btn-secondary', !ready);
  const dbtn = document.getElementById('dirBtn');
  if (dbtn) {
    dbtn.classList.toggle('vd-btn-primary', !ready);
    dbtn.classList.toggle('vd-btn-secondary', ready);
  }
}

/* ---------- sharing ----------
   Two things get shared out of this app — a venue ("ask a friend") and a
   wheel ("share this wheel") — and both want the same behaviour: the native
   share sheet where there is one, the clipboard where there isn't, and a
   toast either way rather than a silent no-op. That behaviour lives here
   once, in shareOrCopy(), instead of in each caller.

   No accounts and no backend are involved in any of this: everything a
   recipient needs is in the URL. */

// the canonical deep link for a venue — the same ?v=<id> boot() reads back
// (see deepLinkId there) and the same one functions/index.js rewrites the
// og: tags for, so a link pasted into Messenger shows that venue's card.
const venueShareUrl = (v) => `${SITE_ORIGIN}/?v=${encodeURIComponent(v.id)}`;

/* The invitation itself. Lao first, English second — CLAUDE.md: "Lao-first,
   English supports" — and a question, not a label, because the thing being
   sent is an ask.

   "tonight?" vs "today?" comes from isNight() (>= 17:00), the same test the
   rest of the app already uses to decide whether it is evening. Sending
   "tonight?" at 11am is the kind of small wrongness that makes an app feel
   machine-written.

   TODO(lao): "ຄືນນີ້ໄປ … ບໍ່?" / "ມື້ນີ້ໄປ … ບໍ່?" is the ຄືນນີ້ ("tonight")
   already in Kar's own tagline — ຄືນນີ້ໄປໃສດີ? — put into a yes/no question
   with ບໍ່?, plus ມື້ນີ້ for the daytime half. The pattern is standard but
   neither sentence has been checked by a native speaker. */
function askAFriendMessage(v) {
  const name = v.short_name || v.name;
  const night = isNight();
  const lao = night ? `ຄືນນີ້ໄປ ${name} ບໍ່?` : `ມື້ນີ້ໄປ ${name} ບໍ່?`;
  const en = `${name} ${night ? 'tonight' : 'today'}?`;
  return LANG === 'lo' ? lao : en;
}

/* navigator.share where available, clipboard + toast where not.

   Three failure modes, all of which used to be swallowed by the venue
   sheet's `catch(e) {}`:
     AbortError    the user opened the share sheet and backed out. That is a
                   decision, not a failure — return, and do NOT fall through
                   to copying, which would put something on their clipboard
                   they just declined to send.
     anything else share genuinely did not work (no permitted handler, not a
                   user gesture any more, http rather than https). Fall
                   through to the clipboard, which is the whole point of
                   having a fallback.
     no clipboard  navigator.clipboard is undefined outside a secure context
                   and can reject on its own. Say so rather than appearing
                   to have done nothing.

   The clipboard copy takes the message AND the url, because what is being
   pasted into a chat is the invitation, not a bare link — the link alone
   arrives with no question attached to it. */
async function shareOrCopy({ title, text, url, copied }) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.warn('[muan] navigator.share failed, falling back to the clipboard', e);
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    showToast(copied);
  } catch (e) {
    console.warn('[muan] clipboard write failed', e);
    showToast(tr("Couldn't copy — select the link in the address bar instead"));
  }
}

function askAFriend(v) {
  return shareOrCopy({
    title: `${v.short_name || v.name} — Linshdee`,
    text: askAFriendMessage(v),
    url: venueShareUrl(v),
    copied: tr('Message copied — paste it to a friend'),
  });
}

/* ---------- sheet: venue detail ---------- */
/* Which of the two venue-logo headers to render. Both are built; this picks
   one, so the pair can be compared on a real device rather than in the
   abstract, and the loser deleted once Kar has chosen.

     'overlap' — the photo collage stays at the very top of the sheet. The
                 logo is a 64px circle straddling the collage's bottom-left
                 edge, half over the photo and half over the sheet, with a
                 3px ring in the sheet's own background so it reads as
                 sitting on top rather than punched into the photo. Name and
                 tagline sit to its right.

     'above'   — the logo and name form a 48px header row ABOVE the collage,
                 and the photos follow underneath.

   Only ever consulted for a venue that HAS a logo (see openVenue()). For the
   other 24 the header is byte-identical either way, so flipping this is safe
   at any time and changes nothing for most of the app. */
// Bottom of every venue page (Dec 19 2026): the business behind a listing
// can ask to manage it or to have it (or its photos) taken down. It opens
// Linshdee Support (claim topic, this venue attached) — it was a mailto
// until Dec 19 2026; signed-out visitors get the Message us form there. A
// claim is still checked by a person (terms §9: owners may be asked for
// proof). The public contact address is support@linshdee.com.
function ownerNoteHtml(v) {
  return `<div class="vd-owner-note">${tr('Own or run this place?')} ` +
    `<button type="button" class="vd-owner-link" data-owner-claim>${tr('Ask to manage it, or to take it down')}</button></div>`;
}

const VENUE_LOGO_LAYOUT = 'overlap';   // 'overlap' | 'above'

function openVenue(id) {
  // a map pin is tappable on desktop while an owner form is open
  if (typeof edBlocksLeave === 'function' && edBlocksLeave(() => openVenue(id))) return;
  const v = venueById(id);
  if (!v) return;
  // the wheel's banner belongs to the venue it picked, nowhere else
  if (state.wheelPick && state.wheelPick.id !== id) state.wheelPick = null;
  // the wheel floats over everything (document.body, like the lightbox), so
  // any route into a venue has to take it down — not just the result card's
  // own handler. A map pin is tappable with the wheel open on desktop.
  closeWheel();
  // mobile back-button support (see leaveVenue()/the popstate listener):
  // only a genuinely fresh open — not a re-render of the venue already
  // showing, e.g. the sticky reopen from goHome() — records where "back"
  // should return to and pushes a history entry for it
  const isFreshOpen = state.sheetView.type !== 'venue';
  if (isFreshOpen) state.screenBeforeVenue = state.screen;
  toggleSheet(false);
  if (!state.userPos) warmLocation();  // so Directions usually has a fix already — see warmLocation()
  // a route only dies when a DIFFERENT venue opens — reopening the routed
  // venue itself (e.g. sticky re-open from goHome()) must keep it (see #4)
  if (state.routeVenueId && state.routeVenueId !== id) clearRoute();
  const hasStickyRoute = state.routeVenueId === id && !!state.currentRouteGeometry;
  state.selectedId = id; updateSelection();
  setSheetView({ type: 'venue', venueId: id });
  const st = openStatus(v);
  const evs = venueEvents(id);
  // owner-submitted venue awaiting Kar's pin (migrations/009_pin_status.sql)
  // — no confirmed lat/lng, so no check-in, no Directions, no distance
  const isPending = noPin(v);

  const photos = v.photos || [];
  // full-bleed photo collage (see .vd-hero in style.css), replacing the single
  // hero image: 1 photo fills the block, 2 split it large-left/tall-right, 3
  // stacks two tiles beside the large one, and a 4th+ photo folds into a "+N"
  // on the last tile. That "+N" is exactly what the old .vd-photo-count badge
  // said, so the badge is gone rather than saying it twice.
  //
  // collagePhotosHtml() is the SAME component the Recommended café list and
  // the mood popup use, markup and loader included — nothing here is a second
  // copy of it. The one thing scoped to this page is its axis: .vd-hero is a
  // wide, short box, so style.css re-lays the same markup out left/right
  // instead of the card's top/bottom (see .vd-hero .collage-photos there).
  // It renders inside .vd-hero's existing box at its existing height, so the
  // title block below does not move down.
  //
  // statusPillHtml() returns '' when v.hours is null — no invented "unknown"
  // pill (see CLAUDE.md). The back arrow and the pill share the top-left
  // cluster as one flex row rather than stacking on top of each other.
  const heroHtml = `
    <div class="vd-hero${photos.length ? ' vd-hero-tap' : ''}">
      ${collagePhotosHtml(v, v.name)}
      <div class="vd-hero-tl">
        <button class="vd-round" data-home aria-label="${tr('Back')}">${icoBack(17)}</button>
        ${statusPillHtml(v, true)}
      </div>
      <div class="vd-hero-tr">
        ${isNo1(v) ? `<span class="vd-tonight">${tr('TONIGHT')}</span>` : ''}
        ${saveBtnHtml(v)}
        <button class="vd-round" data-home aria-label="${tr('Close')}">✕</button>
      </div>
    </div>`;

  // one source for this line — see travelLineHtml(), which every later
  // refresh goes through too (refreshVenueLocationUi())
  const travel = travelLineHtml(v);

  const order = ['mon','tue','wed','thu','fri','sat','sun'];
  const todayKey = DAYS[new Date().getDay()];
  const week = !v.hours
    ? `<div>${tr('hours not yet confirmed')}</div>`
    : order.map(d => {
    const h = parseHours(v.hours[d]);
    const label = h ? `${fmtTime(h.open)} – ${fmtClose(h.close)}` : tr('closed');
    const dayName = LANG === 'lo' ? DAYS_LO[DAYS.indexOf(d)] : d;
    return `<div class="${d === todayKey ? 'today' : ''}"><span>${dayName}</span><span>${label}</span></div>`;
  }).join('');

  // tagline · distance on one line — distance decides whether someone goes,
  // so it sits with the name instead of in a row below the fold. #travelLine
  // stays the element toggleRoute() rewrites with the routed distance/time.
  const metaBits = [];
  if (v.short) metaBits.push(esc(venueTextL(v, 'short')));
  metaBits.push(`<span id="travelLine">${travel}</span>`);

  // the venue's own vibe tags (migrations/013_vibe.sql), which until now only
  // showed inside the mood chooser. Unknown keys are dropped rather than
  // printed raw; no row at all when the venue has none.
  const vibes = (v.vibe || []).map(k => VIBE_TAGS.find(t => t.key === k)).filter(Boolean);

  /* one primary action only. Check in is the primary when it's actually
     available; updateCheckinButton() moves the flame fill to Directions the
     moment it isn't, so a disabled button never wears the primary styling.
     A pending venue has no confirmed lat/lng — nothing to check into and
     nothing to route to — so neither button renders and the share action is
     all that's left; it takes the row as a labelled secondary rather than a
     lone icon.

     "Ask a friend" is this button's MAIN MODE, not a fourth control. The row
     already carries three on a 320px screen (Check in / Directions / the
     32px share icon) and a fourth would either wrap or shrink the two that
     decide whether someone actually goes. It is also not really a different
     action: the old handler already shared `?v=<id>`, and all that has
     changed is that the payload is now a question somebody can answer
     instead of a bare URL. See askAFriend(). */
  const actionsHtml = isPending
    ? `<div class="vd-actions">
        ${v.links?.maps ? `<a class="vd-btn vd-btn-primary vd-gmaps" id="vdGmapsBtn" href="${esc(v.links.maps)}" target="_blank" rel="noopener">${tr('Open in Google Maps')}</a>` : ''}
        <button class="vd-btn vd-btn-secondary" id="shareBtn">${icoShare(16)}<span>${tr('Ask a friend')}</span></button>
      </div>`
    : `<div class="vd-actions">
        <button class="vd-btn vd-btn-secondary" id="checkinBtn" data-venue="${v.id}" disabled>
          <span id="checkinLabel">${tr('Check in')}</span>
        </button>
        <button class="vd-btn vd-btn-secondary" id="dirBtn"><span id="dirLbl">${tr('Directions')}</span></button>
        <button class="vd-btn vd-btn-icon" id="shareBtn" aria-label="${tr('Share')}" title="${tr('Share')}">${icoShare(16)}<span class="vd-share-lbl">${tr('Share')}</span></button>
      </div>
      <button type="button" class="ci-why-link" data-ci-help>${tr('Why check in?')}</button>`;

  /* "Why you'll like it" (migrations/017_why_rating.sql): Kar's short
     editorial paragraph on who the place suits, above the owner-written
     description. Skipped ENTIRELY when `why` is absent — no heading, no
     placeholder — which is every venue on the day this ships, so the sheet
     reads exactly as it did before. Shown in full, not truncated behind
     "More" like the description: it is short by design and is the reason to
     read on.
     TODO(lao): "ເປັນຫຍັງຄວນໄປ" is the heading as given in the task, not yet
     checked by a native speaker. */
  const whyHtml = (typeof v.why === 'string' && v.why.trim()) ? `
    <div class="vd-why">
      <div class="vd-why-h">${tr("Why you'll like it")}</div>
      <p class="vd-why-body">${esc(v.why.trim())}</p>
    </div>` : '';

  const [descFirst, descRest] = firstSentence(venueTextL(v, 'description'));
  const descHtml = !descFirst ? '' : `
    <div class="vd-desc" id="vdDesc">
      <span>${esc(descFirst)}</span>${descRest ? `<span class="vd-desc-rest"> ${esc(descRest)}</span>
      <button type="button" class="vd-more" id="descMore">${tr('More')}</button>` : ''}
    </div>`;

  // ---- the factual group: one divider above it, each row now its own card
  // 16px from the next (see .vd-row in style.css), 20px stroke icons in a
  // tinted disc (never emoji — same reason the header lost its own)
  const detail = [];
  if (v.area) detail.push(vdRow(icoPin(20), esc(venueTextL(v, 'area'))));
  detail.push(vdRow(icoClock(20), `
    <span class="vd-status">${esc(st.label)}</span>
    <span class="vd-dot">·</span>
    <button type="button" class="vd-more" id="hoursToggle">${tr('all hours')}</button>
    <div class="hours-week" id="hoursWeek">${week}</div>
    ${updatedLineHtml(v)}`));
  /* open-air. The card note (outdoorNoteHtml()) only speaks when rain is
     actually a factor, which is right for a scan surface — but the sheet is
     where someone decides to go, and "this place has no roof" is worth
     knowing before you set off whether or not it happens to be raining as
     you read it. So this row is unconditional on the weather and the
     sub-line is what changes.
     Strictly `=== true`, never truthiness: outdoor is a THREE-state field
     (CLAUDE.md) and absent means nobody has audited the venue, which must
     not render as "indoors". outdoor: false renders nothing here either —
     that is a real audited fact, but "this place is indoors" is new
     editorial surface, and adding it is Kar's call rather than a side
     effect of adding the open-air row that was asked for.
     TODO(lao): "ກາງແຈ້ງ" below is my attempt at "open-air / outdoors" and
     has NOT been checked by a native speaker. It is in the same state as the
     WEATHER_LABELS_LO map further up — see the TODO(lao) note there. */
  if (v.outdoor === true) {
    const rain = rainState();
    // softened with the widget — see weatherWidgetHtml(). Was 'raining now
    // — it may be shut' / 'rain likely tonight — it may shut'.
    const sub = rain === 'now'   ? tr('rain around — it may be shut')
              : rain === 'likely' ? tr('rain around later — it may shut')
              : tr('no cover if the weather turns');
    detail.push(vdRow(icoPartlyCloudy(20), `
      <div class="vd-row-label">${tr('Open-air')}</div>
      <div class="vd-row-sub">${esc(sub)}</div>`));
  }
  if (v.parking?.note) detail.push(vdRow(icoParking(20), esc(venueTextL(v, 'parking'))));
  if (v.contact?.phone) detail.push(vdRow(icoPhone(20), `
    <a href="tel:${esc(v.contact.phone)}" class="vd-phone">${esc(v.contact.phone_display || v.contact.phone)}</a>
    <div class="vd-row-sub">${tr('call to book a table')}</div>`));
  const links = [];
  // the old fourth action button folded in here — Maps is a link, not an
  // action that should compete with Check in for the eye
  if (v.links?.maps) links.push(`<a id="vdMapsLink" href="${esc(v.links.maps)}" target="_blank" rel="noopener">Google Maps</a>`);
  if (v.links?.facebook) links.push(`<a href="${esc(v.links.facebook)}" target="_blank" rel="noopener">${tr('Facebook page')}</a>`);
  if (v.links?.website) links.push(`<a href="${esc(v.links.website)}" target="_blank" rel="noopener">${tr('Website')}</a>`);
  if (links.length) detail.push(vdRow(icoLink(20), `<div class="vd-links">${links.join('')}</div>`));
  if (v.signature?.length) detail.push(vdRow(icoSpoon(20), `
    <div class="vd-row-label">${tr('Try this')}</div>
    <div class="v-sig-list">
      ${v.signature.map(it => `
        <div class="v-sig-item">
          <div class="v-sig-name">${esc(it.name)}</div>
          ${(it.price != null || it.note) ? `<div class="v-sig-meta">${it.price != null ? fmtKip(it.price) : ''}${it.price != null && it.note ? ' · ' : ''}${it.note ? esc(it.note) : ''}</div>` : ''}
        </div>`).join('')}
    </div>`));

  /* ---- menu (migrations/022_menu.sql) ----
     A short sample of the menu with prices, every one read from a real
     source — the venue's own menu, or its delivery menu — and the source
     is always named under it with the date it was read, because a price is
     the detail most likely to go stale. Delivery prices are often higher
     than in the shop, so those say so. The first 5 show; the rest open on
     tap. Kar-only for now; owners will be able to edit it later. */
  if (v.menu?.items?.length) {
    const m = v.menu;
    const SHOW = 5;
    const item = (it, i) => `<div class="v-menu-item${i >= SHOW ? ' v-menu-more' : ''}"${i >= SHOW ? ' hidden' : ''}>
        <span class="v-menu-name">${esc(it.name)}</span><span class="v-menu-dots" aria-hidden="true"></span>
        <span class="v-menu-price">${it.from ? tr('from {p}', { p: fmtKip(it.price) }) : fmtKip(it.price)}</span>
      </div>`;
    let checked = '';
    // Lao as 19/12/2026: not every phone's browser has Lao month names, and
    // a Lao sentence with "Dec" in the middle reads worse than numbers
    const [yy, mm, dd] = String(m.checked || '').split('-').map(Number);
    if (yy && mm && dd) checked = LANG === 'lo' ? `${dd}/${mm}/${yy}`
      : new Date(yy, mm - 1, dd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const src = m.source === 'foodpanda'
      ? tr('From their foodpanda delivery menu, checked {d}. Prices in the shop can be lower.', { d: checked })
      : tr('From their own menu, checked {d}.', { d: checked });
    detail.push(vdRow(icoSpoon(20), `
    <div class="vd-row-label">${tr('Menu')}</div>
    <div class="v-menu">${m.items.map(item).join('')}</div>
    ${m.items.length > SHOW ? `<button type="button" class="v-menu-toggle" data-menu-more>${tr('Show all {n}', { n: m.items.length })}</button>` : ''}
    <div class="v-menu-src">${esc(src)} ${m.source_url ? `<a href="${esc(m.source_url)}" target="_blank" rel="noopener">${tr('See the full menu')}</a>` : ''}</div>`));
  }

  /* ---- venue logo (migrations/018_logo.sql) ----
     The venue's own mark, as a circular badge in this header and NOWHERE
     else: list cards, the carousel and the map markers all stay on
     photos[0]. A card exists to answer "what is this place like", which a
     wordmark cannot; the detail header is the one surface where "which
     place is this" is the question being asked.

     No logo -> no circle, no placeholder, no initial, no reserved gap: the
     header falls through to exactly the markup it had before this existed,
     which is what 24 of the 30 venues render. That is why the layouts below
     branch on logoSrc FIRST and on VENUE_LOGO_LAYOUT second — the constant
     changes nothing at all for a venue with no logo.

     cloudinaryAvatarUrl(), not cloudinaryUrl(): it centre-crops square
     server-side, which is the right source shape for a circle. Requested at
     2x the CSS size for retina. The CSS mask, the white-ish backdrop and
     the ring are all in style.css (.vd-logo). */
  const logoSrc = (typeof v.logo === 'string' && v.logo.trim()) ? v.logo.trim() : '';
  const logoPx = VENUE_LOGO_LAYOUT === 'above' ? 48 : 64;
  const logoHtml = logoSrc
    ? `<span class="vd-logo"><img src="${esc(cloudinaryAvatarUrl(logoSrc, logoPx * 2))}" alt="" width="${logoPx}" height="${logoPx}" draggable="false"></span>`
    : '';
  const titleHtml = `<div class="vd-title">${LANG === 'lo' && v.name_lo ? `<span class="vd-title-lo lao">${esc(v.name_lo)}</span><span class="vd-title-sep"> · </span>` : ''}${esc(v.name)}</div>`;
  const metaHtml = `<div class="vd-meta">${metaBits.join(' <span class="vd-dot">·</span> ')}</div>`;
  // the three header shapes. Without a logo the first branch reproduces the
  // pre-logo markup verbatim, so nothing about an ordinary venue moves.
  const headHtml = !logoSrc
    ? `${heroHtml}${titleHtml}${metaHtml}`
    : VENUE_LOGO_LAYOUT === 'above'
      ? `<div class="vd-head vd-head-above">${logoHtml}<div class="vd-headtext">${titleHtml}${metaHtml}</div></div>${heroHtml}`
      : `${heroHtml}<div class="vd-head vd-head-overlap">${logoHtml}<div class="vd-headtext">${titleHtml}${metaHtml}</div></div>`;

  const picked = state.wheelPick?.id === v.id;
  let html = `
    <span data-venue-detail hidden></span>
    ${picked ? headHtml.replace('class="vd-hero', 'class="vd-hero vd-hero-picked') : headHtml}
    ${pickBannerHtml(v)}
    ${ratingLineHtml(v, 'vd-rating')}
    ${myReactionLineHtml(v)}
    ${regularLineHtml(v)}
    ${vibeNowHtml(v)}
    ${vibes.length ? `<div class="vd-vibes">${vibes.map(t => `<span class="vd-vibe">${esc(labelL(t))}</span>`).join('')}</div>` : ''}
    ${actionsHtml}
    ${whyHtml}
    ${descHtml}`;

  for (const ev of evs) {
    html += `
      <div class="card" style="cursor:default;">
        <span class="tag">${eventDate(ev) === todayISO() ? tr('TONIGHT') : fmtDate(eventDate(ev))}</span>
        <div style="font-size:13px;font-weight:700;margin-top:3px;">${esc(pickLang(ev.title, ev.title_lo))}</div>
        <div class="t-sub">${ev.start_time ? fmtTime(toMins(ev.start_time)) + ' · ' : ''}${fmtPrice(ev.price)}${ev.verified ? '' : ` · ${tr('unconfirmed')}`}</div>
      </div>`;
  }

  html += `
    <div class="vd-details">${detail.join('')}</div>
    <div id="vdBusy"></div>
    <div id="vdClips" class="vd-clips"></div>
    ${isPending ? '' : '<div id="vdReviews" class="vd-reviews"></div>'}
    ${v.verified ? '' : `<div class="hint">${tr('details unconfirmed — hours may differ')}</div>`}
    ${v.pin_status === 'pending' ? '' : ownerNoteHtml(v)}
    <div id="routeAttribution"></div>`;

  setSheet(html);
  // must run after setSheet() has put the new content in the DOM, or the
  // still-rendering old content's scrollTop assignment gets overwritten
  const sheet = document.getElementById('sheet');
  if (sheet) sheet.scrollTop = 0;
  loadVenueBusy(v);
  loadVenueClips(v);
  if (!isPending) loadVenueReviews(v);
  bindRatingJump();
  bindPickBanner();
  document.querySelectorAll('#sheetInner [data-rate-venue]').forEach(b =>
    b.addEventListener('click', () => askHowWasIt(v.id, () => openVenue(v.id))));
  document.querySelector('#sheetInner [data-tell-vibe]')?.addEventListener('click', () =>
    openVibeSheet(v, () => { if (state.sheetView?.type === 'venue' && state.sheetView.venueId === v.id) openVenue(v.id); }));
  // mobile back-button support: a fresh open pushes a history entry so the
  // hardware/browser back button can pop it and close the venue (see the
  // popstate listener in boot()) — except on a deep link (?v=id) load, where
  // that URL is already the current entry and pushing would just add a
  // second, identical one. A re-render of an already-open venue (sticky
  // reopen, content refresh) reuses the existing entry either way.
  const venueUrl = '?v=' + v.id;
  if (isFreshOpen && isMobile() && location.search !== venueUrl) {
    history.pushState({ psdVenue: id }, '', venueUrl);
    state.venuePushed = true;
  } else {
    history.replaceState(null, '', venueUrl);
  }
  // the collage's tiles start on the venue monogram with their real photo URL
  // parked in data-src (see collagePhotosHtml()). Every other user of that
  // component waits for an IntersectionObserver to say the card is nearly
  // visible; this one IS the top of the page the user just opened, so it
  // loads immediately instead. loadCollageCardPhotos() also arms the per-tile
  // load/error/6s-timeout monogram fallback (watchCollageCard()), which is
  // what the single watchImgLoad() on the old #galHero used to do.
  const heroEl = document.querySelector('.vd-hero');
  if (heroEl) loadCollageCardPhotos(heroEl, v);
  // one delegated handler on the collage rather than one per tile: each tile
  // opens the lightbox at ITS OWN photo, not at 0. Tile order in the DOM is
  // the component's documented order (big tile = photos[0], then the row's
  // tiles in order), so a tile's position among .collage-tile IS its photo
  // index. On a 4+ collage the last tile carries the "+N" and opens at
  // photos[2]; the lightbox's own prev/next walks the rest from there. A
  // venue with no photos renders the monogram tile, which has nothing to
  // open, so it gets no handler.
  if (photos.length && heroEl) {
    heroEl.addEventListener('click', (e) => {
      const tile = e.target.closest('.collage-tile');
      if (!tile) return;
      const i = [...heroEl.querySelectorAll('.collage-tile')].indexOf(tile);
      if (i >= 0 && i < photos.length) openLightbox(photos, i, v.name);
    });
  }
  document.getElementById('shareBtn')?.addEventListener('click', () => askAFriend(v));
  document.querySelector('[data-ci-help]')?.addEventListener('click', openCheckinHelp);
  document.querySelector('[data-menu-more]')?.addEventListener('click', e => {
    const btn = e.currentTarget;
    const open = btn.dataset.open !== '1';
    btn.dataset.open = open ? '1' : '';
    btn.closest('.vd-row')?.querySelectorAll('.v-menu-more').forEach(el => { el.hidden = !open; });
    btn.textContent = open ? tr('Show less') : tr('Show all {n}', { n: btn.closest('.vd-row').querySelectorAll('.v-menu-item').length });
  });
  // description: first sentence up front, the rest revealed in place — no
  // modal, and the link removes itself once there's nothing left to reveal
  const dm = document.getElementById('descMore');
  if (dm) dm.addEventListener('click', () => {
    document.getElementById('vdDesc')?.classList.add('open');
    dm.remove();
  });
  const ht = document.getElementById('hoursToggle');
  if (ht) ht.addEventListener('click', () =>
    document.getElementById('hoursWeek').classList.toggle('show'));

  const cbtn = document.getElementById('checkinBtn');
  if (cbtn) {
    // the button only — the distance line is already in the HTML just
    // rendered above, from the same travelLineHtml() read of the same state
    updateCheckinButton(v);
    cbtn.addEventListener('click', () => doCheckin(v));
  }

  const dirBtn = document.getElementById('dirBtn');
  if (dirBtn) dirBtn.addEventListener('click', () => { if (dirBtn.dataset.showing !== '1') logTap(v.id, 'directions'); toggleRoute(v); });
  document.querySelector('#sheetInner .vd-phone')?.addEventListener('click', () => logTap(v.id, 'call'));
  document.getElementById('vdMapsLink')?.addEventListener('click', () => logTap(v.id, 'maps'));
  document.getElementById('vdGmapsBtn')?.addEventListener('click', () => logTap(v.id, 'maps'));
  document.querySelector('#sheetInner [data-owner-claim]')?.addEventListener('click', e =>
    withChunk('support', () => openSupportCompose({ topic: 'claim', venue: { id: v.id, name: v.name } }), e.currentTarget));

  if (hasStickyRoute) {
    // rebuilding the sheet's HTML wiped dirBtn's dataset and label — put
    // them back so "Hide route" still works and the map stays framed on
    // the route instead of re-centring on the venue
    dirBtn.dataset.showing = '1';
    document.getElementById('dirLbl').textContent = tr('Hide route');
    const attr = document.getElementById('routeAttribution');
    if (attr) attr.innerHTML = `<div class="hint">${tr('routing © OpenStreetMap contributors')}</div>`;
  } else if (state.map && v.lat != null && v.lng != null) {
    /* `state.map &&` is not defensive padding. maplibre-gl.js is loaded
       async from a CDN and boot() is explicitly written to carry on without
       it (see maplibreReady()), so state.map stays null on any load where
       that script 404s, is blocked, or the device refuses a WebGL context —
       and this line is the LAST statement in openVenue(). Measured with the
       library 404ing: every venue tap threw
       "TypeError: Cannot read properties of null (reading 'flyTo')",
       which silently killed the rest of whatever handler opened the venue.
       The null check on lat/lng next to it is the separate pending-venue
       case (CLAUDE.md: a pending venue has no coordinates yet). */
    state.map.flyTo({ center: [v.lng, v.lat], zoom: 15.5, speed: 1.4, offset: [sheetCover() / 2, 0] });
  }
}

/* on-demand road routing for the venue sheet currently open only — never for
   the whole venue list, that would burn the daily ORS quota immediately */
// Dec 19 2026: links shared in Messenger, Facebook, Instagram, LINE or
// TikTok open in that app's own browser, which usually can't share the
// phone's location at all — so Directions there could only ever end in
// Google Maps. Knowing it lets the button say what will actually help.
function isInAppBrowser() {
  return /FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|\bLine\/|TikTok|musical_ly|BytedanceWebview|Zalo/i.test(navigator.userAgent || '');
}
// one precise fix, ignoring any cached one — for when the quick first fix
// put the person somewhere they can't be (see the 'far' retry below)
function freshPreciseFix() {
  return new Promise(resolve => {
    if (!hasGeolocation()) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
  });
}

async function toggleRoute(v) {
  const dirBtn = document.getElementById('dirBtn');
  const lbl = document.getElementById('dirLbl');
  if (!dirBtn || !lbl) return;

  // set by the catch below when the in-app route failed: the button has
  // become "Open in Google Maps", and this tap is a real user gesture, so
  // the new tab is not blocked as a popup (Dec 18 2026 — friends tapping
  // Directions got "Route unavailable" and nowhere to go)
  if (dirBtn.dataset.gmaps) {
    window.open(dirBtn.dataset.gmaps, '_blank', 'noopener');
    return;
  }

  if (dirBtn.dataset.showing === '1') {
    clearRoute();       // also resets dirBtn/dirLbl/routeAttribution and hides #routeBar
    // the line was showing the routed "4.2 km · 12 min drive" that just
    // stopped being true — same single source as every other refresh
    refreshVenueLocationUi(v);
    return;
  }

  if (!state.userPos) {
    lbl.textContent = tr('Finding you…');
    dirBtn.disabled = true;
    const pos = await requestLocation();
    dirBtn.disabled = false;
    if (!pos) {
      /* no fix, but the venue's own Google Maps link sits further down this
         same sheet and needs no location from us at all. The button used to
         say "Location blocked" for 2.5s and go back to "Directions", which
         left the one thing that would work unmentioned. Now the failure
         names it, brings it into view and rings it. A timeout is different
         — the fix may simply be slow — so it still asks for a retry. Venues
         without a Maps link keep the old messages. The ring is static (no
         animation), so reduced motion needs nothing extra; the scroll goes
         through scrollBehavior() for the same reason. */
      const mapsLink = document.getElementById('vdMapsLink');
      const travelHint = document.getElementById('travelLine');
      // say why, under the button: in an app's browser the fix is to open
      // the page in the phone's own browser; when location is blocked, the
      // fix is a setting. Both keep the Google Maps way out below.
      if (travelHint && isInAppBrowser()) {
        travelHint.textContent = tr('This app’s browser can’t share your location. Open the link in Chrome or Safari for directions here.');
      } else if (travelHint && state.geoError === 'blocked') {
        travelHint.textContent = tr('Location is off for this site. Turn it on in your browser or phone settings to get directions here.');
      }
      if (mapsLink && state.geoError !== 'timeout') {
        lbl.textContent = tr('Use Google Maps ↓');
        mapsLink.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
        mapsLink.classList.add('vd-link-ring');
        setTimeout(() => mapsLink.classList.remove('vd-link-ring'), 3000);
        setTimeout(() => { if (lbl.isConnected) lbl.textContent = tr('Directions'); }, 4000);
        return;
      }
      lbl.textContent =
        state.geoError === 'blocked' ? tr('Location blocked') :
        state.geoError === 'timeout' ? tr('Timed out — retry') : tr('No location');
      setTimeout(() => { lbl.textContent = tr('Directions'); }, 2500);
      return;
    }
    // requestLocation() has already relabelled both the check-in button and
    // the distance line from the new fix (refreshOpenVenueLocationUi())
  }

  lbl.innerHTML = `${loadingRing(14)}${tr('Finding route…')}`;
  dirBtn.disabled = true;
  // instant feedback: straight-line distance now, routed distance/time once
  // the fetch below lands — the user gets something useful in well under a
  // second even when the ORS round trip takes several.
  // data-measuring claims the element for the duration: a sharper fix
  // landing from refineLocation() mid-fetch would otherwise reset this to a
  // plain "X away" and lose the "measuring route…" progress line (see
  // refreshVenueLocationUi()). Cleared on every exit below, success or not.
  const travelEl = document.getElementById('travelLine');
  if (travelEl) {
    travelEl.dataset.measuring = '1';
    travelEl.innerHTML = tr('{d} away · straight line', { d: fmtDist(haversine(state.userPos, v)) }) +
      `<span class="travel-measuring">${tr('measuring route…')}</span>`;
  }
  try {
    const p = new URLSearchParams({
      from_lat: state.userPos.lat, from_lng: state.userPos.lng,
      to_lat: v.lat, to_lng: v.lng, mode: 'driving-car',
    });
    let data = await (await apiFetch('/api/route?' + p)).json();
    // the quick first fix can be a network guess kilometres off; when the
    // server says it's out of range, ask the phone once for a real GPS fix
    // and try again before giving up
    if (!data.ok && data.reason === 'far') {
      const fresh = await freshPreciseFix();
      if (fresh) {
        state.userPos = fresh;
        updateUserMarker();
        p.set('from_lat', fresh.lat); p.set('from_lng', fresh.lng);
        data = await (await apiFetch('/api/route?' + p)).json();
      }
    }
    if (state.selectedId !== v.id) {
      // sheet moved on while we waited. The element is usually detached by
      // now, but release the claim either way so nothing can be left frozen
      if (travelEl) delete travelEl.dataset.measuring;
      return;
    }
    dirBtn.disabled = false;
    if (!data.ok || !data.geometry) throw Object.assign(new Error('no route'), { reason: data.reason });

    const mins = Math.max(1, Math.round(data.duration_s / 60));
    const label = `${fmtDist(data.distance_m)} · ${tr('{n} min drive', { n: mins })}`;
    if (travelEl) { delete travelEl.dataset.measuring; travelEl.innerHTML = label; }
    const attr = document.getElementById('routeAttribution');
    if (attr) attr.innerHTML = `<div class="hint">${tr('routing © OpenStreetMap contributors')}</div>`;

    // beyond this range the line on the map is unreadable and unfencing the
    // map to fit it is disorienting — the distance/time above is enough
    if (data.distance_m > 40000) {
      lbl.textContent = tr('Too far to map');
    } else if (isMobile()) {
      // the venue detail covers the whole screen here with no map visible
      // behind it (#map itself is never hidden — see the mobile screen-
      // shell comment in style.css — it's just covered in z-order) —
      // drawing the route now would draw it under an opaque sheet nobody
      // can see, which is the exact bug this branch exists to fix.
      // leaveVenue() must run BEFORE showRoute(), synchronously, in this
      // order and on this tick: leaveVenue() unconditionally clears any
      // current route as part of closing the venue (wiping the very route
      // we're about to draw if the order were reversed), and it also
      // queues its own requestAnimationFrame that re-centres the camera to
      // HOME_VIEW unless state.currentRouteGeometry is already set by the
      // time that frame runs — deferring showRoute() to a later frame
      // would lose that race and cause a visible flick to HOME_VIEW right
      // before the route's own fitBounds.
      const venueName = v.short_name || v.name;
      leaveVenue('map');
      state.routeLabel = label;
      showRoute(data.geometry, v.id);
      showRouteBar(label, venueName);
    } else {
      state.routeLabel = label;
      showRoute(data.geometry, v.id);
      showRouteBar(label);
      lbl.textContent = tr('Hide route');
      dirBtn.dataset.showing = '1';
    }
  } catch (e) {
    dirBtn.disabled = false;
    if (travelEl) {
      delete travelEl.dataset.measuring;
      travelEl.innerHTML = tr('{d} away · straight line', { d: fmtDist(haversine(state.userPos, v)) });
    }
    // No in-app route (the routing service failed or refused). A dead end
    // here was the bug: the button said "Route unavailable" and went back to
    // "Directions", so a second tap failed the same way. Now it turns into a
    // Google Maps button for this venue; the next tap opens it (see the top
    // of toggleRoute()). Every venue on the map has coordinates; a pending
    // one never reaches this sheet's Directions button.
    const gmaps = v.links?.maps ||
      `https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}`;
    dirBtn.dataset.gmaps = gmaps;
    lbl.textContent = tr('Open in Google Maps');
    if (travelEl && e.reason === 'far') {
      travelEl.textContent = tr('Your phone puts you far from Vientiane, so there’s no route here.');
    }
  }
}

/* ---------- route drawing ---------- */
function updateUserMarker() {
  if (!state.userPos) return;
  // boot()'s silent geolocation request now runs while maplibre-gl.js is
  // still downloading, so a coarse fix can arrive before the map exists —
  // renderMarkersOnce() in initMap() calls this again once it does
  if (!state.map) return;
  if (state.userMarker) {
    state.userMarker.setLngLat([state.userPos.lng, state.userPos.lat]);
    return;
  }
  const el = document.createElement('div');
  el.className = 'user-dot';
  state.userMarker = new maplibregl.Marker({ element: el })
    .setLngLat([state.userPos.lng, state.userPos.lat])
    .addTo(state.map);
}

function routeCasingColor() {
  return state.theme === 'light' ? '#FFFCF5' : '#0B0910';
}

/* re-adds the route source/layers (and refreshes the casing colour) —
   split out from showRoute() so the style.load handler in initMap() can
   redraw the route after a theme change without re-running fitBounds.
   setStyle() (used on theme change) wipes any runtime-added sources/layers,
   so this can't just be a setPaintProperty call — the layers have to be able
   to not exist and get recreated. (It used to swap between two structurally
   unrelated styles, raster for night and vector for day; both are vector
   now, and setStyle still wipes runtime layers either way.) */
function drawRouteLayers(geometry) {
  const data = { type: 'Feature', geometry, properties: {} };
  if (state.map.getSource('route')) {
    state.map.getSource('route').setData(data);
  } else {
    state.map.addSource('route', { type: 'geojson', data });
    // casing underneath so the line reads on both light and dark tiles
    state.map.addLayer({
      id: 'route-casing', type: 'line', source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': routeCasingColor(), 'line-width': 8, 'line-opacity': .55 }
    });
    state.map.addLayer({
      id: 'route-line', type: 'line', source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#FF5A3C', 'line-width': 4 }
    });
  }
  if (state.map.getLayer('route-casing')) {
    state.map.setPaintProperty('route-casing', 'line-color', routeCasingColor());
  }
}

// frame the whole route, leaving room for the panel — split out from
// showRoute() so tapping #routeBar can re-frame without redrawing the layers
function frameRoute(geometry) {
  const b = new maplibregl.LngLatBounds();
  geometry.coordinates.forEach(c => b.extend(c));
  state.map.fitBounds(b, {
    padding: { top: 80, bottom: 80, right: 40, left: 40 + sheetCover() }
  });
}

function showRoute(geometry, venueId) {
  updateUserMarker();
  state.currentRouteGeometry = geometry;
  state.routeVenueId = venueId;   // makes the venue sticky — see goHome()
  updateMapPeek();
  drawRouteLayers(geometry);

  // routes can run well outside the normal city fence — lift it while shown,
  // clearRoute() puts it back
  state.map.setMaxBounds(null);
  state.map.setMinZoom(9);
  frameRoute(geometry);
}

// small persistent bar shown whenever a route is drawn — lives outside the
// sheet entirely (static markup in index.html) so it survives the venue
// sheet closing, the home sheet re-rendering, or the sheet collapsing.
// venueName is only passed on mobile (see toggleRoute()) — the venue detail
// is closed there, so nothing else on screen says where the route goes;
// desktop's docked sheet already shows that, so its bar stays label-only.
function showRouteBar(label, venueName) {
  const bar = document.getElementById('routeBar');
  document.getElementById('routeBarLabel').textContent = venueName ? `${label} · ${venueName}` : label;
  bar.hidden = false;
}

function hideRouteBar() {
  const bar = document.getElementById('routeBar');
  if (bar) bar.hidden = true;
}

function bindRouteBar() {
  const bar = document.getElementById('routeBar');
  bar.addEventListener('click', (e) => {
    if (e.target.closest('#routeBarClose')) { clearRoute(); return; }
    // mobile: the venue detail is closed while a route shows (see
    // toggleRoute()), so there's nowhere else to re-open it from — tapping
    // the bar reopens it. Desktop's sheet is already open alongside the
    // map, so it keeps the old re-frame-on-tap behaviour instead.
    if (isMobile() && state.routeVenueId) { openVenue(state.routeVenueId); return; }
    if (state.currentRouteGeometry) frameRoute(state.currentRouteGeometry);
  });
}

// shown once, only if boot()'s map-load race times out — static markup in
// index.html, a persistent sibling of #sheetInner so it survives every
// setSheet() re-render until the user dismisses it
function showMapWarning() {
  const el = document.getElementById('mapWarning');
  if (el) el.hidden = false;
}

function bindMapWarning() {
  document.getElementById('mapWarningClose')?.addEventListener('click', () => {
    document.getElementById('mapWarning').hidden = true;
  });
}

// shown when /api/venues had to fall back to the bundled data/venues.json
// mirror (see functions/api/venues.js) because the live D1 query failed —
// same persistent-sibling-of-#sheetInner pattern as showMapWarning() above
function showStaleWarning() {
  const el = document.getElementById('staleWarning');
  if (el) el.hidden = false;
}

/* #mapWarning says "the list still works", which is true and enough while
   the list is the thing on screen. On mobile it is NOT enough, because
   tapping Map hides #sheet entirely (see setMobileScreen()) — and #mapWarning
   lives inside #sheet, so the one sentence explaining the empty screen is
   hidden along with it. Measured with maplibre-gl.js 404ing: the Map tab was
   a completely blank viewport, no map, no list, no text, with only the
   bottom nav to get out of it.
   This writes into #map itself, which is the element that is actually empty,
   so it survives the sheet being hidden and needs no new markup in
   index.html. Only ever called when there is no map at all — a map that
   loaded but whose TILES failed still draws its own canvas, its markers and
   its attribution, and #mapWarning is the right (and only) notice for
   that. */
function showMapUnavailable() {
  const el = document.getElementById('map');
  if (!el || el.querySelector('.map-unavailable')) return;
  el.innerHTML = `
    <div class="map-unavailable">
      <div class="map-unavailable-h">${tr("The map didn't load")}</div>
      <div>${tr('This is usually the connection. The venue list still works — tap Home.')}</div>
    </div>`;
}

function bindStaleWarning() {
  document.getElementById('staleWarningClose')?.addEventListener('click', () => {
    document.getElementById('staleWarning').hidden = true;
  });
}

/* The only total failure this app has: neither data/venues.json nor
   /api/venues could be read, so there is no venue list at all. Not a
   dismissible banner like the two above — those sit alongside content that
   still works, and there is none here. It replaces the list, because the
   list is what is missing.
   Written because boot()'s catch used to be `console.error` and nothing
   else: every path into it ended with the splash lifting on an empty screen
   and no way to tell whether the app was broken or Vientiane was. CLAUDE.md
   records this exact outcome happening in production twice. A user staring
   at a blank sheet cannot open a console, and cannot know that reloading is
   worth trying.
   No auto-retry: both sources have already failed once, a silent loop would
   hammer a Worker that is probably already unwell, and the honest control
   for "this may just be your connection" is a button the person chooses to
   press. */
function showDataFailure() {
  const inner = document.getElementById('sheetInner');
  if (!inner) return;
  inner.innerHTML = `
    <div class="sec-empty" style="padding:38px 8px;">
      <div class="sec-empty-ico" data-empty-svg></div>
      <div style="font-weight:700;margin-bottom:6px;">${tr("Couldn't load any venues")}</div>
      <div>${tr('This is usually the connection. Nothing is lost — try again.')}</div>
      <button type="button" id="dataFailRetry" class="btn btn-go" style="margin:16px auto 0;max-width:220px;">${tr('Try again')}</button>
    </div>`;
  // same helper every other empty state uses; it is document-wide and
  // fire-and-forget, so a slow assets/404.svg cannot hold this message up
  injectEmptyIcons();
  document.getElementById('dataFailRetry')?.addEventListener('click', () => location.reload());
}

function clearRoute() {
  state.currentRouteGeometry = null;
  state.routeVenueId = null;
  requestAnimationFrame(updateMapPeek);
  state.routeLabel = null;
  state.map.setMaxBounds(MAP_BOUNDS.maxBounds);
  state.map.setMinZoom(MAP_BOUNDS.minZoom);
  ['route-line', 'route-casing'].forEach(id => {
    if (state.map.getLayer(id)) state.map.removeLayer(id);
  });
  if (state.map.getSource('route')) state.map.removeSource('route');
  hideRouteBar();
  const dirBtn = document.getElementById('dirBtn');
  if (dirBtn && dirBtn.dataset.showing === '1') {
    dirBtn.dataset.showing = '';
    document.getElementById('dirLbl').textContent = tr('Directions');
    const attr = document.getElementById('routeAttribution');
    if (attr) attr.innerHTML = '';
  }
}

async function doCheckin(v) {
  const btn = document.getElementById('checkinBtn');
  if (btn) { btn.disabled = true; document.getElementById('checkinLabel').textContent = tr('Checking in…'); }
  try {
    const res = await apiFetch('/api/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ venue_id: v.id, lat: state.userPos.lat, lng: state.userPos.lng }),
    });
    const data = await res.json();
    if (res.status === 401 || data.need_auth) {
      document.getElementById('checkinLabel').textContent = tr('Sign in to check in');
      if (btn) btn.disabled = false;
      openFlameSheet();
    } else if (data.ok) {
      const afterVisited = data.visited_venue_ids || [];
      const beforeVisited = data.first_visit ? afterVisited.filter(id => id !== v.id) : afterVisited;
      const toCounts = ids => Object.fromEntries(ids.map(id => [id, 1]));
      const itemsBefore = earnedItems(toCounts(beforeVisited)).map(it => it.id);
      data.new_items = earnedItems(toCounts(afterVisited)).filter(it => !itemsBefore.includes(it.id));
      data.venue_id = v.id;
      state.myCounts = { ...(state.myCounts || {}), [v.id]: (state.myCounts?.[v.id] || 0) + 1 };
      // for "How is it right now?" on the venue page (3 hours) and the
      // regulars line, without waiting for /api/me again
      state.myLast = { ...(state.myLast || {}), [v.id]: data.checkin_at || new Date().toISOString() };
      if (state.me && Number.isFinite(data.visits_180)) {
        state.me.visits_180 = { ...(state.me.visits_180 || {}), [v.id]: data.visits_180 };
        if (data.became_regular && !(state.me.regular_venues || []).includes(v.id)) {
          state.me.regular_venues = [...(state.me.regular_venues || []), v.id];
        }
      }
      showCelebration(data);
    } else if (data.already) {
      document.getElementById('checkinLabel').textContent = tr('Already checked in tonight');
    } else if (data.too_far) {
      if (Number.isFinite(data.radius_m)) state.checkinRadiusM = data.radius_m;
      document.getElementById('checkinLabel').textContent = tr('Too far to check in');
    } else if (data.closed) {
      document.getElementById('checkinLabel').textContent = tr(data.message || 'that place is closed right now');
    } else if (data.same_spot) {
      document.getElementById('checkinLabel').textContent = tr(data.message || "you haven't moved since your last check-in");
    } else if (data.limit) {
      // functions/api/checkin.js's nightly cap. Had no branch, so it fell to
      // the else below — "Check-in failed, try again" with the button
      // re-enabled, inviting a retry the server will refuse every time.
      document.getElementById('checkinLabel').textContent = tr(data.message || 'check-in limit reached for tonight');
    } else {
      document.getElementById('checkinLabel').textContent = tr('Check-in failed, try again');
      if (btn) btn.disabled = false;
    }
  } catch (e) {
    document.getElementById('checkinLabel').textContent = tr('Connection error, try again');
    if (btn) btn.disabled = false;
  }
}

function showCelebration(data) {
  const stageLabels = STAGE_LABELS;
  const hasNewBadges = data.new_badges?.length > 0;
  const ov = document.createElement('div');
  ov.className = 'celebrate';
  ov.innerHTML = `
    <div class="cel-card">
      <img class="cel-flame cel-phai" src="assets/mascot/phai-delighted.svg" alt="" width="200" height="240" draggable="false">
      <div class="cel-title">${tr('Checked in!')}</div>
      <div class="cel-venue">${esc(data.venue)}</div>
      <div class="cel-embers"><span class="cel-num" data-target="${data.embers_earned}">0</span><span class="cel-unit">${tr('embers')}</span></div>
      ${hasNewBadges ? '<div class="cel-badge-unlock" data-badge-svg></div>' : ''}
      <div class="cel-rows">
        <div class="cel-row"><span>${tr('Streak')}</span><b>${plural(data.streak_months, 'month', 'months')}</b></div>
        <div class="cel-row"><span>${tr('Your flame')}</span><b>${stageLabels[data.phai_stage]||data.phai_stage}</b></div>
        ${data.heat_level && data.heat_level !== data.prev_heat_level ? `<div class="cel-row"><span>${tr('Heat')}</span><b>${cap(tr(data.heat_level))}</b></div>` : ''}
        ${data.first_visit ? `<div class="cel-row cel-new"><span>${tr('First visit here')}</span><b>${tr('+bonus')}</b></div>` : `<div class="cel-row"><span>${tr('Visits here')}</span><b>${data.venue_checkins}</b></div>`}
        ${data.became_regular ? `<div class="cel-row cel-new"><span>${tr("You're a regular here now")}</span><b>${tr('Regular')}</b></div>`
          : data.visits_180 >= 2 && data.visits_180 < 5 ? `<div class="cel-row"><span>${tr('To be a regular')}</span><b>${plural(5 - data.visits_180, 'more visit', 'more visits')}</b></div>` : ''}
        ${data.new_badges?.length ? data.new_badges.map(b =>
          `<div class="cel-row cel-badge"><span class="cel-badge-label">${badgeIcon(b, 16)}${esc(badgeNameL(b))}</span><b>${tr('unlocked')}</b></div>`
        ).join('') : ''}
        ${data.new_items?.length ? data.new_items.map(it =>
          `<div class="cel-row cel-badge"><span>${tr('{item} unlocked', { item: esc(pickLang(it.name, it.name_lo)) })}</span><b>${tr('new')}</b></div>`
        ).join('') : ''}
      </div>
      ${data.challenge_done ? `<div class="cel-challenge">${tr('Monthly challenge done')} · <b>+${data.challenge_done.embers}</b><span>${esc(pickLang(data.challenge_done.title, data.challenge_done.title_lo))}</span></div>` : ''}
      ${data.capped ? `<div class="cel-capped">${tr('daily ember cap reached — check-in still counted')}</div>` : ''}
      ${data.venue_id ? vibeAskHtml(data.venue_id) : ''}
      <button class="btn cel-done">${tr('Nice')}</button>
      <div class="cel-confetti" data-confetti-svg></div>
    </div>`;
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
  if (data.venue_id) bindVibeAsk(ov, data.venue_id);
  confettiSvg().then(html => {
    const el = ov.querySelector('[data-confetti-svg]');
    if (el) playOnceInto(el, html);
  });
  if (hasNewBadges) {
    badgeUnlockSvg().then(html => {
      const el = ov.querySelector('[data-badge-svg]');
      if (el) playOnceInto(el, html);
    });
  }
  // count-up
  const num = ov.querySelector('.cel-num');
  const target = +num.dataset.target;
  let n = 0;
  const step = Math.max(1, Math.round(target/20));
  const t = setInterval(() => { n = Math.min(target, n+step); num.textContent = n; if (n>=target) clearInterval(t); }, 40);
  // to You, not Home: the flame this check-in just fed, the streak and any
  // badge it just unlocked all live there, and the celebration is the one
  // moment someone is sure to want to look. Home was the old destination.
  ov.querySelector('.cel-done').addEventListener('click', () => {
    ov.classList.remove('show');
    setTimeout(() => ov.remove(), 300);
    closeLightbox();
    if (state.map) clearRoute();
    // "How was it?" while it's fresh — unless it's already been rated
    const next = () => {
      if (data.venue_id && !state.myReactions?.[data.venue_id]) askHowWasIt(data.venue_id, openFlameSheet);
      else openFlameSheet();
    };
    // the first time someone becomes a regular anywhere: show their name?
    // (show_regular is null before migration 020 — then never ask)
    let asked = false;
    try { asked = localStorage.getItem(REG_ASKED_KEY) === '1'; } catch (e) {}
    if (data.became_regular && data.show_regular === false && !asked) askRegularVisibility(data.venue, next);
    else next();
  });
}

/* ---------- helpers ---------- */
// module-level (not local to initSheetDrag) so changeFilterAnimated() can
// also clear them once a committed swipe finishes settling — see endGesture()
let dragging = false;
let axis = null;                         // null (undecided) | 'x' | 'y' | 'none'

// clears all touch-gesture state. Called on every gesture exit path —
// touchend, touchcancel, defensively at the top of touchstart, and once a
// committed swipe settles — so a stray touchcancel, a second finger landing
// mid-drag, or a backgrounded tab can never leave #sheet stuck at
// overflow:hidden (the .dragging class) or the axis lock stuck at 'x'.
function endGesture() {
  dragging = false;
  axis = null;
  const sheet = document.getElementById('sheet');
  if (sheet) {
    sheet.classList.remove('dragging');
    sheet.style.transform = '';    // a cancelled vertical drag must not leave #sheet stuck mid-slide
  }
  const inner = document.getElementById('sheetInner');
  if (inner) {
    inner.classList.remove('swiping');
    inner.style.transform = '';
    inner.style.opacity = '';
  }
}

function initSheetDrag() {
  let startX = 0, startY = 0, startOffset = 0, offset = 0, dx = 0, startScrollTop = 0;
  const getSheet = () => document.getElementById('sheet');
  const maxOffset = () => Math.max(0, getSheet().offsetHeight - 84);

  // a drag may start from the handle always, from the title/subtitle only
  // when the list is scrolled to the top, or anywhere on a collapsed sheet
  // — except on mobile, where the collapse gesture has no meaning any more
  // now that Home/You are full screens (see the mobile screen-shell CSS):
  // without this, a vertical drag would still move #sheet via inline style
  // (which beats that CSS) and then spring back on release, reading as
  // broken. This only disables the vertical branch below — the horizontal
  // filter-swipe (axis === 'x') doesn't consult canDrag()/dragging at all.
  const canDrag = (e, sheet) => {
    if (window.innerWidth < 768) return false;
    if (e.target.closest('#sheetHandle')) return true;
    if (sheet.classList.contains('collapsed')) return true;
    if (sheet.scrollTop > 0) return false;
    // .s-subrow, not just .s-sub: the subhead now shares its row with the
    // weather widget, so the gap between them is the row's own box and a
    // drag starting there would otherwise fall through to "not a handle".
    return !!e.target.closest('.s-title, .s-subrow, .s-sub');
  };

  // horizontal filter-swipe only applies to the home list: not while a venue
  // detail or the avatar sheet is open (#sheet.expanded), not starting on a
  // horizontal scroller of its own (.hcards on desktop, .fire-rail — On
  // fire's mobile carousel — since Sleek item 24: both scroll themselves,
  // and a sideways drag inside one was reaching this handler and changing
  // the filter tab instead of scrolling the rail), and not on #sheetHandle
  // (vertical target). Both classes also carry touch-action: pan-x in
  // style.css so the browser cannot hand a diagonal drag up to #sheet
  // either — the exclusion and the touch-action are a pair, neither is
  // sufficient alone.
  // ...and not on the sticky chip bar itself. Since Sleek item 18 made the
  // chip labels bilingual the row is wider than a narrow phone (~344px and
  // below) and scrolls, and "Events" — the last chip — starts off-screen.
  // The bar already carries touch-action: pan-x (style.css), but this
  // handler was still claiming the drag and preventDefault()ing the native
  // pan, so the filter simply could not be reached on those phones. Being
  // able to scroll the control wins over being able to change tabs FROM the
  // control: the chips are tappable, and the swipe still works everywhere
  // else on the sheet.
  const canSwipeX = e => !sheet.classList.contains('expanded')
    && !e.target.closest('.hcards') && !e.target.closest('.fire-rail')
    && !e.target.closest('.feat-rail') && !e.target.closest('.theme-rail')
    && !e.target.closest('#sheet .chip-bar')
    && !e.target.closest('#sheetHandle');

  // touchstart/move/end are delegated on #sheet itself (a static element —
  // only its #sheetInner child's content is replaced on each render)
  const sheet = getSheet();

  sheet.addEventListener('touchstart', e => {
    if (window.innerWidth >= 768) return;
    if (e.touches.length > 1) { endGesture(); return; }   // a second finger mid-drag is a common way to strand this state
    endGesture();           // defensive: clear anything a missed touchend/touchcancel left behind
    dx = 0;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    startScrollTop = sheet.scrollTop;
    dragging = canDrag(e, sheet);
    if (dragging) {
      startOffset = sheet.classList.contains('collapsed') ? maxOffset() : 0;
      offset = startOffset;
      sheet.classList.add('dragging');
    }
  }, { passive: true });

  sheet.addEventListener('touchmove', e => {
    if (window.innerWidth >= 768) return;
    const t = e.touches[0];
    const moveX = t.clientX - startX;
    const moveY = t.clientY - startY;
    if (axis === null) {
      // vertical scrolling has to beat the filter-swipe: a thumb travelling up
      // or down naturally drifts sideways, and the old symmetric 12px test was
      // eager enough that the drift alone could lock 'x' and change the filter
      // mid-scroll. Two guards now — a 20px minimum on whichever axis is
      // currently winning (the gesture must be deliberate before it commits to
      // anything), and a 1.8x dominance ratio before 'x' may win at all.
      // Vertical needs no ratio: scrolling wins every tie, on purpose.
      const ax = Math.abs(moveX), ay = Math.abs(moveY);
      // 2.5x / 32px since Dec 18 2026 (was 1.8x / 20px): on a real phone a
      // thumb scrolling down still tripped the sideways filter swipe.
      const wantsX = ax >= ay * 2.5;
      if ((wantsX ? ax : ay) <= (wantsX ? 32 : 20)) return;
      axis = wantsX ? 'x' : 'y';
      if (axis === 'x' && !canSwipeX(e)) axis = 'none';
    }
    if (axis === 'y') {
      if (!dragging) return;
      offset = Math.min(maxOffset(), Math.max(0, startOffset + moveY));
      sheet.style.transform = `translateY(${offset}px)`;
    } else if (axis === 'x') {
      dx = moveX;
      if (!prefersReducedMotion()) {
        const inner = document.getElementById('sheetInner');
        const W = sheet.clientWidth;
        const order = filterOrder();
        const i = order.indexOf(state.filter || 'all');
        const atEnd = (dx < 0 && i === order.length - 1) || (dx > 0 && i === 0);
        const move = atEnd ? dx * 0.25 : dx;          // resistance at the ends
        inner.classList.add('swiping');
        inner.style.transform = `translateX(${move}px)`;
        inner.style.opacity = String(1 - Math.min(0.45, Math.abs(move) / W));
      }
    }
    // axis === 'none': let the touch fall through to native scrolling
    // (.hcards, .fire-rail)
  // Dec 19 2026: passive. This listener sits on #sheet, the list you scroll
  // on a phone, and a non-passive touchmove there makes the browser wait for
  // this function on every finger movement before it may scroll — with the
  // map and image decoding keeping the main thread busy, that wait is the
  // "sticky" scroll Kar kept feeling on real phones. Nothing here needs
  // preventDefault any more: #sheet is touch-action: pan-y, so the browser
  // never pans sideways and the filter swipe doesn't have to stop it, and
  // the vertical drag branch can't run (canDrag() is false under 768px and
  // the handler returns early at 768px and up).
  }, { passive: true });

  const onEnd = () => {
    if (axis === 'y' && dragging) {
      sheet.style.transform = '';        // hand control back to the class
      sheet.scrollTop = startScrollTop;  // in case any scroll slipped through
      toggleSheet(offset > maxOffset() / 2);
      endGesture();
    } else if (axis === 'x') {
      const order = filterOrder();
      const i = order.indexOf(state.filter || 'all');
      const atEnd = (dx < 0 && i === order.length - 1) || (dx > 0 && i === 0);
      const commit = Math.abs(dx) > 60 && !atEnd;
      if (prefersReducedMotion()) {
        if (commit) changeFilter(dx < 0 ? 1 : -1);      // instant switch, no follow/slide
        endGesture();
      } else if (commit) {
        // don't call endGesture() here — it would reset #sheetInner's
        // transform/opacity mid-flight and cut the exit/entry slide short.
        // changeFilterAnimated() clears the gesture state itself once the
        // swipe settles (see its own endGesture() call).
        changeFilterAnimated(dx < 0 ? 1 : -1);
      } else {
        changeFilterAnimated(0);         // snap back; synchronous, safe to clear right after
        endGesture();
      }
    } else {
      endGesture();
    }
  };
  sheet.addEventListener('touchend', onEnd);
  sheet.addEventListener('touchcancel', endGesture);
}

// order swiped through on mobile; does not wrap at the ends. Must match the
// chip order in index.html. Read through filterOrder(), which drops a type
// chip syncTypeChips() has hidden, so a swipe can't land on a hidden tab.
const FILTER_ORDER = ['all', ...Object.keys(VENUE_TYPE_META).filter(k => VENUE_TYPE_META[k].chip), 'event'];
const filterOrder = () => FILTER_ORDER.filter(k =>
  !chipBarEl.querySelector(`.chip[data-filter="${k}"]`)?.hidden);
const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/* scrollIntoView/scrollTo take their own behavior argument and ignore the
   CSS media query entirely, so the four chip-centring calls and the editor's
   scroll-to-photos were still animating under prefers-reduced-motion. The
   mood carousel (showMoodIntro()) already did this by hand with its own
   `reduced` flag; this is the same decision in one place. */
const scrollBehavior = () => prefersReducedMotion() ? 'auto' : 'smooth';

// instant switch, no animation — used for direct chip taps and for a
// committed swipe under prefers-reduced-motion
function changeFilter(dir) {
  const order = filterOrder();
  const next = order.indexOf(state.filter || 'all') + dir;
  if (next < 0 || next >= order.length) return;
  const chip = chipBarEl.querySelector(`.chip[data-filter="${order[next]}"]`);
  if (!chip) return;
  chip.click();
  chip.scrollIntoView({ inline: 'center', block: 'nearest', behavior: scrollBehavior() });
}

// dir: 0 snaps #sheetInner back to rest; ±1 carries it the rest of the way
// off-screen, swaps the filter, then flies the new content in from the
// opposite side. Mirrors changeFilter()'s indexing (dir>0 = next filter).
function changeFilterAnimated(dir) {
  const inner = document.getElementById('sheetInner');
  const sheet = document.getElementById('sheet');
  const W = sheet.clientWidth;
  inner.classList.remove('swiping');
  inner.classList.add('settling');
  inner.addEventListener('transitionend', () => inner.classList.remove('settling'), { once: true });

  if (!dir) {
    inner.style.transform = 'translateX(0)';
    inner.style.opacity = '1';
    return;
  }

  const order = filterOrder();
  const i = order.indexOf(state.filter || 'all');
  inner.style.transform = `translateX(${-dir * W * 0.35}px)`;
  inner.style.opacity = '0';
  setTimeout(() => {
    state.filter = order[i + dir];
    syncChipState();
    renderMarkers();
    renderHomeSheet();                 // re-renders into #sheetInner, resetting transform/opacity
    // .swiping, not .settling, for this jump to the fly-in start position —
    // .swiping's own transition:none is what keeps the snap instant (the
    // same reason the touchmove drag itself uses .swiping); .settling only
    // takes over next frame so the actual fly-in animates. Either way, the
    // class goes on in the same synchronous block as the transform, not
    // after — renderHomeSheet() just cleared both classes via setSheet(),
    // so leaving even one frame between them applied #sheetInner's real
    // transform with neither class present, which is a real (if narrow)
    // will-change gap even though it isn't the pinned-chip-bar bug.
    inner.classList.remove('settling');
    inner.classList.add('swiping');
    inner.style.transform = `translateX(${dir * W * 0.35}px)`;
    inner.style.opacity = '0';
    requestAnimationFrame(() => {
      inner.classList.remove('swiping');
      inner.classList.add('settling');
      inner.style.transform = 'translateX(0)';
      inner.style.opacity = '1';
    });
    // safety net (see endGesture()): clear the gesture state once the entry
    // settle finishes, unconditionally — not just on a clean transitionend.
    // A backgrounded tab pauses CSS transitions, so transitionend can simply
    // never fire; the fallback timer covers that. endGesture() is idempotent,
    // so both firing is harmless.
    const finishGesture = () => { inner.classList.remove('settling'); endGesture(); };
    inner.addEventListener('transitionend', finishGesture, { once: true });
    setTimeout(finishGesture, 300);
    const activeChip = chipBarEl.querySelector('.chip.on');
    if (activeChip) activeChip.scrollIntoView({ inline: 'center', block: 'nearest', behavior: scrollBehavior() });
  }, 200);
}

function toggleSheet(force) {
  const sh = document.getElementById('sheet');
  const collapsed = force !== undefined ? force : !sh.classList.contains('collapsed');
  sh.classList.toggle('collapsed', collapsed);
  localStorage.setItem('psd-sheet-collapsed', collapsed ? '1' : '0');
}

function setSheet(html) {
  closeVibePop(); // every render path routes through here — never leave a stale popup over fresh content
  const sheet = document.getElementById('sheet');
  sheet.classList.toggle('expanded', html.includes('data-venue-detail'));
  // #sheetHandle is a persistent sibling of #sheetInner (see index.html) —
  // only #sheetInner's content is replaced, so a horizontal filter-swipe
  // can animate it without fighting the sheet's own vertical scroll/
  // collapse transform. chipBar used to be a permanent sibling too; on
  // mobile Home it's now placed inside #sheetInner's own content (below
  // the greeting, above the first section — see renderHomeSheet()'s
  // #chipSlot marker) so it scrolls with the list, so it has to be
  // re-homed into the freshly-rendered markup below instead.
  const inner = document.getElementById('sheetInner');
  inner.innerHTML = html;
  // undo any in-progress swipe animation left over from changeFilterAnimated()
  inner.classList.remove('swiping', 'settling');
  inner.style.transform = '';
  inner.style.opacity = '';
  inner.classList.remove('anim');
  void inner.offsetWidth;
  // mobile Home/bar/cafe renders carry a #chipSlot placeholder; drop chipBar
  // in there. Every other render (venue detail, You, desktop) has no slot,
  // so falls back to placeChips()'s topbar/sheet-sibling placement.
  const chipSlot = isMobile() ? inner.querySelector('#chipSlot') : null;
  if (chipSlot) {
    chipSlot.replaceWith(chipBarEl);
    observeChipPin();
  } else {
    chipPinObserver?.disconnect();
    chipBarEl.classList.remove('pinned');
    placeChips();
  }
  inner.classList.add('anim');
  inner.querySelectorAll('[data-open-venue]').forEach(el =>
    el.addEventListener('click', () => openVenue(el.dataset.openVenue)));
  inner.querySelectorAll('[data-theme-list]').forEach(el =>
    el.addEventListener('click', () => openThemeList(el.dataset.themeList)));
  inner.querySelectorAll('[data-top-type]').forEach(el =>
    el.addEventListener('click', () => {
      state.topType = el.dataset.topType;
      const sh = document.getElementById('sheet');
      const y = sh ? sh.scrollTop : 0;
      renderHomeSheet();
      if (sh) sh.scrollTop = y;
    }));
  inner.querySelectorAll('[data-photo-tab]').forEach(el =>
    el.addEventListener('click', () => {
      state[el.dataset.tabKey] = el.dataset.photoTab;
      renderHomeSheet();
    }));
  inner.querySelectorAll('[data-cat]').forEach(el =>
    el.addEventListener('click', () =>
      chipBarEl.querySelector(`.chip[data-filter="${el.dataset.cat}"]`)?.click()));
  inner.querySelector('[data-provinces]')?.addEventListener('click', openProvinces);
  inner.querySelector('[data-list-free]')?.addEventListener('click', e => openListVenue(e.currentTarget));
  initFeatureBanner(inner);
  observeSearchPin();
  watchWeave();
  inner.querySelectorAll('[data-see-all]').forEach(el =>
    el.addEventListener('click', () =>
      chipBarEl.querySelector(`.chip[data-filter="${el.dataset.seeAll}"]`)?.click()));
  inner.querySelectorAll('[data-dist]').forEach(el =>
    el.addEventListener('click', () => {
      state.distanceFilterM = el.dataset.dist === '' ? null : Number(el.dataset.dist);
      renderHomeSheet();
    }));
  inner.querySelectorAll('[data-mood-relink]').forEach(el =>
    el.addEventListener('click', () => showMoodIntro({ startAtMood: true })));
  inner.querySelectorAll('[data-wheel]').forEach(el =>
    el.addEventListener('click', () => openWheel({ filter: state.filter })));
  inner.querySelectorAll('[data-open-only]').forEach(el =>
    el.addEventListener('click', () => {
      state.openOnly = !state.openOnly;
      // re-render in place: the All places toggle sits far down Home, and a
      // re-render that jumped back to the top would lose the list it changed
      const sh = document.getElementById('sheet');
      const y = sh ? sh.scrollTop : 0;
      renderHomeSheet();
      const anchor = el.dataset.anchor && document.getElementById(el.dataset.anchor);
      if (sh && anchor) sh.scrollTop = anchor.offsetTop;
      else if (sh) sh.scrollTop = y;
    }));
  inner.querySelectorAll('[data-save]').forEach(el =>
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const on = toggleSaved(el.dataset.save);
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', String(on));
      el.setAttribute('aria-label', on ? tr('Remove from saved') : tr('Save this place'));
      el.innerHTML = icoHeart(18, on);
      if (on) restartAnim(el, 'pop');
      showToast(on ? tr('Saved — it’s at the top of Home') : tr('Removed from saved'));
    }));
  inner.querySelectorAll('[data-home]').forEach(el =>
    el.addEventListener('click', () => {
      // the venue detail's back arrow / close button. On mobile it returns to
      // whichever screen the venue was opened over (Home, Map or You) rather
      // than always Home — see leaveVenue(). Desktop has no such screens and
      // always goes Home, but it goes there THROUGH leaveVenue() too: that is
      // the one function that knows what a venue put on screen and has to be
      // torn down with it (the photo lightbox included — see its
      // closeLightbox() call). The desktop branch used to fall through to the
      // generic renderHomeSheet() below instead, which is why closing a venue
      // on desktop left the lightbox covering the list; the fix is this
      // routing, not a second closeLightbox() call to keep in sync with the
      // first. state.screenBeforeVenue is deliberately not consulted off
      // mobile: a venue opened below the breakpoint and closed after a resize
      // could have it set to 'map' or 'you', neither of which desktop renders.
      // Every other data-home button (the sign-in prompt's and flame sheet's
      // "Done") is not a venue view, so it still means plain "go home".
      if (state.sheetView.type === 'venue') {
        leaveVenue(isMobile() ? (state.screenBeforeVenue || 'home') : 'home');
        return;
      }
      stopTracking();
      if (state.map) clearRoute();     // explicit "leave this sheet" action — the route dies with it
      renderHomeSheet();
    }));
}

/* a type chip with no venues behind it is a tab that can only ever say
   "Nothing here right now" — hide it rather than ship a dead end. This is
   what lets the restaurant plumbing merge before the first restaurant is
   entered: the chip appears on its own once one exists. Applies to every
   type chip, so a bar/café list that ever empties out gets the same. If the
   current filter's chip just disappeared, fall back to All. */
function syncTypeChips() {
  /* every chip lookup in this file reads chipBarEl, never document: since
     the All tab shows category tiles instead of the chip row, the bar is
     detached from the page on mobile All, and document.querySelectorAll()
     would silently skip it — the active chip would stop tracking the
     filter, and a hidden Restaurants chip would count as visible. */
  for (const ch of chipBarEl.querySelectorAll('.chip')) {
    if (!VENUE_TYPE_META[ch.dataset.filter]) continue;
    ch.hidden = !state.venues.some(v => v.type === ch.dataset.filter);
    if (ch.hidden && state.filter === ch.dataset.filter) state.filter = 'all';
  }
}

function syncChipState() {
  chipBarEl.querySelectorAll('.chip').forEach(c =>
    c.classList.toggle('on', c.dataset.filter === (state.filter || 'all')));
}

function bindChips() {
  chipBarEl.querySelectorAll('.chip').forEach(ch => {
    ch.addEventListener('click', () => {
      // desktop shows the chip row beside an open owner form
      if (typeof edBlocksLeave === 'function' && edBlocksLeave(() => ch.click())) return;
      state.filter = ch.dataset.filter;
      syncChipState();
      // a filter change is an explicit "browse elsewhere" action — return to
      // the home list regardless of what the sheet currently shows, and treat
      // a sticky routed venue (state.routeVenueId) the same as pressing back
      state.selectedId = null;
      if (state.map) clearRoute();
      closeLightbox();   // body-level overlay, survives the re-render — see goHome()
      renderHomeSheet();
      updateSelection();
      renderMarkers();
      const sheet = document.getElementById('sheet');
      if (sheet.classList.contains('collapsed')) toggleSheet(false);
      // keep the tapped chip in view within the scrollable chip row itself —
      // same { inline, block: 'nearest' } shape used after a swipe-driven
      // filter change (see changeFilterAnimated()) so a chip near either
      // edge doesn't get left half-hidden
      ch.scrollIntoView({ inline: 'center', block: 'nearest', behavior: scrollBehavior() });
    });
  });
}

/* short labels so the pill's width barely moves between states — "located"
   reuses "near me" and relies on .is-on (colour) to read as active */
const LOCATE_LABELS = {
  idle: tr('near me'),
  locating: tr('finding you'),
  located: tr('near me'),
  blocked: tr('location off'),
  timeout: tr('try again'),
  unavailable: tr('no signal'),
  // every state.geoError value needs a key here — see the list on
  // requestLocation(). 'failed' was missing, and because the lookup falls
  // back to `idle`, a location attempt that threw put the pill back to
  // "near me", which is what it says when nothing has been tried at all.
  failed: tr('try again'),
  // unreachable in practice (the pill hides itself when there is no
  // geolocation API) but present so the set is complete rather than
  // complete-by-accident
  unsupported: tr('no location'),
};

// reads state.userPos/state.geoError directly rather than taking an explicit
// state argument, so requestLocation() can call it after updating state
// without both places needing to agree on a status string
function updateLocatePill() {
  const btn = document.getElementById('locateBtn');
  const lbl = document.getElementById('locateLabel');
  if (!btn || !lbl) return;
  if (!hasGeolocation()) { btn.hidden = true; return; }
  btn.hidden = false;
  const key = state.userPos ? 'located' : (state.geoError || 'idle');
  lbl.textContent = LOCATE_LABELS[key] || LOCATE_LABELS.idle;
  btn.classList.toggle('is-on', !!state.userPos);
}

// shown after a retry comes back blocked — the browser won't re-prompt once
// denied, so getCurrentPosition just fails silently; explain how to fix it
function showLocationBlockedMessage() {
  toggleSheet(false);
  setSheet(`
    <div class="s-sub" style="text-align:center;padding:30px 14px;">
      ${tr('Location is blocked for this site.')}<br>
      ${tr('Tap the padlock next to the address bar → Permissions → Location → Allow, then reload.')}
    </div>
  `);
}

function bindLocate() {
  updateLocatePill();      // initial state — also hides the pill if unsupported
  watchGeoPermission();
  document.getElementById('locateBtn').addEventListener('click', async () => {
    // always retry, even after a previous 'blocked' result — permission may
    // have been granted since, and getCurrentPosition is the only way to know
    state.geoError = null;
    document.getElementById('locateLabel').textContent = LOCATE_LABELS.locating;
    const pos = await requestLocation();
    if (pos) {
      // same reason as openVenue()'s flyTo: no map is a supported state, and
      // without the guard a successful fix on a map-less load threw here and
      // took the updateCheckinButton() call below down with it — so the pill
      // would go green while the check-in button stayed on "Enable location"
      if (state.map) state.map.flyTo({ center: [pos.lng, pos.lat], zoom: 15, offset: [sheetCover() / 2, 0] });
    } else if (state.geoError === 'blocked') {
      showLocationBlockedMessage();
    }
    if (state.selectedId) {
      const v = venueById(state.selectedId);
      if (v) refreshVenueLocationUi(v);
    }
  });
}

// notices the moment the user flips the browser permission, without needing
// a reload — Chrome/Firefox support 'geolocation' as a permissions descriptor
async function watchGeoPermission() {
  if (!navigator.permissions) return;
  try {
    const p = await navigator.permissions.query({ name: 'geolocation' });
    p.addEventListener('change', () => {
      if (p.state === 'granted') { state.geoError = null; requestLocation(); }
      else updateLocatePill();
    });
  } catch (e) { /* permissions API not queryable for geolocation in this browser */ }
}

/* ---------- tracking mode ---------- */
/* kept for phase 2 check-in radius — no UI currently calls this */
function startTracking(v) {
  if (!navigator.geolocation) return;
  stopTracking();
  state.tracking = v.id;
  state.trackWatchId = navigator.geolocation.watchPosition(
    pos => updateTrack(v, { lat: pos.coords.latitude, lng: pos.coords.longitude }),
    () => stopTracking(),
    { enableHighAccuracy: true }
  );
  const chip = document.getElementById('trackChip');
  if (chip) {
    chip.classList.add('on');
    chip.textContent = tr('locating…');
    chip.onclick = stopTracking;
  }
}

function updateTrack(v, pos) {
  state.userPos = pos;
  const m = haversine(pos, v);
  const chip = document.getElementById('trackChip');
  if (chip) {
    chip.textContent = `🔥 ${tr('{d} to {name} — tap to stop', { d: fmtDist(m), name: v.short_name || v.name })}`;
  }
  const line = {
    type: 'Feature',
    geometry: { type: 'LineString',
      coordinates: [[pos.lng, pos.lat], [v.lng, v.lat]] },
  };
  if (state.map.getSource('trackline')) {
    state.map.getSource('trackline').setData(line);
  } else {
    state.map.addSource('trackline', { type: 'geojson', data: line });
    state.map.addLayer({
      id: 'trackline', type: 'line', source: 'trackline',
      paint: { 'line-color': '#FF5A3C', 'line-width': 3, 'line-dasharray': [1.5, 1.5] },
    });
  }
  state.map.fitBounds([[pos.lng, pos.lat], [v.lng, v.lat]], { padding: { top: 90, bottom: 90, right: 90, left: 90 + sheetCover() }, maxZoom: 16 });
}

function stopTracking() {
  if (state.trackWatchId !== null) navigator.geolocation.clearWatch(state.trackWatchId);
  state.trackWatchId = null;
  state.tracking = null;
  const chip = document.getElementById('trackChip');
  if (chip) chip.classList.remove('on');
  if (state.map && state.map.getLayer('trackline')) {
    state.map.removeLayer('trackline');
    state.map.removeSource('trackline');
  }
}

function haversine(a, b) {
  const R = 6371000, rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
const fmtDist = m => m < 1000 ? tr('{n} m', { n: Math.round(m / 10) * 10 }) : tr('{n} km', { n: (m / 1000).toFixed(1) });

const venueById = id => state.venues.find(v => v.id === id);
/* the date test is repeated here even though boot() already dropped every
   past event out of state.events. That filter runs once, at load, against
   todayISO() as it was at load — so a tab left open across midnight (a phone
   in a pocket from 11pm to 1am is the whole point of this app) still has
   yesterday's event sitting in state.events. Home re-derives its own
   `today` on every render, so the Tonight and Upcoming sections drop it on
   their own; the venue sheet read this list raw and would have gone on
   showing a finished event, labelled TONIGHT, until someone reloaded. */
const venueEvents = id => state.events.filter(ev => ev.venue_id === id && !eventExpired(ev));

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const isPast = dateStr => dateStr < todayISO();

/* ---------- repeating events ----------
   A weekly fixture is one record, not fifty-two. Make Friends runs every
   Thursday at Corebeer and the Felicia X live lineup plays Fri/Sat/Sun at
   Status; both were already in data/events.json saying so in their `short`
   line, and both had already silently expired, because a single `date` can
   only ever be true once. The recurrence now lives in a field the app reads:

     "repeat": { "weekly": ["fri", "sat", "sun"], "until": null }

     weekly  DAYS codes ('sun'..'sat'). Missing, empty or not an array means
             the event does not repeat and `date` is the only date it has —
             every existing event is that case and none of them changed.
     until   ISO date of the last occurrence, or null for open-ended.

   `date` does NOT move. It stays the occurrence that source_url actually
   verified, so the provenance of a fixture is still a real night somebody
   checked, and a repeat that has not started yet still shows its true first
   date rather than jumping to this week.

   `until: null` is open-ended, and that is the part to be careful with: a
   repeat is a claim about the FUTURE, and nothing in this file can keep it
   true. A weekly night that quietly stops will go on rendering until someone
   re-checks the source and sets `until`. That is the same trade the app
   already makes for hours (which also go stale silently) and it is why the
   `until` field exists at all — see the note in data/events.json. It is not
   a reason to guess an end date: a wrong `until` hides a night that is still
   running, which is worse than showing one that ended last week. */
/* DAYS is the venue-hours weekday vocabulary further up (openStatus() reads
   v.hours.mon, v.hours.tue...). Reused here rather than copied: it is the
   same seven codes in the same Date.getDay() order, and a second private
   copy is the shape of bug this codebase keeps producing. If DAYS ever has
   to change for hours, this reads it too. */
const repeatDays = ev => (Array.isArray(ev.repeat?.weekly) ? ev.repeat.weekly : [])
  .map(d => DAYS.indexOf(String(d).slice(0, 3).toLowerCase()))
  .filter(i => i >= 0);

const shiftISO = (iso, n) => {
  const d = new Date(iso + 'T00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/* the date an event should be SHOWN as. For a one-off that is just `date`,
   past or not — eventExpired() is what decides whether it is shown at all,
   exactly as isPast() did before. For a repeat it is the next matching
   weekday on or after today, never earlier than `date`, or null once
   `until` has gone by. Recomputed on every call rather than cached on the
   record, for the same reason venueEvents() re-tests the date: a phone left
   open from 11pm to 1am must not keep yesterday's answer. */
function eventDate(ev) {
  const days = repeatDays(ev);
  if (!days.length) return ev.date;
  const today = todayISO();
  const from = ev.date > today ? ev.date : today;
  const startDow = new Date(from + 'T00:00').getDay();
  for (let i = 0; i < 7; i++) {
    if (!days.includes((startDow + i) % 7)) continue;
    const iso = shiftISO(from, i);
    return (ev.repeat?.until && iso > ev.repeat.until) ? null : iso;
  }
  return null;
}

const eventExpired = ev => {
  const d = eventDate(ev);
  return d == null || d < todayISO();
};

const fmtDate = iso => {
  const d = new Date(iso + 'T00:00');
  return LANG === 'lo' ? fmtDateL(d, { weekday: true }) : fmtDateL(d, { weekday: true }).toUpperCase();
};
const fmtPrice = p => p === 0 ? tr('free') : p == null ? tr('price tbc') : tr('{k}k kip', { k: p / 1000 });
const fmtKip = n => '₭' + n.toLocaleString('en-US');

const isNight = () => new Date().getHours() >= 17;

const dayGreeting = () => {
  const day = new Date().getDay();
  if (LANG === 'lo') return `${isNight() ? 'ຄືນ' : 'ວັນ'}${DAYS_LO[day]}`;
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `${names[day]} ${isNight() ? 'night' : ''}`.trim();
};

// Sleek item 8: a small bilingual greeting above the Home headline. The Lao
// half is the plain all-purpose ສະບາຍດີ rather than a time-of-day form —
// that is what the mockup shows, and it is the one greeting that cannot be
// wrong at any hour; only the English half moves with the clock. The
// afternoon/evening cut is 17:00, the same hour isNight() uses, so the
// eyebrow and the headline beneath it never disagree about which it is.
const greetEyebrowHtml = () => {
  const h = new Date().getHours();
  const en = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return `<div class="s-eyebrow">${LANG === 'lo' ? '<span class="lao">ສະບາຍດີ</span>' : en}</div>`;
};

/* first letter up, rest untouched. Was declared inside statusPillHtml();
   lifted here when showCelebration() needed the same thing for heat_level,
   so the two can't capitalise differently. */
const cap = s => String(s ?? '').charAt(0).toUpperCase() + String(s ?? '').slice(1);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

boot();
