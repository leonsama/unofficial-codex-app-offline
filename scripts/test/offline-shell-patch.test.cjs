'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const shell = require('../offline-shell-patch.cjs');
const {normalizeConfigWarning} = require('../desktop-patches/offline-config.cjs');

const sourceRoot = path.resolve(__dirname, '../../../artifacts/voice');
const version = '26.1218.102019';
const snapshots = {
  appId: ['original/.vite/build/early-bootstrap-80-f83580131781ecb1.js', '5350481af494182e6d71a639b7e1d9815ff360dc5c1c4b2314c2783b253443a2'],
  tray: ['original/.vite/build/early-bootstrap-601-fe8604ab69f322c8.js', 'ad32264e504a3e53f8cab65b39bd201886999001577f17891a994665749e84ba'],
  configWarning: ['original/.vite/build/app-server-host.js', 'a7ce904ba5147d1241c776073f165bfc954f33fcf59fc9d71ac3bf48b39f5464'],
  renderer: ['web-original/webview/assets/async/509236.1786ba97b3.js', '161402421467ac4f9c05476ffd98cab0d57f232125a9441ad518c28310b70c55'],
};

test('26.1218.102019 unpacked shell targets have unique markers and parse after patching', t => {
  const manifest = path.join(sourceRoot, 'original/package.json');
  if (!fs.existsSync(manifest)) return t.skip('Local native bundle snapshot not present');
  assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).version, version);
  for (const [kind, [relative, hash]] of Object.entries(snapshots)) {
    const bytes = fs.readFileSync(path.join(sourceRoot, relative));
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), hash, kind);
    const original = bytes.toString('utf8');
    if (kind === 'renderer') {
      assert.equal(shell.patchRenderer(original), original);
      continue;
    }
    const patched = shell.patchHost(original);
    assert.equal(patched.split(shell.markers[kind]).length - 1, shell.expected[kind]);
    assert.equal(shell.patchHost(patched), patched);
    new vm.Script(patched, {filename: relative});
  }
});

test('the Windows tray GUID is stable even for an unpackaged desktop', () => {
  const apply = new Function('e', 'r', 'process', shell.patchHost(
    'return new e.Tray(r.defaultIcon,"win32"===process.platform&&e.app.isPackaged?known[t]?.trayGuid:void 0);'));
  const electron = {app: {isPackaged: false}, Tray: function (icon, guid) { Object.assign(this, {icon, guid}); }};
  assert.equal(apply(electron, {defaultIcon: 'icon'}, {platform: 'win32'}).guid, shell.TRAY_GUID);
  assert.equal(apply(electron, {defaultIcon: 'icon'}, {platform: 'linux'}).guid, undefined);

  const appId = 'delete process.env.CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY,e.app.setAppUserModelId(n.m(b))';
  const setIdentity = new Function('process', 'e', shell.patchHost(appId));
  setIdentity({env: {}}, {app: {setAppUserModelId: id => assert.equal(id, shell.APP_USER_MODEL_ID)}});
  assert.throws(() => shell.patchHost(appId + ';' + appId), /Ambiguous/);
});

const prefix = 'model_providers.provider.name.';
const liveKeys = ['realtime_call_base_url', 'realtime_enabled', 'realtime_media_tunnel', 'realtime_ws_base_url']
  .map(name => prefix + name);
const computer = 'computer_use.windows.always_allowed_app_ids';
const toml = [
  'zzzz = true',
  '[model_providers."provider.name"]',
  'name = "Provider"',
  'realtime_enabled = true',
  'realtime_call_base_url = "https://service.invalid/v1"',
  'realtime_media_tunnel = false',
  'realtime_ws_base_url = "wss://service.invalid/v1"',
  '[computer_use.windows]',
  'always_allowed_app_ids = ["test"]',
].join('\n');

function fixture(t, source = toml) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-warning-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  const file = path.join(home, 'config.toml');
  fs.writeFileSync(file, source, 'utf8');
  return {home, file};
}

function warning(file, keys) {
  const total = keys.length;
  const summary = [
    'Codex is ignoring ' + total + ' unrecognized configuration ' + (total === 1 ? 'setting' : 'settings') +
      '. Check for typos or deprecated settings.',
    ...keys.slice(0, 3).map(key => '  user (' + file + '): \x60' + key + '\x60 is ignored.'),
    ...(total > 3 ? ['  ... and ' + (total - 3) + ' more ignored settings.'] : []),
  ].join('\n');
  return {type: 'mcp-notification', method: 'configWarning', hostId: 'local', params: {summary, details: null}};
}

test('the native three-item limit does not leave a warning for four valid extension settings', t => {
  const {home, file} = fixture(t);
  assert.equal(normalizeConfigWarning(warning(file, liveKeys), home), null);
  assert.equal(fs.readFileSync(file, 'utf8'), toml);
});

test('a visible Windows warning and an unrelated hidden warning both survive', t => {
  const {home, file} = fixture(t);
  const normalized = normalizeConfigWarning(warning(file, [computer, ...liveKeys, 'zzzz']), home);
  assert.match(normalized.params.summary, /^Codex is ignoring 2 unrecognized configuration settings/);
  assert.ok(normalized.params.summary.includes(computer));
  assert.match(normalized.params.summary, /\.\.\. and 1 more ignored settings\.$/);
  assert.doesNotMatch(normalized.params.summary, /realtime_/);
  assert.equal(normalizeConfigWarning(warning(file, [...liveKeys, 'zzzz']), home).params.summary.split('\n')[0],
    'Codex is ignoring 1 unrecognized configuration setting. Check for typos or deprecated settings.');
});

test('invalid extension fields, other locations, remote notices and real config errors survive', t => {
  const {home, file} = fixture(t, toml.replace('https://service.invalid/v1', 'https://user@service.invalid/v1')
    .replace('realtime_media_tunnel = false', 'realtime_media_tunnel = "false"'));
  const normalized = normalizeConfigWarning(warning(file, liveKeys), home);
  assert.match(normalized.params.summary, /2 unrecognized configuration settings/);
  assert.match(normalized.params.summary, /realtime_call_base_url/);
  assert.match(normalized.params.summary, /realtime_media_tunnel/);
  for (const notice of [
    warning(file + '.other', liveKeys),
    warning(file, ['realtime_enabled']),
    {...warning(file, liveKeys), hostId: 'remote'},
    {hostId: 'local', method: 'configWarning', params: {summary: 'Could not load config.toml', details: 'type error'}},
  ]) {
    assert.equal(normalizeConfigWarning(notice, home), notice);
  }
});

test('the host applies the correction before storing or broadcasting a notice', t => {
  const {home, file} = fixture(t);
  const source = 'return class {configNotices=[];broadcastToWindows(a,b,c){' +
    '"mcp-notification"===a.type&&("configWarning"===a.method||"deprecationNotice"===a.method)&&this.configNotices.push(a);b(a)}}';
  const load = key => key === 'node:path' ? path : {
    normalizeConfigWarning: notice => normalizeConfigWarning(notice, home),
  };
  const Host = new Function('require', '__dirname', shell.patchHost(source))(load, __dirname);
  const instance = new Host();
  const received = [];
  instance.broadcastToWindows(warning(file, liveKeys), notice => received.push(notice));
  instance.broadcastToWindows(warning(file, [computer, ...liveKeys]), notice => received.push(notice));
  assert.deepEqual(received, [warning(file, [computer])]);
  assert.deepEqual(instance.configNotices, received);
});
