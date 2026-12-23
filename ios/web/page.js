// Cloudtune for iOS: runs in the page's own world at document start (main frame only).
(() => {
  if (window.__ctPage) return;
  window.__ctPage = true;
  const H = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ctPage;
  const post = m => H ? H.postMessage(m) : Promise.reject(new Error("no bridge"));
  const ours = location.hostname === "soundcloud.com" || location.protocol === "ctoffline:";

  // Laid out at the device's real width: phones get Cloudtune's phone layout (web/mobile.css),
  // iPads the desktop one. No pinch zoom, and no zooming in when a text field is focused.
  if (ours && !window.opener) {
    const content = () => "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover";
    const apply = () => {
      const head = document.head;
      if (!head) return false;
      let m = document.querySelector('meta[name="viewport"]');
      if (!m) {
        m = document.createElement("meta");
        m.name = "viewport";
        head.prepend(m);
      }
      const c = content();
      if (m.content !== c) m.content = c;
      return true;
    };
    if (!apply()) {
      const mo = new MutationObserver(() => apply() && mo.disconnect());
      mo.observe(document, { childList: true, subtree: true });
    }
    document.addEventListener("DOMContentLoaded", apply);
    addEventListener("orientationchange", () => setTimeout(apply, 50));
    addEventListener("resize", apply);
  }

  // ---- Audio ----
  // Cloudtune's equalizer, Dynamic volume, crossfade and Automix process SoundCloud's audio with
  // Web Audio. WebKit can only do that for a same-origin stream (MediaSource, a blob: URL) or a plain
  // file with CORS; Apple's native HLS streaming can't be processed at all. SoundCloud's player uses
  // native HLS on Apple devices only when the browser says it can play it, otherwise hls.js on
  // MediaSource / ManagedMediaSource, otherwise the progressive MP3. So the app tries, in order:
  //   "mse"         native HLS hidden: hls.js on (Managed)MediaSource, exactly like desktop
  //   "progressive" MediaSource hidden too: the MP3 file, fetched with CORS
  //   "native"      nothing changed (music only, no effects)
  // A mode only fails on real breakage (a media error, no audio data at all, or Web Audio getting
  // pure silence while the song plays); then the next one is used. Failures are remembered per app
  // build, so an update always retries the best mode, and Settings > Playback can retry too.
  // MediaSource reaches Web Audio as silence on iPhone (seen on a real device), so the MP3 file is
  // the default. Since late 2026 most songs have no MP3 file any more (only HLS): with MediaSource
  // hidden SoundCloud couldn't play them and skipped through the queue. So MediaSource stays
  // available, and SoundCloud's track data is changed so every song still plays as a plain file:
  //   - a song with an MP3 file: its HLS versions are removed, so SoundCloud plays the MP3;
  //   - an HLS-only song (AAC): it's listed as a file whose link the app answers itself, with the
  //     HLS segments downloaded and joined into one ordinary MP4 file (a blob: URL; see "HLS songs
  //     as files" below), which WebKit plays like any file, so it reaches Web Audio (effects).
  // Anything else (protected streams) plays on hls.js without effects (the engine leaves MediaSource
  // audio alone).
  const MODES = [ "progressive", "native" ];
  const STATE_KEY = "ct:ios-audio";
  const BUILD = __CT_BUILD__;
  let audio = { build: BUILD, failed: {}, why: "" };
  try {
    localStorage.removeItem("ct:ios-native-hls"); // older builds stuck here for good
    localStorage.removeItem("ct:ios-native-hls:why");
    const saved = JSON.parse(localStorage.getItem(STATE_KEY) || "null");
    if (saved && saved.build === BUILD) audio = saved;
    else if (saved && saved.ok) audio.ok = saved.ok;
  } catch {}
  const msAvailable = !!(window.MediaSource || window.ManagedMediaSource);
  const mode = MODES.find(m => !audio.failed[m] && (m !== "mse" || msAvailable)) || "native";
  window.__ctAudio = { mode, failed: audio.failed, why: audio.why, msAvailable, mediaSource: !!window.MediaSource, managed: !!window.ManagedMediaSource };
  window.__ctAudioMode = mode;
  window.__ctAudioReset = () => {
    try {
      localStorage.removeItem(STATE_KEY);
    } catch {}
    location.reload();
  };
  const isSc = location.hostname === "soundcloud.com";
  let failing = false;
  // Pure silence counts even on a device where the mode worked before (nothing else would fix it),
  // but never once sound has flowed in this session.
  const fail = (why, silent) => {
    if (failing || mode === "native" || !isSc || !silent && audio.ok === mode || window.__ctAudio.flowing) return;
    failing = true;
    audio.failed[mode] = true;
    audio.why = `${mode}: ${why}`;
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(audio));
    } catch {}
    location.reload();
  };
  const scMedia = url => /^https:\/\/[^/]*(sndcdn\.com|soundcloud\.cloud)\//.test(String(url || ""));
  if (isSc && mode !== "native") {
    const canPlay = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (type) {
      return /mpegurl/i.test(String(type)) ? "" : canPlay.call(this, type);
    };
  }
  // (Older builds hid MediaSource and lent it back per song; MediaSource now always stays available.)
  window.__ctAllowMse = () => false;
  // A song with a full-length MP3 file: drop its HLS versions so SoundCloud plays the MP3. An
  // HLS-only song: its plain AAC stream (best quality first) is listed as the only, progressive
  // "file"; its link is answered with the joined file (fileStreams, below). ct_hls keeps the real format.
  const hasMp3 = ts => ts.some(t => t && t.format && t.format.protocol === "progressive" && !t.snipped);
  const fileStreams = new Set;
  const aacHls = ts => {
    const ok = ts.filter(t => t && t.format && t.format.protocol === "hls" && /mp4/.test(t.format.mime_type || "") && !t.snipped && typeof t.url === "string");
    return ok.find(t => /160/.test(t.preset || "")) || ok[0] || null;
  };
  const preferMp3 = (o, depth = 0) => {
    if (!o || typeof o !== "object" || depth > 12) return;
    if (Array.isArray(o)) {
      for (const v of o) preferMp3(v, depth + 1);
      return;
    }
    const ts = o.media && o.media.transcodings;
    if (Array.isArray(ts)) {
      if (hasMp3(ts)) o.media.transcodings = ts.filter(t => !(t && t.format && t.format.protocol === "hls"));
      else if (ts.some(t => t && t.ct_hls)) fileStreams.add(ts.find(t => t.ct_hls).url.split("?")[0]);
      else {
        const tc = aacHls(ts);
        if (tc) {
          fileStreams.add(tc.url.split("?")[0]);
          o.media.transcodings = [ { ...tc, format: { protocol: "progressive", mime_type: "audio/mpeg" }, ct_hls: tc.format } ];
        }
      }
    }
    for (const k in o) if (k !== "media" && o[k] && typeof o[k] === "object") preferMp3(o[k], depth + 1);
  };
  window.__ctPreferMp3 = preferMp3;
  const preferMp3Text = text => {
    if (typeof text !== "string" || text.indexOf('"transcodings"') < 0) return text;
    try {
      const j = JSON.parse(text);
      preferMp3(j);
      return JSON.stringify(j);
    } catch {
      return text;
    }
  };
  const scApi = u => /^https:\/\/api-v2\.soundcloud\.com\//.test(u) && !/\/media\/soundcloud:tracks:/.test(u);
  if (isSc && mode === "progressive") {
    // Track data in the page itself (the first page's songs).
    let hydration;
    try {
      Object.defineProperty(window, "__sc_hydration", {
        configurable: true,
        get: () => hydration,
        set(v) {
          try {
            preferMp3(v);
          } catch {}
          hydration = v;
        }
      });
    } catch {}
    // Track data from SoundCloud's API (XMLHttpRequest; fetch is wrapped further down).
    const xhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        this.__ctMp3 = scApi(new URL(url, location.href).href);
        this.__ctMp3Text = undefined;
      } catch {}
      return xhrOpen.apply(this, arguments);
    };
    for (const k of [ "responseText", "response" ]) {
      const d = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, k);
      if (d && d.get) Object.defineProperty(XMLHttpRequest.prototype, k, {
        ...d,
        get() {
          const v = d.get.call(this);
          if (!this.__ctMp3 || this.readyState !== 4) return v;
          if (typeof v === "string") {
            if (this.__ctMp3Text === undefined) this.__ctMp3Text = preferMp3Text(v);
            return this.__ctMp3Text;
          }
          if (v && typeof v === "object" && !(v instanceof ArrayBuffer) && !(v instanceof Blob) && !(v instanceof Node) && !v.__ctMp3) {
            try {
              preferMp3(v);
              Object.defineProperty(v, "__ctMp3", { value: true });
            } catch {}
          }
          return v;
        }
      });
    }
    // SoundCloud's CDN allows CORS, so the file can go through Web Audio once fetched as CORS.
    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
    if (desc && desc.set) Object.defineProperty(HTMLMediaElement.prototype, "src", {
      ...desc,
      set(v) {
        if ((scMedia(v) && !/\.m3u8/.test(String(v)) || /^ctoffline:/.test(String(v || ""))) && !this.crossOrigin) this.crossOrigin = "anonymous";
        desc.set.call(this, v);
      }
    });
    const setAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if (this instanceof HTMLMediaElement && String(name).toLowerCase() === "src" && (scMedia(value) && !/\.m3u8/.test(String(value)) || /^ctoffline:/.test(String(value || ""))) && !this.crossOrigin) this.crossOrigin = "anonymous";
      return setAttr.call(this, name, value);
    };
  }

  // Watch every played element: errors, no data, and (through a tap on any Web Audio source made
  // for it) whether Web Audio actually receives sound.
  const taps = new WeakMap;
  let lastMedia = null;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const el = this;
    lastMedia = el;
    if (isSc && !el.__ctWatched) {
      el.__ctWatched = true;
      el.addEventListener("error", () => {
        const e = el.error, src = el.currentSrc || el.src || "";
        // 1 = aborted by the player itself (skipping songs), not a failure.
        if (e && e.code !== 1 && (scMedia(src) || /^blob:/.test(src) && mode !== "progressive") && navigator.onLine) fail("media error " + e.code + (e.message ? " " + e.message : ""));
      });
    }
    clearTimeout(el.__ctStall);
    el.__ctStall = setTimeout(() => {
      if (!el.paused && el.readyState === 0 && !el.buffered.length && navigator.onLine && !document.hidden && !(mode === "progressive" && /^blob:/.test(el.currentSrc || el.src || "")) && !/^ctoffline:/.test(el.currentSrc || el.src || "")) fail("no audio data after 20s");
    }, 2e4);
    return play.apply(this, arguments);
  };
  let silentFor = 0;
  setInterval(() => {
    const el = lastMedia, tap = el && taps.get(el);
    // Only a running context counts: a suspended one is silent whatever the stream is.
    if (!tap || tap.ctx.state !== "running" || el.paused || el.muted || !el.volume || el.readyState < 3 || el.currentTime < 3 || document.hidden || /^blob:/.test(el.currentSrc || "") && !(window.__ctFileBlobs && window.__ctFileBlobs.has(el.currentSrc))) {
      silentFor = 0;
      return;
    }
    if (!tap.buf) tap.buf = new Float32Array(tap.node.fftSize);
    tap.node.getFloatTimeDomainData(tap.buf);
    let peak = 0;
    for (const v of tap.buf) peak = Math.max(peak, Math.abs(v));
    if (peak > 0) {
      silentFor = 0;
      window.__ctAudio.flowing = true;
      if (audio.ok !== mode) {
        audio.ok = mode;
        try {
          localStorage.setItem(STATE_KEY, JSON.stringify(audio));
        } catch {}
      }
      return;
    }
    if (++silentFor >= 10) fail("Web Audio received silence while the song played", true);
  }, 1e3);

  // AudioContexts: tapped as above, and resumed after iOS suspends them (calls, Siri, background).
  if (window.AudioContext) {
    const contexts = new Set;
    const Base = window.AudioContext;
    window.AudioContext = class extends Base {
      constructor(...args) {
        super(...args);
        contexts.add(this);
        window.__ctAudioContexts = contexts.size;
      }
      createMediaElementSource(el) {
        const node = super.createMediaElementSource(el);
        try {
          const an = this.createAnalyser();
          an.fftSize = 2048;
          node.connect(an);
          taps.set(el, { node: an, ctx: this });
        } catch {}
        return node;
      }
    };
    if (window.webkitAudioContext) window.webkitAudioContext = window.AudioContext;
    const wake = () => {
      for (const c of contexts) if (c.state !== "running" && c.state !== "closed") c.resume().catch(() => {});
    };
    addEventListener("touchend", wake, { capture: true, passive: true });
    addEventListener("pageshow", wake);
    document.addEventListener("visibilitychange", () => document.hidden || wake());
    // After an interruption (a call, another app) the app asks for the sound back: iOS leaves every
    // audio context suspended, and a song playing into a suspended context is silent.
    window.__ctWake = wake;
    // Carrying on after an interruption: wakes the audio, and if SoundCloud's player still thinks the
    // song is playing while iOS stopped its audio, starts the audio itself. Says whether sound flows.
    window.__ctResume = () => {
      wake();
      const el = lastMedia;
      if (el && el.paused && !el.ended && document.querySelector(".playControls__play.playing")) el.play().catch(() => {});
      return { playing: !!el && !el.paused && !el.ended && [ ...contexts ].every(c => c.state === "running" || c.state === "closed") };
    };
  }

  // Dynamic Island, Lock Screen and headphones: SoundCloud also registers "seek forward/back", and
  // iOS then shows ±10 s buttons instead of next/previous track. Cloudtune keeps the track buttons
  // and sends them through the app (so they also work when playing on another device).
  if (isSc && !window.opener) post({ t: "media-info", has: !!(window.MediaSession && navigator.mediaSession) }).catch(() => {});
  if (isSc && !window.opener && window.MediaSession && navigator.mediaSession) {
    const setHandler = MediaSession.prototype.setActionHandler;
    const cmd = c => () => void post({ t: "media-cmd", c }).catch(() => {});
    const mine = { nexttrack: cmd("next"), previoustrack: cmd("prev") };
    MediaSession.prototype.setActionHandler = function (action, handler) {
      if (action === "seekforward" || action === "seekbackward") handler = null;
      else if (mine[action]) handler = mine[action];
      return setHandler.call(this, action, handler);
    };
    const wire = () => {
      for (const a in mine) try {
        // Cleared first, so iOS hears about the buttons again.
        setHandler.call(navigator.mediaSession, a, null);
        setHandler.call(navigator.mediaSession, a, mine[a]);
      } catch {}
      for (const a of [ "seekforward", "seekbackward" ]) try {
        setHandler.call(navigator.mediaSession, a, null);
      } catch {}
    };
    wire();
    // iOS only takes the buttons from a page whose song is already playing (handlers set before that
    // stay greyed out), so they're set again every time a song starts.
    // Players keep their audio element out of the page, where its events never reach the document:
    // each element is watched as it's told to play. The app also asks again whenever a song starts or
    // changes (window.__ctWireSkip, from CTWebController).
    let reported = false;
    const onPlaying = () => {
      wire();
      if (!reported) {
        reported = true;
        post({ t: "media-info", has: true, playing: true }).catch(() => {});
      }
    };
    document.addEventListener("playing", e => e.target instanceof HTMLMediaElement && onPlaying(), true);
    const playFn = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (!this.__ctSkipWired) {
        this.__ctSkipWired = true;
        if (!this.isConnected) this.addEventListener("playing", onPlaying);
      }
      return playFn.apply(this, arguments);
    };
    window.__ctWireSkip = () => wire();
    // A new song's details (title, artwork) can reset what iOS shows: the buttons follow them.
    const md = Object.getOwnPropertyDescriptor(MediaSession.prototype, "metadata");
    if (md && md.set) Object.defineProperty(MediaSession.prototype, "metadata", {
      ...md,
      set(v) {
        md.set.call(this, v);
        setTimeout(wire, 0);
      }
    });
  }

  // Seeking (Now Playing's slider): straight on the song's audio, once. SoundCloud's player follows the
  // audio's position. (Clicking SoundCloud's timeline seeked twice, re-buffering each time.)
  window.__ctSeek = secs => {
    const el = lastMedia;
    if (!el || !isFinite(el.duration) || el.duration <= 0 || !(secs >= 0) || el.readyState < 1) return false;
    el.currentTime = Math.min(secs, Math.max(0, el.duration - .5));
    return true;
  };

  // The downloaded song playing right now and where (the offline library hands it to SoundCloud's page
  // when going back online, so the song carries on).
  window.__ctNowLocal = () => {
    const el = lastMedia, m = el && /^ctoffline:\/\/(?:app\/)?audio\/([^/?#]+)/.exec(el.currentSrc || el.src || "");
    return m && !el.paused ? { id: decodeURIComponent(m[1]), t: Math.floor(el.currentTime) } : null;
  };

  // For the Audio engine card in Settings > Playback.
  window.__ctMediaInfo = () => {
    const el = lastMedia;
    if (!el) return null;
    const src = String(el.currentSrc || el.src || "");
    return { stream: /^blob:/.test(src) ? "MediaSource (blob)" : /\.m3u8|mpegurl/i.test(src) ? "native HLS" : scMedia(src) ? "MP3 file" + (el.crossOrigin ? " (CORS)" : "") : src ? src.split("/")[2] || src.slice(0, 20) : "none", webAudio: taps.has(el), joined: !!el.__ctCtx, crossOrigin: el.crossOrigin || null, flowing: !!window.__ctAudio.flowing, paused: el.paused, readyState: el.readyState };
  };
  // Tell WebKit this page plays music (keeps going with the screen locked, ignores the silent switch).
  try {
    if (navigator.audioSession) navigator.audioSession.type = "playback";
  } catch {}

  // Present as Safari on a Mac (matching the user agent) so SoundCloud serves its desktop site.
  try {
    Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel", configurable: true });
  } catch {}

  if (location.hostname === "soundcloud.com") {
    // Downloaded songs play from the iPhone: SoundCloud's player asks where a song's audio is (its
    // stream link request); for a downloaded song the answer is the file. Everything else (queue, Now
    // Playing, lock screen, equalizer, mixing) works as for any song. If the file can't play, that song
    // streams again.
    let downloaded = new Map;
    const failedLocal = new Set;
    try {
      for (const [k, v] of JSON.parse(localStorage.getItem("ct:dl-ids") || "[]")) downloaded.set(String(k), !!v);
    } catch {}
    window.__ctSetDownloaded = list => {
      downloaded = new Map(list.map(([k, v]) => [ String(k), !!v ]));
      try {
        localStorage.setItem("ct:dl-ids", JSON.stringify(list));
      } catch {}
      return downloaded.size;
    };
    const LOCAL = /^https:\/\/api-v2\.soundcloud\.com\/media\/soundcloud:tracks:(\d+)\/[^/?#]+\/stream\/progressive/;
    const localFor = u => {
      const m = LOCAL.exec(String(u || ""));
      // (Cloudtune's mixer reads the start of the next song itself, from the network: marked ct_mix.)
      return m && downloaded.has(m[1]) && !failedLocal.has(m[1]) && !/[?&]ct_mix=1/.test(String(u)) ? `ctoffline://audio/${m[1]}${downloaded.get(m[1]) ? "?whole=1" : ""}` : null;
    };
    const localAnswer = url => JSON.stringify({ url });
    window.__ctLocalFor = localFor;
    document.addEventListener("error", e => {
      const el = e.target, m = el instanceof HTMLMediaElement && /^ctoffline:\/\/audio\/(\d+)/.exec(el.currentSrc || el.src || "");
      if (!m) return;
      failedLocal.add(m[1]);
      setTimeout(() => {
        const b = document.querySelector(".playControls__play");
        if (b && !b.classList.contains("playing")) b.click();
      }, 600);
    }, true);

    // The app's main process needs SoundCloud's client id (Electron read it from requests).
    let sent = "";
    const sniff = u => {
      const m = /^https:\/\/api-v2\.soundcloud\.com\/[^#]*[?&]client_id=([^&#]+)/.exec(u);
      if (m && m[1] !== sent && m[1] !== "offline") {
        sent = m[1];
        post({ t: "client-id", id: m[1] }).catch(() => {});
      }
    };
    try {
      new PerformanceObserver(l => l.getEntries().forEach(e => sniff(e.name))).observe({ type: "resource", buffered: true });
    } catch {}

    // Likes, reposts and follows SoundCloud refused (Cloudtune explains them with a toast).
    const ACTION = /\/(track_likes|playlist_likes|system_playlist_likes|likes|reposts|track_reposts|playlist_reposts|followings)\//;
    const watched = (method, url) => /^(PUT|POST|DELETE)$/i.test(method || "") && /^https:\/\/api-v2\.soundcloud\.com\//.test(url) && ACTION.test(url);
    const report = (url, status) => {
      sniff(url);
      if (status >= 400) post({ t: "action-blocked", url, status }).catch(() => {});
    };
    // ---- HLS songs as files ----
    // SoundCloud asks for the link of a song's "file" (an HLS-only song listed as one, see preferMp3):
    // the app downloads its HLS segments (init + AAC fragments), joins them into an ordinary MP4 and
    // answers with that file's blob: URL. The next song in the queue is fetched ahead while one plays.
    // The mixer (ct_mix) gets the first minute as its own small file. If anything fails, SoundCloud
    // gets the real answer (the HLS playlist), which plays without effects.
    // Fragmented MP4 (HLS: init segment + media segments) -> one ordinary MP4 file with a sample
    // table, which WebKit plays as a plain file (so it reaches Web Audio) with exact duration and seeking.
    function remuxFmp4(init, segs) {
      const u8 = b => b instanceof Uint8Array ? b : new Uint8Array(b);
      const dv = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
      const type = (b, o) => String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
      const boxes = (b, start = 0, end = b.length) => {
        const out = [], v = dv(b);
        for (let o = start; o + 8 <= end;) {
          let size = v.getUint32(o), hdr = 8;
          if (size === 1) {
            size = Number(v.getBigUint64(o + 8));
            hdr = 16;
          } else if (size === 0) size = end - o;
          if (size < hdr || o + size > end) break;
          out.push({ type: type(b, o), start: o, end: o + size, body: o + hdr });
          o += size;
        }
        return out;
      };
      const find = (b, parent, path) => {
        let cur = parent;
        for (const t of path) {
          cur = boxes(b, cur ? cur.body : 0, cur ? cur.end : b.length).find(x => x.type === t);
          if (!cur) return null;
        }
        return cur;
      };
      init = u8(init);
      const iv = dv(init);
      const trak = find(init, null, [ "moov", "trak" ]);
      const mdhd = find(init, trak, [ "mdia", "mdhd" ]);
      if (!trak || !mdhd) throw new Error("no track in init segment");
      const timescale = iv.getUint32(mdhd.body + (init[mdhd.body] === 1 ? 20 : 12));
      const trex = find(init, null, [ "moov", "mvex", "trex" ]);
      const dflt = { dur: trex ? iv.getUint32(trex.body + 12) : 0, size: trex ? iv.getUint32(trex.body + 16) : 0 };
      const slice = x => x ? init.subarray(x.start, x.end) : new Uint8Array(0);
      const hdlr = slice(find(init, trak, [ "mdia", "hdlr" ]));
      const smhd = slice(find(init, trak, [ "mdia", "minf", "smhd" ]));
      const dinf = slice(find(init, trak, [ "mdia", "minf", "dinf" ]));
      const stsd = slice(find(init, trak, [ "mdia", "minf", "stbl", "stsd" ]));
      if (!stsd.length) throw new Error("no sample description");
      // Samples and their data, segment by segment (one chunk per run).
      const durs = [], sizes = [], chunks = [];
      for (let s of segs) {
        s = u8(s);
        const sv = dv(s);
        for (const moof of boxes(s).filter(x => x.type === "moof")) {
          for (const traf of boxes(s, moof.body, moof.end).filter(x => x.type === "traf")) {
            const kids = boxes(s, traf.body, traf.end), tfhd = kids.find(x => x.type === "tfhd");
            let base = moof.start, dDur = dflt.dur, dSize = dflt.size;
            if (tfhd) {
              const fl = sv.getUint32(tfhd.body) & 0xffffff;
              let p = tfhd.body + 8;
              if (fl & 1) {
                base = Number(sv.getBigUint64(p));
                p += 8;
              }
              if (fl & 2) p += 4;
              if (fl & 8) {
                dDur = sv.getUint32(p);
                p += 4;
              }
              if (fl & 0x10) dSize = sv.getUint32(p);
            }
            for (const trun of kids.filter(x => x.type === "trun")) {
              const fl = sv.getUint32(trun.body) & 0xffffff, n = sv.getUint32(trun.body + 4);
              let p = trun.body + 8, off = 0;
              if (fl & 1) {
                off = sv.getInt32(p);
                p += 4;
              }
              if (fl & 4) p += 4;
              let total = 0;
              for (let i = 0; i < n; i++) {
                let d = dDur, z = dSize;
                if (fl & 0x100) {
                  d = sv.getUint32(p);
                  p += 4;
                }
                if (fl & 0x200) {
                  z = sv.getUint32(p);
                  p += 4;
                }
                if (fl & 0x400) p += 4;
                if (fl & 0x800) p += 4;
                durs.push(d);
                sizes.push(z);
                total += z;
              }
              const at = base + off;
              if (at < 0 || at + total > s.length) throw new Error("sample data outside segment");
              chunks.push({ data: s.subarray(at, at + total), n });
            }
          }
        }
      }
      if (!sizes.length) throw new Error("no samples");
      // Boxes.
      const box = (t, ...parts) => {
        const len = 8 + parts.reduce((n, x) => n + x.length, 0), b = new Uint8Array(len), v = dv(b);
        v.setUint32(0, len);
        for (let i = 0; i < 4; i++) b[4 + i] = t.charCodeAt(i);
        let o = 8;
        for (const x of parts) {
          b.set(x, o);
          o += x.length;
        }
        return b;
      };
      const u32s = arr => {
        const b = new Uint8Array(arr.length * 4), v = dv(b);
        arr.forEach((x, i) => v.setUint32(i * 4, x >>> 0));
        return b;
      };
      const total = durs.reduce((a, b) => a + b, 0);
      const matrix = [ 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000 ];
      const mvhd = box("mvhd", u32s([ 0, 0, 0, timescale, total, 0x10000 ]), new Uint8Array([ 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ]), u32s([ ...matrix, 0, 0, 0, 0, 0, 0, 2 ]));
      const tkhd = box("tkhd", u32s([ 3, 0, 0, 1, 0, total, 0, 0, 0 ]), new Uint8Array([ 1, 0, 0, 0 ]), u32s([ ...matrix, 0, 0 ]));
      const mdhd2 = box("mdhd", u32s([ 0, 0, 0, timescale, total ]), new Uint8Array([ 0x55, 0xc4, 0, 0 ]));
      const stts = [];
      for (const d of durs) {
        const last = stts[stts.length - 1];
        if (last && last[1] === d) last[0]++; else stts.push([ 1, d ]);
      }
      const stsc = [];
      chunks.forEach((c, i) => {
        const last = stsc[stsc.length - 1];
        if (!last || last[1] !== c.n) stsc.push([ i + 1, c.n, 1 ]);
      });
      const build = mdatAt => {
        let o = mdatAt + 8;
        const offs = chunks.map(c => (o += c.data.length) - c.data.length);
        const stbl = box("stbl", stsd, box("stts", u32s([ 0, stts.length, ...stts.flat() ])), box("stsc", u32s([ 0, stsc.length, ...stsc.flat() ])), box("stsz", u32s([ 0, 0, sizes.length, ...sizes ])), box("stco", u32s([ 0, offs.length, ...offs ])));
        return box("moov", mvhd, box("trak", tkhd, box("mdia", mdhd2, hdlr, box("minf", smhd, dinf, stbl))));
      };
      const ftyp = box("ftyp", new Uint8Array([ 0x4d, 0x34, 0x41, 0x20, 0, 0, 2, 0, 0x4d, 0x34, 0x41, 0x20, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32 ]));
      const moovLen = build(0).length, moov = build(ftyp.length + moovLen);
      const dataLen = chunks.reduce((n, c) => n + c.data.length, 0), mdatHead = new Uint8Array(8);
      dv(mdatHead).setUint32(0, 8 + dataLen);
      mdatHead.set([ 0x6d, 0x64, 0x61, 0x74 ], 4);
      return { parts: [ ftyp, moov, mdatHead, ...chunks.map(c => c.data) ], seconds: total / timescale };
    }
    const fileBlobs = window.__ctFileBlobs = new Set;
    const files = new Map, heads = new Map;
    const trackOf = u => (/\/media\/soundcloud:tracks:(\d+)\//.exec(u) || [])[1] || "";
    const isFileStream = u => mode === "progressive" && fileStreams.has(String(u).split("?")[0]);
    const getAll = async urls => {
      const out = new Array(urls.length);
      let next = 0;
      const worker = async () => {
        while (next < urls.length) {
          const i = next++;
          for (let tries = 0; ; tries++) try {
            const r = await fetch0(urls[i]);
            if (!r.ok) throw new Error("segment " + r.status);
            out[i] = await r.arrayBuffer();
            break;
          } catch (e) {
            if (tries >= 1) throw e;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, urls.length) }, worker));
      return out;
    };
    const blobUrl = parts => {
      const u = URL.createObjectURL(new Blob(parts, { type: "audio/mp4" }));
      fileBlobs.add(u);
      return u;
    };
    // Keeps the last few songs' files (the one playing is never dropped).
    const evict = () => {
      while (files.size > 4) {
        const [ id, p ] = files.entries().next().value;
        files.delete(id);
        p.then(f => {
          if (!f || lastMedia && (lastMedia.currentSrc || lastMedia.src) === f.url) return;
          for (const u of [ f.url, f.head ]) {
            fileBlobs.delete(u);
            URL.revokeObjectURL(u);
          }
        }, () => {});
        heads.delete(id);
      }
    };
    function makeFile(id, link, headers) {
      if (files.has(id)) return files.get(id);
      const p = (async () => {
        const r = await fetch0(link, { headers });
        if (!r.ok) throw new Error("stream link " + r.status);
        const m3u = (await r.json()).url;
        const text = await (await fetch0(m3u)).text();
        const map = /#EXT-X-MAP:URI="([^"]+)"/.exec(text);
        if (!map || /#EXT-X-KEY:METHOD=(?!NONE)/.test(text)) throw new Error("not a plain AAC stream");
        const segs = text.split("\n").map(l => l.trim()).filter(l => l && l[0] !== "#").map(l => new URL(l, m3u).href);
        const [ init, ...data ] = await getAll([ new URL(map[1], m3u).href, ...segs ]);
        const whole = remuxFmp4(init, data), head = remuxFmp4(init, data.slice(0, 6));
        return { url: blobUrl(whole.parts), head: blobUrl(head.parts), m3u };
      })();
      files.set(id, p);
      p.catch(() => files.delete(id));
      evict();
      return p;
    }
    const json = o => JSON.stringify(o);
    async function fileAnswer(link, headers) {
      const id = trackOf(link), mix = /[?&]ct_mix=1/.test(link);
      if (!mix && id && downloaded.has(id) && !failedLocal.has(id)) return json({ url: `ctoffline://audio/${id}${downloaded.get(id) ? "?whole=1" : ""}` });
      try {
        const f = await Promise.race([ makeFile(id, link.replace(/[?&]ct_mix=1/, ""), headers), new Promise((_, no) => setTimeout(() => no(new Error("too slow")), 2e4)) ]);
        return json({ url: mix ? f.head : f.url });
      } catch {
        const r = await fetch0(link, { headers }).catch(() => null);
        return r ? r.text() : "{}";
      }
    }
    window.__ctFileAnswer = fileAnswer;
    // The next song in the queue, fetched ahead.
    let pq = null, pqTried = 0;
    const playQueue = () => {
      if (pq || Date.now() - pqTried < 3e4) return pq;
      pqTried = Date.now();
      try {
        let req;
        window.webpackJsonp.push([ [ "ctf" + Date.now() ], { ctff: (m, e, r) => { req = r; } }, [ [ "ctff" ] ] ]);
        pq = Object.values(req.c).map(m => m.exports).find(e => e && typeof e.getQueue === "function" && typeof e.getCurrentQueueItem === "function" && typeof e.playNext === "function") || null;
      } catch {}
      return pq;
    };
    const authHeaders = () => {
      const m = document.cookie.match(/(?:^|;\s*)oauth_token=([^;]+)/);
      return m ? { Authorization: "OAuth " + decodeURIComponent(m[1]) } : {};
    };
    function fetchNext() {
      try {
        const q = playQueue(), list = q && q.getQueue(), item = q && q.getCurrentQueueItem();
        const i = list && item ? list.indexOf(item) : -1, nx = i >= 0 ? list[i + 1] : null;
        const a = nx && nx.sound && (nx.sound.attributes || nx.sound);
        const tc = a && a.media && (a.media.transcodings || []).find(t => t && t.ct_hls);
        const id = a && String(a.id);
        if (!tc || !sent || files.has(id) || downloaded.has(id)) return;
        makeFile(id, `${tc.url}${tc.url.includes("?") ? "&" : "?"}client_id=${sent}&track_authorization=${a.track_authorization}`, authHeaders()).catch(() => {});
      } catch {}
    }
    document.addEventListener("playing", e => {
      if (mode === "progressive" && e.target instanceof HTMLMediaElement) setTimeout(fetchNext, 3e3);
    }, true);
    const xSend = XMLHttpRequest.prototype.send, xAbort = XMLHttpRequest.prototype.abort, xHeader = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
      if (this.__ctFile) this.__ctFile.headers[k] = v;
      return xHeader.apply(this, arguments);
    };
    XMLHttpRequest.prototype.abort = function () {
      this.__ctAborted = true;
      return xAbort.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      const f = this.__ctFile;
      if (!f) return xSend.apply(this, arguments);
      this.__ctFile = null;
      this.__ctAborted = false;
      fileAnswer(f.url, f.headers).then(text => {
        if (this.__ctAborted) return;
        open.call(this, "GET", URL.createObjectURL(new Blob([ text ], { type: "application/json" })));
        xSend.call(this);
      });
    };
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__ctFile = null;
      try {
        const u = new URL(url, location.href).href;
        if (isFileStream(u)) this.__ctFile = { url: u, headers: {} };
      } catch {}
      try {
        const local = localFor(new URL(url, location.href).href);
        if (local) arguments[1] = URL.createObjectURL(new Blob([ localAnswer(local) ], { type: "application/json" }));
      } catch {}
      try {
        const u = new URL(url, location.href).href;
        sniff(u);
        if (watched(method, u)) this.addEventListener("loadend", () => report(u, this.status));
      } catch {}
      return open.apply(this, arguments);
    };
    const fetch0 = window.fetch;
    window.fetch = function (input, init) {
      try {
        const local = localFor(new URL(typeof input === "string" ? input : input.url, location.href).href);
        if (local) return Promise.resolve(new Response(localAnswer(local), { status: 200, headers: { "Content-Type": "application/json" } }));
      } catch {}
      try {
        const u = new URL(typeof input === "string" ? input : input.url, location.href).href;
        if (isFileStream(u)) {
          const h = new Headers(init && init.headers || typeof input !== "string" && input.headers || {}), headers = {};
          h.forEach((v, k) => headers[k] = v);
          return fileAnswer(u, headers).then(text => new Response(text, { status: 200, headers: { "Content-Type": "application/json" } }));
        }
      } catch {}
      let p = fetch0.apply(this, arguments);
      try {
        const u = new URL(typeof input === "string" ? input : input.url, location.href).href;
        if (mode === "progressive" && scApi(u)) p = p.then(r => !r.ok || !/json/i.test(r.headers.get("content-type") || "") ? r : r.clone().text().then(t => {
          const fixed = preferMp3Text(t);
          if (fixed === t) return r;
          const out = new Response(fixed, { status: r.status, statusText: r.statusText, headers: r.headers });
          try {
            Object.defineProperty(out, "url", { value: r.url });
          } catch {}
          return out;
        }, () => r));
      } catch {}
      try {
        const u = new URL(typeof input === "string" ? input : input.url, location.href).href;
        const method = init && init.method || typeof input !== "string" && input.method || "GET";
        sniff(u);
        if (watched(method, u)) p.then(r => report(u, r.status), () => {});
      } catch {}
      return p;
    };
  }

  // The offline library page's API (Electron exposed it with contextBridge).
  if (location.protocol === "ctoffline:") {
    const inv = (ch, ...args) => post({ t: "invoke", ch, args });
    window.ctOffline = Object.freeze({
      list: () => inv("ct:dl-list"),
      remove: id => inv("ct:dl-remove", String(id)),
      goOnline: () => inv("ct:open-online")
    });
  }
})();
