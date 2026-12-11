// SkillSwap — backend API + static file server.
// Zero dependencies: Node's http, crypto and built-in SQLite.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_DAYS = 30;
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const LEVELS = ['', 'beginner', 'intermediate', 'advanced', 'expert'];
const FORMATS = ['online', 'in-person', 'both'];

// ---------------------------------------------------------------- helpers
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);

const normKey = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
const cleanName = (s) => String(s).trim().replace(/\s+/g, ' ');

function str(v, field, { min = 0, max = 500, required = false } = {}) {
  if (v === undefined || v === null) {
    if (required) throw bad(`${field} is required`);
    return '';
  }
  if (typeof v !== 'string') throw bad(`${field} must be text`);
  const t = v.trim();
  if (required && !t) throw bad(`${field} is required`);
  if (t.length < min) throw bad(`${field} must be at least ${min} characters`);
  if (t.length > max) throw bad(`${field} must be at most ${max} characters`);
  return t;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}
function verifyPassword(password, salt, expected) {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function sessionCookie(token, maxAge) {
  return `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`;
}

function send(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 100_000) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(bad('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

// Simple in-memory rate limiter for auth endpoints
const attempts = new Map();
function rateLimit(key, limit = 10, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const rec = attempts.get(key) || { count: 0, reset: now + windowMs };
  if (now > rec.reset) { rec.count = 0; rec.reset = now + windowMs; }
  rec.count++;
  attempts.set(key, rec);
  if (rec.count > limit) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
}

// ---------------------------------------------------------------- queries
const q = {
  userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  userById: db.prepare('SELECT id, name, bio, location, format, created_at FROM users WHERE id = ?'),
  insertUser: db.prepare('INSERT INTO users (email, pass_hash, salt, name) VALUES (?, ?, ?, ?)'),
  updateUser: db.prepare('UPDATE users SET name = ?, bio = ?, location = ?, format = ? WHERE id = ?'),
  insertSession: db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)'),
  sessionUser: db.prepare('SELECT user_id FROM sessions WHERE token = ? AND expires_at > ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
  skillsOf: db.prepare('SELECT name, key, kind, level FROM skills WHERE user_id = ? ORDER BY kind, name'),
  deleteSkills: db.prepare('DELETE FROM skills WHERE user_id = ?'),
  insertSkill: db.prepare('INSERT OR IGNORE INTO skills (user_id, name, key, kind, level) VALUES (?, ?, ?, ?, ?)'),
  ratingOf: db.prepare('SELECT ROUND(AVG(rating), 1) AS avg, COUNT(*) AS count FROM reviews WHERE reviewee_id = ?'),
  reviewsOf: db.prepare(`
    SELECT r.rating, r.comment, r.created_at, u.id AS reviewer_id, u.name AS reviewer_name
    FROM reviews r JOIN users u ON u.id = r.reviewer_id
    WHERE r.reviewee_id = ? ORDER BY r.id DESC LIMIT 20`),
  popularSkills: db.prepare(`
    SELECT MIN(name) AS name, key,
           SUM(kind = 'teach') AS teachers, SUM(kind = 'learn') AS learners
    FROM skills GROUP BY key ORDER BY COUNT(*) DESC, key LIMIT 60`),
  swapById: db.prepare('SELECT * FROM swaps WHERE id = ?'),
  openSwapBetween: db.prepare(`
    SELECT id FROM swaps
    WHERE status IN ('pending','accepted')
      AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))`),
  insertSwap: db.prepare('INSERT INTO swaps (from_user, to_user, offer_skill, want_skill, message) VALUES (?, ?, ?, ?, ?)'),
  setSwapStatus: db.prepare("UPDATE swaps SET status = ?, updated_at = datetime('now') WHERE id = ?"),
  swapsOf: db.prepare(`
    SELECT s.*,
      CASE WHEN s.from_user = :me THEN s.to_user ELSE s.from_user END AS other_id,
      (SELECT name FROM users WHERE id = CASE WHEN s.from_user = :me THEN s.to_user ELSE s.from_user END) AS other_name,
      (SELECT body FROM messages m WHERE m.swap_id = s.id ORDER BY m.id DESC LIMIT 1) AS last_message,
      (SELECT COUNT(*) FROM messages m WHERE m.swap_id = s.id) AS message_count,
      EXISTS (SELECT 1 FROM reviews r WHERE r.swap_id = s.id AND r.reviewer_id = :me) AS reviewed
    FROM swaps s WHERE s.from_user = :me OR s.to_user = :me
    ORDER BY s.updated_at DESC, s.id DESC`),
  messagesAfter: db.prepare(`
    SELECT m.id, m.sender_id, m.body, m.created_at FROM messages m
    WHERE m.swap_id = ? AND m.id > ? ORDER BY m.id LIMIT 200`),
  insertMessage: db.prepare('INSERT INTO messages (swap_id, sender_id, body) VALUES (?, ?, ?)'),
  touchSwap: db.prepare("UPDATE swaps SET updated_at = datetime('now') WHERE id = ?"),
  insertReview: db.prepare('INSERT INTO reviews (swap_id, reviewer_id, reviewee_id, rating, comment) VALUES (?, ?, ?, ?, ?)'),
  browseAll: db.prepare(`
    SELECT u.id FROM users u WHERE u.id != ? AND EXISTS (SELECT 1 FROM skills s WHERE s.user_id = u.id)
    ORDER BY u.id DESC LIMIT 60`),
  browseBySkill: db.prepare(`
    SELECT DISTINCT u.id FROM users u JOIN skills s ON s.user_id = u.id
    WHERE u.id != ? AND s.kind = 'teach' AND s.key LIKE ? ESCAPE '\\'
    ORDER BY u.id DESC LIMIT 60`),
};

function publicProfile(id) {
  const u = q.userById.get(id);
  if (!u) return null;
  const skills = q.skillsOf.all(id);
  const rating = q.ratingOf.get(id);
  return {
    ...u,
    teach: skills.filter((s) => s.kind === 'teach').map(({ name, key, level }) => ({ name, key, level })),
    learn: skills.filter((s) => s.kind === 'learn').map(({ name, key, level }) => ({ name, key, level })),
    rating: { avg: rating.avg, count: rating.count },
  };
}

function currentUserId(req) {
  const token = parseCookies(req).sid;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row = q.sessionUser.get(token, Date.now());
  return row ? row.user_id : null;
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  q.insertSession.run(token, userId, Date.now() + SESSION_DAYS * 864e5);
  res.setHeader('Set-Cookie', sessionCookie(token, SESSION_DAYS * 86400));
}

// ---------------------------------------------------------------- matching
// A "perfect match" is mutual: they teach something you want AND want something you teach.
function computeMatches(meId) {
  const mine = q.skillsOf.all(meId);
  const myTeach = mine.filter((s) => s.kind === 'teach');
  const myLearn = mine.filter((s) => s.kind === 'learn');
  if (!myTeach.length && !myLearn.length) return { mutual: [], oneWay: [], needsSkills: true };

  const teachKeys = myTeach.map((s) => s.key);
  const learnKeys = myLearn.map((s) => s.key);
  const ph = (n) => Array(n).fill('?').join(',') || "''";
  const rows = db.prepare(`
    SELECT user_id, name, key, kind, level FROM skills
    WHERE user_id != ?
      AND ((kind = 'teach' AND key IN (${ph(learnKeys.length)}))
        OR (kind = 'learn' AND key IN (${ph(teachKeys.length)})))
  `).all(meId, ...learnKeys, ...teachKeys);

  const byUser = new Map();
  for (const r of rows) {
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, { theyTeachYou: [], youTeachThem: [] });
    const m = byUser.get(r.user_id);
    if (r.kind === 'teach') m.theyTeachYou.push({ name: r.name, key: r.key, level: r.level });
    else m.youTeachThem.push({ name: myTeach.find((t) => t.key === r.key).name, key: r.key, theirLevel: r.level });
  }

  const me = q.userById.get(meId);
  const results = [];
  for (const [uid, m] of byUser) {
    const profile = publicProfile(uid);
    const mutual = m.theyTeachYou.length > 0 && m.youTeachThem.length > 0;
    let score = mutual ? 100 : 0;
    score += 10 * Math.min(m.theyTeachYou.length, 3) + 10 * Math.min(m.youTeachThem.length, 3);
    const formatOk = me.format === 'both' || profile.format === 'both' || me.format === profile.format;
    if (formatOk) score += 10;
    const sameCity = me.location && profile.location &&
      normKey(me.location) === normKey(profile.location);
    if (sameCity) score += 8;
    if (profile.rating.count) score += profile.rating.avg * 2;
    results.push({ user: profile, ...m, mutual, score: Math.round(score), formatOk, sameCity: !!sameCity });
  }
  results.sort((a, b) => b.score - a.score);
  return {
    mutual: results.filter((r) => r.mutual),
    oneWay: results.filter((r) => !r.mutual),
    needsSkills: !myTeach.length || !myLearn.length,
  };
}

// ---------------------------------------------------------------- routes
const routes = [];
const route = (method, pattern, handler, { auth = true } = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '(\\d+)'; }) + '$');
  routes.push({ method, re, keys, handler, auth });
};

// --- auth
route('POST', '/api/auth/signup', async ({ req, res, body }) => {
  rateLimit('signup:' + req.socket.remoteAddress, 20);
  const email = str(body.email, 'Email', { required: true, max: 200 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Please enter a valid email');
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8) throw bad('Password must be at least 8 characters');
  if (password.length > 200) throw bad('Password is too long');
  const name = str(body.name, 'Name', { required: true, max: 60 });
  if (q.userByEmail.get(email)) throw new HttpError(409, 'An account with that email already exists');
  const { hash, salt } = hashPassword(password);
  const { lastInsertRowid } = q.insertUser.run(email, hash, salt, name);
  createSession(res, Number(lastInsertRowid));
  return { user: publicProfile(Number(lastInsertRowid)) };
}, { auth: false });

route('POST', '/api/auth/login', async ({ req, res, body }) => {
  rateLimit('login:' + req.socket.remoteAddress);
  const email = str(body.email, 'Email', { required: true, max: 200 }).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const user = q.userByEmail.get(email);
  if (!user || !verifyPassword(password, user.salt, user.pass_hash)) {
    throw new HttpError(401, 'Wrong email or password');
  }
  createSession(res, user.id);
  return { user: publicProfile(user.id) };
}, { auth: false });

route('POST', '/api/auth/logout', async ({ req, res }) => {
  const token = parseCookies(req).sid;
  if (token) q.deleteSession.run(token);
  res.setHeader('Set-Cookie', sessionCookie('', 0));
  return { ok: true };
}, { auth: false });

// --- me
route('GET', '/api/me', async ({ req }) => {
  const id = currentUserId(req);
  if (!id) return { user: null };
  const user = publicProfile(id);
  user.email = db.prepare('SELECT email FROM users WHERE id = ?').get(id).email;
  return { user };
}, { auth: false });

route('PUT', '/api/me', async ({ userId, body }) => {
  const name = str(body.name, 'Name', { required: true, max: 60 });
  const bio = str(body.bio, 'Bio', { max: 600 });
  const location = str(body.location, 'Location', { max: 80 });
  const format = FORMATS.includes(body.format) ? body.format : 'both';
  q.updateUser.run(name, bio, location, format, userId);
  return { user: publicProfile(userId) };
});

route('PUT', '/api/me/skills', async ({ userId, body }) => {
  const parse = (list, kind) => {
    if (!Array.isArray(list)) return [];
    if (list.length > 15) throw bad(`You can list at most 15 skills to ${kind}`);
    return list.map((s) => {
      const name = cleanName(str(s && s.name, 'Skill name', { required: true, max: 40 }));
      const level = LEVELS.includes(s.level) ? s.level : '';
      return { name, key: normKey(name), level, kind };
    });
  };
  const all = [...parse(body.teach, 'teach'), ...parse(body.learn, 'learn')];
  db.exec('BEGIN');
  try {
    q.deleteSkills.run(userId);
    for (const s of all) q.insertSkill.run(userId, s.name, s.key, s.kind, s.level);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { user: publicProfile(userId) };
});

// --- discovery
route('GET', '/api/skills/popular', async () => ({ skills: q.popularSkills.all() }), { auth: false });

route('GET', '/api/matches', async ({ userId }) => computeMatches(userId));

route('GET', '/api/users', async ({ userId, url }) => {
  const term = (url.searchParams.get('skill') || '').trim().toLowerCase().slice(0, 40);
  const ids = term
    ? q.browseBySkill.all(userId, '%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%')
    : q.browseAll.all(userId);
  return { users: ids.map((r) => publicProfile(r.id)) };
});

route('GET', '/api/users/:id', async ({ params }) => {
  const user = publicProfile(params.id);
  if (!user) throw new HttpError(404, 'User not found');
  return { user, reviews: q.reviewsOf.all(params.id) };
});

// --- swaps
function loadSwapFor(id, userId) {
  const swap = q.swapById.get(id);
  if (!swap || (swap.from_user !== userId && swap.to_user !== userId)) throw new HttpError(404, 'Swap not found');
  return swap;
}

route('GET', '/api/swaps', async ({ userId }) => ({ swaps: q.swapsOf.all({ me: userId }) }));

route('POST', '/api/swaps', async ({ userId, body }) => {
  const toUser = Number(body.to_user);
  if (!Number.isInteger(toUser) || toUser === userId) throw bad('Pick someone to swap with');
  if (!q.userById.get(toUser)) throw new HttpError(404, 'User not found');
  const offer = cleanName(str(body.offer_skill, 'The skill you teach', { required: true, max: 40 }));
  const want = cleanName(str(body.want_skill, 'The skill you want to learn', { required: true, max: 40 }));
  const message = str(body.message, 'Message', { max: 1000 });
  if (q.openSwapBetween.get(userId, toUser, toUser, userId)) {
    throw new HttpError(409, 'You already have an open swap with this person');
  }
  const { lastInsertRowid } = q.insertSwap.run(userId, toUser, offer, want, message);
  return { swap: q.swapById.get(Number(lastInsertRowid)) };
});

route('POST', '/api/swaps/:id/status', async ({ userId, params, body }) => {
  const swap = loadSwapFor(params.id, userId);
  const next = body.status;
  const isRecipient = swap.to_user === userId;
  const allowed =
    (swap.status === 'pending' && isRecipient && (next === 'accepted' || next === 'declined')) ||
    (swap.status === 'pending' && !isRecipient && next === 'cancelled') ||
    (swap.status === 'accepted' && (next === 'completed' || next === 'cancelled'));
  if (!allowed) throw bad(`Can't change this swap from ${swap.status} to ${next}`);
  q.setSwapStatus.run(next, swap.id);
  return { swap: q.swapById.get(swap.id) };
});

route('GET', '/api/swaps/:id/messages', async ({ userId, params, url }) => {
  loadSwapFor(params.id, userId);
  const after = Number(url.searchParams.get('after')) || 0;
  return { messages: q.messagesAfter.all(params.id, after) };
});

route('POST', '/api/swaps/:id/messages', async ({ userId, params, body }) => {
  const swap = loadSwapFor(params.id, userId);
  if (!['accepted', 'completed'].includes(swap.status)) throw bad('Chat opens once the swap is accepted');
  const text = str(body.body, 'Message', { required: true, max: 2000 });
  const { lastInsertRowid } = q.insertMessage.run(swap.id, userId, text);
  q.touchSwap.run(swap.id);
  return { message: { id: Number(lastInsertRowid), sender_id: userId, body: text } };
});

route('POST', '/api/swaps/:id/review', async ({ userId, params, body }) => {
  const swap = loadSwapFor(params.id, userId);
  if (swap.status !== 'completed') throw bad('You can review once the swap is marked complete');
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad('Rating must be 1–5 stars');
  const comment = str(body.comment, 'Comment', { max: 600 });
  const other = swap.from_user === userId ? swap.to_user : swap.from_user;
  try { q.insertReview.run(swap.id, userId, other, rating, comment); }
  catch { throw new HttpError(409, 'You already reviewed this swap'); }
  return { ok: true };
});

// ---------------------------------------------------------------- static files
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};
function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, url.pathname);
  }
  try {
    // CSRF protection: state-changing requests must be JSON (cross-site forms can't send that).
    if (req.method !== 'GET' && !(req.headers['content-type'] || '').includes('application/json')) {
      throw new HttpError(415, 'Requests must be JSON');
    }
    let match, params = {};
    const r = routes.find((rt) => rt.method === req.method && (match = rt.re.exec(url.pathname)));
    if (!r) throw new HttpError(404, 'Not found');
    r.keys.forEach((k, i) => { params[k] = Number(match[i + 1]); });
    const userId = currentUserId(req);
    if (r.auth && !userId) throw new HttpError(401, 'Please log in');
    const body = req.method === 'GET' ? {} : await readBody(req);
    const result = await r.handler({ req, res, url, params, body, userId });
    send(res, 200, result);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    send(res, status, { error: status === 500 ? 'Something went wrong' : err.message });
  }
});

setInterval(() => q.purgeSessions.run(Date.now()), 3600e3).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`SkillSwap running at http://localhost:${PORT}`));
}
module.exports = server;
