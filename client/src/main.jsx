import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import './style.css';

const SYMPTOMS = { 'chest pain': 'நெஞ்சு வலி', breathlessness: 'மூச்சு', 'severe pain': 'கடுமையான வலி', fever: 'காய்ச்சல்', vomiting: 'வாந்தி', headache: 'தலைவலி', cough: 'இருமல்', dizziness: 'தலைசுற்ற' };
const LEVELS = ['EMERGENCY', 'URGENT', 'ROUTINE', 'SELF_CARE'];
const api = async (path, user, body, method) => {
  const r = await fetch('/api/' + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + user?.token }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
  return j;
};
const load = k => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };

function Login({ onLogin }) {
  const [f, set] = useState({ name: '', password: '' }), [err, setErr] = useState('');
  const go = path => api(path, null, f).then(onLogin).catch(e => setErr(e.message));
  return <section className="login" onKeyDown={e => e.key === 'Enter' && e.target.tagName === 'INPUT' && go('login')}>
    <h2>Sign in</h2>
    <label>Name<input onChange={e => set({ ...f, name: e.target.value })} /></label>
    <label>Password<input type="password" onChange={e => set({ ...f, password: e.target.value })} /></label>
    <button onClick={() => go('login')}>Log in</button>
    <button className="ghost" onClick={() => go('register')}>Register as patient</button>
    <p role="alert">{err}</p></section>;
}

function Patient({ user }) {
  const key = 'pending-' + user.name, empty = { symptoms: [], spo2: '', temp: '', notes: '' };
  const [f, set] = useState(empty), [msg, setMsg] = useState('');
  const sync = async () => {
    for (const item of load(key)) {
      try { const r = await api('cases', user, item); setMsg(`Submitted. Triage level: ${r.level}. ${r.reasons.join(', ')}`); }
      catch (e) {
        if (e.status !== 400) return setMsg('Saved on this device. Not yet triaged. If you feel very unwell, tell staff now.');
        setMsg(e.message);
      }
      localStorage.setItem(key, JSON.stringify(load(key).filter(x => x.clientId !== item.clientId)));
    }
  };
  useEffect(() => { sync(); addEventListener('online', sync); return () => removeEventListener('online', sync); }, []);
  const submit = () => {
    localStorage.setItem(key, JSON.stringify([...load(key), { ...f, clientId: Date.now() + '-' + Math.random() }]));
    set(empty); sync();
  };
  const speak = lang => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return setMsg('Voice input is not supported in this browser. Try Chrome.');
    const r = new SR(); r.lang = lang;
    r.onresult = e => {
      const text = e.results[0][0].transcript, t = text.toLowerCase();
      const found = Object.entries(SYMPTOMS).filter(([en, ta]) => t.includes(en) || t.includes(ta)).map(([en]) => en);
      set(p => ({ ...p, notes: text, symptoms: [...new Set([...p.symptoms, ...found])] }));
      setMsg('Check the ticked symptoms before you submit.');
    };
    r.onerror = () => setMsg('Could not hear you. Try again or tick the boxes.');
    r.start();
  };
  const worse = async () => {
    try { const r = await api('recheck', user, f); set(empty); setMsg(`Staff can see your update. Your level: ${r.level}.`); }
    catch (e) { setMsg(e.status ? e.message : 'Could not send. Tell a staff member now.'); }
  };
  const field = k => ({ value: f[k], onChange: e => set({ ...f, [k]: e.target.value }) });
  return <section>
    <h2>How are you feeling?</h2>
    <button onClick={() => speak('ta-IN')}>தமிழில் பேசுங்கள்</button><button onClick={() => speak('en-IN')}>Speak in English</button><br />
    {Object.keys(SYMPTOMS).map(s => <label className="chip" key={s}><input type="checkbox" checked={f.symptoms.includes(s)} onChange={e => set({ ...f, symptoms: e.target.checked ? [...f.symptoms, s] : f.symptoms.filter(x => x !== s) })} />{s}</label>)}<br />
    <input type="number" placeholder="SpO2 %" {...field('spo2')} />
    <input type="number" placeholder="Temperature °C" {...field('temp')} /><br />
    <textarea placeholder="Notes" {...field('notes')} />
    <button onClick={submit}>Submit symptoms</button><button className="ghost" onClick={worse}>I feel worse</button><p>{msg}</p></section>;
}

function Case({ c, user }) {
  const [level, setLevel] = useState(c.level), [reason, setReason] = useState(''), [err, setErr] = useState('');
  const patch = body => api('cases/' + c.id, user, body, 'PATCH').catch(e => setErr(e.message));
  return <article className={c.level}>
    <b>{c.level}</b> {c.name}, waiting {Math.round((Date.now() - c.created) / 60000)} min {c.overdue && <b>(reassess now)</b>} {c.data.worse && <b>(patient feels worse)</b>}
    <div>{c.data.symptoms.join(', ')} | SpO2 {c.data.spo2 ?? '-'} | Temp {c.data.temp ?? '-'} {c.data.notes}</div>
    <div>Why: {c.reasons.join(', ')} (system: {c.system_level}). ML urgent score: {c.ml}%</div>
    <select value={level} onChange={e => setLevel(e.target.value)}>{LEVELS.map(l => <option key={l}>{l}</option>)}</select>
    <input placeholder="Override reason" value={reason} onChange={e => setReason(e.target.value)} />
    <button onClick={() => patch({ level, reason })}>Override</button><button onClick={() => patch({ done: true })}>Mark seen</button> {err}
  </article>;
}

function Staff({ user }) {
  const [report, setReport] = useState(), [queue, setQueue] = useState([]), [sim, setSim] = useState(), [err, setErr] = useState('');
  useEffect(() => {
    const get = () => api('queue', user).then(q => { setQueue(q); setErr(''); }).catch(e => setErr(e.message));
    const s = io({ auth: { token: user.token } }); s.on('connect', get); s.on('queue', get); get();
    return () => s.close();
  }, []);
  return <>
    <h2>Waiting patients: {queue.length}</h2><p>{err}</p>
    <div className="stats">{LEVELS.map(l => <div key={l} className={l}><strong>{queue.filter(c => c.level === l).length}</strong>{l.replace('_', ' ').toLowerCase()}</div>)}</div>
    {!queue.length && <section>No one is waiting. New patient submissions appear here.</section>}
    {queue.map(c => <Case key={c.id + c.level} c={c} user={user} />)}
    <section><button onClick={() => api('report', user).then(setReport)}>Show disagreement report</button>
      {report && <><p>Staff changed the level in {report.changed} of {report.total} cases.</p>
        <meter min="0" max={report.total || 1} value={report.changed} style={{ width: '100%' }} />
        <table><tbody><tr><th>Case</th><th>Before</th><th>Staff chose</th><th>Reason</th></tr>
          {report.rows.map((x, i) => <tr key={i}><td>{x.id}</td><td>{x.system}</td><td>{x.level}</td><td>{x.reason}</td></tr>)}</tbody></table></>}
    </section>
    <section><button onClick={() => api('simulate', user).then(setSim)}>Simulate 100 patients</button>
      {sim && <table><tbody><tr><th>Level</th><th>Arrival order (min)</th><th>Priority (min)</th></tr>
        {LEVELS.map(l => <tr key={l}><td>{l}</td><td>{sim.fifo[l] ?? '-'}</td><td>{sim.priority[l] ?? '-'}</td></tr>)}</tbody></table>}
    </section></>;
}

function App() {
  const [user, setUser] = useState(null);
  return <>
    <nav><b><i>+</i> Triage desk</b>{user && <button className="ghost" onClick={() => setUser(null)}>Log out {user.name}</button>}</nav>
    <main className={user ? '' : 'welcome'}>
      {!user ? <><div className="intro">
        <h1>The sickest patient is seen first.</h1>
        <p>Report your symptoms, and the care team sees who needs help soonest.</p>
        <ul><li className="EMERGENCY">Emergency: seen immediately</li><li className="URGENT">Urgent: within 15 minutes</li><li className="ROUTINE">Routine: within 60 minutes</li><li className="SELF_CARE">Self care: within 120 minutes</li></ul>
      </div><Login onLogin={setUser} /></> : user.role === 'staff' ? <Staff user={user} /> : <Patient user={user} />}
      <footer>Demo system with sample data. Times are demo targets. Not for real patient care.</footer>
    </main></>;
}
createRoot(document.getElementById('root')).render(<App />);
