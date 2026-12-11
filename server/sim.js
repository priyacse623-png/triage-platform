// Average waits: arrival order vs priority queue, one doctor
import { triage, LEVELS } from './triage.js';
import { randomCase } from './ml.js';
export function simulate(n = 100, gap = 4, consult = 6) {
  const all = Array.from({ length: n }, (_, i) => ({ at: i * gap, level: triage(randomCase(Math.random)).level }));
  const run = priority => {
    const waiting = [], waits = {}; let t = 0, i = 0;
    while (i < n || waiting.length) {
      while (i < n && all[i].at <= t) waiting.push(all[i++]);
      if (!waiting.length) { t = all[i].at; continue; }
      if (priority) waiting.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || a.at - b.at);
      const p = waiting.shift(); (waits[p.level] ||= []).push(t - p.at); t += consult;
    }
    return Object.fromEntries(Object.entries(waits).map(([k, v]) => [k, Math.round(v.reduce((a, b) => a + b) / v.length)]));
  };
  return { fifo: run(false), priority: run(true) };
}
