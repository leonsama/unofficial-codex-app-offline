'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const live = require('../live-voice-patch.cjs');
const dictation = require('../transcription-patch.cjs');

test('Live waits for gathering and uses the final relay SDP, including cancellation', async () => {
  const peer = Object.assign(new EventTarget(), {
    iceGatheringState: 'gathering', localDescription: {sdp: 'before'},
    getConfiguration: () => ({iceTransportPolicy: 'relay'}),
  });
  const ready = live.gatherLiveOffer(peer);
  peer.localDescription = {sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=candidate:1 1 UDP 1 192.0.2.1 50001 typ relay\r\n'};
  peer.iceGatheringState = 'complete';
  peer.dispatchEvent(new Event('icegatheringstatechange'));
  assert.equal(await ready, peer.localDescription.sdp);
  assert.equal(await live.gatherLiveOffer(peer), peer.localDescription.sdp);
  peer.localDescription.sdp += 'a=candidate:2 1 udp 1 192.0.2.2 50001 typ host\r\n';
  await assert.rejects(live.gatherLiveOffer(peer), /relay/);
  peer.iceGatheringState = 'gathering';
  peer.localDescription.sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
  const controller = new AbortController();
  const cancelled = live.gatherLiveOffer(peer, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, {name: 'AbortError'});
});

test('Live submits once audio and data both have relays even when other interfaces keep gathering', async () => {
  const audio = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\n';
  const data = 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=mid:1\r\n';
  const relay = 'a=candidate:1 1 udp 1 192.0.2.1 50001 typ relay\r\n';
  const peer = Object.assign(new EventTarget(), {
    iceGatheringState: 'gathering', localDescription: {sdp: audio + relay + data},
    getConfiguration: () => ({iceTransportPolicy: 'relay'}),
  });
  const controller = new AbortController();
  let settled = false;
  const ready = live.gatherLiveOffer(peer, controller.signal).then(sdp => { settled = true; return sdp; });
  peer.dispatchEvent(new Event('icecandidate'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  peer.localDescription.sdp += relay.replace('50001', '50002');
  peer.dispatchEvent(new Event('icecandidate'));
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  assert.equal(await ready, peer.localDescription.sdp);
  peer.iceGatheringState = 'complete';
  peer.localDescription.sdp = audio + relay + data;
  await assert.rejects(live.gatherLiveOffer(peer), /relay/i);
});

const root = path.resolve(__dirname, '../../..');
const targets = {
  host: ['artifacts/voice/original/.vite/build/app-server-host.js', 'a7ce904ba5147d1241c776073f165bfc954f33fcf59fc9d71ac3bf48b39f5464'],
  main: ['artifacts/voice/original/.vite/build/early-bootstrap-680-6cca6c73cc2c59d9.js', '3812e0a92111535e1b48ed3f9a7b1bfab4de3aaea3ebb40bb5f8c0cf5326229f'],
  sharedPeer: ['artifacts/voice/web-original/webview/assets/async/35333.29d450e626.js', '386e794df3ae66a8d0e98aad882602be068eeb529a38f434f0bf0764efb5ee72'],
  access: ['artifacts/voice/web-original/webview/assets/async/509236.1786ba97b3.js', '161402421467ac4f9c05476ffd98cab0d57f232125a9441ad518c28310b70c55'],
  startup: ['artifacts/voice/web-original/webview/assets/async/116919.3829c8d0e6.js', '44eb38d515ea2ed36a49d0cc2cff54e556661cd7f010a4dff45dbd06b3a94391'],
  peer: ['artifacts/voice/web-original/webview/assets/async/749004.f8a6f96606.js', 'fd9661b03daac570126287ae4ab5a6d505117fa1ea5f4fa04d816ad9cffdd6a0'],
  preload: ['artifacts/voice/original/.vite/build/preload.js', 'b679b9221480e782df36a400a075e40f71d0a13731415da2f1b831378ff71509'],
};

test('current 26.1218 source snapshots are explicit patch targets', t => {
  for (const [kind, [relative, expected]] of Object.entries(targets)) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file)) { t.diagnostic('current unpacked artifact not present: ' + relative); continue; }
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), expected, kind);
  }
});

test('both desktop launchers derive WSS only for the native local app-server', () => {
  const fixture = 'return (r=e.startupCommand?.args??[])=>({executablePath:c.executablePath,args:[...c.args,...r,...t.flatMap(e=>["-c",e]),...p?["-c","features.windows_sandbox_service=true"]:[]],env:v,cwd:"local"===e.hostConfig.kind?c.cwd:void 0})';
  const patched = live.patchHost(fixture);
  const launcher = new Function('e','c','t','p','v','require','__dirname',patched);
  const load = name => name === 'node:path' ? path : {currentAppServerArgs: env => [env.test]};
  for (const [kind, source, extra] of [['local','bundled',['WSS']],['remote','bundled',[]],['local','override',[]]]) {
    const args = launcher({hostConfig:{kind}}, {args:['app-server'],source}, [], false, {test:'WSS'}, load, __dirname)().args;
    assert.deepEqual(args, ['app-server', ...extra]);
  }
  for (const key of ['host', 'main']) {
    const file = path.join(root, targets[key][0]);
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, 'utf8');
    const result = live.patchHost(source);
    assert.notEqual(result, source);
    assert.equal(live.patchHost(result), result);
    new (require('node:vm').Script)(result);
  }
});

test('a consumer of the shared WebRTC class is not the peer implementation', () => {
  const consumer = 'RealtimeWebRtcSession.start({captureSignal:l});CODEX_REALTIME_VOICE_STARTUP_MEDIA_FAILURE_REASON_MICROPHONE_PERMISSION_DENIED';
  assert.equal(live.patchRenderer(consumer), consumer);
});

test('renderer patches are unique, idempotent and fail closed on drifted inputs', () => {
  const access = 'let n=y[e.name];if(null==n||!E(n))return{isLoading:!1,isError:!1,isCapable:!1};let r=[...n.accessPolicies.map(' +
    'voice:(n=e,r=t,i=r?.permissions,o=a.I(n,r,null==i||i.includes("chatgpt.workspace.feature.voice.access"),{freeAndGoPlansAllowed:!0}),"chatgpt"!==n.authMethod&&"allowed"===o.status?{status:"denied",reason:"unsupported-auth"}:o)' +
    ',workCloud:{},o=i?.existingThreadVoiceEnabled===!0,"realtime-voice":r.u)';
  const a = live.patchRenderer(access);
  assert.ok(a.includes(live.markers.capability));
  assert.ok(a.includes(live.markers.permission));
  assert.ok(a.includes(live.markers.existingThread));
  assert.equal(live.patchRenderer(a), a);
  assert.throws(() => live.patchRenderer(access.replace('"chatgpt"!==n.authMethod', '"other"!==n.authMethod')), /Unexpected live voice/);

  const startup = 'start({onRealtimeEventMessage:e=>{this.#eF(e)},outputAudioMuted:this.#ey});' +
    'let g=p?this.options.voiceBackendSettings:void 0,v=await U.F.trackOperation();async function({backendModel:e,threadSource:h,voiceBackendSettings:p,voiceSessionId:f}){let m=l??"gpt-live-1.1-codex";' +
    'if(g.originator=i?"codex_work_desktop":"codex_desktop",null!=p)return async function({' +
    'fetch("/wham/realtime/calls?intent=quicksilver&architecture=avas",{});' +
    '}).call({voiceBackendSettings:g,voiceSessionId:this.options.voiceSessionId})';
  const s = live.patchRenderer(startup);
  assert.ok(s.includes(live.markers.startOption));
  assert.ok(s.includes(live.markers.call));
  assert.ok(s.includes('offlineHandle:this.#e_?.offlineLiveHandle'));
  assert.ok(s.includes('if(offlineLiveHandle||globalThis.offlineLive'));
  assert.ok(s.includes('!this.#e_?.offlineLiveHandle&&p?'));
  assert.equal(live.patchRenderer(s), s);
  assert.throws(() => live.patchRenderer(startup.replace('null!=p)return', 'null==p)return')), /Unexpected live voice/);

  const peer = 'RealtimeWebRtcSession:()=>O CODEX_REALTIME_VOICE_STARTUP_MEDIA_FAILURE_REASON ' +
    'start({outputAudioMuted:y=!1,startupAnalytics:U}){let v,N,k,b,x=Promise.resolve(A);' +
    'let c=n?.peerConnection??new RTCPeerConnection;j=c,null==n&&D?.("fresh");' +
    'await r.$(c.setLocalDescription(N),h),_?.mark("setLocalDescriptionEndTime"),_?.mark("createOfferEndTime"),_?.mark("peerConnectionCreationEndTime"),{session:p,offerSdp:N.sdp}}catch(e){throw c.o(e,Q),x}' +
    ';stop(e){let t=!this.isStopped&&(e?.playEndSound??this.hasConnected);';
  const p = live.patchRenderer(peer);
  for (const key of ['peer', 'ice', 'result', 'stop']) assert.ok(p.includes(live.markers[key]), key);
  assert.ok(p.includes('iceTransportPolicy:"relay",iceCandidatePoolSize:0'));
  assert.ok(p.includes(live.gatherLiveOffer.toString()));
  assert.equal(live.patchRenderer(p), p);
  assert.throws(() => live.patchRenderer(peer.replace('??new RTCPeerConnection;', '??other;')), /Unexpected live voice/);
});

test('preload bridge exposes a boolean and opaque operations, never provider credentials', () => {
  const source = 'e.contextBridge.exposeInMainWorld("electronBridge",bridge)';
  const patched = live.patchPreload(source);
  assert.ok(patched.includes(live.markers.bridge));
  assert.ok(patched.includes('exposeInMainWorld(\'offlineLive\''));
  assert.equal(live.patchPreload(patched), patched);
  assert.throws(() => live.patchPreload('no bridge'), /Unexpected live voice/);
  const bridge = live.installBridge.toString();
  for (const forbidden of ['Authorization', 'experimental_bearer_token', 'realtime_call_base_url', 'Bearer ']) assert.ok(!bridge.includes(forbidden));
});

test('current unpacked bundles receive every marker once without touching official branches', t => {
  const expected = {access: ['capability', 'permission', 'existingThread'], startup: ['startOption', 'call'], peer: ['peer', 'ice', 'result', 'stop']};
  expected.sharedPeer = expected.peer;
  assert.equal(live.expected.peer, 2);
  for (const [kind, keys] of Object.entries(expected)) {
    const file = path.join(root, targets[kind][0]);
    if (!fs.existsSync(file)) { t.diagnostic('current unpacked artifact not present: ' + kind); continue; }
    const source = fs.readFileSync(file, 'utf8');
    const patched = live.patchRenderer(source);
    assert.notEqual(patched, source, kind);
    for (const key of keys) assert.equal(patched.split(live.markers[key]).length - 1, 1, kind + ':' + key);
    assert.equal(live.patchRenderer(patched), patched);
  }
  const preload = path.join(root, targets.preload[0]);
  if (fs.existsSync(preload)) {
    const source = fs.readFileSync(preload, 'utf8');
    const dictationPatched = dictation.patchPreload(source);
    const patched = live.patchPreload(dictationPatched);
    assert.notEqual(dictationPatched, source);
    assert.ok(patched.includes('codex-offline:dictation-bridge'));
    assert.equal(patched.split(live.markers.bridge).length - 1, 1);
    assert.equal(live.patchPreload(patched), patched);
  }
});
