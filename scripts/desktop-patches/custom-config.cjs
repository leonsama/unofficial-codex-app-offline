'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

function codexHome() {
  return process.env.CODEX_HOME?.trim() || path.join(require('node:os').homedir(), '.codex');
}

function readOverrides() {
  const file = path.join(codexHome(), 'custom.config.toml');
  if (!fs.existsSync(file)) return [];
  const tool = path.join(process.resourcesPath, 'CodexConfig.exe');
  const result = cp.spawnSync(tool, ['--overrides',file], {
    encoding:'utf8', windowsHide:true, timeout:10000,
  });
  if (result.status !== 0) throw Error('Failed to read custom.config.toml');
  return JSON.parse(result.stdout);
}

function withOverrides(command, args, read=readOverrides) {
  if (!Array.isArray(args) || typeof command !== 'string' ||
      !/^codex(?:\.exe)?$/i.test(path.win32.basename(command))) return args;
  const pos = args.indexOf('app-server');
  if (pos < 0 || (args[pos+1] && !args[pos+1].startsWith('-'))) return args;
  // Desktop-only settings must never be serialized into child process arguments.
  const overrides = read().filter(value =>
    !/^model_providers\.[^.]+\.transcription_(?:url|ws_url|api_key)=/.test(value));
  if (!overrides.length) return args;
  return args.concat(overrides.flatMap(value=>['-c',value]));
}
module.exports = {codexHome,withOverrides};
