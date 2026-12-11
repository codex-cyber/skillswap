# SkillSwap

Match with people who teach what you want to learn, and learn what you teach.
For example, you teach guitar and your partner teaches you drawing.

## Run it

You need **Node.js 22.5 or newer**. There's nothing to install: the app uses only Node's built-in modules, including its SQLite database.

```bash
npm run seed    # optional: adds 8 demo users (password: password123)
npm start       # http://localhost:3000
```

Demo login: `lerato@demo.test` / `password123` (a guitarist who wants to learn drawing; her best match is Sam, an illustrator who wants to learn guitar).

Run `npm run dev` to restart the server automatically when you change a file. Set `PORT` to change the port and `DB_PATH` to move the database. It is stored in `data/skillswap.db` by default.

## Features

- **Accounts**: sign up, log in and log out. Passwords are hashed with scrypt, and sessions use HttpOnly cookies.
- **Profiles**: name, city, how you like to meet (online, in person or both), a bio, plus skills to teach and skills to learn, each with a level.
- **Matching**:
  - *Perfect match*: they teach something you want **and** want something you teach.
  - *Partial match*: only one side lines up.
  - Matches are ranked by how many skills overlap, whether your meeting styles fit, whether you live in the same city, and ratings.
- **Browse**: search for people by the skill they teach.
- **Swaps**: propose a swap (you teach X, you learn Y), then accept, decline, cancel or mark it complete. The nav shows a badge when you have new requests.
- **Chat**: each accepted swap gets its own message thread, which checks for new messages every 4 seconds.
- **Reviews**: after a swap is complete, each partner can rate the other from 1 to 5 stars. Ratings show on profiles.

## Structure

```
server/
  server.js   HTTP server, JSON API, matching algorithm, static file serving
  db.js       SQLite schema (users, skills, sessions, swaps, messages, reviews)
  seed.js     demo data
public/
  index.html  page shell
  styles.css  design
  app.js      single-page frontend (hash routing, no framework)
```

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/signup` `/login` `/logout` | Accounts |
| GET / PUT | `/api/me` | Your profile |
| PUT | `/api/me/skills` | Replace your teach/learn lists |
| GET | `/api/matches` | Ranked mutual and one-way matches |
| GET | `/api/users?skill=guitar` | Browse people by the skill they teach |
| GET | `/api/users/:id` | Public profile and reviews |
| GET / POST | `/api/swaps` | List your swaps or propose one |
| POST | `/api/swaps/:id/status` | Accept, decline, cancel or complete a swap |
| GET / POST | `/api/swaps/:id/messages` | Chat |
| POST | `/api/swaps/:id/review` | Leave a review |
| GET | `/api/skills/popular` | Skill suggestions |

## Security notes

- All SQL queries are parameterised.
- The frontend never puts user text into the page as HTML, which blocks script injection (XSS).
- Requests that change data must be sent as JSON. This guards against cross-site request forgery (CSRF).
- Login and signup attempts are rate-limited.
- Request bodies are capped in size.

Before going live on HTTPS, set `COOKIE_SECURE=1` so session cookies are only sent over HTTPS.

## Ideas for next steps

- Email notifications for new swap requests
- WebSockets for instant chat
- Profile photos
- Session scheduling with calendar invites
- Reporting and blocking users
