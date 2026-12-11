# Triage Platform (demo)
Explainable rule-based triage, live priority queue, waiting-time escalation, audited overrides,
Tamil/English voice intake, offline save and sync, ML second opinion, surge simulator.

**Demo only. Sample data. Not for real patient care.**

## Run (Node 22.13+)
    npm install
    npm run build
    STAFF_PASSWORD=choose-a-password npm start     # http://localhost:3000, staff login: nurse

Windows PowerShell: `$env:STAFF_PASSWORD="choose-a-password"; npm start`
Set JWT_SECRET to keep logins valid across restarts. Test: `npm test`

## Limits
- ML model learns from synthetic data labelled by the rules, so it adds no clinical knowledge.
- Offline: a form already open is saved and synced later; the page cannot be loaded offline.
- Voice needs a supporting browser (e.g. Chrome) and usually internet. Keyword matching ignores negation ("no fever").
