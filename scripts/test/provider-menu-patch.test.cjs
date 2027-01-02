'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {marker, patchRenderer, switchProvider} = require('../provider-menu-patch.cjs');

function fixture({signedIn = true, provider = 'local-gateway', config = {}, canChangeDefault = true} = {}) {
  const key = JSON.stringify(['codex-offline-previous-provider', 'test.toml', config.profile]);
  const preferences = new Map();
  const writes = [];
  const restarts = [];
  const deps = {
    isSignedIn: signedIn,
    layerFor: () => ({filePath: 'test.toml', expectedVersion: 'version'}),
    lifecycle: {restart: async host => restarts.push(host)},
    storage: {
      getItem: name => preferences.get(name),
      setItem: (name, value) => preferences.set(name, value),
    },
    client: {async sendRequest(method, params) {
      if (method === 'account/read') return {account: signedIn ? {type: 'chatgpt'} : null};
      if (method === 'config/read') return {config: {model_providers: {'local-gateway': {}}, ...config}, layers: []};
      if (method === 'modelProvider/list') {
        return {defaultProviderId: provider, canChangeDefault, data: [
          {id: 'local-gateway', settings: {type: 'customGateway'}},
          {id: 'other-gateway', settings: {type: 'customGateway'}},
        ]};
      }
      assert.equal(method, 'config/value/write');
      writes.push(params);
      return {};
    }},
  };
  return {key, preferences, writes, restarts, deps};
}

test('switches only the selected provider key and restarts the native local host', async () => {
  const {key, preferences, writes, restarts, deps} = fixture();
  await switchProvider(deps);
  assert.equal(preferences.get(key), 'local-gateway');
  assert.deepEqual(writes, [{
    keyPath: 'model_provider', value: 'openai', mergeStrategy: 'replace',
    filePath: 'test.toml', expectedVersion: 'version',
  }]);
  assert.deepEqual(restarts, ['local']);
});

test('restores a remembered provider even when the official account is signed out', async () => {
  const {key, preferences, writes, deps} = fixture({signedIn: false, provider: 'openai'});
  preferences.set(key, 'local-gateway');
  await switchProvider(deps);
  assert.equal(writes[0].value, 'local-gateway');
});

test('preserves an active profile by modifying its exact provider key', async () => {
  const {writes, deps} = fixture({config: {
    profile: 'work',
    profiles: {work: {model_provider: 'local-gateway'}},
  }});
  await switchProvider(deps);
  assert.equal(writes[0].keyPath, 'profiles.work.model_provider');
});

test('does not write config when signed out or managed', async () => {
  for (const setup of [{signedIn: false}, {canChangeDefault: false}]) {
    const {writes, restarts, deps} = fixture(setup);
    await assert.rejects(switchProvider(deps));
    assert.deepEqual(writes, []);
    assert.deepEqual(restarts, []);
  }
});

test('a cached custom provider auth mode does not mask an actual ChatGPT login', async () => {
  const {writes, deps} = fixture();
  await switchProvider({...deps, isSignedIn: false});
  assert.equal(writes[0].value, 'openai');
});

test('only the native recovery path overrides the default authenticated shell', () => {
  const source='path:"/login",element: workspaceRootsTimedOut: new URLSearchParams(n).get("workspaceRecovery") ' +
    'em="auto"===ea?null:ea,eg=function({auth:e,codexFeatureAccess:t,other:n}){return "app"}({})';
  const patched=patchRenderer(source);
  const decide=new Function('P','let ea="auto",'+patched.slice(patched.indexOf('em="auto"'))+';return eg');
  assert.equal(decide({pathname:'/login',search:'?workspaceRecovery=true'}),'login');
  assert.equal(decide({pathname:'/login',search:''}),'app');
  assert.equal(decide({pathname:'/',search:'?workspaceRecovery=true'}),'app');
  assert.equal(patchRenderer(patched),patched);
});

test('patches the second React profile menu independently on the current bundle', t => {
  const fs = require('node:fs');
  const file = require('node:path').resolve(__dirname, '../../../artifacts/voice/web-original/webview/assets/async/494065.048ab5df54.js');
  if (!fs.existsSync(file)) return t.skip('No local desktop bundle');
  const patched = patchRenderer(fs.readFileSync(file, 'utf8'));
  assert.ok(patched.includes(require('../provider-menu-patch.cjs').reactMarker));
  assert.ok(patched.includes('codex-offline-switch-model-source'));
  assert.ok(patched.includes('e2("/login?workspaceRecovery=true")'));
  assert.equal(patchRenderer(patched), patched);
});

test('patches the native menu once and refuses unsupported variants', () => {
  const source = 'function renderer(rspack){const service = rspack("J3me");' +
    'function menu(env,model,settings){let{scope:scope,navigate:navigate,intl:intl}=env,' +
    'native=menus.G({scope:scope,navigate:navigate,settingsNavigationState:model.settingsNavigationState,' +
    'getSettingsOpener:()=>settings}),options=auth.u(model.auth,null!=model.modelProviderName),' +
    'items=[({showOpenAIAuthLoginOption:true,id:"codex.profileDropdown.signInWithOpenAI",href:"/login"})];' +
    'return items.push({id:"settings"},{id:"sidebarHelp.submenu"}),items}return menu}';
  const patched = patchRenderer(source);
  assert.ok(patched.includes(marker));
  assert.ok(patched.includes('href:"/login?workspaceRecovery=true"'));
  assert.match(patched, /function codexOfflineRequire\(id\)\{return rspack\(id\)\}/);
  assert.equal(patchRenderer(patched), patched);
  assert.equal(patchRenderer('let other = true'), 'let other = true');
  assert.throws(() => patchRenderer(source.replace('return items.push', 'return items.concat')), /action shape/);
  assert.doesNotThrow(() => new Function(patched));
});
