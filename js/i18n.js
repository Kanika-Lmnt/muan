/* ---------- Languages (Dec 2026) ----------
   Lao is the default; English is one tap away on the flag in the top
   corner. The choice is kept in localStorage ('psd-lang'), and ?lang=en /
   ?lang=lo in a link overrides it (that also saves it).

   How strings work: the code keeps its English, wrapped in tr() (not t():
   app.js already uses t as a local name in many places):
       tr('Directions')                         → 'ເສັ້ນທາງ' in Lao
       tr('{n} places open', { n: 4 })         → placeholders in {braces}
   js/lo.js maps each English string to its Lao. A string with no Lao entry
   falls back to its English, so a missing translation shows English rather
   than breaking anything — in Lao mode those are collected in
   window.__i18nMissing so they're easy to find (type it in the console).

   Switching language reloads the page: everything is rendered from
   templates at load, so a reload is the one way to be sure nothing is left
   in the old language. Venue names and descriptions are data, not UI: they
   come from the venue's own *_lo fields where it has them.

   This file loads before js/app.js (index.html) and is a classic script, so
   t, LANG and the helpers below are globals. */
(function () {
  var KEY = 'psd-lang';
  var lang = null;
  try { lang = localStorage.getItem(KEY); } catch (e) {}
  try {
    var q = new URLSearchParams(location.search).get('lang');
    if (q === 'en' || q === 'lo') { lang = q; localStorage.setItem(KEY, q); }
  } catch (e) {}
  if (lang !== 'en') lang = 'lo';
  window.LANG = lang;
  document.documentElement.lang = lang;

  var LO = window.LO_STRINGS || {};
  var missing = window.__i18nMissing = new Set();

  function fill(s, vars) {
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? vars[k] : m; });
  }
  window.tr = function (en, vars) {
    if (lang === 'lo') {
      var lo = LO[en];
      if (lo != null) return fill(lo, vars);
      missing.add(en);
    }
    return fill(en, vars);
  };
  // pick between two strings you already have, e.g. data with a *_lo field
  window.pickLang = function (en, lo) { return lang === 'lo' && lo ? lo : en; };

  window.setLang = function (l) {
    try { localStorage.setItem(KEY, l); } catch (e) {}
    var u = new URL(location.href);
    u.searchParams.delete('lang');
    location.replace(u.toString());
  };

  /* Dates and times. Lao uses the 24-hour clock in writing ("23:30"), and
     month and weekday names below rather than the browser's Intl data,
     which some older Android WebViews don't carry for Lao. */
  var MONTHS_LO = ['ມັງກອນ', 'ກຸມພາ', 'ມີນາ', 'ເມສາ', 'ພຶດສະພາ', 'ມິຖຸນາ', 'ກໍລະກົດ', 'ສິງຫາ', 'ກັນຍາ', 'ຕຸລາ', 'ພະຈິກ', 'ທັນວາ'];
  var DAYS_LO = ['ອາທິດ', 'ຈັນ', 'ອັງຄານ', 'ພຸດ', 'ພະຫັດ', 'ສຸກ', 'ເສົາ']; // Sunday first, like getDay()
  window.DAYS_LO = DAYS_LO;
  // opts: { weekday: true, year: true }
  window.fmtDateL = function (d, opts) {
    opts = opts || {};
    if (lang === 'lo') {
      var s = d.getDate() + ' ' + MONTHS_LO[d.getMonth()] + (opts.year ? ' ' + d.getFullYear() : '');
      return opts.weekday ? DAYS_LO[d.getDay()] + ' ' + s : s;
    }
    var o = { day: 'numeric', month: 'short' };
    if (opts.year) o.year = 'numeric';
    if (opts.weekday) o.weekday = 'short';
    return d.toLocaleDateString('en-GB', o);
  };
  window.monthNameL = function (i, short) {
    if (lang === 'lo') return MONTHS_LO[i];
    return new Date(2000, i, 1).toLocaleDateString('en-GB', { month: short ? 'short' : 'long' });
  };
  // minutes since midnight → "8 pm" / "11:30 pm" in English, "20:00" / "23:30" in Lao
  window.clockL = function (m) {
    var h = Math.floor(m / 60) % 24, mm = m % 60;
    if (lang === 'lo') return h + ':' + String(mm).padStart(2, '0');
    var ap = h >= 12 ? 'pm' : 'am', hh = h % 12 === 0 ? 12 : h % 12;
    return mm ? hh + ':' + String(mm).padStart(2, '0') + ' ' + ap : hh + ' ' + ap;
  };

  /* The flag button. It shows the flag of the language you'd switch TO, with
     its name, so a visitor who can't read the current one can still find
     it. Inline SVG, not emoji: Windows draws flag emoji as two letters. */
  var FLAG_LA = '<svg viewBox="0 0 30 20" width="22" height="15" aria-hidden="true"><rect width="30" height="20" fill="#CE1126"/><rect y="5" width="30" height="10" fill="#002868"/><circle cx="15" cy="10" r="4" fill="#fff"/></svg>';
  var FLAG_GB = '<svg viewBox="0 0 60 30" width="22" height="15" aria-hidden="true"><clipPath id="gbc"><path d="M0 0v30h60V0z"/></clipPath><clipPath id="gbt"><path d="M30 15h30v15zv15H0zH0V0zV0h30z"/></clipPath><g clip-path="url(#gbc)"><path d="M0 0v30h60V0z" fill="#012169"/><path d="M0 0l60 30m0-30L0 30" stroke="#fff" stroke-width="6"/><path d="M0 0l60 30m0-30L0 30" clip-path="url(#gbt)" stroke="#C8102E" stroke-width="4"/><path d="M30 0v30M0 15h60" stroke="#fff" stroke-width="10"/><path d="M30 0v30M0 15h60" stroke="#C8102E" stroke-width="6"/></g></svg>';
  window.langBtnHtml = function (extraClass) {
    var to = lang === 'lo' ? 'en' : 'lo';
    var label = to === 'en' ? 'EN' : 'ລາວ';
    var aria = to === 'en' ? 'Switch to English' : 'ປ່ຽນເປັນພາສາລາວ';
    return '<button type="button" class="lang-btn' + (extraClass ? ' ' + extraClass : '') + '" data-set-lang="' + to + '" aria-label="' + aria + '" title="' + aria + '">' +
      (to === 'en' ? FLAG_GB : FLAG_LA) + '<span>' + label + '</span></button>';
  };
  // one listener for every flag button, wherever it's rendered
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-set-lang]');
    if (b) { e.preventDefault(); window.setLang(b.getAttribute('data-set-lang')); }
  });

  // static markup in index.html: data-i18n="English" replaces the text,
  // data-i18n-attr="aria-label:English|placeholder:English" sets attributes
  window.applyStaticI18n = function (root) {
    if (lang !== 'lo') return;
    (root || document).querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = window.tr(el.getAttribute('data-i18n')); });
    (root || document).querySelectorAll('[data-i18n-attr]').forEach(function (el) {
      el.getAttribute('data-i18n-attr').split('|').forEach(function (pair) {
        var i = pair.indexOf(':');
        if (i > 0) el.setAttribute(pair.slice(0, i), window.tr(pair.slice(i + 1)));
      });
    });
  };
})();

// index.html's own text (chips, bottom nav, warnings) — the scripts load at
// the end of <body>, so it is all in the DOM by now
window.applyStaticI18n();
