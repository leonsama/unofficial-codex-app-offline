'use strict';

const APP_USER_MODEL_ID = 'OpenAI.Codex.Offline';
const TRAY_GUID = '24c849dc-532f-4e0b-b67c-69ca78a89cf4';
const markers = Object.freeze({
  appId: '/*codex-offline:windows-app-id*/',
  tray: '/*codex-offline:windows-tray-guid*/',
  configWarning: '/*codex-offline:config-warning*/',
});
const expected = Object.freeze({appId: 1, tray: 1, configWarning: 1});
const identifier = '[$\\w]+';

function replaceOnce(source, marker, pattern, replacement) {
  if (source.includes(marker)) return source;
  const matches = [...source.matchAll(pattern)];
  if (matches.length > 1) throw Error('Ambiguous offline shell patch ' + marker);
  if (matches.length === 0) return source;
  return source.replace(pattern, replacement);
}

function patchHost(source) {
  source = replaceOnce(source, markers.appId,
    new RegExp('(delete process\\.env\\.CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY,' + identifier +
      '\\.app\\.setAppUserModelId\\()' + identifier + '\\.' + identifier + '\\(' + identifier + '\\)(\\))', 'g'),
    (_, start, end) => start + markers.appId + JSON.stringify(APP_USER_MODEL_ID) + end);
  source = replaceOnce(source, markers.tray,
    new RegExp('(new ' + identifier + '\\.Tray\\(' + identifier +
      '\\.defaultIcon,"win32"===process\\.platform)&&' + identifier + '\\.app\\.isPackaged\\?' +
      identifier + '\\[' + identifier + '\\]\\?\\.trayGuid(:void 0\\))', 'g'),
    (_, start, end) => start + '?' + markers.tray + JSON.stringify(TRAY_GUID) + end);
  return replaceOnce(source, markers.configWarning,
    new RegExp('(broadcastToWindows\\((' + identifier + '),' + identifier + ',' + identifier + '\\)\\{)' +
      '(?="mcp-notification"===\\2\\.type&&\\("configWarning"===\\2\\.method\\|\\|"deprecationNotice"===\\2\\.method\\))', 'g'),
    (_, start, notice) => start + markers.configWarning +
      'if("mcp-notification"===' + notice + '.type&&"configWarning"===' + notice + '.method&&"local"===' + notice +
      '.hostId){' + notice + '=require(require("node:path").resolve(__dirname,"../../../../patches/offline-config.cjs"))' +
      '.normalizeConfigWarning(' + notice + ');if(null==' + notice + ')return;}');
}

function patchRenderer(source) {
  // The host delivers corrected notifications to every renderer, including initial snapshots.
  return source;
}

module.exports = {APP_USER_MODEL_ID, TRAY_GUID, markers, expected, patchHost, patchRenderer};
