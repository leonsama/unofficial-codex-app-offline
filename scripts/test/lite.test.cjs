const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
test('only the offline app-server receives custom settings', () => {
  const {withOverrides} = require('../desktop-patches/custom-config.cjs');
  const flags = () => ['model="custom"', 'features.multi_agent=true'];
  const args = ['app-server','--listen','stdio://'];
  assert.deepEqual(withOverrides('codex.exe',args,flags),[...args,'-c','model="custom"','-c','features.multi_agent=true']);
  assert.equal(withOverrides('other.exe',args,flags),args);
  assert.equal(withOverrides('codex.exe',['debug'],flags)[0],'debug');
  assert.equal(args.length,3);
});
test('offline installer removes model task and defaults to the three requested tasks', () => {
  const tpl=readFileSync(path.join(__dirname,'../../installer/CodexOffline.iss.tpl'),'utf8');
  assert.doesNotMatch(tpl,/custommodels/i);
  assert.equal(tpl.split('{app}\\CodexLauncher.exe').length-1,4);
  assert.ok(!tpl.includes('{app}\\Codex.cmd'));
  assert.deepEqual(tpl.split('[Tasks]')[1].split('[Registry]')[0].split(/\r?\n/).filter(l=>l.startsWith('Name:')&&!l.includes('unchecked')).map(l=>l.split('"')[1]),['skills','codexlinks','computeruse']);
});
