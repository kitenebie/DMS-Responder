import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import axios from 'axios';

test('team writes use the session token and refresh only once on 419', async () => {
  let refreshes = 0;
  const mocks = {
    axios: { default: { create: axios.create, get: async () => ({ data: { csrf_token: 'fresh' + ++refreshes } }) } },
    '@react-native-async-storage/async-storage': { default: { getItem: async () => null } },
    './domain': { getApiBaseUrl: async () => 'https://example.test' },
    '../../lib/apiLogging': { logApiError() {}, logApiResponse() {} },
  };
  const source = readFileSync(new URL('./axios.tsx', import.meta.url), 'utf8');
  const exports = {};
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText, { exports, require: key => mocks[key] });
  const { api } = exports;
  const sent = [];
  api.defaults.adapter = async config => {
    const token = config.headers.get('X-CSRF-TOKEN');
    sent.push(token);
    if (token === 'old' || config.url.endsWith('/92/estimate')) {
      throw Object.assign(new Error('expired'), { config, response: { status: 419 } });
    }
    return { config, status: 200, data: { csrf_token: 'old' } };
  };
  await api.get('/responder/realtime');
  await api.put('/responder/team', { members: [] });
  await api.post('/responder/team/performance/91/estimate', {});
  await api.get('/responder/team');
  assert.deepEqual(sent, [undefined, 'old', 'fresh1', 'fresh1', undefined]);
  await assert.rejects(api.post('/responder/team/performance/92/estimate', {}), /expired/);
  assert.equal(refreshes, 2);
  assert.equal(sent.length, 7);
  const cookieHeaders = [];
  api.defaults.adapter = async config => {
    cookieHeaders.push([config.headers.get('X-CSRF-TOKEN'), config.headers.get('X-XSRF-TOKEN')]);
    return { config, status: 200, data: {}, headers: {
      'set-cookie': ['session=private; Expires=Thu, 24 Dec 2026 00:00:00 GMT, XSRF-TOKEN=abc%2Bdef%2F%3D; Path=/'],
    } };
  };
  await api.get('/responder/realtime');
  await api.post('/responder/team/performance/91/estimate', {});
  await api.put('/responder/team', { members: [] });
  await api.get('/responder/team');
  assert.deepEqual(cookieHeaders, [[undefined, undefined], [undefined, 'abc+def/='],
    [undefined, 'abc+def/='], [undefined, undefined]]);
  assert.equal(refreshes, 2);
});
