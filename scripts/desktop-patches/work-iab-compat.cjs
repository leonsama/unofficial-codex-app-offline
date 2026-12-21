"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { fileURLToPath } = require("node:url");

const BUNDLE = "early-bootstrap-134-97e327d8de95d3cf.js";
const MARKER = "/*codex-offline:work-iab-compat*/";
const GUARD = Symbol.for("codex.offline.work-iab-compat.v1");
const EXPECTED_FUNCTION_SHA256 =
  "db815fc6cc686e5a4265dd113c5cc56e7cc1cf139b2d6a679adb781ce39b493e";

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function findFunctionEnd(source, startIndex) {
  const open = source.indexOf("{", startIndex);
  if (open < 0) throw new Error("Unsupported build");
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (lineComment) {
      if (ch === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === "*" && next === "/") {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "/") {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  throw new Error("Unsupported build");
}

function transformFunction(fn) {
  if (fn.includes(MARKER)) return fn;

  const helperMatch = fn.match(
    /return e===([A-Za-z_$][\w$]*)\?!r&&null===t\(\):e!==/,
  );
  if (!helperMatch) throw new Error("Unsupported build");
  const apiKeyExecutorVar = helperMatch[1];

  if (fn.split("!r&&null===t()").length !== 2) {
    throw new Error("Unsupported build");
  }
  let updated = fn.replace("!r&&null===t()", "null===t()");

  const earlyReturn = `if(!o||i===${apiKeyExecutorVar})return o;`;
  if (updated.split(earlyReturn).length !== 2) {
    throw new Error("Unsupported build");
  }

  const replacement =
    `if(!o||i===${apiKeyExecutorVar}){${MARKER}` +
    `if(o&&i===${apiKeyExecutorVar}&&e.prepareIab&&await this.settings.getEffective(tF.TV.conversationDetailMode.key)==="STEPS_PROSE"){` +
    `const __codexOfflineRegistry=this.getBrowserSessionRegistry(),` +
    `__codexOfflineBrowserSessionId=e.browserSessionId??e.sessionId,` +
    `__codexOfflineOwner=s.getExternalBrowserOwner()??s.getPrimaryWebContents();` +
    `await __codexOfflineRegistry.prepareNativeBrowserSession(e.sessionId,__codexOfflineOwner);` +
    `if(!__codexOfflineRegistry.getBrowserSessionPipeKey(e.sessionId,__codexOfflineBrowserSessionId))return!1` +
    `}return o}`;
  updated = updated.replace(earlyReturn, replacement);
  return updated;
}

function transformSource(source) {
  if (typeof source !== "string") throw new Error("Unsupported build");
  if (source.includes(MARKER)) return source;

  const start = source.indexOf("async readLocalWorkBrowserAccess");
  if (start < 0 || source.lastIndexOf("async readLocalWorkBrowserAccess") !== start) {
    throw new Error("Unsupported build");
  }
  const end = findFunctionEnd(source, start);
  const fn = source.slice(start, end);
  if (sha256(fn) !== EXPECTED_FUNCTION_SHA256) {
    throw new Error("Unsupported build");
  }
  const updated = transformFunction(fn);
  return source.slice(0, start) + updated + source.slice(end);
}

function install(options = {}) {
  const processType =
    options.processType !== undefined ? options.processType : process.type;
  if (processType !== "browser" || globalThis[GUARD]) return false;

  const moduleApi = options.moduleApi || require("node:module");
  const registerHooks = options.registerHooks || moduleApi.registerHooks;
  if (typeof registerHooks !== "function") return false;

  const resourcesPath = options.resourcesPath || process.resourcesPath;
  if (typeof resourcesPath !== "string" || !resourcesPath) return false;

  const target = path.join(resourcesPath, "app.asar", ".vite", "build", BUNDLE);
  const targetLower = path.normalize(target).toLowerCase();
  const onError = typeof options.onError === "function" ? options.onError : null;
  const onApplied =
    typeof options.onApplied === "function" ? options.onApplied : null;

  globalThis[GUARD] = true;
  let hook = null;
  hook = registerHooks({
    load(url, context, next) {
      const original = next(url, context);
      if (typeof url !== "string" || !url.endsWith("/" + BUNDLE)) {
        return original;
      }

      let shouldDeregister = false;
      try {
        const filename = fileURLToPath(url);
        if (path.normalize(filename).toLowerCase() !== targetLower) {
          return original;
        }
        shouldDeregister = true;
        const source =
          typeof original.source === "string"
            ? original.source
            : original.source == null
              ? fs.readFileSync(target, "utf8")
              : Buffer.from(original.source).toString("utf8");
        const updated = transformSource(source);
        if (updated === source) return original;
        if (onApplied) {
          try {
            onApplied();
          } catch {}
        }
        return { ...original, source: updated };
      } catch (error) {
        if (onError) {
          try {
            onError(error);
          } catch {}
        }
        return original;
      } finally {
        if (shouldDeregister) {
          queueMicrotask(() => {
            try {
              hook.deregister();
            } catch {}
          });
        }
      }
    },
  });
  return true;
}

module.exports = {
  BUNDLE,
  EXPECTED_FUNCTION_SHA256,
  MARKER,
  install,
  transformFunction,
  transformSource,
};
