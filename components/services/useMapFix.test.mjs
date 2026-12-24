import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function loadService(name, mocks) {
  const source = readFileSync(new URL(name + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: id => mocks[id] });
  return exports;
}

test('map and uploader share one GPS watch and unmount independently', async () => {
  let fixes, starts = 0, stops = 0, unmount;
  const { locationService } = loadService('locationService', {
    'react-native': { Platform: { OS: 'android' } },
    'expo-location': {
      Accuracy: { High: 4 },
      getProviderStatusAsync: async () => ({ gpsAvailable: true, networkAvailable: false }),
      async watchPositionAsync(options, callback) {
        starts++;
        assert.equal(options.distanceInterval, 0);
        fixes = callback;
        return { remove() { stops++; } };
      },
    },
  });
  locationService.requestPermission = async () => true;
  const { useMapFix } = loadService('useMapFix', {
    './locationService': { locationService },
    react: { useEffect: fn => { unmount = fn(); } },
  });
  const markers = [], uploads = [];
  useMapFix(true, fix => markers.push(fix));
  const tracking = await locationService.watchPosition(fix => uploads.push(fix));
  await new Promise(resolve => setImmediate(resolve));
  const now = Date.now();
  const move = (longitude, age, speed = 0) => fixes({ coords: { latitude: 12, longitude, accuracy: 23, speed }, timestamp: now - age });
  move(124, 14000);
  move(124.00016, 10000);
  move(124.1, 11000);
  move(124.00025, 5000);
  move(124.00031, 0, 1.4);
  assert.equal(starts, 1);
  assert.deepEqual(markers.map(p => p.longitude), [124, 124, 124, 124.00025, 124.00031]);
  assert.equal(markers[1].capturedAtMs, now - 10000);
  assert.equal(uploads[1].longitude, 124.00016);
  unmount();
  move(124.0004, -1000);
  assert.equal(markers.length, 5);
  assert.equal(uploads.length, 6);
  tracking.remove();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stops, 1);
});
