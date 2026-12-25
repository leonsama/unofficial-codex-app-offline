'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {patchRenderer} = require('../transcription-patch.cjs');

test('26.1218 dictation policy reads local config and rejects unknown module layouts',()=>{
  const source='({"dictation.composer":{accessPolicy:"dictation"},o5cw:(function(e,t,n){var s=n("tIwb");function can(e){let t=e(p.d,"4100906017"),n=e(p.J,"4100906017"),{authLoading:r,authMethod:i}=e(s.P),a=r||t;return{isLoading:a,isError:!1,isCapable:!a&&n&&"chatgpt"===i}}})})';
  const patched=patchRenderer(source);
  assert.ok(patched.includes('offlineConfig=()=>n("gQCZ").u'));
  assert.equal(patchRenderer(patched),patched);
  assert.throws(()=>patchRenderer(source.replace('tIwb','XXXX')), /Unexpected dictation/);
});
const {resolveRoute} = require('../desktop-patches/transcription.cjs');
test('26.1218 streaming uses the same account and provider as the policy',()=>{
  const source=[
    'hwDM(e,t,r){var g=r("tIwb");',
    'tg.current={keywordUsage:c,expectedIdentity:null!=X&&null!=Z?{accountId:X,userId:Z}:void 0,handlers:S,recordingSignal:a};',
    'let r=eT?m._(e_,X,Z)??e_.get(m.F,null!=S.chatgpt):eI;null!=en.timings&&(en.timings.streamingAttempted=r);',
    'log("unable to prepare streaming dictation");start({startupTimings:en.startupTimings,canSplit:b});',
    'send({expectedIdentity:x?.expectedIdentity,isCurrent:c});',
    'return u.$(a,{completedParts:b,durationMs:c,signal:x.abortController.signal,language:l})}'
  ].join('');
  const patched=patchRenderer(source);
  assert.ok(patched.includes('scope.get(r("tIwb").P).authMethod'));
  assert.ok(patched.includes('scope.get(r("gQCZ").u,'));
  assert.ok(patched.includes('offlineRead(e_)'));
  assert.throws(()=>patchRenderer(source.replace('hwDM','XXXX')), /Unexpected dictation/);
});
const base = {base_url:'https://lb.test/backend-api/codex',env_key:'LB_KEY'};
const http = 'https://lb.test/backend-api/transcribe';
const ws = 'wss://lb.test/backend-api/dictation/stream?client_type=desktop';
const route = (p) => resolveRoute('lb',{...base,...p},{LB_KEY:'mock'});
test('only configured transports, same origin fallback and explicit key precedence',()=>{
  assert.equal(route({}),null);
  assert.equal(route({transcription_url:http}).http,http);
  assert.equal(route({transcription_ws_url:ws}).ws,ws);
  assert.equal(route({transcription_ws_url:ws}).key,'mock');
  const both=route({transcription_url:http,transcription_ws_url:ws,transcription_api_key:'voice'});
  assert.deepEqual([both.http,both.ws,both.key],[http,ws,'voice']);
  for(const url of ['https://other.test/a','https://lb.test:88/a','http://lb.test/a','file:///tmp/a','https://x@lb.test/a','not-a-url'])
    assert.equal(route({transcription_url:url}),null);
  assert.equal(route({transcription_url:'https://other.test/a',transcription_api_key:'voice'}).key,'voice');
  assert.equal(route({transcription_url:http,transcription_api_key:''}),null);
  assert.equal(route({transcription_ws_url:'wss://other.test/a'}),null);
});
