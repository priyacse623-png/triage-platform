import express from 'express';
import jwt from 'jsonwebtoken';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { triage, isOverdue, byPriority, LEVELS, SYMPTOMS } from './triage.js';
import { mlScore } from './ml.js';
import { simulate } from './sim.js';

const SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
const db = new DatabaseSync(process.env.DB_FILE || 'triage.db');
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT UNIQUE, hash TEXT, role TEXT);
CREATE TABLE IF NOT EXISTS cases(id INTEGER PRIMARY KEY, user_id INTEGER, client_id TEXT, data TEXT, level TEXT, system_level TEXT, reasons TEXT, ml INTEGER, status TEXT DEFAULT 'waiting', created INTEGER, UNIQUE(user_id, client_id));
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, user_id INTEGER, case_id INTEGER, action TEXT, detail TEXT, at INTEGER);`);
const hash = (pw, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
const verify = (pw, stored) => timingSafeEqual(Buffer.from(hash(pw, stored.split(':')[0])), Buffer.from(stored));
const addUser = (name, pw, role) => db.prepare('INSERT INTO users(name,hash,role) VALUES(?,?,?)').run(name, hash(pw), role);
const find = name => db.prepare('SELECT * FROM users WHERE name=?').get(String(name || '').trim());
if (process.env.STAFF_PASSWORD && !db.prepare("SELECT 1 FROM users WHERE role='staff'").get()) addUser('nurse', process.env.STAFF_PASSWORD, 'staff');

const app = express(); app.use(express.json());
const http = createServer(app), io = new Server(http);
io.use((s, next) => { try { if (jwt.verify(s.handshake.auth.token, SECRET).role !== 'staff') throw 0; next(); } catch { next(new Error('forbidden')); } });
const changed = () => io.emit('queue');
const auth = role => (req, res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || '').slice(7), SECRET); } catch { return res.status(401).json({ error: 'Please log in again' }); }
  if (req.user.role !== role) return res.status(403).json({ error: 'Not allowed' });
  next();
};
const log = (u, c, action, detail = '') => db.prepare('INSERT INTO audit(user_id,case_id,action,detail,at) VALUES(?,?,?,?,?)').run(u, c, action, detail, Date.now());
const session = u => ({ token: jwt.sign({ id: u.id, role: u.role }, SECRET, { expiresIn: '8h' }), role: u.role, name: u.name });

app.post('/api/register', (req, res) => {
  const name = String(req.body.name || '').trim(), password = String(req.body.password || '');
  if (!name || password.length < 6) return res.status(400).json({ error: 'Enter a name and a password of 6+ characters' });
  if (find(name)) return res.status(409).json({ error: 'That name is taken' });
  addUser(name, password, 'patient'); res.json(session(find(name)));
});
app.post('/api/login', (req, res) => {
  const u = find(req.body.name);
  if (!u || !verify(String(req.body.password || ''), u.hash)) return res.status(401).json({ error: 'Wrong name or password' });
  res.json(session(u));
});
const num = (v, lo, hi) => v === '' || v == null ? undefined : (+v >= lo && +v <= hi ? +v : NaN);
app.post('/api/cases', auth('patient'), (req, res) => {
  const { symptoms, clientId, notes = '' } = req.body, spo2 = num(req.body.spo2, 50, 100), temp = num(req.body.temp, 30, 45);
  if (!Array.isArray(symptoms) || symptoms.some(s => !SYMPTOMS.includes(s)) || Number.isNaN(spo2) || Number.isNaN(temp) || typeof clientId !== 'string')
    return res.status(400).json({ error: 'Check symptoms, SpO2 (50-100) and temperature (30-45)' });
  const old = db.prepare('SELECT level,reasons FROM cases WHERE user_id=? AND client_id=?').get(req.user.id, clientId);
  if (old) return res.json({ level: old.level, reasons: JSON.parse(old.reasons) });
  const data = { symptoms, spo2, temp, notes: String(notes).slice(0, 500) }, r = triage(data);
  const id = Number(db.prepare('INSERT INTO cases(user_id,client_id,data,level,system_level,reasons,ml,created) VALUES(?,?,?,?,?,?,?,?)')
    .run(req.user.id, clientId, JSON.stringify(data), r.level, r.level, JSON.stringify(r.reasons), mlScore(data), Date.now()).lastInsertRowid);
  log(req.user.id, id, 'created', r.level); changed(); res.json(r);
});
app.post('/api/recheck', auth('patient'), (req, res) => {
  const { symptoms } = req.body, spo2 = num(req.body.spo2, 50, 100), temp = num(req.body.temp, 30, 45);
  if (!Array.isArray(symptoms) || symptoms.some(s => !SYMPTOMS.includes(s)) || Number.isNaN(spo2) || Number.isNaN(temp))
    return res.status(400).json({ error: 'Check symptoms, SpO2 (50-100) and temperature (30-45)' });
  const c = db.prepare("SELECT * FROM cases WHERE user_id=? AND status='waiting' ORDER BY id DESC").get(req.user.id);
  if (!c) return res.status(404).json({ error: 'You have no waiting case. Submit your symptoms first.' });
  const old = JSON.parse(c.data);
  const data = { symptoms: [...new Set([...old.symptoms, ...symptoms])], spo2: spo2 ?? old.spo2, temp: temp ?? old.temp, notes: String(req.body.notes || old.notes).slice(0, 500), worse: true };
  const r = triage(data), up = LEVELS.indexOf(r.level) < LEVELS.indexOf(c.level); // never lowers a level automatically
  db.prepare('UPDATE cases SET data=?,level=?,system_level=?,reasons=?,ml=? WHERE id=?')
    .run(JSON.stringify(data), up ? r.level : c.level, up ? r.level : c.system_level, up ? JSON.stringify(r.reasons) : c.reasons, mlScore(data), c.id);
  log(req.user.id, c.id, 'recheck', up ? r.level : c.level); changed();
  res.json({ level: up ? r.level : c.level });
});
app.get('/api/report', auth('staff'), (req, res) => {
  const rows = db.prepare("SELECT a.case_id,a.detail,c.system_level FROM audit a JOIN cases c ON c.id=a.case_id WHERE a.action='override' ORDER BY a.id DESC").all()
    .map(a => { const [, level, from, reason] = a.detail.match(/^(\w+)(?: from (\w+))?: ([\s\S]*)$/); return { id: a.case_id, system: from || a.system_level, level, reason }; })
    .filter(x => x.system !== x.level);
  res.json({ total: db.prepare('SELECT COUNT(*) n FROM cases').get().n, changed: new Set(rows.map(x => x.id)).size, rows });
});
app.get('/api/queue', auth('staff'), (req, res) => {
  const rows = db.prepare("SELECT c.*,u.name FROM cases c JOIN users u ON u.id=c.user_id WHERE status='waiting'").all()
    .map(c => ({ ...c, data: JSON.parse(c.data), reasons: JSON.parse(c.reasons), overdue: isOverdue(c) }));
  log(req.user.id, null, 'viewed queue'); res.json(rows.sort(byPriority));
});
app.patch('/api/cases/:id', auth('staff'), (req, res) => {
  const { level, reason, done } = req.body, id = +req.params.id;
  const current = db.prepare('SELECT level FROM cases WHERE id=?').get(id);
  if (!current) return res.status(404).json({ error: 'Case not found' });
  if (done) { db.prepare("UPDATE cases SET status='done' WHERE id=?").run(id); log(req.user.id, id, 'closed'); }
  else {
    if (!LEVELS.includes(level) || !reason?.trim()) return res.status(400).json({ error: 'Choose a level and give a reason' });
    db.prepare('UPDATE cases SET level=? WHERE id=?').run(level, id); log(req.user.id, id, 'override', `${level} from ${current.level}: ${reason}`);
  }
  changed(); res.json({ ok: true });
});
app.get('/api/simulate', auth('staff'), (req, res) => res.json(simulate()));
app.use(express.static('client/dist'));
setInterval(changed, 60000).unref(); // refresh escalation flags
const port = process.env.PORT || 3000;
http.listen(port, () => console.log(`http://localhost:${port}`));
