'use strict';
// Injected functions are serialized into separate Electron worlds. No outer bindings.
function installBridge(electron) {
  const channel = 'codex-offline-dictation';
  const ipc = electron.ipcRenderer;
  const sockets = new Map();
  ipc.on(channel+'-event',(_,id,type,data)=>{
    const notify = sockets.get(id);
    if (type === 'close') sockets.delete(id);
    notify?.(type,data);
  });
  electron.contextBridge.exposeInMainWorld('offlineDictation',{
    mode:name=>ipc.sendSync(channel+'-mode',name),
    upload:(id,version,data,mime,language)=>ipc.invoke(channel,{type:'http',id,version,data,mime,language}),
    open:(id,version,attempt,notify)=>{
      sockets.set(id,notify);
      return ipc.invoke(channel,{type:'open',id,version,attempt});
    },
    send:(id,data)=>ipc.send(channel+'-control',{type:'send',id,data}),
    cancel:id=>{
      sockets.delete(id);
      ipc.send(channel+'-control',{type:'cancel',id});
    },
  });
}

function offlineSocket(route, attempt) {
  const bridge = globalThis.offlineDictation;
  const id = crypto.randomUUID();
  const socket = new EventTarget();
  socket.readyState = 0;
  socket.send = data=>bridge.send(id,data);
  socket.close = ()=>{
    if (socket.readyState===3) return;
    socket.readyState=3;
    bridge.cancel(id);
    queueMicrotask(()=>socket.dispatchEvent(new CloseEvent('close',{code:1000})));
  };
  function notify(type,data) {
    if (socket.readyState===3) return;
    if (type==='open') socket.readyState=1;
    if (type==='close') socket.readyState=3;
    socket.dispatchEvent(type==='message' ? new MessageEvent(type,{data}) :
      type==='close' ? new CloseEvent(type,{code:data}) : new Event(type));
  }
  bridge.open(id,route.version,attempt,notify).then(ok=>{
    if (!ok) notify('error');
  },()=>notify('error'));
  return socket;
}

async function offlineUpload(blob,{offlineRoute,signal,language}) {
  if (!offlineRoute.http) throw Error('Streaming dictation failed. No HTTP fallback configured.');
  const id = crypto.randomUUID(), bridge = globalThis.offlineDictation;
  const data = await blob.arrayBuffer();
  signal.throwIfAborted();
  const cancel = ()=>bridge.cancel(id);
  signal.addEventListener('abort',cancel,{once:true});
  try {
    const result = await bridge.upload(id,offlineRoute.version,data,blob.type.split(';')[0],language);
    signal.throwIfAborted();
    if (!result) throw Error('Transcription failed. Check the provider configuration.');
    return result;
  } finally { signal.removeEventListener('abort',cancel); }
}

function replaceOnce(source,re,value) {
  const found = [...source.matchAll(re)];
  if (found.length !== 1) throw Error('Unexpected dictation bundle shape: '+re.source);
  return source.replace(re,value);
}

function patchPreload(source) {
  const marker='/*codex-offline:dictation-bridge*/';
  if (source.includes(marker)) return source;
  return replaceOnce(source,/(\w+)\.contextBridge\.exposeInMainWorld\("electronBridge",\w+\)/g,
    (match,el)=>'('+marker+'('+installBridge+')('+el+'),'+match+')');
}

function patchRenderer(source) {
  if (source.includes('/*codex-offline:dictation-')) return source;
  let s=source;
  // 26.1218.6710.0: DoHp reads gQCZ.u for local config, o5cw reads tIwb.P for auth.
  // Keep each module paired with its own imports. Unknown layouts must fail closed.
  if (s.includes('accessPolicy:"dictation"') && s.includes('dictation.composer')) {
    s=replaceOnce(s,/(kOBn|o5cw):\(function\(\w+,\w+,(\w+)\)\{/g,
      (match,id,req,offset)=>{
        if(id==='o5cw' && !s.slice(offset,offset+400).includes(req+'("tIwb")'))
          throw Error('Unexpected dictation policy imports');
        return match+'const offlineConfig=()=>'+req+'("'+(id==='o5cw'?'gQCZ':'uppa')+'").u;';
      });
    s=replaceOnce(s,/(\{authLoading:(\w+),authMethod:(\w+)\}=(\w+)\(\w+\.P\),(\w+)=\2\|\|(\w+);)return\{isLoading:\5,isError:!1,isCapable:!\5&&(\w+)&&"chatgpt"===\3\}/g,
      (match,prefix,loading,auth,get)=>prefix+'/*codex-offline:dictation-policy*/'+
      'if(globalThis.offlineDictation&&('+auth+'==="apikey"||'+auth+'==null)){'+
      'const cfg='+get+'(offlineConfig(),{hostId:"local",cwd:null,failClosed:!0});'+
      'return {isLoading:cfg.isLoading,isError:cfg.isError,isCapable:!cfg.isError&&!!globalThis.offlineDictation.mode(cfg.data?.config?.model_provider)}}'+match.slice(prefix.length));
  }
  if (s.includes('unable to prepare streaming dictation') && s.includes('streamingAttempted')) {
    s=replaceOnce(s,/(VVXz|hwDM)\(\w+,\w+,(\w+)\)\{/g,
      (match,id,req,offset)=>{
        const [account,config]=id==='hwDM'?['tIwb','gQCZ']:['SPnB','uppa'];
        if(id==='hwDM' && !s.slice(offset,offset+400).includes(req+'("tIwb")'))
          throw Error('Unexpected dictation composer imports');
        return match+'const offlineRead=(scope)=>{const auth=scope.get('+req+'("'+account+'").P).authMethod;'+
        'if(!globalThis.offlineDictation||auth!=null&&auth!=="apikey")return null;'+
        'const cfg=scope.get('+req+'("'+config+'").u,{hostId:"local",cwd:null,failClosed:!0});'+
        'return globalThis.offlineDictation.mode(cfg.data?.config?.model_provider)??{ws:false,http:false}};';
    });
    s=replaceOnce(s,/(\w+)\.current=\{keywordUsage:(\w+),expectedIdentity:([^{}]{1,60}\{accountId:\w+,userId:\w+\}:void 0),handlers:(\w+),recordingSignal:/g,
      (match,ref,kw,identity,handlers)=>'const offlineRoute=null=='+handlers+'.chatgpt?offlineRead(OFFLINE_SCOPE):null;'+
      match.replace('{keywordUsage:','{offlineRoute,keywordUsage:'));
    let scope;
    s=replaceOnce(s,/let (\w+)=(\w+\?\w+\._\((\w+),\w+,\w+\)\?\?\3\.get\(\w+\.F,null!=\w+\.chatgpt\):\w+);(?=null!=\w+\.timings&&\(\w+\.timings.streamingAttempted)/g,
      (_,flag,original,store)=>{
        scope=store;
        return '/*codex-offline:dictation-mode*/let '+flag+'=offlineRoute?offlineRoute.ws:('+original+');';
      });
    s=s.replace('offlineRead(OFFLINE_SCOPE)','offlineRead('+scope+')');
    s=replaceOnce(s,/\{startupTimings:(\w+)\.startupTimings,canSplit:/g,'{offlineRoute,startupTimings:$1.startupTimings,canSplit:');
    s=replaceOnce(s,/expectedIdentity:(\w+)\?\.expectedIdentity,isCurrent:/g,'offlineRoute:$1?.offlineRoute,expectedIdentity:$1?.expectedIdentity,isCurrent:');
    s=replaceOnce(s,/return (\w+)\.\$\((\w+),\{completedParts:([^,]+),durationMs:([^,]+),signal:(\w+)\.abortController\.signal,language:/g,
      'return $1.$$($2,{offlineRoute:$5.offlineRoute,completedParts:$3,durationMs:$4,signal:$5.abortController.signal,language:');
  }
  if (s.includes('Dictation connection timed out.') && s.includes('dictation_surface')) {
    s=replaceOnce(s,/try\{let (\w+)=(\w+)\?\(\)=>new (\w+)\(\2,\{surface:(\w+),contextOwner:(\w+)\?\.owner,attemptId:(\w+),useTranscriptionServer:/g,
      (match,t,c,ctor,surface,owner,id)=>match.replace('='+c+'?', '=this.options.offlineRoute?()=>/*codex-offline:dictation-socket*/('+offlineSocket+')(this.options.offlineRoute,'+id+'):'+c+'?'));
  }
  // Keep native long-recording splitting and segment recovery before dispatching each upload.
  if (s.includes('completedParts:') && s.includes('24e6') && s.includes('14e5')) {
    s=replaceOnce(s,/completedParts:\w+=\[\],\.\.\.(\w+)\}\)\{let (\w+),\{signal:(\w+)\}=\1;\3\?\.throwIfAborted\(\);let (\w+)=(\w+)\.size<=24e6;if\(\4&&\w+>0&&\w+<=14e5\)return (\w+)\.K/g,
      (match,opts,buffer,signal,small,blob,api)=>{
        return match.replace('{let '+buffer,'{const offlineSend=/*codex-offline:dictation-upload*/'+opts+'.offlineRoute?('+offlineUpload+'):'+api+'.K;let '+buffer).replace('return '+api+'.K','return offlineSend');
      });
    const start=s.indexOf('/*codex-offline:dictation-upload*/'), end=s.indexOf('filter(Boolean).join(" ")',start);
    if(end<start || end-start>4000) throw Error('Unexpected dictation segment boundary');
    const part=s.slice(start,end), calls=part.match(/\w+\.K\(\w+,\w+\)/g);
    if (calls?.length!==3) throw Error('Unexpected dictation segment calls');
    s=s.slice(0,start)+part.replace(/\w+\.K\((\w+),(\w+)\)/g,'offlineSend($1,$2)')+s.slice(end);
  }
  return s;
}
const expected = {policy:1,mode:1,socket:1,upload:3};
module.exports={expected,patchRenderer,patchPreload,offlineUpload,offlineSocket,installBridge};
