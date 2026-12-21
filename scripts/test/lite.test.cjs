const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
test('both profiles use one file without app-server overrides', () => {
  for (const file of ['installer/lite/Profile.cs','installer/lite/Program.cs','scripts/desktop-patches/init.cjs']) {
    assert.doesNotMatch(readFileSync(path.join(__dirname,'../..',file),'utf8'),/custom[-.]config|--overrides|withOverrides/);
  }
});
test('offline installer removes model task and defaults to the three requested tasks', () => {
  const tpl=readFileSync(path.join(__dirname,'../../installer/CodexOffline.iss.tpl'),'utf8');
  assert.doesNotMatch(tpl,/custommodels/i);
  assert.equal(tpl.split('[Code]')[0].split('{app}\\CodexLauncher.exe').length-1,4);
  assert.ok(!tpl.includes('{app}\\Codex.cmd'));
  assert.deepEqual(tpl.split('[Tasks]')[1].split('[Registry]')[0].split(/\r?\n/).filter(l=>l.startsWith('Name:')&&!l.includes('unchecked')).map(l=>l.split('"')[1]),['skills','codexlinks','computeruse']);
});
