'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {spawn,execFileSync} = require('node:child_process');
const {withOverrides} = require('./desktop-patches/custom-config.cjs');
const [exe,lite]=process.argv.slice(2).map(x=>path.resolve(x));
const home = fs.mkdtempSync(path.join(os.tmpdir(),'codex-overlay-'));
const base = 'model = "base-model"\nmodel_reasoning_effort = "high"\n';
fs.writeFileSync(path.join(home,'config.toml'),base);
const file = path.join(home,'custom.config.toml');
fs.writeFileSync(file,'model = "custom-model"\n[features]\nmulti_agent = true\n');
const args=withOverrides(exe,['app-server'],()=>JSON.parse(execFileSync(lite,['--overrides',file],{encoding:'utf8'})));
const child=spawn(exe,args,{env:{...process.env,CODEX_HOME:home},stdio:['pipe','pipe','inherit'],windowsHide:true});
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
    assert.equal(cfg.model,'custom-model');
    assert.equal(cfg.model_reasoning_effort,'high');
    assert.equal(cfg.features.multi_agent,true);
    assert.equal(fs.readFileSync(path.join(home,'config.toml'),'utf8'),base);
    success=true;
    child.kill();
  }
});
child.on('close',()=>{
  clearTimeout(timer);
  fs.rmSync(home,{recursive:true,force:true,maxRetries:5});
  assert.ok(success,'no config/read result');
  console.log('Custom model and nested feature applied, base effort inherited, base file unchanged');
});
