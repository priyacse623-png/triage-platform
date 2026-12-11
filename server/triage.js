export const SYMPTOMS = ['chest pain','breathlessness','severe pain','fever','vomiting','headache','cough','dizziness'];
export const LEVELS = ['EMERGENCY','URGENT','ROUTINE','SELF_CARE'];
// Demo thresholds only. Not clinically validated.
export function triage({ symptoms = [], spo2, temp }) {
  const has = s => symptoms.includes(s);
  const pick = (level, list) => { const reasons = list.filter(x => x[0]).map(x => x[1]); return reasons.length && { level, reasons }; };
  return pick('EMERGENCY', [[spo2 != null && spo2 < 92, 'SpO2 below 92%'], [has('chest pain') && has('breathlessness'), 'Chest pain with breathlessness']])
    || pick('URGENT', [[temp >= 39.5, 'Temperature 39.5 C or higher'], [has('severe pain'), 'Severe pain'], [has('chest pain'), 'Chest pain'], [has('breathlessness'), 'Breathlessness']])
    || (symptoms.length ? { level: 'ROUTINE', reasons: ['Symptoms without warning signs'] } : { level: 'SELF_CARE', reasons: ['No symptoms selected'] });
}
export const LIMIT = { EMERGENCY: 0, URGENT: 15, ROUTINE: 60, SELF_CARE: 120 }; // minutes
export const isOverdue = (c, now = Date.now()) => (now - c.created) / 60000 > LIMIT[c.level];
export const byPriority = (a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || b.overdue - a.overdue || a.created - b.created;
