'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {resolveRoute} = require('../desktop-patches/transcription.cjs');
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
