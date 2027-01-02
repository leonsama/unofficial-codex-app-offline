'use strict';

const available = '(globalThis.offlineLive?.available?.()===true)';
const marks = {
  catalog: 'offlineLiveVoiceCatalog',
  list: 'offlineLiveVoiceListPreview',
  carousel: 'offlineLiveVoiceCarouselPreview',
  focused: 'offlineLiveVoiceFocusedPreview',
  nux: 'offlineLiveVoiceNuxReady',
  launch: 'offlineLiveVoicePickerLaunch',
  settings: 'offlineLiveVoiceSettings',
  search: 'offlineLiveVoiceSettingsSearch',
};

function replaceOnce(source, pattern, replacer, label) {
  const global = new RegExp(pattern.source, pattern.flags + 'g');
  if ([...source.matchAll(global)].length !== 1) {
    throw Error('Unexpected renderer voice picker shape: ' + label);
  }
  return source.replace(pattern, replacer);
}

function patchCatalog(source) {
  if (!source.includes('/settings/voices') || source.includes(marks.catalog)) return source;
  source = replaceOnce(source,
    /queryKey:\[\.\.\.(\w+),(\w+),(\w+),(\w+)\],queryFn:\(\{signal:(\w+)\}\)=>\{(?=let \w+=AbortSignal\.timeout\(1e4\);return \w+\.Request\.safeGet\("\/settings\/voices")/,
    (_, key, account, mode, language, signal) =>
      `queryKey:[...${key},${account},${mode},${language},...(${available}?["offline-live"]:[])],queryFn:({signal:${signal}})=>{if(${available})return (${offlineLiveVoiceCatalog})(${language},${mode},${signal});`,
    'voice catalog query');

  source = replaceOnce(source,
    /previewUrl:(\w+)\.preview_url,slug:\1\.voice/,
    'previewUrl:$1.preview_url,slug:$1.voice,...($1.offlinePreview?{offlinePreview:$1.offlinePreview}:{})',
    'voice catalog selection');

  const savePrefix = /let (\w+)=\["chatgpt-settings-voices"\],\w+=\w+\.T\(\w+\.u,\w+=>\(\{pending:Promise\.resolve\(\)\}\)\);function (\w+)\((\w+),(\w+),(\w+)\)\{(?=let \w+=\3\.get\(\w+,\4\),\w+=\w+\.pending\.then\(async\(\)=>\{if\(\3\.get\(\w+\.S\)!==\4\)throw Error\("Account changed before saving voice"\))/;
  source = replaceOnce(source, savePrefix, (match, key, _save, scope, _account, slug) => {
    const invalidation = new RegExp(String.raw`(\w+)\.y\(${scope}\.queryClient,${key}\)`);
    const invalidate = source.match(invalidation);
    if (!invalidate) throw Error('Unexpected renderer voice picker shape: voice catalog invalidation');
    return match + `if(${available})return Promise.resolve(globalThis.offlineLive.selectVoice(${slug})).then(async saved=>{if(saved!==true)throw Error("Unable to save voice");await ${invalidate[0]}});`;
  }, 'voice settings mutation');

  return replaceOnce(source,
    /H:async function\((\w+),(\w+),(\w+)\)\{if\(null==\3\)throw Error\("Account unavailable when saving voice"\);await (\w+)\(\1,\3,\w+\.K\(\2\)\)\}/,
    (match, scope, slug, account, save) => match.replace('{', `{if(${available})return ${save}(${scope},${account},${slug});`),
    'settings voice name mapping');
}

async function offlineLiveVoiceCatalog(language, mode, signal) {
  const catalog = await globalThis.offlineLive.voices(language, mode);
  signal.throwIfAborted();
  if (!Array.isArray(catalog?.voices)) throw Error('Voice catalog unavailable');

  return {
    ...catalog,
    voices: catalog.voices.map(voice => ({
      ...voice,
      preview_url: undefined,
      async offlinePreview(audio, active) {
        const url = await globalThis.offlineLive.voicePreview(voice.voice, language, mode);
        if (!active()) return;
        if (typeof url !== 'string' || !url.startsWith('data:audio/')) {
          throw Error('Voice preview unavailable');
        }
        audio.src = url;
        audio.currentTime = 0;
        await audio.play();
      },
    })),
  };
}

function patchListPreview(source) {
  if (!source.includes('onVoiceReselect:') || !source.includes('"settings.general.realtimeVoice.choose"') || source.includes(marks.list)) return source;
  const list = /(\w+)\.pause\(\),\1\.src=(\w+)\.find\(\w+=>\{let\{slug:\w+\}=\w+;return \w+===(\w+)\.slug\}\)\?\.previewUrl\?\?\3\.previewUrl,([\w$]+)\(!1\),\1\.play\(\)\.catch\(\(\)=>\{(\w+===\w+\.current)&&\4\(!0\)\}\)/;
  return replaceOnce(source, list, (match, audio, _voices, voice, setError, active) =>
    `${audio}.pause(),${voice}.offlinePreview?("offlineLiveVoiceListPreview",${setError}(!1),${voice}.offlinePreview(${audio},()=>${active}).catch(()=>{${active}&&${setError}(!0)})):(${match.slice(audio.length + 9)})`,
    'voice list preview');
}

function patchCarouselPreview(source) {
  if (!source.includes('settings.general.realtimeVoice.previewReplay') || source.includes(marks.carousel)) return source;
  const effect = /(\w+\[12\]!==\w+\|\|\w+\[13\]!==\w+)\?\((\w+=\(\)=>\{let (\w+)=\w+\.current;if\(null==\3\)return;let (\w+)=!1;return \w+&&\w+&&\()\3\.currentTime=0,\3\.play\(\)(\.catch\(\(\)=>\{\4\|\|(\w+)\("error"\)\}\)\),\(\)=>\{\4=!0,\3\.pause\(\)\}\},[^;]*?;let \w+=)(\w+)\?\.previewUrl/;
  source = replaceOnce(source, effect, (_, check, start, audio, cancelled, end, setStatus, voice) => {
    const setup = `if(${voice}?.offlinePreview){${audio}.removeAttribute("src");${audio}.offlineLiveVoiceCarouselPreview=()=>${voice}.offlinePreview(${audio},()=>!${cancelled});}`;
    return `${check}||!!${voice}?.offlinePreview?(${start}${audio}.currentTime=0,(${audio}.offlineLiveVoiceCarouselPreview?.()??${audio}.play())${end}${voice}?.offlinePreview??${voice}?.previewUrl`
      .replace(`let ${cancelled}=!1;return`, `let ${cancelled}=!1;${setup}return`)
      .replace(`${cancelled}=!0,${audio}.pause()`, `${cancelled}=!0,delete ${audio}.offlineLiveVoiceCarouselPreview,${audio}.pause()`);
  }, 'voice carousel effect');

  return replaceOnce(source,
    /(\w+)\.E\(\w+,"ended","error"\)&&\((\w+)\.currentTime=0,(\w+)\("idle"\)\),\2\.play\(\)\.catch\(\(\)=>\3\("error"\)\)/,
    (match, _helper, audio) => match.replace(`${audio}.play()`, `(${audio}.offlineLiveVoiceCarouselPreview?.()??${audio}.play())`),
    'voice carousel replay');
}
function patchNux(source) {
  if (!source.includes('voice_onboarding_voice_picker_title') || source.includes(marks.nux)) return source;
  source = replaceOnce(source,
    /(\w+)=([\w$]+)\?\.voiceName,(?=\[\w+,\w+\]=\(0,\w+\.useState\)\(null\))/,
    (_, current, settings) => `${current}=${available}?void 0:${settings}?.voiceName,`,
    'wingman selected voice');
  source = replaceOnce(source,
    /&&!([\w$]+)&&null!=([\w$]+)&&null!=([\w$]+);"picker"===/,
    (_, failed, settings, voice) => `&&!${failed}&&("offlineLiveVoiceNuxReady",${available}||null!=${settings})&&null!=${voice};"picker"===`,
    'wingman picker readiness');
  return replaceOnce(source,
    /(\w+)=\(\)=>\{let (\w+)=(\w+)\.current;if\(null!=\2&&null!=(\w+)\)return \2\.currentTime=0,\2\.play\(\)\.catch\((\w+)\),\(\)=>\2\.pause\(\)\}/,
    (match, _callback, audio, _ref, voice, onError) => match.replace(
      `return ${audio}.currentTime=0,`,
      `{if(${voice}.offlinePreview){let active=true;("offlineLiveVoiceFocusedPreview",${voice}.offlinePreview(${audio},()=>active)).catch(${onError});return()=>{active=false;${audio}.pause()}}return ${audio}.currentTime=0,`).replace(/}$/, '}}'),
    'wingman focused preview');
}

function patchLaunch(source) {
  if (!source.includes('Could not acknowledge Voice introduction') || source.includes(marks.launch)) return source;
  source = replaceOnce(source,
    /if\(null==(\w+)\|\|null==(\w+)\|\|!(\w+)\.get\((\w+)\.f,(\w+)\)\)return null;(?=let \w+=await async function\(\)\{return\(await \w+\.e\(\d+\)\.then\(\(\)=>\w+\("\w+"\)\)\)\.WingmanVoiceNux)/,
    (_, account, user, scope, gate, conversation) =>
      `if(("offlineLiveVoicePickerLaunch",!${available})&&(null==${account}||null==${user}||!${scope}.get(${gate}.f,${conversation})))return null;`,
    'wingman picker account gate');
  return replaceOnce(source,
    /function (\w+)\((\w+),(\w+)\)\{if\(\2\.get\((\w+)\.S\)!==\3\)return;(?=let \w+=\2\.query\.snapshot\(\4\.s\);\w+\.setData\(\w+=>null==\w+\?\w+:\{\.\.\.\w+,eligibleAnnouncements:)/,
    (_, name, scope, account, settings) => `function ${name}(${scope},${account}){if(${available}||${scope}.get(${settings}.S)!==${account})return;`,
    'wingman disclosure acknowledgment');
}

function patchSettings(source) {
  if (source.includes('settings.general.realtimeVoice.loadError') && !source.includes(marks.settings)) {
    source = replaceOnce(source,
      /\{available:(\w+),screenContext:(\w+),wakeWord:(\w+)\}=(\w+)\.y\((\w+)\.W\);(?=\w+\[0\]!==\1\?\(\w+=\{enabled:\1\})/,
      (_, ready, screen, wake, hooks, policy) =>
        `{available:offlineLiveVoiceSettings,screenContext:${screen},wakeWord:${wake}}=${hooks}.y(${policy}.W),${ready}=offlineLiveVoiceSettings||${available};`,
      'voice settings catalog availability');
    source = replaceOnce(source,
      /effectiveVoiceSlug\),[^;]+;let \w+=\w+,\w+=null!=\w+;if\(!(\w+)&&!([\w$]+)\)return null;/,
      (match, chatgpt, dot) => match.replace(`if(!${chatgpt}&&!${dot})`, `if(!${available}&&!${chatgpt}&&!${dot})`),
      'voice settings row visibility');
  }

  if (source.includes('id:"voice-realtime-voice"') && !source.includes(marks.search)) {
    source = replaceOnce(source,
      /(\w+)\.available&&\(\w+\.push\(\w+\),\w+\(\w+\.H,\{enabled:!1\}\)\.data\?\.supported!==!1&&\w+\.push\(\w+\.realtimeHotkey\),\1\.screenContext&&\w+\.push\(\w+\.screenContext\)\)/,
      (match, settings) => match.replace(`${settings}.available`, `("offlineLiveVoiceSettingsSearch",${available}||${settings}.available)`),
      'voice settings search visibility');
  }
  return source;
}
function patchRenderer(source) {
  return [patchCatalog, patchListPreview, patchCarouselPreview, patchNux, patchLaunch, patchSettings]
    .reduce((current, patch) => patch(current), source);
}

module.exports = {patchRenderer, markers: marks};
