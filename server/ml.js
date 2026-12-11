// Logistic regression trained on synthetic data labelled by the rules. Advisory only.
import { SYMPTOMS, triage } from './triage.js';
const features = ({ symptoms, spo2 = 98, temp = 37 }) => [1, ...SYMPTOMS.map(s => +symptoms.includes(s)), Math.max(0, 95 - spo2) / 5, Math.max(0, temp - 37.5)];
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
export const randomCase = (r = rnd) => ({ symptoms: SYMPTOMS.filter(() => r() < 0.15), spo2: Math.round(86 + r() * 14), temp: +(36.5 + r() * 4).toFixed(1) });
const data = Array.from({ length: 2000 }, () => { const c = randomCase(); return [features(c), +['EMERGENCY','URGENT'].includes(triage(c).level)]; });
const w = Array(features({ symptoms: [] }).length).fill(0);
const predict = x => 1 / (1 + Math.exp(-x.reduce((s, v, i) => s + v * w[i], 0)));
for (let e = 0; e < 60; e++) for (const [x, y] of data) { const err = y - predict(x); x.forEach((v, i) => w[i] += 0.05 * err * v); }
export const mlScore = c => Math.round(predict(features(c)) * 100);
