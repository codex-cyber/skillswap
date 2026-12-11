// SkillSwap frontend — a small single-page app, no framework.
// All user content is inserted with textContent (via h()), never innerHTML, to prevent XSS.
'use strict';

const app = document.getElementById('app');
const nav = document.getElementById('nav');
const modal = document.getElementById('modal');
const LEVELS = ['beginner', 'intermediate', 'advanced', 'expert'];
const state = { me: null, popular: [], pollTimer: null };

// ------------------------------------------------------------------ utilities
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') {
    state.me = null; location.hash = '#/login';
  }
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), 2800);
}

const COLORS = ['#e4572e', '#177e89', '#7a5195', '#3a7d44', '#c44569', '#e8a33d', '#2e5aac', '#8c5e3c'];
function avatar(user, size = '') {
  const initials = user.name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return h('div', { class: 'avatar ' + size, style: `background:${COLORS[user.id % COLORS.length]}`, 'aria-hidden': 'true' }, initials);
}
const stars = (n) => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));
function ratingLine(r) {
  return r && r.count ? h('span', {}, h('span', { class: 'stars' }, stars(r.avg)), ` ${r.avg} (${r.count})`) : h('span', {}, 'New member');
}
const formatLabel = { online: 'Online', 'in-person': 'In person', both: 'Online or in person' };
function chip(skill, kind, highlight = false) {
  return h('span', { class: `chip ${kind}${highlight ? ' hit' : ''}` }, skill.name,
    skill.level ? h('span', { class: 'lvl' }, '· ' + skill.level) : null);
}
function timeAgo(sqlDate) {
  const d = new Date(sqlDate.replace(' ', 'T') + 'Z');
  const s = (Date.now() - d) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function personHeader(user) {
  return h('div', { class: 'person' }, avatar(user),
    h('div', {},
      h('a', { href: `#/u/${user.id}` }, h('h3', {}, user.name)),
      h('div', { class: 'meta' },
        user.location ? h('span', {}, '📍 ' + user.location) : null,
        h('span', {}, formatLabel[user.format] || ''),
        ratingLine(user.rating))));
}
function exchange(give, get) {
  return h('div', { class: 'exchange' },
    h('div', { class: 'side give' }, 'You teach', h('b', {}, give)),
    h('div', { class: 'arrows', 'aria-hidden': 'true' }, '⇄'),
    h('div', { class: 'side get' }, 'You learn', h('b', {}, get)));
}
function skillDatalist(id) {
  return h('datalist', { id }, state.popular.map((s) => h('option', { value: s.name })));
}
function setView(...nodes) {
  app.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));
  app.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
function loading() { setView(h('p', { class: 'muted' }, 'Loading…')); }

// ------------------------------------------------------------------ navigation
async function renderNav(route) {
  const link = (href, label, extra) =>
    h('a', { href, class: route.startsWith(href.slice(1)) && href !== '#/' ? 'active' : '' }, label, extra);
  if (!state.me) {
    nav.replaceChildren(link('#/login', 'Log in'), h('a', { href: '#/signup', class: 'btn sm' }, 'Join free'));
    return;
  }
  let pending = 0;
  try {
    const { swaps } = await api('/swaps');
    pending = swaps.filter((s) => s.status === 'pending' && s.to_user === state.me.id).length;
  } catch { /* ignore */ }
  nav.replaceChildren(
    link('#/matches', 'Matches'),
    link('#/browse', 'Browse'),
    link('#/swaps', 'Swaps', pending ? h('span', { class: 'badge', title: `${pending} new request(s)` }, pending) : null),
    link('#/profile', 'My profile'),
    h('button', { onclick: logout }, 'Log out'));
}

async function logout() {
  await api('/auth/logout', { method: 'POST', body: {} });
  state.me = null;
  toast('Logged out');
  location.hash = '#/';
}

// ------------------------------------------------------------------ views
async function viewLanding() {
  const pop = state.popular.slice(0, 18);
  setView(
    h('section', { class: 'hero' },
      h('div', {},
        h('h1', {}, h('em', {}, 'Teach'), ' what you know. ', h('em', {}, 'Learn'), ' what you don’t.'),
        h('p', { class: 'lead' }, 'SkillSwap pairs you with someone whose skills mirror yours. You teach them guitar, they teach you drawing. No money changes hands — just knowledge.'),
        h('div', { class: 'row' },
          h('a', { href: '#/signup', class: 'btn teach' }, 'Find my skill partner'),
          h('a', { href: '#/login', class: 'btn ghost' }, 'I have an account'))),
      h('div', { class: 'hero-art', 'aria-hidden': 'true' },
        h('div', { class: 'bubble a' }, h('small', {}, 'Lerato teaches'), '🎸 Guitar'),
        h('div', { class: 'bubble b' }, h('small', {}, 'Sam teaches'), '✏️ Drawing'),
        h('div', { class: 'bubble c' }, h('small', {}, 'Perfect match'), 'Tuesdays at 6, alternating weeks'))),
    h('div', { class: 'steps' },
      [['List your skills', 'Add what you can teach and what you’d love to learn.'],
       ['Get matched', 'We find people who want what you know and know what you want.'],
       ['Swap & review', 'Agree on a plan in chat, learn together, then leave a review.']]
        .map(([t, d], i) => h('div', { class: 'card' }, h('div', { class: 'num' }, '0' + (i + 1)), h('h3', {}, t), h('p', { class: 'muted' }, d)))),
    pop.length ? h('div', {},
      h('div', { class: 'section-title' }, h('h2', {}, 'Skills on SkillSwap right now')),
      h('div', { class: 'chips' }, pop.map((s) =>
        h('span', { class: 'chip plain' }, s.name, h('span', { class: 'lvl' }, ` · ${s.teachers} teach · ${s.learners} learn`))))) : null);
}

function viewAuth(mode) {
  const isSignup = mode === 'signup';
  const err = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'card auth-card', novalidate: true },
    h('h2', {}, isSignup ? 'Join SkillSwap' : 'Welcome back'),
    h('p', { class: 'muted' }, isSignup ? 'It takes a minute. Then tell us what you can teach.' : 'Log in to see your matches.'),
    isSignup ? h('div', { class: 'field' }, h('label', { for: 'name' }, 'Your name'), h('input', { id: 'name', name: 'name', required: true, autocomplete: 'name', maxlength: 60 })) : null,
    h('div', { class: 'field' }, h('label', { for: 'email' }, 'Email'), h('input', { id: 'email', name: 'email', type: 'email', required: true, autocomplete: 'email' })),
    h('div', { class: 'field' }, h('label', { for: 'password' }, 'Password'),
      h('input', { id: 'password', name: 'password', type: 'password', required: true, minlength: 8, autocomplete: isSignup ? 'new-password' : 'current-password' }),
      isSignup ? h('p', { class: 'small muted' }, 'At least 8 characters.') : null),
    err,
    h('button', { class: 'btn', type: 'submit', style: 'width:100%' }, isSignup ? 'Create account' : 'Log in'),
    h('p', { class: 'small muted', style: 'text-align:center;margin-top:16px' },
      isSignup ? 'Already a member? ' : 'New here? ',
      h('a', { href: isSignup ? '#/login' : '#/signup' }, isSignup ? 'Log in' : 'Create an account')),
    !isSignup ? h('p', { class: 'small muted', style: 'text-align:center' }, 'Demo: lerato@demo.test / password123') : null);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; err.textContent = '';
    const body = Object.fromEntries(new FormData(form));
    try {
      const { user } = await api(isSignup ? '/auth/signup' : '/auth/login', { method: 'POST', body });
      state.me = user;
      toast(isSignup ? `Welcome, ${user.name}!` : 'Logged in');
      location.hash = isSignup || !user.teach.length ? '#/profile?new=1' : '#/matches';
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
  });
  setView(form);
  form.querySelector('input').focus();
}

function skillEditor(kind, initial) {
  const list = initial.map((s) => ({ name: s.name, level: s.level }));
  const chipsEl = h('div', { class: 'chips' });
  const nameIn = h('input', { placeholder: kind === 'teach' ? 'e.g. Guitar' : 'e.g. Drawing', list: 'skill-suggest', maxlength: 40, 'aria-label': `Skill to ${kind}` });
  const lvlIn = h('select', { 'aria-label': kind === 'teach' ? 'Your level' : 'Your current level' },
    h('option', { value: '' }, kind === 'teach' ? 'Your level' : 'Current level'),
    LEVELS.map((l) => h('option', { value: l }, l[0].toUpperCase() + l.slice(1))));
  const draw = () => chipsEl.replaceChildren(...(list.length ? list.map((s, i) =>
    h('span', { class: 'chip ' + kind }, s.name, s.level ? h('span', { class: 'lvl' }, '· ' + s.level) : null,
      h('button', { type: 'button', 'aria-label': `Remove ${s.name}`, onclick: () => { list.splice(i, 1); draw(); } }, '×')))
    : [h('span', { class: 'muted small' }, kind === 'teach' ? 'Nothing yet — everyone knows something!' : 'Nothing yet.')]));
  const add = () => {
    const name = nameIn.value.trim().replace(/\s+/g, ' ');
    if (!name) return;
    if (list.some((s) => s.name.toLowerCase() === name.toLowerCase())) return toast('Already on your list', true);
    if (list.length >= 15) return toast('Maximum 15 skills', true);
    list.push({ name, level: lvlIn.value }); nameIn.value = ''; lvlIn.value = ''; draw(); nameIn.focus();
  };
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  draw();
  const el = h('div', { class: 'skill-editor ' + kind },
    h('label', {}, kind === 'teach' ? '🎓 I can teach' : '🌱 I want to learn'),
    chipsEl,
    h('div', { class: 'skill-add' }, nameIn, lvlIn, h('button', { type: 'button', class: `btn sm ${kind}`, onclick: add }, 'Add')));
  return { el, list, pending: () => nameIn.value.trim() };
}

async function viewProfile(params) {
  const me = state.me;
  const isNew = params.get('new') === '1';
  const teach = skillEditor('teach', me.teach);
  const learn = skillEditor('learn', me.learn);
  const err = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'card' },
    skillDatalist('skill-suggest'),
    h('div', { class: 'grid2' },
      h('div', { class: 'field' }, h('label', { for: 'p-name' }, 'Name'), h('input', { id: 'p-name', name: 'name', value: me.name, required: true, maxlength: 60 })),
      h('div', { class: 'field' }, h('label', { for: 'p-loc' }, 'City'), h('input', { id: 'p-loc', name: 'location', value: me.location, placeholder: 'e.g. Cape Town', maxlength: 80 }))),
    h('div', { class: 'field' }, h('label', { for: 'p-format' }, 'How do you like to meet?'),
      h('select', { id: 'p-format', name: 'format' }, Object.entries(formatLabel).map(([v, l]) =>
        h('option', { value: v, selected: me.format === v }, l)))),
    h('div', { class: 'field' }, h('label', { for: 'p-bio' }, 'About you'),
      h('textarea', { id: 'p-bio', name: 'bio', maxlength: 600, placeholder: 'What are you into? How do you like to teach and learn?' }, me.bio)),
    h('div', { class: 'grid2', style: 'margin-bottom:20px' }, teach.el, learn.el),
    err,
    h('div', { class: 'row' },
      h('button', { class: 'btn', type: 'submit' }, isNew ? 'Save & find matches' : 'Save profile'),
      h('a', { class: 'btn ghost', href: `#/u/${me.id}` }, 'View public profile')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = '';
    if (teach.pending() || learn.pending()) { err.textContent = 'You typed a skill but didn’t press “Add”.'; return; }
    const data = Object.fromEntries(new FormData(form));
    try {
      await api('/me', { method: 'PUT', body: { name: data.name, bio: data.bio, location: data.location, format: data.format } });
      const { user } = await api('/me/skills', { method: 'PUT', body: { teach: teach.list, learn: learn.list } });
      state.me = { ...state.me, ...user };
      toast('Profile saved');
      if (isNew) location.hash = '#/matches';
    } catch (ex) { err.textContent = ex.message; }
  });
  setView(
    h('h1', {}, isNew ? 'Set up your profile' : 'My profile'),
    h('p', { class: 'muted' }, isNew ? 'Add at least one skill you can teach and one you want to learn — that’s how we find your matches.' : 'Keep your skills current to get better matches.'),
    form);
}

function matchCard(m) {
  const youTeach = m.youTeachThem[0]?.name || m.user.learn[0]?.name || '—';
  const youLearn = m.theyTeachYou[0]?.name || '—';
  const hitKeys = new Set([...m.theyTeachYou, ...m.youTeachThem].map((s) => s.key));
  return h('article', { class: 'card' },
    h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' },
      m.mutual ? h('span', { class: 'tag mutual' }, 'Perfect match') : h('span', { class: 'tag' }, 'Partial match'),
      h('span', { class: 'small muted' }, [m.sameCity && 'Same city', !m.formatOk && 'Different meeting style'].filter(Boolean).join(' · '))),
    personHeader(m.user),
    m.mutual ? exchange(youTeach, youLearn)
      : h('p', { class: 'small', style: 'margin:14px 0' }, m.theyTeachYou.length
        ? `${m.user.name.split(' ')[0]} teaches ${youLearn} — see if they’d like anything else you know.`
        : `${m.user.name.split(' ')[0]} wants to learn ${m.youTeachThem[0].name}, which you teach.`),
    m.user.bio ? h('p', { class: 'small muted' }, m.user.bio.length > 140 ? m.user.bio.slice(0, 140) + '…' : m.user.bio) : null,
    h('div', { class: 'chips', style: 'margin-bottom:6px' }, m.user.teach.map((s) => chip(s, 'teach', hitKeys.has(s.key)))),
    h('div', { class: 'chips', style: 'margin-bottom:16px' }, m.user.learn.map((s) => chip(s, 'learn', hitKeys.has(s.key)))),
    h('div', { class: 'row' },
      h('button', { class: 'btn sm', onclick: () => proposeSwap(m.user) }, 'Propose a swap'),
      h('a', { class: 'btn sm ghost', href: `#/u/${m.user.id}` }, 'Profile')));
}

async function viewMatches() {
  loading();
  const data = await api('/matches');
  const needsSetup = !state.me.teach.length || !state.me.learn.length;
  setView(
    h('div', { class: 'section-title' },
      h('div', {}, h('h1', { style: 'margin:0' }, 'Your matches'),
        h('p', { class: 'muted', style: 'margin:6px 0 0' }, 'Perfect matches teach what you want and want what you teach.')),
      h('a', { class: 'btn ghost sm', href: '#/profile' }, 'Edit my skills')),
    needsSetup ? h('div', { class: 'card', style: 'margin-bottom:20px;border-color:var(--gold)' },
      h('strong', {}, 'Your profile is incomplete. '),
      'Add ', !state.me.teach.length ? 'a skill you can teach' : 'a skill you want to learn', ' to unlock perfect matches. ',
      h('a', { href: '#/profile' }, 'Add skills →')) : null,
    data.mutual.length ? h('div', { class: 'cards' }, data.mutual.map(matchCard))
      : h('div', { class: 'card empty' }, h('h3', {}, 'No perfect matches yet'),
          h('p', {}, 'Try adding more skills, or browse everyone who teaches what you want.'),
          h('a', { class: 'btn', href: '#/browse' }, 'Browse teachers')),
    data.oneWay.length ? [
      h('div', { class: 'section-title' }, h('h2', {}, 'Worth a conversation'),
        h('span', { class: 'muted small' }, 'One side of the swap lines up')),
      h('div', { class: 'cards' }, data.oneWay.map(matchCard))] : null);
}

async function viewBrowse(params) {
  const term = params.get('skill') || '';
  const input = h('input', { type: 'search', placeholder: 'Search a skill, e.g. guitar', value: term, list: 'skill-suggest', 'aria-label': 'Search skills' });
  const results = h('div', { class: 'cards' });
  const form = h('form', { class: 'row', style: 'margin-bottom:24px', role: 'search' },
    skillDatalist('skill-suggest'),
    h('div', { style: 'flex:1;min-width:220px' }, input), h('button', { class: 'btn', type: 'submit' }, 'Search'));
  form.addEventListener('submit', (e) => { e.preventDefault(); location.hash = '#/browse?skill=' + encodeURIComponent(input.value.trim()); });
  setView(h('h1', {}, 'Browse teachers'),
    h('p', { class: 'muted' }, 'Find people by what they teach.'), form,
    h('div', { class: 'chips', style: 'margin:-8px 0 24px' }, state.popular.slice(0, 12).map((s) =>
      h('a', { class: 'chip plain', href: '#/browse?skill=' + encodeURIComponent(s.name), style: 'text-decoration:none' }, s.name))),
    results);
  const { users } = await api('/users' + (term ? '?skill=' + encodeURIComponent(term) : ''));
  const t = term.toLowerCase();
  results.replaceChildren(...(users.length ? users.map((u) => h('article', { class: 'card' },
    personHeader(u),
    u.bio ? h('p', { class: 'small muted', style: 'margin-top:12px' }, u.bio.length > 120 ? u.bio.slice(0, 120) + '…' : u.bio) : null,
    h('div', { class: 'chips', style: 'margin:12px 0 6px' }, u.teach.map((s) => chip(s, 'teach', t && s.key.includes(t)))),
    h('div', { class: 'chips', style: 'margin-bottom:16px' }, u.learn.map((s) => chip(s, 'learn'))),
    h('div', { class: 'row' },
      h('button', { class: 'btn sm', onclick: () => proposeSwap(u) }, 'Propose a swap'),
      h('a', { class: 'btn sm ghost', href: `#/u/${u.id}` }, 'Profile'))))
    : [h('div', { class: 'card empty', style: 'grid-column:1/-1' }, h('h3', {}, `Nobody teaches “${term}” yet`),
        h('p', {}, 'Add it to your “want to learn” list — you’ll be matched as soon as someone joins.'))]));
}

async function viewUser(id) {
  loading();
  const { user, reviews } = await api('/users/' + id);
  const isMe = user.id === state.me.id;
  const myLearn = new Set(state.me.learn.map((s) => s.key));
  const myTeach = new Set(state.me.teach.map((s) => s.key));
  setView(h('div', { class: 'layout-2' },
    h('aside', { class: 'card', style: 'text-align:center' },
      h('div', { style: 'display:flex;justify-content:center;margin-bottom:12px' }, avatar(user, 'lg')),
      h('h2', { style: 'margin-bottom:4px' }, user.name),
      h('div', { class: 'meta', style: 'justify-content:center;margin-bottom:12px' },
        user.location ? h('span', {}, '📍 ' + user.location) : null, h('span', {}, formatLabel[user.format])),
      h('p', {}, ratingLine(user.rating)),
      isMe ? h('a', { class: 'btn', href: '#/profile' }, 'Edit profile')
        : h('button', { class: 'btn teach', onclick: () => proposeSwap(user) }, 'Propose a swap'),
      h('p', { class: 'small muted', style: 'margin-top:16px' }, 'Member since ' + new Date(user.created_at.replace(' ', 'T') + 'Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))),
    h('section', {},
      h('div', { class: 'card', style: 'margin-bottom:18px' },
        h('h3', {}, 'About'), h('p', { class: user.bio ? '' : 'muted' }, user.bio || 'No bio yet.'),
        h('h3', { style: 'margin-top:20px' }, 'Teaches'),
        h('div', { class: 'chips' }, user.teach.length ? user.teach.map((s) => chip(s, 'teach', !isMe && myLearn.has(s.key))) : h('span', { class: 'muted small' }, '—')),
        h('h3', { style: 'margin-top:20px' }, 'Wants to learn'),
        h('div', { class: 'chips' }, user.learn.length ? user.learn.map((s) => chip(s, 'learn', !isMe && myTeach.has(s.key))) : h('span', { class: 'muted small' }, '—')),
        !isMe ? h('p', { class: 'small muted', style: 'margin-top:14px' }, 'Outlined skills overlap with yours.') : null),
      h('div', { class: 'card' },
        h('h3', {}, `Reviews (${reviews.length})`),
        reviews.length ? reviews.map((r) => h('div', { style: 'padding:12px 0;border-top:1px solid var(--line)' },
          h('div', { class: 'row', style: 'justify-content:space-between' },
            h('a', { href: `#/u/${r.reviewer_id}`, style: 'font-weight:600' }, r.reviewer_name),
            h('span', { class: 'stars' }, stars(r.rating))),
          r.comment ? h('p', { style: 'margin:6px 0 0' }, r.comment) : null))
          : h('p', { class: 'muted' }, 'No reviews yet.')))));
}

function proposeSwap(user) {
  const me = state.me;
  if (!me.teach.length) { toast('Add a skill you can teach first', true); location.hash = '#/profile'; return; }
  const theirLearn = new Set(user.learn.map((s) => s.key));
  const myLearn = new Set(me.learn.map((s) => s.key));
  const offers = [...me.teach].sort((a, b) => theirLearn.has(b.key) - theirLearn.has(a.key));
  const wants = [...user.teach].sort((a, b) => myLearn.has(b.key) - myLearn.has(a.key));
  if (!wants.length) { toast(`${user.name} hasn’t listed anything to teach yet`, true); return; }
  const err = h('p', { class: 'error', role: 'alert' });
  const offerSel = h('select', { id: 'sw-offer', name: 'offer_skill' }, offers.map((s) =>
    h('option', { value: s.name }, s.name + (theirLearn.has(s.key) ? ' ★ they want this' : ''))));
  const wantSel = h('select', { id: 'sw-want', name: 'want_skill' }, wants.map((s) =>
    h('option', { value: s.name }, s.name + (myLearn.has(s.key) ? ' ★ on your list' : ''))));
  const msg = h('textarea', { id: 'sw-msg', name: 'message', maxlength: 1000,
    placeholder: `Hi ${user.name.split(' ')[0]}! I’d love to swap. I’m free most weekday evenings…` });
  const form = h('form', { method: 'dialog' },
    h('h2', {}, `Swap with ${user.name}`),
    h('div', { class: 'field' }, h('label', { for: 'sw-offer' }, 'You’ll teach'), offerSel),
    h('div', { class: 'field' }, h('label', { for: 'sw-want' }, 'You’d like to learn'), wantSel),
    h('div', { class: 'field' }, h('label', { for: 'sw-msg' }, 'A short hello'), msg),
    err,
    h('div', { class: 'row' },
      h('button', { class: 'btn teach', type: 'submit' }, 'Send request'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => modal.close() }, 'Cancel')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = '';
    try {
      const { swap } = await api('/swaps', { method: 'POST', body: { to_user: user.id, offer_skill: offerSel.value, want_skill: wantSel.value, message: msg.value } });
      modal.close(); toast('Swap request sent!');
      location.hash = '#/swaps/' + swap.id;
    } catch (ex) { err.textContent = ex.message; }
  });
  modal.replaceChildren(form);
  modal.showModal();
}

function mySides(s) {
  const mine = s.from_user === state.me.id;
  return { give: mine ? s.offer_skill : s.want_skill, get: mine ? s.want_skill : s.offer_skill, outgoing: mine };
}

async function viewSwaps() {
  loading();
  const { swaps } = await api('/swaps');
  const groups = [
    ['Requests for you', swaps.filter((s) => s.status === 'pending' && s.to_user === state.me.id)],
    ['Active swaps', swaps.filter((s) => s.status === 'accepted')],
    ['Waiting for a reply', swaps.filter((s) => s.status === 'pending' && s.from_user === state.me.id)],
    ['Past', swaps.filter((s) => ['completed', 'declined', 'cancelled'].includes(s.status))],
  ];
  const row = (s) => {
    const { give, get } = mySides(s);
    return h('a', { class: 'card swap-row', href: `#/swaps/${s.id}` },
      avatar({ id: s.other_id, name: s.other_name }),
      h('div', {},
        h('strong', {}, s.other_name), ' ', h('span', { class: `tag ${s.status}` }, s.status),
        h('div', { class: 'small' }, h('span', { style: 'color:var(--teach)' }, give), ' ⇄ ', h('span', { style: 'color:var(--learn)' }, get)),
        s.last_message ? h('div', { class: 'small muted' }, '“' + (s.last_message.length > 70 ? s.last_message.slice(0, 70) + '…' : s.last_message) + '”') : null),
      h('span', { class: 'small muted' }, timeAgo(s.updated_at)));
  };
  setView(h('h1', {}, 'Your swaps'),
    swaps.length ? groups.filter(([, list]) => list.length).map(([title, list]) => [
      h('div', { class: 'section-title' }, h('h2', {}, title)),
      h('div', { class: 'swap-list' }, list.map(row))])
      : h('div', { class: 'card empty' }, h('h3', {}, 'No swaps yet'),
          h('p', {}, 'Find a match and propose your first swap.'), h('a', { class: 'btn', href: '#/matches' }, 'See my matches')));
}

async function viewSwap(id) {
  loading();
  const { swaps } = await api('/swaps');
  const s = swaps.find((x) => x.id === id);
  if (!s) { setView(h('div', { class: 'card empty' }, h('h3', {}, 'Swap not found'), h('a', { href: '#/swaps' }, 'Back to swaps'))); return; }
  const { give, get, outgoing } = mySides(s);
  const other = { id: s.other_id, name: s.other_name };
  const first = other.name.split(' ')[0];

  const act = async (status, confirmText) => {
    if (confirmText && !confirm(confirmText)) return;
    try { await api(`/swaps/${id}/status`, { method: 'POST', body: { status } }); toast('Swap ' + status); render(); }
    catch (ex) { toast(ex.message, true); }
  };
  const actions = [];
  if (s.status === 'pending' && !outgoing) {
    actions.push(h('button', { class: 'btn learn', onclick: () => act('accepted') }, 'Accept swap'),
      h('button', { class: 'btn ghost', onclick: () => act('declined', 'Decline this swap?') }, 'Decline'));
  } else if (s.status === 'pending') {
    actions.push(h('button', { class: 'btn danger', onclick: () => act('cancelled', 'Cancel your request?') }, 'Cancel request'));
  } else if (s.status === 'accepted') {
    actions.push(h('button', { class: 'btn', onclick: () => act('completed', 'Mark this swap as complete? You can then review each other.') }, 'Mark as complete'),
      h('button', { class: 'btn danger sm', onclick: () => act('cancelled', 'End this swap?') }, 'End swap'));
  }

  let review = null;
  if (s.status === 'completed' && !s.reviewed) {
    let rating = 0;
    const starBtns = [1, 2, 3, 4, 5].map((n) => h('button', { type: 'button', 'aria-label': `${n} star${n > 1 ? 's' : ''}`,
      onclick: () => { rating = n; starBtns.forEach((b, i) => b.classList.toggle('on', i < n)); } }, '★'));
    const comment = h('textarea', { maxlength: 600, placeholder: `How was learning ${get} with ${first}?` });
    const rerr = h('p', { class: 'error' });
    review = h('form', { class: 'card', style: 'margin-top:18px' },
      h('h3', {}, `Review ${first}`), h('div', { class: 'star-input' }, starBtns), comment, rerr,
      h('button', { class: 'btn sm', type: 'submit' }, 'Post review'));
    review.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!rating) { rerr.textContent = 'Pick a star rating'; return; }
      try { await api(`/swaps/${id}/review`, { method: 'POST', body: { rating, comment: comment.value } }); toast('Thanks for the review!'); render(); }
      catch (ex) { rerr.textContent = ex.message; }
    });
  } else if (s.status === 'completed') {
    review = h('p', { class: 'small muted', style: 'margin-top:14px' }, '✓ You reviewed this swap.');
  }

  const side = h('aside', {},
    h('div', { class: 'card' },
      h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' },
        h('span', { class: `tag ${s.status}` }, s.status), h('span', { class: 'small muted' }, 'Started ' + timeAgo(s.created_at))),
      h('div', { class: 'person' }, avatar(other), h('a', { href: `#/u/${other.id}` }, h('h3', {}, other.name))),
      exchange(give, get),
      s.message ? h('p', { class: 'small' }, h('strong', {}, outgoing ? 'Your note: ' : `${first}’s note: `), s.message) : null,
      actions.length ? h('div', { class: 'row', style: 'margin-top:14px' }, actions) : null),
    review);

  let main;
  if (['accepted', 'completed'].includes(s.status)) {
    const log = h('div', { class: 'chat-log', 'aria-live': 'polite' });
    const input = h('input', { placeholder: `Message ${first}…`, maxlength: 2000, 'aria-label': 'Message' });
    const form = h('form', { class: 'chat-form' }, input, h('button', { class: 'btn', type: 'submit' }, 'Send'));
    let lastId = 0;
    const append = (m) => {
      lastId = Math.max(lastId, m.id);
      log.append(h('div', { class: 'msg ' + (m.sender_id === state.me.id ? 'me' : 'them') }, m.body,
        m.created_at ? h('time', {}, timeAgo(m.created_at)) : null));
    };
    const poll = async () => {
      try {
        const { messages } = await api(`/swaps/${id}/messages?after=${lastId}`);
        if (messages.length) {
          if (!lastId) log.replaceChildren();
          const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
          messages.forEach(append);
          if (nearBottom || messages.some((m) => m.sender_id === state.me.id)) log.scrollTop = log.scrollHeight;
        }
      } catch { /* keep polling */ }
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = input.value.trim(); if (!text) return;
      input.value = '';
      try { await api(`/swaps/${id}/messages`, { method: 'POST', body: { body: text } }); await poll(); }
      catch (ex) { toast(ex.message, true); input.value = text; }
    });
    log.append(h('p', { class: 'muted small', style: 'text-align:center' }, `Say hi and plan your first session — when, where, and what you’ll cover.`));
    main = h('section', { class: 'card chat' }, h('h3', {}, 'Chat'), log, form);
    await poll();
    state.pollTimer = setInterval(poll, 4000);
  } else {
    const text = {
      pending: outgoing ? `Waiting for ${first} to respond. Chat opens once they accept.` : `${first} wants to swap! Accept to start chatting and plan your first session.`,
      declined: 'This swap was declined.', cancelled: 'This swap was cancelled.',
    }[s.status];
    main = h('section', { class: 'card empty' }, h('h3', {}, s.status === 'pending' ? 'Not started yet' : 'Closed'), h('p', {}, text));
  }
  setView(h('p', {}, h('a', { href: '#/swaps', class: 'small' }, '← All swaps')), h('div', { class: 'layout-2' }, side, main));
}

// ------------------------------------------------------------------ router
async function render() {
  clearInterval(state.pollTimer);
  if (modal.open) modal.close();
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(qs || '');
  const authed = !!state.me;
  const publicPaths = ['/', '/login', '/signup'];
  if (!authed && !publicPaths.includes(path)) { location.hash = '#/login'; return; }
  if (authed && publicPaths.includes(path)) { location.hash = '#/matches'; return; }
  renderNav(path);
  try {
    let m;
    if (path === '/') await viewLanding();
    else if (path === '/login') viewAuth('login');
    else if (path === '/signup') viewAuth('signup');
    else if (path === '/profile') await viewProfile(params);
    else if (path === '/matches') await viewMatches();
    else if (path === '/browse') await viewBrowse(params);
    else if (path === '/swaps') await viewSwaps();
    else if ((m = path.match(/^\/swaps\/(\d+)$/))) await viewSwap(Number(m[1]));
    else if ((m = path.match(/^\/u\/(\d+)$/))) await viewUser(Number(m[1]));
    else setView(h('div', { class: 'card empty' }, h('h3', {}, 'Page not found'), h('a', { href: '#/' }, 'Go home')));
  } catch (ex) {
    setView(h('div', { class: 'card empty' }, h('h3', {}, 'Couldn’t load this page'), h('p', {}, ex.message)));
  }
}

window.addEventListener('hashchange', render);
(async function boot() {
  try {
    const [{ user }, { skills }] = await Promise.all([api('/me'), api('/skills/popular')]);
    state.me = user; state.popular = skills;
  } catch { /* offline */ }
  render();
})();
