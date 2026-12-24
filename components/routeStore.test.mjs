import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { create } from 'zustand';
import ts from 'typescript';

test('invalid driving geometry uses OSRM, walking never uses a driving route', async () => {
  const mocks = {
    zustand: { create },
    '../src/config/maps': { OPEN_ROUTE_SERVICE_API_KEY: 'test' },
    '../lib/Domain': { getNetworkMode: () => 'online' },
    '../src/config/route': { getOsrmBaseUrl: () => 'https://osrm.test' },
  };
  const source = readFileSync(new URL('./routeStore.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  const calls = [];
  const coordinates = [[1, 2], [3, 4]];
  let osrm = { routes: [{ geometry: { coordinates }, distance: 2400, duration: 360 }] };
  let ors = { features: [{ geometry: { coordinates: [[1, 2]] } }] };
  runInNewContext(outputText, {
    exports, require: id => mocks[id],
    async fetch(url) {
      calls.push(url);
      const body = url.startsWith('https://osrm.test/') ? osrm : ors;
      return { ok: true, json: async () => body };
    },
  });
  const state = exports.useRouteStore.getState;
  const params = { userLng: 1, userLat: 2, destLng: 3, destLat: 4 };
  await state().fetchRoute(params);
  assert.equal(state().routeProvider, 'osrm');
  assert.equal(state().distanceM, 2400);
  assert.equal(state().durationS, 360);
  assert.equal(state().routeGeometry.coordinates, coordinates);
  assert.equal(state().error, null);
  await state().fetchRoute({ ...params, reportId: '91' });
  assert.equal(state().routeReportId, '91');
  assert.equal(calls.length, 2);
  state().clearRoute();
  assert.equal(state().routeReportId, undefined);
  assert.equal(state().distanceM, undefined);
  assert.equal(state().durationS, undefined);
  state().setRouteProfile('foot');
  await state().fetchRoute(params);
  assert.equal(calls.length, 3);
  assert.match(state().error, /invalid route/);
  assert.equal(state().routeGeometry, null);
  state().setRouteProfile('driving');
  osrm = { routes: [] };
  const next = { ...params, userLat: 2.1 };
  await state().fetchRoute(next);
  assert.match(state().error, /OSRM returned an invalid route/);
  assert.equal(state().routeGeometry, null);
  ors = { routes: [{ geometry: { coordinates } }] };
  await state().fetchRoute(next);
  assert.equal(state().routeProvider, 'openrouteservice');
  assert.equal(state().error, null);
});
