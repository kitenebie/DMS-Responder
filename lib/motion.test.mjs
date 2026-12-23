import test from 'node:test';
import assert from 'node:assert/strict';
import { motionStatus } from './motion.ts';

test('GPS speed determines motion independently of the selected vehicle', () => {
  assert.equal(motionStatus(0, 30, 5, 4), 'Standby');
  assert.equal(motionStatus(0.3, 2, 5, 4), 'Standby');
  assert.equal(motionStatus(1.2, 6, 5, 12), 'Moving');
  assert.equal(motionStatus(5, 25, 5, 4), 'Driving');
});

test('missing speed ignores drift and long gaps, then infers movement from good fixes', () => {
  assert.equal(motionStatus(undefined, 8, 5, 10), 'Standby');
  assert.equal(motionStatus(undefined, 200, 40, 4), 'Standby');
  assert.equal(motionStatus(-1, 9, 5, 4), 'Moving');
  assert.equal(motionStatus(undefined, 30, 5, 4), 'Driving');
});
