'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {createRequire} = require('node:module');

// The installer ships the gateway dependencies in _internal/web.
const runtime = process.resourcesPath
  ? path.resolve(process.resourcesPath, '../../web')
  : path.resolve(__dirname, '../../web-gateway');
const load = createRequire(path.join(runtime,'package.json'));
const channel = 'codex-offline-dictation';
const text = value => typeof value === 'string' ? value.trim() : '';

function endpoint(value, stream) {
  if (!text(value)) return null;
  const url = new URL(value);
  if (!(stream ? ['ws:', 'wss:'] : ['http:', 'https:']).includes(url.protocol)
      || url.username || url.password || url.hash) throw Error('Invalid transcription URL');
  if (['http:', 'ws:'].includes(url.protocol) &&
      !['127.0.0.1','localhost','[::1]'].includes(url.hostname)) throw Error('Insecure transcription URL');
  return url.href;
}

function resolveRoute(name, provider, env, savedKey) {
  try {
    const http = endpoint(provider.transcription_url, false);
    const ws = endpoint(provider.transcription_ws_url, true);
    if (!http && !ws) return null;
    let key = text(provider.transcription_api_key);
    if (!Object.hasOwn(provider,'transcription_api_key')) {
      const origin = new URL(provider.base_url).origin;
      if ([http,ws].some(url => url && new URL(url.replace(/^ws/,'http')).origin !== origin)) return null;
      key = text(provider.env_key ? env[provider.env_key] :
        provider.experimental_bearer_token ?? (provider.requires_openai_auth ? savedKey : undefined));
    }
    if (!key || /[\s\x00-\x1f\x7f]/.test(key)) return null;
    return {name,http,ws,key};
  } catch { return null; }
}

function readProvider(home, env=process.env) {
  const {parse} = load('smol-toml');
  const read = (file, parser) => fs.existsSync(file)
    ? parser(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')) : {};
  const base = read(path.join(home,'config.toml'),parse);
  const custom = read(path.join(home,'custom.config.toml'),parse);
  const profile = custom.profile ?? base.profile;
  const name = custom.model_provider ?? custom.profiles?.[profile]?.model_provider
    ?? base.profiles?.[profile]?.model_provider ?? base.model_provider;
  if (!text(name)) return null;
  const provider = {...base.model_providers?.[name], ...custom.model_providers?.[name]};
  if (!provider.transcription_url && !provider.transcription_ws_url) return null;
  const saved = provider.requires_openai_auth && !provider.transcription_api_key && !provider.env_key
    ? read(path.join(home,'auth.json'),JSON.parse).OPENAI_API_KEY : null;
  return resolveRoute(name,provider,env,saved);
}

function createService(read) {
  let current = null, version;
  const pending = new Map();
  function refresh() {
    let next;
    try { next = read(); } catch { next = null; }
    if (JSON.stringify(next) !== JSON.stringify(current)) {
      current = next;
      version = randomUUID();
      for (const task of [...pending.values()]) task.cancel();
    }
    return current;
  }
  function mode(name) {
    const route = refresh();
    return route && name === route.name
      ? {version,http:!!route.http,ws:!!route.ws} : null;
  }
  function start(owner, msg, emit) {
    const route = refresh();
    if (!route || version !== msg.version || !/^[\da-f-]{36}$/i.test(msg.id)
        || pending.has(msg.id)) throw Error('Transcription configuration changed');
    const task = {owner};
    const done = () => pending.delete(msg.id);
    if (msg.type === 'http') {
      if (!route.http || !(msg.data instanceof ArrayBuffer) || !msg.data.byteLength ||
          msg.data.byteLength > 24000000) throw Error('Invalid transcription upload');
      const controller = new AbortController();
      task.cancel = () => controller.abort();
      pending.set(msg.id,task);
      return (async()=>{
        const form = new FormData();
        const type = /^audio\/[a-z0-9.+-]+$/i.test(msg.mime) ? msg.mime : 'audio/webm';
        form.append('file',new Blob([msg.data],{type}),'codex.'+type.slice(6));
        if (text(msg.language)) form.append('language',msg.language);
        const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(60000+Math.ceil(msg.data.byteLength/100))]);
        const response = await fetch(route.http,{method:'POST',redirect:'error',signal,
          headers:{Authorization:'Bearer '+route.key},body:form});
        if (!response.ok) throw Error('Transcription HTTP '+response.status);
        const result = await response.json();
        refresh();
        signal.throwIfAborted();
        if (typeof result?.text !== 'string') throw Error('Invalid transcript');
        return {text:result.text};
      })().finally(done);
    }
    if (!route.ws || msg.type !== 'open') throw Error('Streaming unavailable');
    const url = new URL(route.ws);
    url.searchParams.set('dictation_surface','composer');
    if (/^[a-z0-9_-]{1,100}$/i.test(msg.attempt)) url.searchParams.set('dictation_attempt_id',msg.attempt);
    const WebSocket = load('ws');
    const socket = new WebSocket(url,['chatgpt-dictation','openai-bearer.'+route.key,'codex-desktop'],
      {followRedirects:false,handshakeTimeout:10000,maxPayload:4194304});
    task.cancel = () => socket.terminate();
    task.send = data => {
      if (socket.readyState === WebSocket.OPEN && typeof data === 'string' && data.length <= 8388608) socket.send(data);
      else task.cancel();
    };
    pending.set(msg.id,task);
    socket.on('open',()=>emit('open'));
    socket.on('message',(data,binary)=>{if (!binary) emit('message',data.toString());});
    socket.on('error',()=>emit('error'));
    socket.on('close',code=>{done();emit('close',code);});
  }
  function control(owner, msg) {
    const task = pending.get(msg.id);
    if (!task || task.owner !== owner) return;
    if (msg.type === 'send') task.send?.(msg.data);
    if (msg.type === 'cancel') task.cancel();
  }
  function release(owner) {
    for (const task of pending.values()) if (task.owner===owner) task.cancel();
  }
  return {mode,start,control,release,poll:()=>{if (pending.size) refresh();}};
}

function install(ipc) {
  const {codexHome} = require('./custom-config.cjs');
  const service = createService(()=>readProvider(codexHome()));
  const trusted = event => event.senderFrame && event.senderFrame === event.sender.mainFrame &&
    event.senderFrame.url.startsWith('app://-/');
  const tracked = new WeakSet();
  ipc.on(channel+'-mode',(event,name)=>{
    event.returnValue = trusted(event) ? service.mode(name) : null;
  });
  ipc.on(channel+'-control',(event,msg)=>{
    if (trusted(event)) service.control(event.sender,msg);
  });
  ipc.handle(channel,async(event,msg)=>{
    if (!trusted(event)) return null;
    const owner = event.sender, frame = event.senderFrame;
    if (!tracked.has(owner)) {
      tracked.add(owner);
      owner.once('destroyed',()=>service.release(owner));
      owner.on('did-start-navigation',(_event,_url,inPlace,main)=>{if(main&&!inPlace)service.release(owner);});
    }
    try {
      return await service.start(owner,msg,(type,data)=>{
        if (!owner.isDestroyed() && owner.mainFrame === frame) frame.send(channel+'-event',msg.id,type,data);
      }) ?? true;
    } catch { return null; } // Do not serialize upstream messages or credentials into IPC errors.
  });
  setInterval(service.poll,500).unref();
}
module.exports = {resolveRoute,readProvider,createService,install};
