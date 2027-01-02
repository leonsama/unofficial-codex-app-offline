'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const text = value => typeof value === 'string' ? value.trim() : '';

function parseToml(source) {
  try { return require('smol-toml').parse(source); } catch (fallback) {
    // The packaged desktop keeps gateway dependencies under its web runtime.
    try {
      const {createRequire} = require('node:module');
      const packaged = process.resourcesPath || path.basename(path.dirname(__dirname)) === 'app';
      const runtime = path.resolve(__dirname, '../../', packaged ? 'web' : 'web-gateway');
      const load = createRequire(path.join(runtime, 'package.json'));
      return load('smol-toml').parse(source);
    } catch { throw fallback; }
  }
}

function secureBase(value, protocols) {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!protocols.includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    url.pathname = url.pathname.replace(/\/+$/, '') + '/';
    return url;
  } catch { return null; }
}

/**
 * Resolve only the provider selected in config.toml.  Live is opt-in per
 * provider; a stale root-level experimental setting cannot enable it or choose
 * where this provider's credential is sent.
 */
function resolveLiveProvider(config, env = process.env) {
  if (!config || typeof config !== 'object') return null;
  const profile = config.profile ? config.profiles?.[config.profile] : null;
  const name = text(profile?.model_provider ?? config.model_provider);
  const provider = name ? config.model_providers?.[name] : null;
  if (!name || !provider || provider.realtime_enabled !== true) return null;

  const tunnel = provider.realtime_media_tunnel;
  if (tunnel !== undefined && typeof tunnel !== 'boolean') return null;
  const transport = tunnel === undefined ? 'auto' : tunnel ? 'wss' : 'turn';
  const call = secureBase(provider.realtime_call_base_url, ['https:']);
  const ws = secureBase(provider.realtime_ws_base_url, ['wss:']);
  if (!call || !ws) return null;

  let key = text(provider.experimental_bearer_token);
  if (!key && text(provider.env_key)) key = text(env[text(provider.env_key)]);
  if (!key || /[\s\x00-\x1f\x7f]/.test(key)) return null;

  try {
    return {
      name, transport,
      relayUrl: new URL('realtime/relay', call).href,
      callsUrl: new URL('realtime/calls', call).href,
      wsBase: ws.href.replace(/\/+$/, ''),
      key,
    };
  } catch { return null; }
}

function readLiveProvider(home, env = process.env) {
  if (home && typeof home === 'object') { env = home; home = undefined; }
  home = home || env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
  try {
    const file = path.join(home, 'config.toml');
    if (!fs.existsSync(file)) return null;
    const config = parseToml(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return resolveLiveProvider(config, env);
  } catch { return null; }
}

function appServerArgs(settings) {
  return settings ? ['-c', 'experimental_realtime_ws_base_url=' + JSON.stringify(settings.wsBase)] : [];
}

module.exports = {parseToml, resolveLiveProvider, readLiveProvider, appServerArgs};
