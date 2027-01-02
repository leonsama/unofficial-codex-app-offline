'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const {patchRenderer, markers} = require('../voice-picker-patch.cjs');

const catalogSnapshot = `
let p=["chatgpt-settings-voices"],g=i.T(c.u,e=>({pending:Promise.resolve()}));function E(e,t,n){let i=e.get(g,t),c=i.pending.then(async()=>{if(e.get(a.S)!==t)throw Error("Account changed before saving voice");await r.Request.safePatch("/settings/account_user_setting");await d.y(e.queryClient,p)});return c}
const O=({spoken_language:s,voice_mode:t="advanced"},o)=>({queryKey:[...p,o,t,s],queryFn:({signal:e})=>{let n=AbortSignal.timeout(1e4);return r.Request.safeGet("/settings/voices",{signal:AbortSignal.any([e,n]),parameters:{query:{spoken_language:s,voice_mode:t}}})},select:N});
function N(e){return{...e,voices:e.voices.map(e=>({previewUrl:e.preview_url,slug:e.voice}))}}
globalThis.catalog=O;
globalThis.save={H:async function(e,t,n){if(null==n)throw Error("Account unavailable when saving voice");await E(e,n,f.K(t))},R:E};
`;

function setup(offlineLive) {
  const calls = [];
  const joins = value => Array.from(value);
  const scope = {get: key => key === 'account' ? 'account-id' : {pending: Promise.resolve()}};
  const context = vm.createContext({
    offlineLive,
    AbortSignal,
    i: {T: () => 'pending'},
    c: {u: {}},
    a: {S: 'account'},
    d: {y: async (_, key) => calls.push(['invalidate', joins(key)])},
    f: {K: value => 'account-' + value},
    r: {Request: {
      safeGet: async (...args) => {
        calls.push(['GET', ...args]);
        return {voices: [{voice: 'official', preview_url: 'official-url'}], selected: 'official'};
      },
      safePatch: async (...args) => calls.push(['PATCH', ...args]),
    }},
  });
  const patched = patchRenderer(catalogSnapshot);
  vm.runInContext(patched, context);
  return {calls, context, patched, scope};
}

test('uses the local catalog, previews on play, and saves from either mutation without an account', async () => {
  const received = [];
  const {calls, context, scope} = setup({
    available: () => true,
    voices: async (...args) => {
      received.push(['voices', ...args]);
      return {voices: [{voice: 'arbor', preview_url: 'ignored'}], selected: 'arbor'};
    },
    voicePreview: async (...args) => {
      received.push(['preview', ...args]);
      return 'data:audio/wav;base64,YQ==';
    },
    selectVoice: async slug => {
      received.push(['save', slug]);
      return slug === 'arbor';
    },
  });

  const query = context.catalog({spoken_language: 'zh-CN', voice_mode: 'wingman'}, undefined);
  assert.equal(query.queryKey.at(-1), 'offline-live');
  const data = query.select(await query.queryFn({signal: new AbortController().signal}));
  assert.equal(data.selected, 'arbor');
  assert.equal(data.voices[0].slug, 'arbor');
  assert.equal(data.voices[0].previewUrl, undefined);
  assert.deepEqual(received, [['voices', 'zh-CN', 'wingman']]);

  const audio = {play: async () => received.push(['play']), currentTime: 1};
  await data.voices[0].offlinePreview(audio, () => true);
  assert.equal(audio.src, 'data:audio/wav;base64,YQ==');
  assert.equal(audio.currentTime, 0);

  const inactive = {play: async () => assert.fail('obsolete preview played')};
  await data.voices[0].offlinePreview(inactive, () => false);
  assert.equal(inactive.src, undefined);

  await context.save.H(scope, 'arbor', undefined);
  await context.save.R(scope, undefined, 'arbor');
  await assert.rejects(context.save.R(scope, undefined, 'invalid'), /Unable to save voice/);
  assert.deepEqual(received.slice(1), [
    ['preview', 'arbor', 'zh-CN', 'wingman'],
    ['play'],
    ['preview', 'arbor', 'zh-CN', 'wingman'],
    ['save', 'arbor'],
    ['save', 'arbor'],
    ['save', 'invalid'],
  ]);
  assert.deepEqual(calls, Array(2).fill(['invalidate', ['chatgpt-settings-voices']]));
});

test('preserves official query and account guards when the local provider is unavailable', async () => {
  const {calls, context, scope} = setup({available: () => false});
  const query = context.catalog({spoken_language: 'auto'}, 'account-id');
  assert.deepEqual(Array.from(query.queryKey), ['chatgpt-settings-voices', 'account-id', 'advanced', 'auto']);
  const data = query.select(await query.queryFn({signal: new AbortController().signal}));
  assert.equal(data.voices[0].previewUrl, 'official-url');
  assert.equal(data.voices[0].offlinePreview, undefined);
  await assert.rejects(context.save.H(scope, 'arbor', undefined), /Account unavailable/);
  await context.save.H(scope, 'arbor', 'account-id');
  assert.deepEqual(calls.map(call => call[0]), ['GET', 'PATCH', 'invalidate']);
});

test('patches a native list preview and rejects changed catalog snapshots', async () => {
  const listSnapshot = `
const label="settings.general.realtimeVoice.choose", unavailable="settings.general.realtimeVoice.previewUnavailable";
let sequence={current:0}, options={onVoiceReselect:undefined};
globalThis.preview=(audio,voices,e,flag)=>{
let a=sequence.current=sequence.current+1;
audio.pause(),audio.src=voices.find(t=>{let{slug:a}=t;return a===e.slug})?.previewUrl??e.previewUrl,flag(!1),audio.play().catch(()=>{a===sequence.current&&flag(!0)})
};
`;
  const patched = patchRenderer(listSnapshot);
  assert.ok(patched.includes(markers.list));
  assert.equal(patchRenderer(patched), patched);
  const context = vm.createContext({});
  vm.runInContext(patched, context);
  const played = [];
  const audio = {pause() {}, async play() { played.push(this.src); }};
  context.preview(audio, [], {slug: 'arbor', previewUrl: 'official'}, () => {});
  context.preview(audio, [], {slug: 'sol', async offlinePreview(target, active) {
    assert.ok(active());
    target.src = 'local';
    await target.play();
  }}, () => {});
  assert.deepEqual(played, ['official', 'local']);

  const catalog = patchRenderer(catalogSnapshot);
  assert.ok(catalog.includes(markers.catalog));
  assert.equal(patchRenderer(catalog), catalog);
  assert.equal(patchRenderer('const unrelated = 1;'), 'const unrelated = 1;');
  assert.throws(() => patchRenderer(catalogSnapshot.replace('queryKey:', 'changedKey:')), /voice catalog query/);
});
