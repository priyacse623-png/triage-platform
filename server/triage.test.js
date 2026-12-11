import test from 'node:test';
import assert from 'node:assert';
import { triage, isOverdue } from './triage.js';
test('low SpO2 is emergency', () => assert.equal(triage({ spo2: 88 }).level, 'EMERGENCY'));
test('high temperature is urgent', () => assert.equal(triage({ symptoms: ['fever'], temp: 40 }).level, 'URGENT'));
test('long wait is overdue', () => assert.ok(isOverdue({ level: 'URGENT', created: Date.now() - 20 * 60000 })));
