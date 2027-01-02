'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash, randomUUID} = require('node:crypto');

const slugPattern = /^[a-zA-Z0-9_-]{1,64}$/;
const modes = new Set(['wingman', 'standard', 'advanced']);
const previewHosts = new Set(['cdn.oaistatic.com','persistent.oaistatic.com','cdn.openai.com','chatgpt.com']);
const realtimeNames = new Map([['fathom','arbor'],['glimmer','sol'],['orbit','spruce']]);

async function readBytes(response, max) {
  if (!response.ok || !response.body || +response.headers.get('content-length') > max) {
    await response.body?.cancel();
    throw Error('Voice resource unavailable');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > max) throw Error('Voice resource too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function createVoices({home = process.env.CODEX_HOME || path.join(os.homedir(),'.codex'),
  fetchImpl = globalThis.fetch, now = Date.now} = {}) {
  const cache = new Map();
  function scope(settings) {
    return createHash('sha256').update(JSON.stringify([settings.name, settings.callsUrl])).digest('hex');
  }
  function filename(settings) { return path.join(home,'voice-preferences',scope(settings)+'.json'); }
  function selected(settings) {
    try {
      const {voice} = JSON.parse(fs.readFileSync(filename(settings),'utf8'));
      if (typeof voice === 'string' && slugPattern.test(voice)) return voice;
    } catch { /* An absent preference uses the provider default. */ }
    return null;
  }
  function callVoice(settings) {
    const slug = selected(settings);
    if (!slug) return null;
    const known = [...cache.values()].find(c=>c.id===scope(settings) && c.mode==='wingman' && c.until>now());
    if (known && !known.voices.some(v=>v.voice===slug)) return null;
    return realtimeNames.get(slug) ?? slug;
  }
  async function catalog(settings, language, mode) {
    if (!modes.has(mode) || typeof language !== 'string' || !/^[a-zA-Z]{2,8}(-[a-zA-Z0-9]{1,8}){0,3}$/.test(language)) {
      throw Error('Invalid voice query');
    }
    const id = scope(settings);
    const key = JSON.stringify([id,language,mode]);
    const last = cache.get(key);
    if (last && last.until>now()) return last.voices;
    const url = new URL('../settings/voices', settings.callsUrl);
    url.searchParams.set('spoken_language',language);
    url.searchParams.set('voice_mode',mode);
    const response = await fetchImpl(url.href, {
      headers:{Authorization:'Bearer '+settings.key,Accept:'application/json'},
      signal:AbortSignal.timeout(12000),redirect:'error',cache:'no-store',
    });
    const data = JSON.parse((await readBytes(response,1024*1024)).toString('utf8'));
    if (!Array.isArray(data?.voices) || data.voices.length>256) throw Error('Invalid voice catalog');
    const voices = data.voices.filter(v=>typeof v?.voice==='string' && slugPattern.test(v.voice)).map(v=>({
      voice:v.voice, name:typeof v.name==='string'?v.name:v.voice,
      description:typeof v.description==='string'?v.description:'',
      accent:typeof v.accent==='string'?v.accent:undefined, preview:v.preview_url,
    }));
    if (!voices.length) throw Error('Empty voice catalog');
    cache.set(key,{id,mode,voices,until:now()+300000});
    if (cache.size>16) cache.delete(cache.keys().next().value);
    return voices;
  }
  async function handle(settings, msg) {
    if (!settings) return null;
    if (msg.type==='selectVoice') {
      // The settings picker emits realtime names even for an account-name catalog.
      const rows = [...cache.values()].reverse().filter(c=>c.id===scope(settings)).flatMap(c=>c.voices);
      const choice = rows.find(v=>v.voice===msg.slug) ??
        rows.find(v=>realtimeNames.has(v.voice) && realtimeNames.get(v.voice)===msg.slug);
      if (!choice) return false;
      const file=filename(settings);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      const temp=file+'.'+randomUUID();
      try {
        fs.writeFileSync(temp,JSON.stringify({voice:choice.voice}),{mode:0o600,flag:'wx'});
        fs.renameSync(temp,file);
      } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
      return true;
    }
    const rows = await catalog(settings,msg.language,msg.mode);
    if (msg.type==='voices') {
      const slug = selected(settings);
      return {voices:rows.map(({preview,...fields})=>fields),selected:rows.some(v=>v.voice===slug)?slug:null};
    }
    if (msg.type!=='voicePreview') return null;
    const raw = rows.find(v=>v.voice===msg.slug)?.preview;
    if (typeof raw !== 'string') return null;
    const url = new URL(raw);
    if (url.protocol!=='https:' || !previewHosts.has(url.hostname) || url.username || url.password ||
        url.port || url.search || url.hash) return null;
    const response = await fetchImpl(url.href,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(9000)});
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!/^audio\/(mpeg|mp3|wav|ogg|mp4|aac|webm|x-wav)$/.test(type)) {
      await response.body?.cancel();
      return null;
    }
    return 'data:'+type+';base64,'+(await readBytes(response,3000000)).toString('base64');
  }
  return {handle,callVoice,clear:()=>cache.clear()};
}
module.exports = {createVoices};
