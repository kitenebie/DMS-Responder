import test from 'node:test';
import assert from 'node:assert/strict';
import { locationQueue } from './locationQueue.ts';

test('offline fixes survive restart, retry and lost acknowledgements without deleting concurrent points', async () => {
  const disk = new Map();
  const storage = {
    setItem: async (k, v) => disk.set(k, v),
    getAllKeys: async () => [...disk.keys()],
    multiGet: async keys => keys.map(k => [k, disk.get(k)]),
    multiRemove: async keys => keys.forEach(k => disk.delete(k)),
  };
  const requests = [];
  let confirm = false;
  const post = async (path, data) => {
    requests.push([path, data]);
    if (path.endsWith('/live')) return new Promise(() => {});
    if (confirm) await queue.capture(fix(6));
    return { data: { confirmed: confirm ? data.points.length : 0 } };
  };
  const updates = [];
  const start = () => locationQueue(storage, post, 1, 2, () => {}, saved => updates.push(saved));
  const time = Date.now() - 30000;
  const fix = i => ({ latitude: 12, longitude: 123 + i / 100000, capturedAtMs: time + i * 5000, accuracy: 23, speed: 0 });
  let queue = start();
  queue.network(false);
  for (let i = 0; i < 6; i++) await queue.capture(fix(i));
  await queue.flush();
  assert.equal(requests.length, 0);
  queue.stop();
  queue = start();
  await locationQueue(storage, post, 2, 2, () => {}).flush();
  assert.equal(requests.length, 0);
  await queue.flush();
  assert.equal(disk.size, 6);
  assert.deepEqual(updates, Array(6).fill(false));
  assert.equal(requests[0][0], '/responder/location/batch');
  assert.deepEqual(requests[0][1].points.map(p => p.captured_at_ms), Array.from({length: 6}, (_, i) => time + i * 5000));
  confirm = true;
  queue.network(false);
  queue.network(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(disk.size, 1);
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(requests[2][0], '/responder/location/live');
  assert.equal(requests[2][1].accuracy_m, 23);
  assert.equal(requests[2][1].speed_mps, 0);
  assert.equal(requests[0][1].points[1].lng, fix(1).longitude);
  assert.equal(requests[0][1].points[1].accuracy_m, 23);
  assert.equal('speed_mps' in requests[0][1].points[1], false);
  await queue.flush();
  assert.equal(disk.size, 0);
  assert.equal(updates.filter(Boolean).length, 2);
});
