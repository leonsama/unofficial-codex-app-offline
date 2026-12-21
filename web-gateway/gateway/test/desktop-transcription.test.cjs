'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {once} = require('node:events');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {WebSocketServer} = require('ws');
const {readProvider,resolveRoute,createService} = require('../../../scripts/desktop-patches/transcription.cjs');
const {offlineUpload,offlineSocket} = require('../../../scripts/transcription-patch.cjs');

test('reads only config.toml for the active provider and supports each credential source',t=>{
  const home=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'dictation-test-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const write=(name,data)=>fs.writeFileSync(path.join(home,name),data);
  const provider='[model_providers.lb]\nbase_url="https://lb.test/backend-api/codex"\nrequires_openai_auth=true\ntranscription_url="https://lb.test/backend-api/transcribe"\n';
  const config='model_provider="lb"\n'+provider;
  write('config.toml',config);
  write('auth.json','{"OPENAI_API_KEY":"saved"}');
  assert.equal(readProvider(home).key,'saved');
  write('custom.config.toml','model_provider="other"');
  assert.equal(readProvider(home).key,'saved');
  write('config.toml',config+'env_key="TEST_KEY"\n');
  assert.equal(readProvider(home,{TEST_KEY:'env'}).key,'env');
  write('config.toml','profile="voice"\nmodel_provider="other"\n[profiles.voice]\nmodel_provider="lb"\n'+provider+'transcription_api_key="special"\n');
  assert.equal(readProvider(home).key,'special');
  write('config.toml','model_provider="other"');
  assert.equal(readProvider(home),null);
});

async function fixture(t,mode) {
  const requests=[];
  const server=require('node:http').createServer(async(req,res)=>{
    let body='';
    for await (const data of req) body+=data;
    requests.push({url:req.url,auth:req.headers.authorization,body});
    if(req.url==='/redirect'){res.writeHead(302,{Location:'/other'});return res.end();}
    if(req.url==='/pending')return;
    res.end(JSON.stringify({text:'语音回填'}));
  });
  const sockets=new WebSocketServer({server});
  sockets.on('connection',(socket,req)=>{
    requests.push({url:req.url,auth:req.headers['sec-websocket-protocol']});
    socket.on('message',data=>{
      if (data.toString()==='fail') socket.terminate();
      else socket.send('transcript.final');
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const addr='127.0.0.1:'+server.address().port;
  const http='http://'+addr,ws='ws://'+addr;
  let route=resolveRoute('lb',{transcription_api_key:'mock',
    transcription_url:mode==='ws'?undefined:http+(mode==='both'?'/transcribe':'/'+mode),
    transcription_ws_url:['both','ws'].includes(mode)?ws+'/stream?client_type=desktop':undefined},{});
  const service=createService(()=>route);
  const info=service.mode('lb');
  assert.equal(service.mode('other'),null);
  assert(!JSON.stringify(info).includes('mock'));
  const owner={};
  globalThis.offlineDictation={
    upload:(id,version,data,mime,language)=>service.start(owner,{type:'http',id,version,data,mime,language}),
    open:async(id,version,attempt,emit)=>{service.start(owner,{type:'open',id,version,attempt},emit);return true;},
    send:(id,data)=>service.control(owner,{id,data,type:'send'}),
    cancel:id=>service.control(owner,{id,type:'cancel'}),
  };
  t.after(()=>{
    service.release(owner);
    for(const s of sockets.clients)s.terminate();
    sockets.close();server.closeAllConnections();server.close();
    delete globalThis.offlineDictation;
  });
  return {info,requests,change:()=>{route=null;service.poll();},
    upload:()=>offlineUpload(new Blob(['audio-sample'],{type:'audio/webm;codecs=opus'}),
      {offlineRoute:info,signal:new AbortController().signal,language:'zh'})};
}

test('HTTP multipart file, language and independent Bearer credential',async t=>{
  const f=await fixture(t,'transcribe');
  assert.equal(f.info.ws,false);
  assert.equal((await f.upload()).text,'语音回填');
  assert.equal(f.requests[0].auth,'Bearer mock');
  assert.match(f.requests[0].body,/name="file"; filename="codex.webm"/);
  assert.match(f.requests[0].body,/audio-sample/);
  assert.match(f.requests[0].body,/name="language"\r\n\r\nzh/);
});
test('native stream forwards frames and WS-only never uploads a recording',async t=>{
  const f=await fixture(t,'ws');
  const s=offlineSocket(f.info,randomUUID());
  await once(s,'open');
  s.send('audio.append');
  const [message]=await once(s,'message');
  assert.equal(message.data,'transcript.final');
  assert.match(f.requests[0].auth,/chatgpt-dictation,openai-bearer.mock,codex-desktop/);
  assert.match(f.requests[0].url,/client_type=desktop&dictation_surface=composer/);
  s.close();
  await assert.rejects(f.upload(),/No HTTP fallback/);
  assert.equal(f.requests.length,1);
});
test('configured HTTP recovery works after stream disconnect',async t=>{
  const f=await fixture(t,'both');
  const socket=offlineSocket(f.info,randomUUID());
  await once(socket,'open');
  socket.send('fail');
  await once(socket,'close');
  assert.equal((await f.upload()).text,'语音回填');
  assert.equal(f.requests.length,2);
});
test('fail closed on redirects and stale provider',async t=>{
  const f=await fixture(t,'redirect');
  await assert.rejects(f.upload());
  f.change();
  await assert.rejects(f.upload(),/configuration changed/);
  assert.equal(f.requests.length,1);
});
test('switching providers aborts in-flight transcription',async t=>{
  const f=await fixture(t,'pending');
  const pending=f.upload();
  while(!f.requests.length)await new Promise(r=>setTimeout(r,5));
  f.change();
  await assert.rejects(pending,{name:'AbortError'});
});
