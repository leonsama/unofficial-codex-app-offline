'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const [exe] = process.argv.slice(2).map(x => path.resolve(x));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-config-'));
const configPath = path.join(home, 'config.toml');
const config = `model = "base-model"
model_provider = "probe"
model_reasoning_effort = "high"

[features]
multi_agent = true

[model_providers.probe]
name = "Probe"
base_url = "https://probe.invalid"
wire_api = "responses"
transcription_url = "https://probe.invalid/audio/transcriptions"
transcription_ws_url = "wss://probe.invalid/audio"
transcription_api_key = "mock"
`;
fs.writeFileSync(configPath, config);
fs.writeFileSync(path.join(home, 'custom.config.toml'), 'model = "legacy-model"\n');
const child=spawn(exe,['app-server'],{env:{...process.env,CODEX_HOME:home},stdio:['pipe','pipe','inherit'],windowsHide:true});
let success=false;
const timer=setTimeout(()=>{console.error('app-server timeout');child.kill()},30000);
const send=(method,params,id)=>child.stdin.write(JSON.stringify({method,params,id})+'\n');
send('initialize',{clientInfo:{name:'offline-probe',version:'1.0.0'}},1);
require('node:readline').createInterface({input:child.stdout}).on('line',s=>{
  const msg=JSON.parse(s);
  if(msg.error) throw Error(JSON.stringify(msg.error));
  if(msg.id===1){send('initialized',{});send('config/read',{includeLayers:false},2);}
  if(msg.id===2){
    const cfg=msg.result.config;
    assert.equal(cfg.model,'base-model');
    assert.equal(cfg.model_provider,'probe');
    assert.equal(cfg.model_reasoning_effort,'high');
    assert.equal(cfg.features.multi_agent,true);
    assert.equal(fs.readFileSync(configPath,'utf8'),config);
    success=true;
    child.kill();
  }
});
child.on('close',()=>{
  clearTimeout(timer);
  fs.rmSync(home,{recursive:true,force:true,maxRetries:5});
  assert.ok(success,'no config/read result');
  console.log('App-server loaded config.toml with transcription fields and ignored the legacy override file');
});
