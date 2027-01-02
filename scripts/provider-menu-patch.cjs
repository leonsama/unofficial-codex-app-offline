'use strict';

const marker = 'codex-offline-provider-menu-v1';

// The menu is assembled before it opens. Read fresh state only for the explicit
// action, so opening the menu never prompts, switches providers, or writes config.
async function switchProvider({client, lifecycle, layerFor, isSignedIn, storage}) {
  const {config, layers} = await client.sendRequest('config/read', {includeLayers: true, cwd: null});
  const {data, defaultProviderId, canChangeDefault} = await client.sendRequest('modelProvider/list', {});
  const layer = layerFor(layers);
  if (!canChangeDefault || !layer?.expectedVersion || !layer.filePath) {
    throw Error('The default model source is managed or unavailable.');
  }
  const configured = config?.model_providers ?? {};
  const providers = data.filter(({id, settings}) => id !== 'openai' &&
    settings?.type === 'customGateway' && Object.hasOwn(configured, id));
  const profile = config?.profile ?? layers.find(({name}) => name?.type === 'user')?.config?.profile;
  const storageKey = JSON.stringify(['codex-offline-previous-provider', layer.filePath, profile]);
  const profileProvider = profile ? config.profiles?.[profile]?.model_provider : null;
  const current = profileProvider ?? defaultProviderId;
  if (profileProvider != null && current !== defaultProviderId) {
    throw Error('The active profile overrides the default model source.');
  }
  let target;
  if (current === 'openai') {
    const previous = storage.getItem(storageKey);
    target = providers.find(({id}) => id === previous || (providers.length === 1 && !previous))?.id;
    if (!target) throw Error('The previous custom source is unavailable.');
  } else {
    if (!isSignedIn) {
      const result = await client.sendRequest('account/read', {refreshToken: false}).catch(() => null);
      if (result?.account?.type !== 'chatgpt') throw Error('Sign in with ChatGPT before switching to the official source.');
    }
    if (!providers.some(({id}) => id === current)) {
      throw Error('The active model source is not a configured custom source.');
    }
    target = 'openai';
    storage.setItem(storageKey, current);
  }
  if (profileProvider != null && !/^[A-Za-z0-9_-]+$/.test(profile)) {
    throw Error('This profile name cannot be switched from the menu.');
  }
  const keyPath = profileProvider == null ? 'model_provider' : 'profiles.' + profile + '.model_provider';
  if (!lifecycle?.restart) throw Error('Cannot restart the local host.');
  const result = await client.sendRequest('config/value/write', {
    keyPath, value: target, mergeStrategy: 'replace', filePath: layer.filePath,
    expectedVersion: layer.expectedVersion,
  });
  if (result?.overriddenMetadata != null) throw Error('Another configuration layer overrides the model source.');
  await lifecycle.restart('local');
}

const loginMarker = 'codex-offline-explicit-login-v1';
const loginPath = '/login?workspaceRecovery=true';

function patchLoginRoute(source) {
  if (source.includes(loginMarker) || !source.includes('path:"/login",element:') ||
      !source.includes('workspaceRootsTimedOut:')) return source;
  const decision = 'em="auto"===ea?null:ea,eg=function({auth:e,codexFeatureAccess:t,';
  if (source.split(decision).length !== 2 ||
      !source.includes('new URLSearchParams(n).get("workspaceRecovery")')) {
    throw Error('Unexpected native sign-in route');
  }
  // The default route picks the app shell for an existing API key. Only an
  // explicit recovery navigation may mount the native login page over it.
  return source.replace(decision, () => decision.replace('eg=function',
    'eg=/*'+loginMarker+'*/P.pathname==="/login"&&P.search==="?workspaceRecovery=true"?"login":function'));
}

const reactMarker = 'codex-offline-react-profile-v1';
function patchReactMenu(source) {
  if (source.includes(reactMarker) || !source.includes('ProfileDropdownItems:') ||
      !source.includes('codex.profileDropdown.signInWithOpenAI')) return source;
  // The React sidebar and the native menu are separate renderers in 26.1218.
  const login = 'if(tv){let e,t,n;eG[190]';
  const tail = 'eS.push(...eb),eG[100]';
  for (const anchor of [login, tail, 'Y=n("J3me")', 'e2=y.Ic()', 'eV=f.g($.u)', 'authMethod:tt']) {
    if (!source.includes(anchor)) throw Error('Unexpected profile menu shape: ' + anchor);
  }
  const action = `/*${reactMarker}*/if(eK){
    const signedIn = tt==="chatgpt" || tt==="chatgptAuthTokens";
    const zh = t5.locale?.startsWith("zh");
    eb.push((0,l.jsx)(z.t,{
      children:zh?"切换新对话的模型来源":"Switch model source for new chats",
      onClick:async()=>{
        eQ();
        try{
          const client=n("OthD").l(eV,"local");
          await (${switchProvider.toString()})({client,lifecycle:Y.appServices?.appServerLifecycle,
            layerFor:n("HnyO").Q,isSignedIn:signedIn,storage:globalThis.localStorage});
          e2("/");
        }catch(error){
          eV.get(O.I).danger((${errorMessage.toString()})(error,zh));
        }
      }
    },"codex-offline-switch-model-source"));
  }`;
  if (!source.includes('eQ(),e2("/login")')) throw Error('Unexpected profile login action');
  return source.replace('eQ(),e2("/login")','eQ(),e2('+JSON.stringify(loginPath)+')').replace(login,'if(tv||eK&&!th&&tt!=="chatgptAuthTokens"){let e,t,n;eG[190]')
    .replace(tail,()=>action+tail);
}

function errorMessage(error, zh) {
  if (error?.message === 'Sign in with ChatGPT before switching to the official source.') {
    return zh ? '请先登录 ChatGPT 再切换到官方来源。' : error.message;
  }
  return zh ? '无法切换来源，请检查服务商配置或配置文件权限。' : 'Could not switch model source. Check your provider configuration and permissions.';
}

function patchRenderer(source) {
  source = patchReactMenu(patchLoginRoute(source));
  if (source.includes(marker) || !source.includes('showOpenAIAuthLoginOption:') ||
      !source.includes('codex.profileDropdown.signInWithOpenAI') || !source.includes('sidebarHelp.submenu')) return source;

  // Current desktop sidebar descriptor. Capture the local parameter names and
  // Webpack require identifier, and require the existing native menu semantics.
  const anchor = /function ([\w$]+)\(([\w$]+),([\w$]+),([\w$]+)\)\{let\{scope:([\w$]+),navigate:([\w$]+),intl:([\w$]+)\}=\2,([\w$]+)=([\w$]+)\.G\(\{scope:\5,navigate:\6,settingsNavigationState:\3\.settingsNavigationState,getSettingsOpener:\(\)=>\4\}\),([\w$]+)=([\w$]+)\.u\(\3\.auth,null!=\3\.modelProviderName\),([\w$]+)=\[/g;
  const matches = [...source.matchAll(anchor)];
  if (!matches.length) return source;
  if (matches.length !== 1) throw Error('Unexpected desktop provider menu shape');
  const [start, , , state, , scope, navigate, intl, , , , , items] = matches[0];
  const startIndex = matches[0].index;
  const menuBody = source.slice(startIndex + start.length, startIndex + 10000);
  const menuEnd = new RegExp('return ' + items.replaceAll('$', '\\$') + '\\.push\\(\\{id:"settings"');
  const end = menuBody.match(menuEnd);
  const loader = source.slice(Math.max(0, startIndex - 2200), startIndex)
    .match(/([\w$]+)\("J3me"\)/)?.[1];
  if (!end || !loader || !menuBody.includes('href:"/login"')) throw Error('Unexpected desktop provider menu action shape');
  const insertion = startIndex + start.length + end.index;
  const code = `/*${marker}*/{
    const mode = ${state}.authMethod ?? ${state}.auth?.authMethod;
    const isSignedIn = mode === "chatgpt" || mode === "chatgptAuthTokens";
    const lifecycle = codexOfflineRequire("J3me").appServices?.appServerLifecycle;
    {
      if (!isSignedIn && !${items}.some(item => item.id === "login")) {
        ${items}.push({id:"login", href:${JSON.stringify(loginPath)}, message:{
          id:"codex.profileDropdown.signInWithOpenAI", defaultMessage:"Sign in with ChatGPT"
        }});
      }
      ${items}.push({
        id:"codex-offline-switch-model-source",
        message:{id:"codexOffline.switchModelSource", defaultMessage:${intl}.locale?.startsWith("zh")?"切换新对话的模型来源":"Switch model source for new chats"},
        onSelectWhileOpen:async()=> {
          try {
            const client = codexOfflineRequire("OthD").l(${scope}, "local");
            const layerFor = codexOfflineRequire("HnyO").Q;
            await (${switchProvider.toString()})({client, lifecycle, layerFor, isSignedIn, storage:globalThis.localStorage});
            ${navigate}("/");
          } catch (error) {
            ${scope}.get(codexOfflineRequire("mQOG").I).danger((${errorMessage.toString()})(error,${intl}.locale?.startsWith("zh")));
          }
        }
      });
    }
  }`;
  const resolveModule = `function codexOfflineRequire(id){return ${loader}(id)}`;
  const menu = source.slice(startIndex, insertion).replace('href:"/login"', 'href:'+JSON.stringify(loginPath));
  return source.slice(0, startIndex) + resolveModule + menu + code + source.slice(insertion);
}

module.exports = {marker, reactMarker, loginMarker, patchRenderer, switchProvider};
