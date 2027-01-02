'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {resolveLiveProvider, readLiveProvider, appServerArgs} = require('../desktop-patches/live-provider.cjs');

const provider = {
  base_url: 'https://lb.test/backend-api/codex',
  experimental_bearer_token: 'mock-provider-key',
  realtime_enabled: true,
  realtime_call_base_url: 'https://lb.test/backend-api/codex/',
  realtime_ws_base_url: 'wss://lb.test/v1/',
};
const config = {model_provider: 'lb', model_providers: {lb: provider}};

test('26.1218 live is explicitly enabled by the selected provider only', () => {
  assert.deepEqual(resolveLiveProvider(config, {}), {
    name: 'lb', transport: 'auto', relayUrl: 'https://lb.test/backend-api/codex/realtime/relay',
    callsUrl: 'https://lb.test/backend-api/codex/realtime/calls', wsBase: 'wss://lb.test/v1', key: 'mock-provider-key',
  });
  assert.equal(resolveLiveProvider({
    ...config, experimental_realtime_ws_base_url: 'wss://root.test/v1', experimental_realtime_webrtc_call_base_url: 'https://root.test/codex',
    model_providers: {lb: {...provider, realtime_call_base_url: '', realtime_ws_base_url: ''}},
  }, {}), null);
  assert.equal(resolveLiveProvider({
    ...config, model_providers: {other: provider, lb: {...provider, realtime_enabled: false}},
  }, {}), null);
  assert.equal(resolveLiveProvider({...config, model_providers: {lb: {...provider, realtime_enabled: false}}}, {}), null);
  assert.equal(resolveLiveProvider({...config, model_providers: {lb: {...provider, realtime_call_base_url: ''}}}, {}), null);
  assert.equal(resolveLiveProvider({...config, model_providers: {lb: {...provider, realtime_ws_base_url: ''}}}, {}), null);
});

test('provider credentials are explicit and never fall back to account auth', () => {
  const envProvider = {...provider, experimental_bearer_token: '', env_key: 'LIVE_KEY'};
  assert.equal(resolveLiveProvider({...config, model_providers: {lb: envProvider}}, {LIVE_KEY: 'env-key'}).key, 'env-key');
  assert.equal(resolveLiveProvider({...config, model_providers: {lb: envProvider}}, {}), null);
  assert.equal(resolveLiveProvider({...config, model_providers: {lb: {...envProvider, requires_openai_auth: true}}}, {}), null);
  assert.equal(resolveLiveProvider({...config, model_providers: {lb: {...provider, experimental_bearer_token: 'bad key'}}}, {}), null);
  assert.doesNotMatch(fs.readFileSync(require.resolve('../desktop-patches/live-provider.cjs'), 'utf8'), /auth\.json|OPENAI_API_KEY|chatgpt/);
});

test('live endpoints reject insecure, credential-bearing, query and redirect-like bases', () => {
  for (const value of ['http://lb.test/codex', 'https://user:pass@lb.test/codex', 'https://lb.test/codex?target=other', 'https://lb.test/codex#x', 'not-a-url']) {
    assert.equal(resolveLiveProvider({...config, model_providers: {lb: {...provider, realtime_call_base_url: value}}}, {}), null);
  }
  for (const value of ['ws://lb.test/v1', 'https://lb.test/v1', 'wss://user@lb.test/v1', 'wss://lb.test/v1?x=1']) {
    assert.equal(resolveLiveProvider({...config, model_providers: {lb: {...provider, realtime_ws_base_url: value}}}, {}), null);
  }
});

test('provider-scoped WSS is the only app-server config override', () => {
  const settings = resolveLiveProvider(config, {});
  assert.deepEqual(appServerArgs(settings), ['-c', 'experimental_realtime_ws_base_url="wss://lb.test/v1"']);
  assert.deepEqual(appServerArgs(null), []);
  assert.ok(!appServerArgs(settings).join(' ').includes('mock-provider-key'));
});

test('a launched app-server reads CODEX_HOME from its own environment', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'live-provider-'));
  try {
    fs.writeFileSync(path.join(home, 'config.toml'), [
      'model_provider = "lb"',
      '[model_providers.lb]',
      'experimental_bearer_token = "provider-key"',
      'realtime_enabled = true',
      'realtime_call_base_url = "https://lb.test/backend-api/codex"',
      'realtime_ws_base_url = "wss://lb.test/v1"',
    ].join('\n'));
    assert.equal(readLiveProvider({CODEX_HOME: home}).wsBase, 'wss://lb.test/v1');
    assert.equal(readLiveProvider({CODEX_HOME: home + '-missing'}), null);
  } finally { fs.rmSync(home, {recursive: true, force: true}); }
});

test('per-provider transport is strict and defaults to negotiation', () => {
  for (const [value, expected] of [[true, 'wss'], [false, 'turn'], ['false', undefined]]) {
    const selected = {...provider, realtime_media_tunnel: value};
    assert.equal(resolveLiveProvider({...config, model_providers: {lb: selected}})?.transport, expected);
  }
});
