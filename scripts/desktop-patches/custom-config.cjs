'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

function readOverrides() {
  const file = path.join(require('node:os').homedir(), '.codex', 'custom.config.toml');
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
  const overrides = read();
  if (!overrides.length) return args;
  return args.concat(overrides.flatMap(value=>['-c',value]));
}
module.exports = {withOverrides};
