// Seeds demo users. Run: npm run seed   (all demo passwords: password123)
const crypto = require('node:crypto');
const db = require('./db');

const people = [
  { name: 'Lerato M.', email: 'lerato@demo.test', location: 'Johannesburg', format: 'both',
    bio: 'Session guitarist by night, accountant by day. Patient teacher, terrible at drawing hands.',
    teach: [['Guitar', 'expert'], ['Music theory', 'advanced']], learn: [['Drawing', 'beginner'], ['Photography', 'beginner']] },
  { name: 'Sam K.', email: 'sam@demo.test', location: 'Cape Town', format: 'online',
    bio: 'Illustrator for children\'s books. Want to finally play the songs I hum all day.',
    teach: [['Drawing', 'expert'], ['Watercolour', 'advanced']], learn: [['Guitar', 'beginner']] },
  { name: 'Priya N.', email: 'priya@demo.test', location: 'Johannesburg', format: 'in-person',
    bio: 'Home cook obsessed with regional Indian food. Learning to code for a career change.',
    teach: [['Cooking', 'expert'], ['Hindi', 'expert']], learn: [['Python', 'beginner'], ['Guitar', 'beginner']] },
  { name: 'Thabo D.', email: 'thabo@demo.test', location: 'Pretoria', format: 'both',
    bio: 'Backend developer. Can explain recursion with snacks. Would love to cook something besides pasta.',
    teach: [['Python', 'expert'], ['JavaScript', 'advanced']], learn: [['Cooking', 'beginner'], ['isiZulu', 'beginner']] },
  { name: 'Ana R.', email: 'ana@demo.test', location: 'Cape Town', format: 'online',
    bio: 'Native Spanish speaker, yoga teacher, aspiring street photographer.',
    teach: [['Spanish', 'expert'], ['Yoga', 'advanced']], learn: [['Photography', 'beginner'], ['Drawing', 'beginner']] },
  { name: 'Jonas W.', email: 'jonas@demo.test', location: 'Johannesburg', format: 'both',
    bio: 'Photographer for 12 years. Trying to learn Spanish before a trip to Mexico.',
    teach: [['Photography', 'expert'], ['Photo editing', 'advanced']], learn: [['Spanish', 'beginner'], ['Music theory', 'beginner']] },
  { name: 'Nomsa Z.', email: 'nomsa@demo.test', location: 'Durban', format: 'online',
    bio: 'Primary school teacher. Happy to teach isiZulu to anyone curious!',
    teach: [['isiZulu', 'expert'], ['Knitting', 'advanced']], learn: [['JavaScript', 'beginner'], ['Yoga', 'beginner']] },
  { name: 'Marco P.', email: 'marco@demo.test', location: 'Cape Town', format: 'in-person',
    bio: 'Barista and drummer. Will trade rhythm for brushstrokes.',
    teach: [['Drums', 'advanced'], ['Coffee brewing', 'expert']], learn: [['Watercolour', 'beginner'], ['Guitar', 'intermediate']] },
];

const insUser = db.prepare('INSERT OR IGNORE INTO users (email, pass_hash, salt, name, bio, location, format) VALUES (?,?,?,?,?,?,?)');
const getUser = db.prepare('SELECT id FROM users WHERE email = ?');
const insSkill = db.prepare('INSERT OR IGNORE INTO skills (user_id, name, key, kind, level) VALUES (?,?,?,?,?)');

for (const p of people) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync('password123', salt, 64).toString('hex');
  insUser.run(p.email, hash, salt, p.name, p.bio, p.location, p.format);
  const { id } = getUser.get(p.email);
  for (const [n, l] of p.teach) insSkill.run(id, n, n.toLowerCase(), 'teach', l);
  for (const [n, l] of p.learn) insSkill.run(id, n, n.toLowerCase(), 'learn', l);
}

// A completed swap with reviews so profiles show ratings
const lerato = getUser.get('lerato@demo.test').id, sam = getUser.get('sam@demo.test').id;
const exists = db.prepare('SELECT 1 FROM swaps WHERE from_user = ? AND to_user = ?').get(sam, lerato);
if (!exists) {
  const { lastInsertRowid: sid } = db.prepare(
    "INSERT INTO swaps (from_user, to_user, offer_skill, want_skill, message, status) VALUES (?,?,?,?,?, 'completed')"
  ).run(sam, lerato, 'Drawing', 'Guitar', 'Hi! I draw for a living and would love to learn guitar.');
  const msg = db.prepare('INSERT INTO messages (swap_id, sender_id, body) VALUES (?,?,?)');
  msg.run(sid, lerato, 'Sounds great — Tuesdays work for me?');
  msg.run(sid, sam, 'Perfect. Bring a pencil, I\'ll bring my ukulele-level guitar skills 😄');
  const rev = db.prepare('INSERT INTO reviews (swap_id, reviewer_id, reviewee_id, rating, comment) VALUES (?,?,?,?,?)');
  rev.run(sid, sam, lerato, 5, 'Lerato got me playing three chords in one evening. Brilliant teacher.');
  rev.run(sid, lerato, sam, 5, 'My stick figures now have elbows. Sam is wonderfully patient.');
}

console.log(`Seeded ${people.length} demo users (password: password123).`);
