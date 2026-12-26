/* ============================================================================
   js/support.js — Linshdee Support (Dec 19 2026)
   ----------------------------------------------------------------------------
   One inbox for everyone: questions, help listing a place, "this place is
   mine" claims and photo takedowns. Ticket threads, not live chat
   (functions/api/support.js): an open thread re-checks every 20 seconds
   and unread replies show as a dot on the You tab (refreshSupportBadge()
   in app.js).
   Signed out, the same screen is a "Message us" form that asks for an
   email; those land in the admin inbox and are answered by email.
   Loaded on demand by loadChunk('support'). CLASSIC script like owner.js:
   reads esc(), tr(), setSheet(), state, apiFetch() etc. from app.js.
   Entry points (all via withChunk('support', …)):
     openSupportHome()               You → Linshdee Support
     openSupportCompose({topic, venue})  new message, optionally about a venue
     openSupportThread(id, {admin})  one conversation
     openSupportInbox()              admin: every conversation
   ========================================================================== */

const SUP_TOPICS = [
  ['question', 'A question'],
  ['listing', 'Listing my place'],
  ['claim', 'Manage or take down a place'],
  ['photo', 'Remove a photo or video'],
  ['problem', 'Something isn’t working'],
  ['other', 'Something else'],
];
const supTopicLabel = t => tr((SUP_TOPICS.find(x => x[0] === t) || SUP_TOPICS[5])[1]);
const supSignedIn = () => !!(state.me && !state.me.signed_out);
const SUP_POLL_MS = 20000;
let supPollTimer = 0;
function supStopPoll() { clearInterval(supPollTimer); supPollTimer = 0; }

function supAgo(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return tr('just now');
  if (m < 60) return tr('{n} min ago', { n: m });
  if (m < 60 * 24) return tr('{n} h ago', { n: Math.round(m / 60) });
  return new Date(t).toLocaleDateString(LANG === 'lo' ? 'lo-LA' : 'en-GB', { day: 'numeric', month: 'short' });
}

function supHeader(title, backAttr) {
  return `<div style="display:flex;justify-content:space-between;align-items:center;">
      <button class="sheet-x" ${backAttr} aria-label="${tr('Back')}">←</button>
      <div class="s-title" style="flex:1;text-align:center;">${title}</div>
      <span style="width:32px;flex-shrink:0;"></span>
    </div>`;
}

function supOpenScreen(view) {
  if (typeof edBlocksLeave === 'function' && edBlocksLeave(() => supOpenScreen(view))) return false;
  supStopPoll();
  toggleSheet(false);
  setSheetView(view);
  setMobileScreen('you');
  const sheet = document.getElementById('sheet');
  if (sheet) sheet.scrollTop = 0;
  return true;
}

/* ---------- your conversations ---------- */
async function openSupportHome() {
  if (!supSignedIn()) return openSupportCompose({});
  if (!supOpenScreen({ type: 'support', venueId: null })) return;
  setSheet(`${supHeader(tr('Linshdee Support'), 'data-sup-back-you')}
    <div class="sup-intro">${tr('Ask us anything: listing your place, fixing its details, taking a photo down, or a problem with the app.')}</div>
    <button type="button" class="btn btn-go sup-new" data-sup-new>${tr('New message')}</button>
    <div id="supList" class="sup-list"><div class="fl-city-empty">…</div></div>`);
  document.querySelector('[data-sup-back-you]')?.addEventListener('click', openFlameSheet);
  document.querySelector('[data-sup-new]')?.addEventListener('click', () => openSupportCompose({}));
  let d = null;
  try { d = await (await apiFetch('/api/support')).json(); } catch (e) {}
  const list = document.getElementById('supList');
  if (!list || state.sheetView?.type !== 'support') return;
  if (!d?.ok) { list.innerHTML = `<div class="fl-city-empty">${tr("Couldn't load your messages.")}</div>`; return; }
  list.innerHTML = d.threads.length
    ? d.threads.map(t => supRowHtml(t, false)).join('')
    : `<div class="fl-city-empty">${tr('No messages yet.')}</div>`;
  list.querySelectorAll('[data-sup-thread]').forEach(b => b.addEventListener('click', () => openSupportThread(Number(b.dataset.supThread), {})));
}

function supRowHtml(t, admin) {
  const who = admin ? (t.handle ? '@' + t.handle : (t.email || tr('signed-out visitor'))) : '';
  const lastBy = t.last_from_admin ? (admin ? tr('You') : 'Linshdee') : (admin ? '' : tr('You'));
  return `<button type="button" class="sup-row${t.unread ? ' sup-unread' : ''}${t.status === 'closed' ? ' sup-closed' : ''}" data-sup-thread="${t.id}">
      <span class="sup-row-top">
        <b>${esc(admin ? who : supTopicLabel(t.topic))}</b>
        <span class="sup-row-time">${esc(supAgo(t.updated_at))}</span>
      </span>
      <span class="sup-row-sub">${esc([admin ? supTopicLabel(t.topic) : '', t.venue_name, t.status === 'closed' ? tr('closed') : ''].filter(Boolean).join(' · '))}</span>
      <span class="sup-row-last">${lastBy ? `${esc(lastBy)}: ` : ''}${esc(t.last)}</span>
      ${t.unread ? '<span class="sup-dot" aria-label="new"></span>' : ''}
    </button>`;
}

/* ---------- write to us ---------- */
function supClaimTemplate(name) {
  return tr('I own or run {name} and would like to:\n- manage the listing myself\n- change some details or photos\n- take the listing down\n(delete the ones that don’t apply)\n\nMy name and role:\nHow you can check it’s me (Facebook page, phone…):', { name });
}

function openSupportCompose(opts = {}) {
  if (!supOpenScreen({ type: 'support-new', venueId: opts.venue?.id || null })) return;
  const signedIn = supSignedIn();
  let topic = opts.topic || 'question';
  let venue = opts.venue || null;
  const prefill = topic === 'claim' && venue ? supClaimTemplate(venue.name) : '';
  setSheet(`${supHeader(signedIn ? tr('New message') : tr('Message Linshdee'), 'data-sup-back')}
    ${signedIn ? '' : `<div class="sup-intro">${tr('No account needed. Leave your email and we’ll reply there, usually within a day or two.')}</div>`}
    <div class="ed-field">
      <div class="ed-label"><span class="${LANG === 'lo' ? 'ed-label-lo lao' : 'ed-label-en'}">${tr('What’s it about?')}</span></div>
      <div class="sup-topics" role="radiogroup">${SUP_TOPICS.map(([k, l]) =>
        `<button type="button" class="sup-topic${k === topic ? ' on' : ''}" role="radio" aria-checked="${k === topic}" data-topic="${k}">${tr(l)}</button>`).join('')}</div>
    </div>
    <div id="supVenue"></div>
    ${signedIn ? '' : `<div class="ed-field">
      <label class="ed-label" for="supEmail"><span class="${LANG === 'lo' ? 'ed-label-lo lao' : 'ed-label-en'}">${tr('Your email, so we can reply')}</span></label>
      <input type="email" class="ed-input" id="supEmail" autocomplete="email" maxlength="254" placeholder="you@example.com">
    </div>`}
    <div class="ed-field">
      <label class="ed-label" for="supBody"><span class="${LANG === 'lo' ? 'ed-label-lo lao' : 'ed-label-en'}">${tr('Message')}</span></label>
      <textarea class="ed-textarea" id="supBody" rows="7" maxlength="2000">${esc(prefill)}</textarea>
    </div>
    <div class="ed-err" id="supErr"></div>
    <div class="btn-row"><button type="button" class="btn btn-go" id="supSend" style="flex:1;">${tr('Send')}</button></div>
    ${signedIn ? '' : `<div class="hint" style="text-align:center;margin-top:10px;">${tr('Signed in, you can follow the reply here in the app instead.')}</div>`}`);

  const root = document.getElementById('sheetInner');
  const renderVenue = () => {
    const box = root.querySelector('#supVenue');
    box.innerHTML = venue
      ? `<div class="sup-about"><span>${tr('About: {name}', { name: esc(venue.name) })}</span><button type="button" class="sup-about-x" aria-label="${tr('Remove')}">×</button></div>`
      : '';
    box.querySelector('.sup-about-x')?.addEventListener('click', () => { venue = null; renderVenue(); });
  };
  renderVenue();
  root.querySelector('[data-sup-back]')?.addEventListener('click', () => (opts.venue ? openVenue(opts.venue.id) : signedIn ? openSupportHome() : openFlameSheet()));
  root.querySelectorAll('.sup-topic').forEach(b => b.addEventListener('click', () => {
    topic = b.dataset.topic;
    root.querySelectorAll('.sup-topic').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
  }));
  const send = root.querySelector('#supSend'), err = root.querySelector('#supErr');
  send.addEventListener('click', async () => {
    err.textContent = '';
    const body = root.querySelector('#supBody').value.trim();
    const email = root.querySelector('#supEmail')?.value.trim();
    if (!body || body === prefill.trim()) { err.textContent = tr('Write a message first.'); return; }
    if (!signedIn && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email || '')) { err.textContent = tr('Add an email address so we can reply.'); return; }
    send.disabled = true; send.innerHTML = `${loadingRing(16)}${tr('Sending…')}`;
    try {
      const r = await apiFetch('/api/support', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'new', topic, body, venue_id: venue?.id, ...(signedIn ? {} : { email }) }) });
      const d = await r.json().catch(() => null);
      if (!d?.ok) throw new Error(d?.error || 'send failed');
      if (signedIn) return openSupportThread(d.thread_id, { justSent: true });
      setSheet(`${supHeader(tr('Message Linshdee'), 'data-sup-back')}
        <div class="sup-sent"><div class="sup-sent-ico">✓</div>
          <b>${tr('Sent. Thank you!')}</b>
          <div>${tr('We’ll reply to {email}.', { email: esc(email) })}</div></div>
        <div class="btn-row"><button class="btn btn-back" data-home style="flex:1;">${tr('Done')}</button></div>`);
      document.querySelector('[data-sup-back]')?.addEventListener('click', openFlameSheet);
    } catch (e) {
      err.textContent = tr(e.message && e.message !== 'send failed' ? e.message : 'Couldn’t send. Check your connection and try again.');
      send.disabled = false; send.textContent = tr('Send');
    }
  });
}

/* ---------- one conversation ---------- */
async function openSupportThread(id, opts = {}) {
  const admin = !!opts.admin;
  if (!supOpenScreen({ type: 'support-thread', venueId: null, threadId: id })) return;
  setSheet(`${supHeader(tr('Linshdee Support'), 'data-sup-back')}<div id="supThread"><div class="fl-city-empty">…</div></div>`);
  document.querySelector('[data-sup-back]')?.addEventListener('click', () => (admin ? openSupportInbox() : openSupportHome()));
  let shownCount = -1;
  const load = async (scroll) => {
    let d = null;
    try { d = await (await apiFetch(`/api/support?thread=${id}${admin ? '&admin=1' : ''}`)).json(); } catch (e) {}
    const box = document.getElementById('supThread');
    if (!box || state.sheetView?.threadId !== id) { supStopPoll(); return; }
    if (!d?.ok) { if (shownCount < 0) box.innerHTML = `<div class="fl-city-empty">${tr("Couldn't load this conversation.")}</div>`; return; }
    if (d.messages.length === shownCount) return;    // nothing new; keep what's typed
    const draft = box.querySelector('#supReply')?.value || '';
    shownCount = d.messages.length;
    box.innerHTML = supThreadHtml(d, admin, opts.justSent);
    opts.justSent = false;
    supWireThread(box, d, admin, draft);
    if (scroll) box.querySelector('.sup-reply')?.scrollIntoView({ block: 'end' });
    if (typeof refreshSupportBadge === 'function') refreshSupportBadge();
  };
  await load(true);
  supPollTimer = setInterval(() => { if (!document.hidden) load(false); }, SUP_POLL_MS);
}

function supThreadHtml(d, admin, justSent) {
  const t = d.thread;
  const who = admin ? (t.handle ? '@' + t.handle : t.email || tr('signed-out visitor')) : '';
  const emailOnly = admin && !t.handle && t.email;
  const venueLink = t.venue_id && venueById(t.venue_id)
    ? `<button type="button" class="sup-venue-link" data-open-venue-id="${esc(t.venue_id)}">${esc(t.venue_name || t.venue_id)} ›</button>`
    : (t.venue_name ? esc(t.venue_name) : '');
  const msgs = d.messages.map(m => {
    const mine = admin ? m.from_admin : !m.from_admin;
    const by = m.from_admin ? (admin ? tr('You') : 'Linshdee') : (admin ? who : tr('You'));
    return `<div class="sup-msg ${mine ? 'sup-mine' : 'sup-theirs'}">
        <div class="sup-bubble">${esc(m.body)}</div>
        <div class="sup-msg-meta">${esc(by)} · ${esc(supAgo(m.at))}</div>
      </div>`;
  }).join('');
  const subject = encodeURIComponent(`Linshdee Support: ${supTopicLabel(t.topic)}${t.venue_name ? ' (' + t.venue_name + ')' : ''}`);
  const quoted = encodeURIComponent('\n\n---\n' + (d.messages[0]?.body || ''));
  return `<div class="sup-thread-h">
      <b>${esc(supTopicLabel(t.topic))}</b>
      <div class="sup-thread-sub">${[who && esc(who), venueLink, t.status === 'closed' ? tr('closed') : ''].filter(Boolean).join(' · ')}</div>
    </div>
    ${justSent ? `<div class="sup-note">${tr('Sent! We’ll reply here, and you’ll see a dot on the You tab when we do.')}</div>` : ''}
    <div class="sup-msgs">${msgs}</div>
    ${emailOnly
      ? `<a class="btn btn-go sup-mail" href="mailto:${esc(t.email)}?subject=${subject}&body=${quoted}">${tr('Reply by email')}</a>
         <div class="hint" style="text-align:center;margin-top:6px;">${tr('They wrote in signed out, so they can only get your answer by email.')}</div>`
      : `<div class="sup-reply">
          <textarea class="ed-textarea" id="supReply" rows="3" maxlength="2000" placeholder="${tr('Write a reply…')}"></textarea>
          <div class="ed-err" id="supReplyErr"></div>
          <button type="button" class="btn btn-go" id="supReplyBtn">${tr('Send')}</button>
        </div>`}
    ${admin ? `<button type="button" class="sup-close" data-sup-close="${t.status === 'closed' ? 'reopen' : 'close'}">${t.status === 'closed' ? tr('Reopen conversation') : tr('Mark as done')}</button>` : ''}`;
}

function supWireThread(box, d, admin, draft) {
  const id = d.thread.id;
  box.querySelector('[data-open-venue-id]')?.addEventListener('click', e => openVenue(e.currentTarget.dataset.openVenueId));
  const ta = box.querySelector('#supReply');
  if (ta && draft) ta.value = draft;
  box.querySelector('#supReplyBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget, err = box.querySelector('#supReplyErr');
    const body = ta.value.trim();
    if (!body) { err.textContent = tr('Write a message first.'); return; }
    btn.disabled = true; btn.innerHTML = `${loadingRing(16)}${tr('Sending…')}`;
    try {
      const r = await apiFetch('/api/support', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reply', thread_id: id, body, ...(admin ? { as_admin: true } : {}) }) });
      const res = await r.json().catch(() => null);
      if (!res?.ok) throw new Error(res?.error || 'send failed');
      ta.value = '';
      openSupportThread(id, { admin });
    } catch (x) {
      err.textContent = tr(x.message && x.message !== 'send failed' ? x.message : 'Couldn’t send. Check your connection and try again.');
      btn.disabled = false; btn.textContent = tr('Send');
    }
  });
  box.querySelector('[data-sup-close]')?.addEventListener('click', async (e) => {
    const action = e.currentTarget.dataset.supClose;
    e.currentTarget.disabled = true;
    try {
      await apiFetch('/api/support', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, thread_id: id }) });
    } catch (x) {}
    action === 'close' ? openSupportInbox() : openSupportThread(id, { admin });
  });
}

/* ---------- admin: every conversation ---------- */
async function openSupportInbox() {
  if (!supOpenScreen({ type: 'support-inbox', venueId: null })) return;
  setSheet(`${supHeader(tr('Support inbox'), 'data-sup-back-you')}<div id="supInbox" class="sup-list"><div class="fl-city-empty">…</div></div>`);
  document.querySelector('[data-sup-back-you]')?.addEventListener('click', openFlameSheet);
  let d = null;
  try { d = await (await apiFetch('/api/support?all=1')).json(); } catch (e) {}
  const list = document.getElementById('supInbox');
  if (!list || state.sheetView?.type !== 'support-inbox') return;
  if (!d?.ok) { list.innerHTML = `<div class="fl-city-empty">${tr("Couldn't load your messages.")}</div>`; return; }
  list.innerHTML = d.threads.length ? d.threads.map(t => supRowHtml(t, true)).join('') : `<div class="fl-city-empty">${tr('No messages yet.')}</div>`;
  list.querySelectorAll('[data-sup-thread]').forEach(b => b.addEventListener('click', () => openSupportThread(Number(b.dataset.supThread), { admin: true })));
}
