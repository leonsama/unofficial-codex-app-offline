'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const {createVoices} = require('../desktop-patches/live-voices.cjs');
const {createService} = require('../desktop-patches/live-relay.cjs');

test('catalog, isolated persistence, trusted preview and JSON voice submission', async t => {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'voice-state-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const settings={name:'custom',callsUrl:'https://test.invalid/backend-api/codex/realtime/calls',
    relayUrl:'https://test.invalid/relay',transport:'auto',key:'mock'};
  const query={type:'voices',language:'zh-CN',mode:'wingman'};
  let reads=0;
  const fetchImpl=async (url,options)=>{
    if(url.startsWith('https://cdn.oaistatic.com/')){
      assert.equal(options.credentials,'omit');assert.equal(options.headers,undefined);
      assert.equal(options.redirect,'error');
      return new Response('sample',{headers:{'content-type':'audio/mpeg'}});
    }
    reads++;
    assert.equal(url,'https://test.invalid/backend-api/codex/settings/voices?spoken_language=zh-CN&voice_mode=wingman');
    return Response.json({selected:'upstream',voices:[
      {voice:'fathom',preview_url:'https://cdn.oaistatic.com/demo.mp3'},
      {voice:'bad',preview_url:'https://localhost/a.mp3'}]});
  };
  const api=createVoices({home,fetchImpl});
  assert.equal((await api.handle(settings,query)).selected,null);
  assert.equal(await api.handle(settings,{type:'selectVoice',slug:'unknown'}),false);
  assert.equal(await api.handle(settings,{type:'selectVoice'}),false);
  assert.ok(await api.handle(settings,{type:'selectVoice',slug:'arbor'}));
  assert.equal((await api.handle(settings,query)).selected,'fathom');
  assert.ok(await api.handle(settings,{type:'selectVoice',slug:'fathom'}));
  assert.equal((await api.handle(settings,query)).selected,'fathom');
  assert.equal(reads,1);
  assert.equal(await api.handle(settings,{...query,type:'voicePreview',slug:'bad'}),null);
  assert.match(await api.handle(settings,{...query,type:'voicePreview',slug:'fathom'}),/^data:audio\/mpeg/);
  const reload=createVoices({home,fetchImpl});
  assert.equal(reload.callVoice(settings),'arbor');
  assert.equal(reload.callVoice({...settings,name:'other'}),null);
  let session;
  const service=createService(()=>settings,{voices:reload,fetchImpl:async (url,opts)=>{
    if(url===settings.relayUrl)return Response.json({lease:'opaque',transport:'turn',iceTransportPolicy:'relay',
      iceServers:[{urls:['turn:192.0.2.1:50000'],username:'u',credential:'p'}]});
    session=JSON.parse(opts.body).session;
    return new Response('answer',{headers:{location:'/v1/realtime/calls/rtc_test'}});
  }});
  const {handle}=await service.reserve('window');
  await service.submit('window',{handle,sdp:'a=candidate:1 1 udp 1 192.0.2.1 50001 typ relay\r\n'});
  assert.equal(session.voice,'arbor');
});

test('26.1218 settings picker round-trips mapped names through the local catalog', async t => {
  const vm = require('node:vm');
  const dir = path.resolve(__dirname,'../../../artifacts/voice/web-original/webview/assets/async');
  if (!fs.existsSync(dir)) return t.skip('No local desktop bundle');
  const file = num => {
    const name = fs.readdirSync(dir).find(x=>x.startsWith(num+'.') && x.endsWith('.js'));
    const raw = fs.readFileSync(path.join(dir,name),'utf8');
    return require('../voice-picker-patch.cjs').patchRenderer(raw);
  };
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'voice-roundtrip-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const settings={name:'test',callsUrl:'https://mock.invalid/backend-api/codex/realtime/calls',key:'mock'};
  let count=0;
  const main=createVoices({home,fetchImpl:async url=>{
   assert.ok(url.endsWith('settings/voices?spoken_language=en-US&voice_mode=wingman'));count++;
   return Response.json({voices:[{voice:'fathom'},{voice:'glimmer'}],selected:'glimmer'});
  }});
  const offlineLive={available:()=>true,voices:(language,mode)=>main.handle(settings,{type:'voices',language,mode}),selectVoice:slug=>main.handle(settings,{type:'selectVoice',slug})};
  const libs={KQsa:{O:(_,f)=>f,T:()=>null,u:(_,f)=>f},K3Ah:{y:async()=>{}},hfQG:{O:()=>'en-US'}};
  const req=k=>libs[k]??{}; req.d=(t,a,b)=>Object.assign(t,b);
  for(const [id,num] of [['WbxH',230553],['ngH3',152336],['feto',152336]]){
   const text=file(num),i=text.indexOf(id+'(e,t,n){'),end=text.indexOf('},',text.indexOf('})},',text.indexOf('n.d(t,',i)));
   assert.ok(i>=0&&end>i);
   const module=vm.runInNewContext('({'+text.slice(i,end+1)+'})',{offlineLive,AbortSignal});
   module[id]({},libs[id]={},req);
  }

   const query=libs.ngH3.chatGptVoicesQuery$({voice_mode:'wingman'},{get:()=>({})});
   async function choices(){
   const data=query.select(await query.queryFn({signal:AbortSignal.timeout(4000)}));
   return libs.feto.z({get:()=>({data})}).data}
   const state=await choices();assert.equal(state.effectiveVoiceSlug,'arbor');
   await libs.ngH3.H({},state.voices[1].slug,null);
   assert.equal((await choices()).effectiveVoiceSlug,'sol');assert.equal(count,1);assert.equal(main.callVoice(settings),'sol');
});
