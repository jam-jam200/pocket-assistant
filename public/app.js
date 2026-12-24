import { parse, CMD, TAIL, cap, at } from './parse.js';
const $ = i => document.getElementById(i);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const same = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const hm = t => new Date(t).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '');
const dayName = t => same(t, Date.now()) ? 'today' : same(t, at(1, 12)) ? 'tomorrow' : new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const when = t => dayName(t) + ' at ' + hm(t);
const PTXT = { gentle: 'after 3 days, then 7, then every 2 weeks', steady: 'the next day, 3 days later, then weekly', daily: 'every day' };
const LABEL = { task: 'Task', event: 'Google Calendar', gym: 'Workout', course: 'Course' };
let S = null, ev = [], evErr = '', tab = 'today', sel = 0, editing = null, undo = null, toastT, busy = false, talk = [], asked = false, sub = null, note = '';

async function api(path, method = 'GET', body) {
  let r;
  try { r = await fetch('/api/' + path, { method, ...(method !== 'GET' && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }) }); }
  catch { throw new Error('No connection. Nothing was saved.'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { signin(j.error); throw new Error(j.error); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong.');
  return j;
}
function signin(msg = '') { S = null; $('login').hidden = false; for (const q of ['header', 'main', '#compose', 'nav']) document.querySelector(q).hidden = true; $('lerr').textContent = msg === 'Please sign in.' ? '' : msg; }
async function load() {
  const s = await api('state'); S = s; talk = s.ai ? s.chat.map(m => ({ b: m.role !== 'user', t: m.t })) : talk;
  $('login').hidden = true; for (const q of ['header', 'main', '#compose', 'nav']) document.querySelector(q).hidden = false;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz && tz !== S.settings.tz) { S.settings = await api('settings', 'PUT', { tz }); S.items = (await api('state')).items; }
  draw(); await loadEvents(); draw();
}
async function loadEvents() {
  evErr = ''; if (!S?.google.connected) { ev = []; return; }
  try { ev = await api(`events?from=${at(0, 0)}&to=${at(7, 0)}`); } catch (e) { evErr = e.message; }
}
const refresh = () => load().catch(e => S && toast(e.message));
const find = id => S.items.find(i => i.id === id) || ev.find(i => i.id === id);
const put = i => { const k = S.items.findIndex(x => x.id === i.id); if (k < 0) S.items.push(i); else S.items[k] = i; return i; };
const F = i => ({ t: i.t, kind: i.kind, link: i.link, at: i.at, done: i.done });
function toast(t, u) { undo = u || null; $('toast').innerHTML = `<span>${esc(t)}</span>${u ? '<button data-a="undo">Undo</button>' : '<button data-a="hide">OK</button>'}`; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, 7000); }

const row = (i, sub) => `<div class="row ${i.done ? 'done' : ''}">${sub == null ? `<time>${i.allDay ? 'All day' : hm(i.at)}</time>` : ''}<button class="body" data-a="edit" data-id="${esc(i.id)}"><b>${esc(i.t)}</b><small>${esc(sub ?? LABEL[i.kind])}</small></button>${/^https?:\/\//i.test(i.link) ? `<a href="${esc(i.link)}" target="_blank" rel="noopener">${i.g ? 'Open' : 'Open link'}</a>` : ''}${i.g ? '' : `<button class="tick" data-a="done" data-id="${esc(i.id)}" aria-pressed="${i.done}" aria-label="Done: ${esc(i.t)}"></button>`}</div>`;
const byT = (a, b) => a.at - b.at;
const on = d => [...S.items.filter(i => i.at != null && same(i.at, d)), ...ev.filter(e => e.at < +new Date(d).setHours(24, 0, 0, 0) && (e.end > +new Date(d).setHours(0, 0, 0, 0) || same(e.at, d)))].sort(byT);
const V = {
  today() {
    const d = at(sel, 12), l = on(d), n = S.items.filter(i => i.at == null && !i.done && i.next && same(i.next, d)), w = S.items.filter(i => i.asked && !i.done);
    return (S.phones && sub ? '' : `<div class="ask"><b>Reminders are off on this device</b>Turn them on so your assistant can reach you.<div class="acts"><button class="pill go" data-a="notify">Turn on reminders</button></div></div>`)
      + `<div class="days">${[0, 1, 2, 3, 4, 5, 6].map(k => { const x = new Date(at(k, 12)); return `<button data-a="day" data-k="${k}" aria-pressed="${k === sel}">${x.toLocaleDateString('en-GB', { weekday: 'short' })}<b>${x.getDate()}</b></button>`; }).join('')}</div>`
      + (sel === 0 ? w.map(i => `<div class="ask"><b>${esc(i.t)}</b>${i.at == null ? 'You wrote this down. Still want to do it?' : 'Was due ' + when(i.at) + '. Did you do it?'}<div class="acts"><button class="pill go" data-a="yes" data-id="${esc(i.id)}">Done</button><button class="pill" data-a="later" data-id="${esc(i.id)}">${i.at == null ? 'Not now' : 'Snooze 1 hour'}</button><button class="pill" data-a="edit" data-id="${esc(i.id)}">${i.at == null ? 'Set a date' : 'Reschedule'}</button></div></div>`).join('') : '')
      + (evErr ? `<p class="err">${esc(evErr)}</p>` : '')
      + (l.map(i => row(i)).join('') || '<p class="empty">Nothing planned. Type a message below to add something.</p>')
      + (n.length ? '<h2>You wrote these down</h2>' + n.map(i => row(i, 'No date set. Nudge at ' + hm(i.next))).join('') : '');
  },
  chat() {
    return (talk.length ? talk : [{ b: 1, t: 'Tell me anything you want to keep. Say “take note” and I’ll bring it back up, even if you give no date.' }]).map(m => `<div class="msg ${m.b ? '' : 'me'}">${esc(m.t)}</div>`).join('') + (busy ? '<div class="msg wait">Thinking…</div>' : '')
      + (S.ai ? '' : '<p class="sample">The AI isn’t connected yet, so only simple requests work, such as “remind me to call Sam tomorrow at 4”.</p>');
  },
  notes() {
    const o = S.items.filter(i => i.kind === 'task' && !i.done), n = o.filter(i => i.at == null).sort((a, b) => a.next - b.next), t = o.filter(i => i.at != null).sort(byT), d = S.items.filter(i => i.kind === 'task' && i.done).reverse();
    return '<h2>No date set</h2>' + (n.map(i => row(i, 'Next nudge ' + when(i.next))).join('') || '<p class="empty">Say “take note” and it lands here.</p>')
      + '<h2>With a date</h2>' + (t.map(i => row(i, when(i.at))).join('') || '<p class="empty">No dated tasks.</p>')
      + '<div class="acts"><button class="pill go" data-a="add" data-k="task">Add a task</button></div>'
      + (d.length ? '<h2>Done</h2>' + d.slice(0, 50).map(i => row(i, 'Finished')).join('') : '');
  },
  training() {
    const M = (new Date().getDay() + 6) % 7, a = at(-M, 0), z = at(7 - M, 0), l = S.items.filter(i => /gym|course/.test(i.kind)), dt = l.filter(i => i.at != null).sort(byT), w = dt.filter(i => i.at >= a && i.at < z), c = w.filter(i => i.done).length, later = dt.filter(i => i.at >= z), any = l.filter(i => i.at == null && !i.done), sb = i => when(i.at) + (i.kind === 'gym' ? ', workout' : ', course');
    return (w.length ? `<div class="big">${c} of ${w.length}</div>sessions done this week<div class="bar"><i style="width:${c / w.length * 100}%"></i></div>` + w.map(i => row(i, sb(i))).join('') : '<p class="empty">No sessions this week yet.</p>')
      + (later.length ? '<h2>Later</h2>' + later.map(i => row(i, sb(i))).join('') : '') + (any.length ? '<h2>No date set</h2>' + any.map(i => row(i, 'Next nudge ' + when(i.next))).join('') : '')
      + '<div class="acts"><button class="pill go" data-a="add" data-k="gym">Add a workout</button><button class="pill" data-a="add" data-k="course">Add a course session</button></div>';
  },
  settings() {
    const s = S.settings, g = S.google;
    return (note ? `<div class="ask">${esc(note)}</div>` : '') + `<h2>Reminders</h2>
<p>${sub ? 'Notifications are on for this device.' : 'Notifications are off on this device.'}</p><div class="acts">${sub ? '<button class="pill" data-a="test">Send a test</button>' : '<button class="pill go" data-a="notify">Turn on reminders</button>'}</div>
<div class="set" style="margin-top:14px"><label>Morning summary<input id="s-brief" type="time" value="${esc(s.brief)}"></label><label>Nudge time<input id="s-time" type="time" value="${esc(s.time)}"></label><label>How often to nudge<select id="s-pace">${[['gentle', 'Gentle'], ['steady', 'Steady'], ['daily', 'Every day']].map(([v, l]) => `<option value="${v}" ${s.pace === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label><small>Notes without a date come back ${PTXT[s.pace]}, until you finish them. Clear the morning time to switch the summary off.</small></div>
<h2>Google Calendar</h2><p>${g.connected ? 'Connected. Events show in Today.' : g.configured ? 'Not connected yet.' : 'The Google keys haven’t been added to the server yet.'}</p><div class="acts">${g.connected ? '<button class="pill" data-a="unlink">Disconnect</button>' : g.configured ? '<a class="pill go" style="line-height:44px;text-decoration:none" href="/auth/google">Connect Google Calendar</a>' : ''}</div>
<h2>AI</h2><p>${S.ai ? 'Connected.' : 'The AI key hasn’t been added to the server yet. Simple requests still work.'}</p>
<h2>This device</h2><p>Time zone: ${esc(s.tz)}</p><div class="acts"><button class="pill" data-a="logout">Sign out</button></div>`;
  },
};
function arc() {
  const p = h => { const k = Math.max(0, Math.min(1, (h - 6) / 16)); return [24 + 312 * k, 104 - 84 * Math.sin(Math.PI * k)]; }, H = t => { const d = new Date(t); return d.getHours() + d.getMinutes() / 60; }, s = p(H(Date.now()));
  $('arc').innerHTML = `<polyline points="${Array.from({ length: 33 }, (_, i) => p(6 + i / 2).map(n => n.toFixed(1))).join(' ')}" fill="none" stroke="var(--fink)" stroke-opacity=".35" stroke-width="2"/><circle cx="${s[0]}" cy="${s[1]}" r="17" fill="var(--sun)"/>`
    + on(Date.now()).filter(i => !i.allDay).map(i => { const q = p(H(i.at)); return `<circle cx="${q[0]}" cy="${q[1]}" r="6" fill="${i.done ? 'var(--field)' : 'var(--acc)'}" stroke="var(--fink)" stroke-width="1.5"/>`; }).join('')
    + '<path d="M0 104C70 88 120 116 190 104S310 92 360 106V118H0Z" fill="var(--bg)"/>';
}
function draw() {
  if (!S) return;
  const left = on(Date.now()).filter(i => !i.done && !i.allDay && i.at > Date.now());
  $('title').textContent = { today: new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), chat: 'Chat', notes: 'Notes and tasks', training: 'Training', settings: 'Settings' }[tab];
  $('sub').textContent = { today: left[0] ? `Next: ${left[0].t}, ${hm(left[0].at)}` : 'Nothing else planned today', chat: 'Tell me what to remember', notes: 'Notes come back until they’re done', training: 'Workouts and courses', settings: 'Reminders, calendar and AI' }[tab];
  $('arc').style.display = tab === 'today' ? '' : 'none'; if (tab === 'today') arc();
  $('main').innerHTML = V[tab]();
  $('nav').innerHTML = [['today', 'Today'], ['chat', 'Chat'], ['notes', 'Notes'], ['training', 'Training']].map(([k, l]) => `<button data-a="tab" data-k="${k}" ${k === tab ? 'aria-current="page"' : ''}>${l}</button>`).join('');
  if (tab === 'chat') $('main').scrollTop = 1e9;
}

// Simple requests, used until the AI is connected.
async function store(text) {
  const link = (text.match(/https?:\/\/\S+/) || [''])[0], p = parse(text.replace(link, ' '), S.settings.time), t = cap(p.rest.replace(/^(to|that) /i, '')) || link;
  if (!t) { asked = true; return 'What should I note down?'; }
  const i = put(await api('items/' + crypto.randomUUID(), 'PUT', { t, at: p.t, link }));
  if (p.t == null) return `Noted: “${i.t}”. You didn’t set a date, so I’ll bring it up ${when(i.next)}, and keep coming back to it until it’s done.`;
  return p.t < Date.now() ? `Saved “${i.t}” for ${when(p.t)}, but that time has passed. I’ll ask about it ${when(i.next)}.` : `Done. I’ll remind you: “${i.t}”, ${when(p.t)}.`;
}
async function simple(s) {
  let m; const was = asked; asked = false;
  if (was || CMD.test(s) || TAIL.test(s)) return store(s.replace(CMD, '').replace(TAIL, ''));
  if (m = s.match(/^(?:move|reschedule|change) (.+) to (.+)$/i)) {
    const w = m[1].toLowerCase().split(/\W+/).filter(x => x.length > 2 && !/^(the|session|my)$/.test(x)), i = [...S.items, ...ev].find(i => !i.done && w.length && w.some(x => (i.t + ' ' + i.kind).toLowerCase().includes(x))), p = parse(/^\d{1,2}$/.test(m[2].trim()) ? 'at ' + m[2] : m[2], S.settings.time);
    if (!i) return `I couldn’t find “${m[1]}”. Try a word from its title.`; if (p.t == null) return 'What time should I move it to? Say the whole thing again with a time.';
    let t = p.t; if (i.at != null && p.time && p.day == null && p.abs == null) { const x = new Date(i.at); x.setHours(...p.time, 0, 0); t = +x; }
    if (i.g) { await api('events/' + encodeURIComponent(i.id), 'PUT', { at: t }); await loadEvents(); } else put(await api('items/' + i.id, 'PUT', { at: t }));
    return `Moved “${i.t}” to ${when(t)}.`;
  }
  if (/^(what|show|list|do i|am i)/i.test(s)) {
    if (/note|wrote|written/i.test(s)) return S.items.filter(i => i.at == null && !i.done).map(i => i.t).join('\n') || 'You have no open notes.';
    const d = /tomorrow/i.test(s) ? 1 : 0; return on(at(d, 12)).map(i => (i.allDay ? 'All day' : hm(i.at)) + '  ' + i.t).join('\n') || `Nothing planned ${d ? 'tomorrow' : 'today'}.`;
  }
  if (parse(s).t != null) return store(s);
  return 'I can only handle simple requests until the AI is connected. Start with “take note” and I’ll keep it.';
}
async function send(s) {
  if (busy) return; busy = true; tab = 'chat'; talk.push({ t: s }); $('say').value = ''; draw();
  let r, ok = true;
  try { r = S.ai ? (await api('chat', 'POST', { text: s })).reply : await simple(s); }
  catch (e) {
    ok = false; r = e.message;
    if (S?.ai && (CMD.test(s) || TAIL.test(s))) try { r = r + ' I saved it the simple way.\n' + await store(s.replace(CMD, '').replace(TAIL, '')); ok = true; } catch { }
    if (!ok && !$('say').value) $('say').value = s;
  }
  busy = false; if (!S) return; talk.push({ b: 1, t: r });
  if (S.ai && ok) { try { const x = await api('state'); S.items = x.items; } catch { } await loadEvents(); }
  draw();
}

function open(i, isNew) {
  editing = isNew ? null : i; const d = i.at != null && new Date(i.at), z = n => String(n).padStart(2, '0');
  $('eTitle').textContent = isNew ? 'Add' : i.g ? 'Calendar event' : 'Edit'; $('eT').value = i.t; $('eD').value = d ? `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}` : ''; $('eH').value = d && !i.allDay ? z(d.getHours()) + ':' + z(d.getMinutes()) : ''; $('eL').value = i.g ? '' : i.link;
  $('eK').value = i.kind; $('eKe').hidden = $('eKe').disabled = !S.google.connected; $('eKw').hidden = !isNew && (!!i.g || i.kind === 'event'); $('eLw').hidden = !!i.g; $('eDl').textContent = i.g ? 'Date' : 'Date (optional)'; $('eDel').hidden = !!isNew; $('eErr').hidden = true; $('dlg').showModal();
}
async function remove() {
  const i = editing;
  if (i.g) { await api('events/' + encodeURIComponent(i.id), 'DELETE'); await loadEvents(); toast('Deleted from Google Calendar'); }
  else { await api('items/' + i.id, 'DELETE'); S.items = S.items.filter(x => x.id !== i.id); toast('Deleted', () => api('items/' + i.id, 'PUT', F(i)).then(put)); }
}
async function saveForm() {
  const t = $('eT').value.trim(), d = $('eD').value, h = $('eH').value, i = editing, kind = $('eK').value;
  const w = d || h ? (d ? +new Date(d + 'T' + (h || S.settings.time)) : at(0, ...h.split(':').map(Number))) : null;
  if (i?.g || !i && kind === 'event') {
    if (w == null) throw new Error('A calendar event needs a date.');
    // An all-day event stays all-day unless a time or another date was typed.
    const f = { t }; if (!i || h || !same(w, i.at)) f.at = w;
    await api('events' + (i ? '/' + encodeURIComponent(i.id) : ''), i ? 'PUT' : 'POST', f); await loadEvents(); toast('Saved to Google Calendar'); return;
  }
  const f = { t, at: w, link: $('eL').value.trim(), kind: kind === 'event' ? 'task' : kind };
  put(await api('items/' + (i?.id || crypto.randomUUID()), 'PUT', f));
  toast('Saved', i && (() => api('items/' + i.id, 'PUT', F(i)).then(put)));
}
async function notify() {
  if (!('serviceWorker' in navigator && 'PushManager' in window)) throw new Error('This browser can’t show notifications. Open the app in Chrome.');
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for this app in Android settings.');
  const reg = await navigator.serviceWorker.ready, key = Uint8Array.from(atob(S.vapid.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('push', 'POST', sub.toJSON()); S.phones ||= 1; toast('Reminders are on');
}
const A = {
  tab(b) { tab = b.dataset.k; sel = 0; if (tab !== 'settings') note = ''; draw(); $('main').scrollTop = tab === 'chat' ? 1e9 : 0; }, day(b) { sel = +b.dataset.k; draw(); }, edit(b) { open(find(b.dataset.id)); },
  add(b) { open({ t: '', kind: b.dataset.k, link: '', at: b.dataset.k === 'task' ? null : at(1, 18) }, true); },
  async done(b) { const i = find(b.dataset.id), old = F(i); put(await api('items/' + i.id, 'PUT', { done: !i.done })); toast(i.done ? 'Back on your list' : 'Marked done', () => api('items/' + i.id, 'PUT', old).then(put)); },
  async yes(b) { return A.done(b); },
  async later(b) { const i = put(await api(`items/${b.dataset.id}/act`, 'POST', { a: 'later' })); toast('I’ll ask again ' + when(i.next)); },
  async undo() { const u = undo; $('toast').hidden = true; undo = null; if (u) await u(); }, hide() { $('toast').hidden = true; },
  notify, async test() { const { sent } = await api('push/test', 'POST'); if (!sent) throw new Error('No device accepted the test. Turn reminders on again.'); },
  async unlink() { await api('google', 'DELETE'); S.google.connected = false; ev = []; toast('Google Calendar disconnected'); },
  async logout() { await api('logout', 'POST'); signin(); },
};
document.addEventListener('click', async e => { const b = e.target.closest('[data-a]'); if (!b) return; try { await A[b.dataset.a](b); draw(); } catch (x) { if (S) { toast(x.message); } } });
$('compose').addEventListener('submit', e => { e.preventDefault(); const s = $('say').value.trim(); if (s) send(s); });
$('main').addEventListener('change', async e => { const k = e.target.id.replace(/^s-/, ''); if (k === e.target.id || k !== 'brief' && !e.target.value) return; try { S.settings = await api('settings', 'PUT', { [k]: e.target.value }); S.items = (await api('state')).items; if (k === 'pace') draw(); toast('Saved'); } catch (x) { toast(x.message); draw(); } });
$('eX').onclick = () => $('dlg').close();
const form = f => async e => { e.preventDefault(); try { await f(); $('dlg').close(); draw(); } catch (x) { $('eErr').textContent = x.message; $('eErr').hidden = false; } };
$('eDel').onclick = form(remove); $('edit').addEventListener('submit', form(saveForm));
$('signin').addEventListener('submit', async e => { e.preventDefault(); $('lerr').textContent = ''; try { await api('login', 'POST', { password: $('pw').value, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }); $('pw').value = ''; await load(); } catch (x) { $('lerr').textContent = x.message; } });

const g = new URLSearchParams(location.search).get('google');
if (g) note = { ok: 'Google Calendar is connected.', cancelled: 'Google sign-in was cancelled.', scope: 'Calendar access wasn’t ticked on Google’s screen. Connect again and allow it.', retry: 'That sign-in timed out. Please connect again.' }[g] || 'Google didn’t complete the sign-in. Please try again.';
if (location.hash === '#settings') tab = 'settings'; if (g) history.replaceState(null, '', '/');
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(async () => { const r = await navigator.serviceWorker.ready; sub = Notification.permission === 'granted' ? await r.pushManager.getSubscription() : null; if (S && sub) await api('push', 'POST', sub.toJSON()); draw(); }).catch(() => { });
  navigator.serviceWorker.addEventListener('message', () => refresh());
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S && !busy && !$('dlg').open) refresh(); });
setInterval(() => { if (!document.hidden && S && !busy && !$('dlg').open && document.activeElement?.closest?.('main') == null) refresh(); }, 60000);
const start = () => load().then(() => { $('signin').hidden = false; }).catch(e => { if (S || !$('login').hidden && !$('signin').hidden && $('lerr').textContent === '' && navigator.onLine) return; signin(e.message); if (/No connection/.test(e.message)) { $('signin').hidden = true; $('login').querySelector('h1').textContent = 'You’re offline'; addEventListener('online', () => location.reload(), { once: true }); } });
start();
