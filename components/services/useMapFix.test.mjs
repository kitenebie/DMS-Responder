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
  const move = longitude => fixes({ coords: { latitude: 12, longitude }, timestamp: Date.now() });
  for (const lng of [124, 124.00001, 124.0002]) move(lng);
  assert.equal(starts, 1);
  assert.deepEqual(markers.map(p => p.longitude), [124, 124.00001, 124.0002]);
  assert.deepEqual(markers, uploads);
  unmount();
  move(124.0003);
  assert.equal(markers.length, 3);
  assert.equal(uploads.length, 4);
  tracking.remove();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stops, 1);
});
