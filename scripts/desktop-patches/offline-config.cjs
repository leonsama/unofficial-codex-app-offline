'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {parseToml} = require('./live-provider.cjs');

const header = /^Codex is ignoring ([1-9]\d*) unrecognized configuration (setting|settings)\. Check for typos or deprecated settings\.$/;
const sample = /^  (.+?) \((.+)\): \x60([^\x60]+)\x60 is ignored\.$/;
const order = (left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right));

function isSecureBase(value, protocol) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === protocol && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function liveSettings(toml) {
  const settings = new Map();
  for (const [name, provider] of Object.entries(toml.model_providers ?? {})) {
    const prefix = 'model_providers.' + name + '.';
    if (!provider || typeof provider !== 'object' || Array.isArray(provider)) continue;
    for (const [key, value] of Object.entries(provider)) {
      switch (key) {
        case 'realtime_enabled':
        case 'realtime_media_tunnel':
          settings.set(prefix + key, typeof value === 'boolean');
          break;
        case 'realtime_call_base_url':
          settings.set(prefix + key, isSecureBase(value, 'https:'));
          break;
        case 'realtime_ws_base_url':
          settings.set(prefix + key, isSecureBase(value, 'wss:'));
          break;
      }
    }
  }
  return settings;
}

function sameFile(left, right) {
  left = path.resolve(left);
  right = path.resolve(right);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function normalizeConfigWarning(notice, home = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex')) {
  const params = notice.params;
  if (notice.method !== 'configWarning' || notice.hostId !== 'local' ||
      params?.details !== null || typeof params.summary !== 'string') return notice;
  const [heading, ...lines] = params.summary.split(/\r?\n/);
  const match = header.exec(heading);
  if (!match) return notice;
  const count = Number(match[1]);
  if (!Number.isSafeInteger(count) || match[2] !== (count === 1 ? 'setting' : 'settings')) return notice;
  const hidden = Math.max(0, count - 3);
  if (hidden && lines.pop() !== '  ... and ' + hidden + ' more ignored settings.') return notice;
  if (lines.length !== Math.min(count, 3)) return notice;
  const records = lines.map(line => sample.exec(line));
  if (records.some(record => !record)) return notice;

  const file = path.join(home, 'config.toml');
  const fromUserConfig = records.map(([, source, filename]) => source === 'user' && sameFile(filename, file));
  if (!fromUserConfig.some(Boolean)) return notice;
  let settings;
  try {
    settings = liveSettings(parseToml(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  } catch {
    return notice;
  }

  const preserved = lines.filter((_, index) => !fromUserConfig[index] || settings.get(records[index][3]) !== true);
  let remainingHidden = hidden;
  if (hidden && fromUserConfig.every(Boolean)) {
    // The observed native formatter sorts the ignored user keys and displays the first three.
    // Prove the visible portion agrees with the current file before accounting for omitted Live keys.
    const shown = records.map(record => record[3]);
    const last = shown.at(-1);
    const keys = [...settings.keys()];
    if (shown.every((key, index) => index === 0 || order(shown[index - 1], key) < 0) &&
        keys.every(key => order(key, last) > 0 || shown.includes(key))) {
      const omitted = keys.filter(key => order(key, last) > 0);
      if (omitted.length <= hidden) {
        for (const key of omitted) {
          if (settings.get(key) === true) {
            remainingHidden--;
          } else if (preserved.length < 3 && !/[\r\n\x60]/.test(key)) {
            preserved.push('  user (' + records[0][2] + '): \x60' + key + '\x60 is ignored.');
            remainingHidden--;
          }
        }
      }
    }
  }

  const remaining = preserved.length + remainingHidden;
  if (remaining === count) return notice;
  if (remaining === 0) return null;
  const summary = [
    'Codex is ignoring ' + remaining + ' unrecognized configuration setting' + (remaining === 1 ? '' : 's') +
      '. Check for typos or deprecated settings.',
    ...preserved,
    ...(remainingHidden ? ['  ... and ' + remainingHidden + ' more ignored settings.'] : []),
  ].join('\n');
  return {...notice, params: {...params, summary}};
}

module.exports = {normalizeConfigWarning};
