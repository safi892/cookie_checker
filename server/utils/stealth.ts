/*
 * stealth.js — browser-side anti-detection patches.
 *
 * Self-contained vanilla JavaScript. No dependencies, no build step, no
 * puppeteer-extra. Runs as a document-start init script (CDP Page.addScriptToEvaluateOnNewDocument)
 * and is re-injected into same-origin iframes and Web Workers.
 */

export const STEALTH_SCRIPT = `
(() => {
  "use strict";

  let injected = null;
  try {
    injected = globalThis.__stealthConfig || null;
    delete globalThis.__stealthConfig;
  } catch (err) {
    /* ignore */
  }

  const DEFAULT_CONFIG = {
    debug: false,
    userAgent: null,
    webdriverMode: "auto",
    platform: "Win32",
    vendor: "Google Inc.",
    languages: ["en-US", "en"],
    hardwareConcurrency: 8,
    deviceMemory: 8,
    maxTouchPoints: 0,
    uaData: null,
    chromeObject: true,
    chromeRuntime: true,
    plugins: { mode: "auto", entries: [] },
    permissions: true,
    screen: null,
    window: null,
    canvas: { enabled: true, seed: 1234567 },
    webgl: null,
    audio: { enabled: true, seed: 7654321 },
    fonts: [],
    codecs: true,
    mediaDevices: true,
    battery: null,
    connection: null,
    brokenImageSize: 16,
    patchIframes: true,
    patchWorkers: true,
    stripArtifacts: true
  };

  const CONFIG = Object.assign({}, DEFAULT_CONFIG, injected || {});
  const nativeFunctionToString = Function.prototype.toString;

  const applyStealth = function applyStealth(win, cfg) {
    const nav = win.navigator;
    if (!nav) return;

    const doc = win.document || null;
    const isWorker = typeof win.WorkerGlobalScope !== "undefined" && !doc;
    const NavProto = Object.getPrototypeOf(nav);
    const log = (...args) => {
      if (cfg.debug && win.console) win.console.debug("[stealth]", ...args);
    };

    const nativeSources = new WeakMap();
    const originalToString = win.Function.prototype.toString;

    const markNative = (fn, name) => {
      try {
        nativeSources.set(fn, "function " + name + "() { [native code] }");
      } catch (err) {
        /* ignore */
      }
      return fn;
    };

    const scrubError = (err) => {
      try {
        if (err && typeof err.stack === "string") {
          const kept = err.stack
            .split("\\n")
            .filter((line) => !/\\bat (?:Object\\.|Proxy\\.)?(?:apply|construct|get|set) \\(<anonymous>/.test(line))
            .filter((line) => !/stealth/i.test(line));
          Object.defineProperty(err, "stack", {
            value: kept.join("\\n"),
            writable: true,
            configurable: true
          });
        }
      } catch (e) {
        /* ignore */
      }
      return err;
    };

    try {
      const toStringProxy = new win.Proxy(originalToString, {
        apply(target, thisArg, args) {
          try {
            if (thisArg && nativeSources.has(thisArg)) return nativeSources.get(thisArg);
            return win.Reflect.apply(target, thisArg, args);
          } catch (err) {
            throw scrubError(err);
          }
        }
      });
      markNative(toStringProxy, "toString");
      win.Function.prototype.toString = toStringProxy;
    } catch (err) {
      log("toString camouflage failed", err);
    }

    const patchGetter = (target, prop, getValue, opts) => {
      if (!target) return false;
      const options = opts || {};
      let desc;
      try {
        desc = Object.getOwnPropertyDescriptor(target, prop);
      } catch (err) {
        desc = null;
      }
      const getter = function () {
        try {
          return getValue.call(this);
        } catch (err) {
          throw scrubError(err);
        }
      };
      markNative(getter, "get " + prop);
      try {
        Object.defineProperty(target, prop, {
          get: getter,
          set: desc && desc.set ? desc.set : undefined,
          enumerable: desc ? desc.enumerable !== false : true,
          configurable: true
        });
        return true;
      } catch (err) {
        return false;
      }
    };

    // 1. webdriver
    try {
      if (cfg.webdriverMode === "delete") {
        delete NavProto.webdriver;
        delete nav.webdriver;
      } else {
        patchGetter(NavProto, "webdriver", () => false);
      }
    } catch (e) {}

    // 2. languages & platform
    try {
      if (cfg.languages) patchGetter(NavProto, "languages", () => cfg.languages);
      if (cfg.platform) patchGetter(NavProto, "platform", () => cfg.platform);
      if (cfg.hardwareConcurrency) patchGetter(NavProto, "hardwareConcurrency", () => cfg.hardwareConcurrency);
      if (cfg.deviceMemory) patchGetter(NavProto, "deviceMemory", () => cfg.deviceMemory);
    } catch (e) {}

    // 3. chrome object & runtime
    try {
      if (cfg.chromeObject && !win.chrome) {
        const chromeObj = {
          app: { isInstalled: false },
          runtime: cfg.chromeRuntime ? { OnInstalledReason: {}, OnRestartRequiredReason: {} } : {},
          loadTimes: function () {},
          csi: function () {}
        };
        win.chrome = chromeObj;
      }
    } catch (e) {}

    // 4. permissions
    try {
      if (cfg.permissions && nav.permissions && nav.permissions.query) {
        const origQuery = nav.permissions.query;
        const fakeQuery = function (parameters) {
          if (parameters && parameters.name === "notifications") {
            return Promise.resolve({ state: typeof win.Notification !== "undefined" ? win.Notification.permission : "default" });
          }
          return origQuery.call(this, parameters);
        };
        markNative(fakeQuery, "query");
        nav.permissions.query = fakeQuery;
      }
    } catch (e) {}
  };

  applyStealth(globalThis, CONFIG);
})();
`
