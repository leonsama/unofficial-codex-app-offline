'use strict';
// Serialized into the Electron preload world. Do not reference outer bindings.
function installBridge(electron) {
  const channel = 'codex-offline-live';
  const ipc = electron.ipcRenderer;
  let state = {available: false};
  try { state = ipc.sendSync(channel + '-status') || state; } catch {}
  ipc.on(channel + '-change', (_event, next) => { state = next || {available: false}; });
  electron.contextBridge.exposeInMainWorld('offlineLive', {
    available: () => state.available === true,
    voices: (language, mode) => ipc.invoke(channel, {type: 'voices', language, mode}),
    voicePreview: (slug, language, mode) => ipc.invoke(channel, {type: 'voicePreview', slug, language, mode}),
    selectVoice: slug => ipc.invoke(channel, {type: 'selectVoice', slug}),
    reserve: () => ipc.invoke(channel, {type: 'reserve'}),
    submit: (handle, sdp) => ipc.invoke(channel, {type: 'submit', handle, sdp}),
    cancel: handle => ipc.invoke(channel, {type: 'cancel', handle}).catch(() => false),
  });
}

// Serialized into the renderer. The initial createOffer() has no TURN candidates.
async function gatherLiveOffer(peer, signal) {
  signal?.throwIfAborted();
  if (peer.getConfiguration().iceTransportPolicy !== 'relay') throw Error('Expected relay policy');
  return new Promise((resolve, reject) => {
    const finish = (error, sdp) => {
      clearTimeout(timer);
      peer.removeEventListener('icecandidate', check);
      peer.removeEventListener('icegatheringstatechange', check);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(sdp);
    };
    const check = () => {
      const sdp = peer.localDescription?.sdp ?? '';
      const candidates = sdp.split(/\r?\n/).filter(line => /^a=candidate:/i.test(line));
      if (candidates.some(line => !/^a=candidate:\S+ \d+ udp \d+ \S+ \d+ typ relay(?:\s|$)/i.test(line))) {
        return finish(Error('Expected UDP relay candidates'));
      }
      // Unreachable adapters can keep gathering even after every active transport is usable.
      const active = sdp.split(/^m=/m).slice(1).filter(section => !/^\S+ 0\s/.test(section));
      if (active.length && active.every(section => /^a=candidate:\S+ 1 /im.test(section))) {
        return finish(null, sdp);
      }
      if (peer.iceGatheringState === 'complete') finish(Error('Missing UDP relay candidate for active media'));
    };
    const abort = () => finish(signal.reason);
    const timer = setTimeout(() => finish(Error('Live relay gathering timed out')), 10000);
    peer.addEventListener('icecandidate', check);
    peer.addEventListener('icegatheringstatechange', check);
    signal?.addEventListener('abort', abort, {once: true});
    check();
  });
}

function replaceOnce(source, marker, oldText, newText, label) {
  if (source.includes(marker)) return source;
  const first = source.indexOf(oldText);
  if (first < 0 || source.indexOf(oldText, first + oldText.length) >= 0) {
    throw Error('Unexpected live voice bundle shape: ' + label);
  }
  return source.slice(0, first) + newText + source.slice(first + oldText.length);
}

const {LIVE_PATCH_COUNTS} = require('../web-gateway/gateway/src/ipc/codex/capabilityContractData.cjs');
const markers = {}, expected = {};
for (const [kind, count] of Object.entries(LIVE_PATCH_COUNTS)) {
  const key = kind.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  markers[key] = '/*codex-offline:live-' + kind + '*/';
  expected[key] = count;
}

// The app-server host runs in an Electron utility process with its own
// child_process module. Patch the local argument builder shared by both hosts.
function patchHost(source) {
  if (source.includes(markers.host)) return source;
  const match = /return \(\w+=(\w+)\.startupCommand\?\.args\?\?\[\]\)=>\(\{executablePath:(\w+)\.executablePath,args:\[\.\.\.\2\.args,\.\.\.\w+,\.\.\.\w+\.flatMap\(\w+=>\["-c",\w+\]\),\.\.\.\w+\?\["-c","features\.windows_sandbox_service=true"\]:\[\]\],env:(\w+),cwd:"local"===\1\.hostConfig\.kind\?\2\.cwd:void 0\}\)/.exec(source);
  if (!match) return source;
  const [text, options, cli, env] = match;
  const extra = markers.host + '...("local"===' + options + '.hostConfig.kind&&null==' + options +
    '.startupCommand&&"override"!==' + cli + '.source?require(require("node:path").resolve(__dirname,' +
    '"../../../../patches/live-relay.cjs")).currentAppServerArgs(' + env + '):[])';
  return replaceOnce(source, markers.host, text, text.replace('],env:', ',' + extra + '],env:'), 'app-server args');
}

function requireGroup(source, group) {
  const present = group.filter(name => source.includes(markers[name]));
  if (present.length && present.length !== group.length) throw Error('Partial live voice patch in bundle');
  return present.length === group.length;
}

function patchAccess(source) {
  const group = ['capability', 'permission', 'existingThread'];
  if (requireGroup(source, group)) return source;
  if (!source.includes('chatgpt.workspace.feature.voice.access') || !source.includes('"realtime-voice":')) return source;

  source = replaceOnce(source, markers.capability,
    'let n=y[e.name];if(null==n||!E(n))return{isLoading:!1,isError:!1,isCapable:!1};let r=[...n.accessPolicies.map(',
    'let n=y[e.name];if(null==n||!E(n))return{isLoading:!1,isError:!1,isCapable:!1};' + markers.capability +
      'if(globalThis.offlineLive?.available?.()===true&&["voice","voice.realtime","voice.thread","voice.shortcuts"].includes(e.name))return{isLoading:!1,isError:!1,isCapable:!0};let r=[...n.accessPolicies.map(',
    'voice capability');

  source = replaceOnce(source, markers.permission,
    'voice:(n=e,r=t,i=r?.permissions,o=a.I(n,r,null==i||i.includes("chatgpt.workspace.feature.voice.access"),{freeAndGoPlansAllowed:!0}),"chatgpt"!==n.authMethod&&"allowed"===o.status?{status:"denied",reason:"unsupported-auth"}:o)',
    'voice:' + markers.permission + 'globalThis.offlineLive?.available?.()===true?{status:"allowed"}:(n=e,r=t,i=r?.permissions,o=a.I(n,r,null==i||i.includes("chatgpt.workspace.feature.voice.access"),{freeAndGoPlansAllowed:!0}),"chatgpt"!==n.authMethod&&"allowed"===o.status?{status:"denied",reason:"unsupported-auth"}:o)',
    'voice permission');

  source = replaceOnce(source, markers.existingThread,
    ',o=i?.existingThreadVoiceEnabled===!0,',
    ',' + markers.existingThread + 'o=globalThis.offlineLive?.available?.()===true||i?.existingThreadVoiceEnabled===!0,',
    'existing thread voice');
  return source;
}

function patchStartup(source) {
  const group = ['startOption', 'call'];
  if (requireGroup(source, group)) return source;
  if (!source.includes('/wham/realtime/calls?intent=quicksilver&architecture=avas')) return source;

  source = replaceOnce(source, markers.startOption,
    'onRealtimeEventMessage:e=>{this.#eF(e)},outputAudioMuted:this.#ey}',
    'onRealtimeEventMessage:e=>{this.#eF(e)},outputAudioMuted:this.#ey,' + markers.startOption + 'offlineLive:globalThis.offlineLive?.available?.()===true}',
    'peer relay option');
  source = replaceOnce(source, markers.call,
    'threadSource:h,voiceBackendSettings:p,voiceSessionId:f}){let m=l??"gpt-live-1.1-codex"',
    'threadSource:h,voiceBackendSettings:p,voiceSessionId:f,' + markers.call + 'offlineHandle:offlineLiveHandle}){let m=l??"gpt-live-1.1-codex"',
    'call function parameter');

  const before = 'if(g.originator=i?"codex_work_desktop":"codex_desktop",null!=p)return async function(';
  const after = 'g.originator=i?"codex_work_desktop":"codex_desktop";if(offlineLiveHandle||globalThis.offlineLive?.available?.()===true){' +
    'if(!offlineLiveHandle)throw Error("Live relay unavailable");' +
    'let offlineResult=await globalThis.offlineLive.submit(offlineLiveHandle,o);' +
    'if(!offlineResult||typeof offlineResult.callId!=="string"||typeof offlineResult.answerSdp!=="string")throw Error("Live relay unavailable");' +
    'return offlineResult}if(null!=p)return async function(';
  source = replaceOnce(source, markers.startOption + ':relay', before, after, 'call relay branch');
  source = replaceOnce(source, markers.startOption + ':sideband',
    'let g=p?this.options.voiceBackendSettings:void 0,v=await U.F.trackOperation(',
    'let g=!this.#e_?.offlineLiveHandle&&p?this.options.voiceBackendSettings:void 0,v=await U.F.trackOperation(',
    'existing call sideband');

  source = replaceOnce(source, markers.startOption + ':handle',
    'voiceBackendSettings:g,voiceSessionId:this.options.voiceSessionId})',
    'voiceBackendSettings:g,voiceSessionId:this.options.voiceSessionId,offlineHandle:this.#e_?.offlineLiveHandle})',
    'call relay handle');
  return source;
}

function patchPeer(source) {
  const group = ['peer', 'ice', 'result', 'stop'];
  if (requireGroup(source, group)) return source;
  if (!source.includes('RealtimeWebRtcSession:()=>') || !source.includes('CODEX_REALTIME_VOICE_STARTUP_MEDIA_FAILURE_REASON')) return source;

  // Both 26.1218 async chunks export this module. Capture the local bindings
  // from the same offer path and verify them before editing either copy.
  const params = /outputAudioMuted:\w+=!1,startupAnalytics:\w+\}\)\{let \w+,\w+,\w+,\w+,\w+=Promise\.resolve\(\w+\);/.exec(source);
  const fresh = /let (\w+)=(\w+)\?\.peerConnection\?\?new RTCPeerConnection;[\w$]+=\1,null==\2&&\w+\?\.\("fresh"\)/.exec(source);
  const result = /(await \w+\.\$\((\w+)\.setLocalDescription\((\w+)\),(\w+)\),\w+\?\.mark\("setLocalDescriptionEndTime"\),\w+\?\.mark\("createOfferEndTime"\),\w+\?\.mark\("peerConnectionCreationEndTime"\),)\{session:(\w+),offerSdp:\3\.sdp\}\}catch\(e\)\{(throw \w+\.o\(e,\w+\),)/.exec(source);
  if (!params || !fresh || !result || fresh[1] !== result[2]) throw Error('Unexpected live voice peer shape');
  const [, prefix, peer, offer, signal, session, rethrow] = result;

  source = replaceOnce(source, markers.peer, params[0], params[0].replace('}){',
    ',' + markers.peer + 'offlineLive:offlineLiveOption}){let offlineLiveReservation=null;'), 'peer reservation');

  source = replaceOnce(source, markers.ice, fresh[0],
    'if(offlineLiveOption){' +
      'if(' + fresh[2] + '!=null||globalThis.offlineLive?.available?.()!==true)throw Error("Live relay unavailable");' +
      'offlineLiveReservation=await globalThis.offlineLive.reserve();' + signal + '?.throwIfAborted();' +
      'if(!offlineLiveReservation?.handle||!Array.isArray(offlineLiveReservation.iceServers))throw Error("Live relay unavailable")}' +
      markers.ice + fresh[0].replace('new RTCPeerConnection;',
        'new RTCPeerConnection(offlineLiveReservation?{iceServers:offlineLiveReservation.iceServers,iceTransportPolicy:"relay",iceCandidatePoolSize:0}:void 0);'),
    'relay-only peer configuration');

  source = replaceOnce(source, markers.result, result[0], prefix + markers.result +
    '(' + session + '.offlineLiveHandle=offlineLiveReservation?.handle,{session:' + session +
    ',offerSdp:offlineLiveReservation?await (' + gatherLiveOffer + ')(' + peer + ',' + signal + '):' + offer +
    '.sdp})}catch(e){if(offlineLiveReservation)globalThis.offlineLive?.cancel?.(offlineLiveReservation.handle);' + rethrow,
    'peer reservation result');

  source = replaceOnce(source, markers.stop,
    'stop(e){let t=!this.isStopped&&(e?.playEndSound??this.hasConnected);',
    'stop(e){' + markers.stop + 'if(this.offlineLiveHandle){globalThis.offlineLive?.cancel?.(this.offlineLiveHandle);this.offlineLiveHandle=null}let t=!this.isStopped&&(e?.playEndSound??this.hasConnected);',
    'peer reservation cleanup');
  return source;
}

function patchRenderer(source) {
  let next = patchAccess(source);
  next = patchStartup(next);
  next = patchPeer(next);
  return next;
}

function patchPreload(source) {
  if (source.includes(markers.bridge)) return source;
  const found = [...source.matchAll(/(\w+)\.contextBridge\.exposeInMainWorld\("electronBridge",\w+\)/g)];
  if (found.length !== 1) throw Error('Unexpected live voice preload shape');
  const [match, electron] = found[0];
  return source.replace(match, '(' + markers.bridge + '(' + installBridge + ')(' + electron + '),' + match + ')');
}

module.exports = {expected, markers, patchHost, patchRenderer, patchPreload, installBridge, gatherLiveOffer};
