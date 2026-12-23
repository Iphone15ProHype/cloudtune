// Cloudtune for iOS: runs src/preload.js unchanged in its own isolated script world (like Electron's
// context isolation). `require("electron")` gets this small stand-in, which talks to the app through
// the "ct" message handler; the app forwards IPC to its main-process port (main-ios.js).
(() => {
  if (window.__ctShim || window !== top) return;
  window.__ctShim = true;
  const H = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ct;
  if (!H) return;
  const CT_HOST = (location.hostname === "soundcloud.com" || location.protocol === "ctoffline:" || window.__ctTestHost) && !window.opener;

  // Theme CSS, inserted like Electron's insertCSS: after every stylesheet of the page.
  if (CT_HOST) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(__CT_CSS__);
    const add = () => {
      if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [ ...document.adoptedStyleSheets, sheet ];
    };
    add();
    document.addEventListener("DOMContentLoaded", add);
  }

  const plain = v => v === undefined ? null : JSON.parse(JSON.stringify(v));
  const listeners = new Map;
  window.__ctEmit = (ch, data) => {
    for (const f of listeners.get(ch) || []) try {
      f({ sender: null }, data);
    } catch (e) {
      console.error(e);
    }
  };

  // Files picked in an <input type=file>: Electron hands the page a path, here a token for the
  // File, which is then copied to the app in chunks (videos can be big).
  const files = new Map;
  let fileSeq = 0;
  const b64 = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  async function saveVideo(f) {
    const ext = ((f.name || "").match(/\.[^.]+$/) || [ "" ])[0].toLowerCase();
    const begin = await H.postMessage({ t: "video", op: "begin", name: f.name || "video" + ext, ext, size: f.size });
    if (!begin || begin.error) return begin || { error: "copy" };
    const CHUNK = 4 << 20;
    try {
      for (let o = 0; o < f.size; o += CHUNK) {
        if (!await H.postMessage({ t: "video", op: "chunk", data: await b64(f.slice(o, o + CHUNK)) })) throw new Error("write");
      }
    } catch {
      await H.postMessage({ t: "video", op: "abort" }).catch(() => {});
      return { error: "copy" };
    }
    return H.postMessage({ t: "video", op: "end" });
  }

  // On the offline page there's no SoundCloud to tell iOS what's playing, so Cloudtune does.
  function nowPlaying(p) {
    if (location.protocol !== "ctoffline:" || !("mediaSession" in navigator) || !p) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: p.title || "", artist: p.artist || "", artwork: p.art ? [ { src: p.art, sizes: "500x500" } ] : [] });
      navigator.mediaSession.playbackState = p.playing ? "playing" : "paused";
      if (!nowPlaying.wired) {
        nowPlaying.wired = true;
        const cmd = c => () => window.__ctEmit("ct:cmd", c);
        for (const [ a, c ] of [ [ "play", "toggle" ], [ "pause", "toggle" ], [ "nexttrack", "next" ], [ "previoustrack", "prev" ] ]) try {
          navigator.mediaSession.setActionHandler(a, cmd(c));
        } catch {}
      }
    } catch {}
  }

  const ipcRenderer = {
    invoke(ch, ...args) {
      if (ch === "ct:video-save" && files.has(args[0])) {
        const f = files.get(args[0]);
        files.delete(args[0]);
        return saveVideo(f);
      }
      return H.postMessage({ t: "invoke", ch, args: plain(args) });
    },
    send(ch, ...args) {
      if (ch === "ct:presence") nowPlaying(args[0]);
      H.postMessage({ t: "send", ch, args: plain(args) }).catch(() => {});
    },
    sendSync(ch) {
      return ch === "ct:settings-load" ? window.__ctSettingsJSON || "" : undefined;
    },
    on(ch, fn) {
      if (!listeners.has(ch)) listeners.set(ch, []);
      listeners.get(ch).push(fn);
      return ipcRenderer;
    },
    removeListener(ch, fn) {
      const l = listeners.get(ch) || [];
      if (l.includes(fn)) l.splice(l.indexOf(fn), 1);
      return ipcRenderer;
    }
  };
  const electron = {
    ipcRenderer,
    // Runs code in the page's own world, like webFrame.executeJavaScript.
    webFrame: { executeJavaScript: code => H.postMessage({ t: "page", code: String(code) }) },
    webUtils: {
      getPathForFile(f) {
        const k = "ctfile:" + ++fileSeq;
        files.set(k, f);
        return k;
      }
    },
    // The offline page's API (window.ctOffline) is set up in the page world by page.js.
    contextBridge: { exposeInMainWorld() {} }
  };
  const require = m => m === "electron" ? electron : {};

  try {
    (function (require) {
      /*__CT_PRELOAD__*/
    })(require);
  } catch (e) {
    console.error("Cloudtune preload failed", e);
  }
  // Diagnostics for support: which audio path is in use and the audio engine's state, written to
  // Files > Cloudtune > Support. Updated while the app is open, at most every 20 s.
  if (CT_HOST) {
    const diag = () => {
      if (document.hidden) return;
      electron.webFrame.executeJavaScript(`JSON.stringify({
        audio: window.__ctAudio || null, media: window.__ctMediaInfo ? window.__ctMediaInfo() : null,
        transitions: window.__ctVol && window.__ctVol.xfLog ? window.__ctVol.xfLog.slice(-30) : null,
        engine: window.__ctVol ? { diag: window.__ctVol.diag && window.__ctVol.diag(), now: window.__ctVol.now, xfade: window.__ctVol.xfade, fade: window.__ctVol.fade, mix: window.__ctVol.mix, xfStatus: window.__ctVol.xfStatus, eq: window.__ctVol.eq } : null,
        page: location.protocol === "ctoffline:" ? "offline library" : location.pathname, engine_installed: !!window.__ctVol, contexts: window.__ctAudioContexts || 0,
        viewport: innerWidth + "x" + innerHeight, ua: navigator.userAgent
      })`).then(info => ipcRenderer.send("ct:diag", info)).catch(() => {});
    };
    setTimeout(diag, 8e3);
    setInterval(diag, 20e3);
    // Also a few seconds after a song starts, so the file shows what happens with it.
    document.addEventListener("playing", () => setTimeout(diag, 6e3), true);
  }
  if (CT_HOST) {
    try {
      /*__CT_MOBILE__*/
    } catch (e) {
      console.error("Cloudtune mobile layout failed", e);
    }
    try {
      /*__CT_APP__*/
    } catch (e) {
      console.error("Cloudtune phone interface failed", e);
    }
  }
})();
