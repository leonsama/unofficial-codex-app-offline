"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.resolve(__dirname, "../..");
const compatPath = path.join(
  repoRoot,
  "scripts",
  "desktop-patches",
  "work-iab-compat.cjs",
);
const initPath = path.join(repoRoot, "scripts", "desktop-patches", "init.cjs");
const compat = require(compatPath);

const REAL_FUNCTION = "async readLocalWorkBrowserAccess(e){let t=this.appServerConnectionRegistry.getConnection(\"local\"),r=()=>this.nativeBrowserThreadAccess.getExecutorId(e.sessionId),n=e.executorId===c4,i=n?await r():e.executorId;if(null==i)return!1;let{windowManager:s}=this.options,a=s.accountWindows.generation,o=await async function({executorId:e,getPrincipal:t,isWork:r,readAccess:n}){return e===c6?!r&&null===t():e!==c5(t())?null:(!r||await n())&&e===c5(t())}({executorId:i,getPrincipal:()=>t.getCachedAuthenticatedPrincipal(),isWork:await this.settings.getEffective(tF.TV.conversationDetailMode.key)===\"STEPS_PROSE\",readAccess:async()=>{let e=await t.getBackendRequestAuth({refreshToken:!1});return null!=e&&!e.signal.aborted}});if(null==o)return this.conversationExecutor.readBrowserAccess(i,e.sessionId,t=>{let r=s.getPrimaryWebContents(),n=this.getBrowserSessionRegistry(),i=async()=>null!=r&&oq.M().dotBrowserUse&&await n.getDotBrowserTarget?.(r.id,e.sessionId)!=null;return n.prepareLocalWorkBrowserSession(e.sessionId,r,()=>t(i))});if(!o||i===c6)return o;let l=n?i:await r(),c=()=>i===c5(t.getCachedAuthenticatedPrincipal())&&a===s.accountWindows.generation&&null==s.accountWindows.pending;return!!c()&&(!this.nativeBrowserThreadAccess.isExternalRoot(e.sessionId)||l===i&&(!e.prepareIab||(await this.getBrowserSessionRegistry().prepareNativeBrowserSession(e.sessionId,s.getExternalBrowserOwner()),c())))}";

function bundleSource(fn = REAL_FUNCTION) {
  return "const before=1;" + fn + "const after=2;";
}

function transformedFunction() {
  return compat.transformFunction(REAL_FUNCTION);
}

function createHost(options = {}) {
  const c4 = JSON.stringify(["app", "native-browser-plugin"]);
  const c6 = JSON.stringify(["app", "api-key"]);
  const c5 = (principal) =>
    principal == null
      ? null
      : JSON.stringify(["app", principal.accountId, principal.userId]);
  const tF = { TV: { conversationDetailMode: { key: "conversationDetailMode" } } };
  const oq = { M: () => ({ dotBrowserUse: false }) };
  const Host = new Function(
    "c4",
    "c5",
    "c6",
    "tF",
    "oq",
    "return class {" + transformedFunction() + "}",
  )(c4, c5, c6, tF, oq);

  const prepareCalls = [];
  const principal = options.principal ?? null;
  const executorId = options.executorId ?? c6;
  const connection = {
    getCachedAuthenticatedPrincipal: () => principal,
    getBackendRequestAuth: async () => ({ signal: { aborted: false } }),
  };
  const registry = {
    prepareNativeBrowserSession: async (...args) => {
      prepareCalls.push(args);
    },
    getBrowserSessionPipeKey: () => options.pipeKey,
    prepareLocalWorkBrowserSession: async () => {},
  };
  const instance = new Host();
  instance.appServerConnectionRegistry = {
    getConnection: () => connection,
  };
  instance.nativeBrowserThreadAccess = {
    getExecutorId: async () => executorId,
    isExternalRoot: () => options.externalRoot === true,
  };
  instance.settings = {
    getEffective: async () => (options.work === false ? "STEPS" : "STEPS_PROSE"),
  };
  instance.options = {
    windowManager: {
      accountWindows: { generation: 1, pending: null },
      getExternalBrowserOwner: () => ({ id: 7 }),
      getPrimaryWebContents: () => ({ id: 8 }),
    },
  };
  instance.conversationExecutor = {
    readBrowserAccess: () => {
      throw new Error("unexpected delegated access");
    },
  };
  instance.getBrowserSessionRegistry = () => registry;
  return { instance, prepareCalls, c4, c5, c6, principal };
}

test("transformSource patches the verified 26.1215 function and is idempotent", () => {
  const source = bundleSource();
  const transformed = compat.transformSource(source);
  assert.notEqual(transformed, source);
  assert.ok(transformed.includes(compat.MARKER));
  assert.ok(transformed.includes("null===t()"));
  assert.ok(!transformed.includes("!r&&null===t()"));
  assert.ok(
    transformed.includes(
      "prepareNativeBrowserSession(e.sessionId,__codexOfflineOwner)",
    ),
  );
  assert.ok(
    transformed.includes(
      "getBrowserSessionPipeKey(e.sessionId,__codexOfflineBrowserSessionId)",
    ),
  );
  assert.equal(compat.transformSource(transformed), transformed);
});

test("transformed function remains syntactically valid", () => {
  assert.doesNotThrow(() => {
    new Function(
      "c4",
      "c5",
      "c6",
      "tF",
      "oq",
      "return class {" + transformedFunction() + "}",
    );
  });
});

test("Work API-key access is allowed only after preparing a session with a pipe key", async () => {
  const apiKeyExecutor = JSON.stringify(["app", "api-key"]);
  const ok = createHost({
    work: true,
    executorId: apiKeyExecutor,
    pipeKey: "pipe-1",
  });
  const allowed = await ok.instance.readLocalWorkBrowserAccess({
    sessionId: "s1",
    executorId: ok.c6,
    prepareIab: true,
    browserSessionId: "s1",
  });
  assert.equal(allowed, true);
  assert.deepEqual(ok.prepareCalls, [["s1", { id: 7 }]]);

  const missing = createHost({
    work: true,
    executorId: apiKeyExecutor,
    pipeKey: undefined,
  });
  const denied = await missing.instance.readLocalWorkBrowserAccess({
    sessionId: "s1",
    executorId: missing.c6,
    prepareIab: true,
    browserSessionId: "s1",
  });
  assert.equal(denied, false);
  assert.deepEqual(missing.prepareCalls, [["s1", { id: 7 }]]);
});

test("Codex API-key access keeps its existing fast path", async () => {
  const apiKeyExecutor = JSON.stringify(["app", "api-key"]);
  const { instance, prepareCalls, c6 } = createHost({
    work: false,
    executorId: apiKeyExecutor,
    pipeKey: "pipe-1",
  });
  const allowed = await instance.readLocalWorkBrowserAccess({
    sessionId: "s1",
    executorId: c6,
    prepareIab: true,
    browserSessionId: "s1",
  });
  assert.equal(allowed, true);
  assert.deepEqual(prepareCalls, []);
});

test("Work API-key access without prepareIab does not prepare a backend", async () => {
  const apiKeyExecutor = JSON.stringify(["app", "api-key"]);
  const { instance, prepareCalls, c6 } = createHost({
    work: true,
    executorId: apiKeyExecutor,
    pipeKey: undefined,
  });
  const allowed = await instance.readLocalWorkBrowserAccess({
    sessionId: "s1",
    executorId: c6,
    prepareIab: false,
    browserSessionId: "s1",
  });
  assert.equal(allowed, true);
  assert.deepEqual(prepareCalls, []);
});

test("a logged-in principal still blocks the API-key executor", async () => {
  const apiKeyExecutor = JSON.stringify(["app", "api-key"]);
  const { instance, prepareCalls, c6 } = createHost({
    work: true,
    executorId: apiKeyExecutor,
    principal: { accountId: "acc", userId: "user" },
    pipeKey: "pipe-1",
  });
  const allowed = await instance.readLocalWorkBrowserAccess({
    sessionId: "s1",
    executorId: c6,
    prepareIab: true,
    browserSessionId: "s1",
  });
  assert.equal(allowed, false);
  assert.deepEqual(prepareCalls, []);
});

test("the account executor keeps its existing Work path", async () => {
  const principal = { accountId: "acc", userId: "user" };
  const accountExecutor = JSON.stringify(["app", "acc", "user"]);
  const { instance, prepareCalls } = createHost({
    work: true,
    executorId: accountExecutor,
    principal,
    pipeKey: "pipe-1",
    externalRoot: false,
  });
  const allowed = await instance.readLocalWorkBrowserAccess({
    sessionId: "s1",
    executorId: accountExecutor,
    prepareIab: true,
    browserSessionId: "s1",
  });
  assert.equal(allowed, true);
  assert.deepEqual(prepareCalls, []);
});

test("unknown function shapes fail closed", () => {
  assert.throws(
    () => compat.transformSource("async readLocalWorkBrowserAccess(e){return!1}"),
    /Unsupported build/,
  );
  assert.throws(
    () =>
      compat.transformSource(
        "const x=1;async readLocalWorkBrowserAccess(e){return!1}",
      ),
    /Unsupported build/,
  );
});

test("desktop init.cjs loads the compatibility module", () => {
  const initSource = fs.readFileSync(initPath, "utf8");
  assert.ok(initSource.includes("require('./work-iab-compat.cjs')"));
  assert.ok(initSource.includes("_workIabCompat.install("));
});

test("install is a no-op outside the Electron browser process", () => {
  assert.equal(compat.install({ processType: "node" }), false);
});
