const { ipcRenderer, webFrame, webUtils, contextBridge } = require("electron");

// The offline library page (src/offline.html) gets a small, fixed API. Songs are played through
// ctoffline://audio/<id>, which the main process decrypts in memory.
// The offline page (src/offline.html) is a SoundCloud-shaped page with a local player, so the
// whole Cloudtune interface runs on it unchanged. It only needs the list of downloads.
const OFFLINE_PAGE = location.protocol === "file:" && /offline\.html$/.test(location.pathname);

if (OFFLINE_PAGE) {
  contextBridge.exposeInMainWorld("ctOffline", {
    list: () => ipcRenderer.invoke("ct:dl-list"),
    remove: id => ipcRenderer.invoke("ct:dl-remove", String(id)),
    goOnline: () => ipcRenderer.invoke("ct:open-online")
  });
}

const CT_PAGE = (location.hostname === "soundcloud.com" || window.__CT_MOCK__ || OFFLINE_PAGE) && !window.opener;

const THEMES = [ {
  id: "midnight",
  name: "Midnight",
  desc: "Pure black, the classic look",
  sw: [ "#000000", "#121212", "#1ed760", "#b3b3b3" ],
  radius: 8
}, {
  id: "comfy",
  name: "Comfy",
  desc: "Soft slate with blue accents",
  sw: [ "#0d0f15", "#171a23", "#7aa2f7", "#8f97ab" ],
  radius: 14
}, {
  id: "dribbblish",
  name: "Dribbblish",
  desc: "Rounded, playful and pink",
  sw: [ "#151320", "#1e1a2b", "#f28fad", "#a69cc0" ],
  radius: 18
}, {
  id: "catppuccin",
  name: "Catppuccin Mocha",
  desc: "Warm pastel on deep base",
  sw: [ "#11111b", "#1e1e2e", "#cba6f7", "#a6adc8" ],
  radius: 12
}, {
  id: "rosepine",
  name: "Rosé Pine",
  desc: "Muted, cozy, a bit moody",
  sw: [ "#191724", "#1f1d2e", "#ebbcba", "#908caa" ],
  radius: 12
}, {
  id: "nord",
  name: "Nord",
  desc: "Arctic blues, calm contrast",
  sw: [ "#242933", "#2e3440", "#88c0d0", "#9aa5b8" ],
  radius: 10
}, {
  id: "sunset",
  name: "SoundCloud",
  desc: "Black with the orange you know",
  sw: [ "#000000", "#121212", "#ff5500", "#b3b3b3" ],
  radius: 8
} ];

const BACKGROUNDS = [ {
  id: "artwork",
  name: "Artwork",
  desc: "Blurred cover of the current song"
}, {
  id: "aurora",
  name: "Aurora",
  desc: "Slow animated color field"
}, {
  id: "image",
  name: "Your image",
  desc: "Any picture from your PC"
}, {
  id: "glow",
  name: "Top glow",
  desc: "Subtle color at the top of pages"
}, {
  id: "video",
  name: "Video",
  desc: "MP4 file or a YouTube link"
}, {
  id: "solid",
  name: "Solid",
  desc: "Plain theme color"
} ];

// Ready-made top glow palettes (Settings › Background › Top glow).
const GLOW_SETS = [ [ "Sunset", [ "#ff7a45", "#ff3d7f", "#ffc24b" ] ], [ "Ocean", [ "#1fa2ff", "#12d8fa", "#3a47d5" ] ], [ "Neon", [ "#b14dff", "#ff2fd0", "#2de2e6" ] ], [ "Forest", [ "#2ecc71", "#a8e063", "#16a085" ] ], [ "Ember", [ "#ff512f", "#dd2476", "#f09819" ] ] ];

const FONTS = [ {
  id: "figtree",
  name: "Figtree",
  desc: "Friendly, close to Spotify"
}, {
  id: "outfit",
  name: "Outfit",
  desc: "Geometric and modern"
}, {
  id: "grotesk",
  name: "Space Grotesk",
  desc: "Techy, a bit quirky"
}, {
  id: "system",
  name: "Segoe UI",
  desc: "Native Windows look"
} ];

const TEXT_FX = [ {
  id: "none",
  name: "None"
}, {
  id: "fade",
  name: "Fade"
}, {
  id: "rise",
  name: "Rise"
}, {
  id: "blur",
  name: "Focus"
}, {
  id: "wave",
  name: "Wave"
} ];

const DEFAULTS = {
  theme: "midnight",
  accent: "dynamic",
  accentColor: "#1ed760",
  background: "artwork",
  bgBlur: 70,
  bgDim: 45,
  glowMode: "art",
  glowColors: [ "#7b5cff", "#ff4f9a", "#22d3c5" ],
  glass: 45,
  radius: 8,
  font: "figtree",
  textFx: "rise",
  lyrics: true,
  lyricsSize: "l",
  lyricsStyle: "karaoke",
  floatingPlayer: false,
  hideClutter: true,
  simple: true,
  motion: true,
  greeting: true,
  collapsed: false,
  volNorm: false,
  volTarget: 62,
  loudTarget: -14,
  maxBoost: 12,
  pushPeaks: false,
  eq: [ 0, 0, 0, 0, 0 ],
  eqPreset: "flat",
  fade: false,
  fadeSec: 6,
  fadeMode: "fade",
  bgVideo: null,
  discord: true,
  discordPaused: false,
  discordButton: true,
  discordClientId: "",
  customThemes: []
};

// Custom themes store six colors; the in-between shades (hover surface, muted text) are mixed from them.
const THEME_COLORS = [ [ "bg", "Background", "Window, player bar" ], [ "panel", "Panels", "Sidebar and page" ], [ "hi", "Cards & buttons", "Chips, inputs, hovers" ], [ "text", "Text", "Titles and body" ], [ "sub", "Secondary text", "Artists, captions" ], [ "accent", "Accent", "Buttons, highlights" ] ];

const THEME_VARS = [ "--ct-bg", "--ct-panel", "--ct-hi", "--ct-hi2", "--ct-text", "--ct-sub", "--ct-mute", "--ct-theme-accent" ];

const HEX = /^#[0-9a-f]{6}$/i;

const customTheme = (id = settings.theme) => (settings.customThemes || []).find(t => t.id === id) || null;

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [ n >> 16 & 255, n >> 8 & 255, n & 255 ];
}

const rgbToHex = (r, g, b) => "#" + [ r, g, b ].map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");

function hslToHex(h, s, l) {
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
}

function toHex(css) {
  const x = document.createElement("canvas").getContext("2d");
  x.fillStyle = "#000000";
  x.fillStyle = String(css || "").trim() || "#000000";
  const v = x.fillStyle;
  if (HEX.test(v)) return v;
  const m = v.match(/[\d.]+/g) || [ 0, 0, 0 ];
  return rgbToHex(+m[0], +m[1], +m[2]);
}

const luminance = hex => {
  const [r, g, b] = hexToRgb(hex).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
};

const onColor = hex => HEX.test(hex) && luminance(hex) < .4 ? "#ffffff" : "#000000";

function applyTheme(d) {
  const t = customTheme();
  d.dataset.ctTheme = t ? "custom" : settings.theme;
  THEME_VARS.forEach(v => d.style.removeProperty(v));
  if (t) {
    const c = t.c;
    d.style.setProperty("--ct-bg", c.bg);
    d.style.setProperty("--ct-panel", c.panel);
    d.style.setProperty("--ct-hi", c.hi);
    d.style.setProperty("--ct-hi2", `color-mix(in srgb, ${c.hi}, ${c.text} 9%)`);
    d.style.setProperty("--ct-text", c.text);
    d.style.setProperty("--ct-sub", c.sub);
    d.style.setProperty("--ct-mute", `color-mix(in srgb, ${c.sub}, ${c.bg} 35%)`);
    d.style.setProperty("--ct-theme-accent", c.accent);
    // The theme remembers its own corners and font.
    t.radius = settings.radius;
    t.font = settings.font;
  }
  const base = settings.accent === "custom" ? settings.accentColor : t ? t.c.accent : "";
  d.style.setProperty("--ct-on-base", onColor(base));
}

const STORE = "ct:settings:v3";

let settings = {
  ...DEFAULTS
};

try {
  const stored = JSON.parse((OFFLINE_PAGE ? ipcRenderer.sendSync("ct:settings-load") : localStorage.getItem(STORE)) || "{}");
  Object.assign(settings, stored);
  // Older versions stored the target as a 0-100 slider position (-24 to -8 LUFS).
  if (!("loudTarget" in stored) && "volTarget" in stored) settings.loudTarget = Math.round(-24 + stored.volTarget * .16);
} catch {}

let saveTimer;

function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(settings));
    } catch {}
    try {
      ipcRenderer.send("ct:settings-save", JSON.stringify(settings));
    } catch {}
  }, 150);
  applySettings();
}

function applySettings() {
  const d = document.documentElement;
  d.classList.add("cloudtune");
  d.classList.toggle("ct-offline", OFFLINE_PAGE);
  applyTheme(d);
  d.dataset.ctAccent = settings.accent;
  d.dataset.ctBg = settings.background;
  d.dataset.ctFont = settings.font;
  d.dataset.ctTextfx = settings.motion ? settings.textFx : "none";
  d.dataset.ctLyrics = settings.lyricsStyle;
  d.dataset.ctLyricsSize = settings.lyricsSize;
  d.style.setProperty("--ct-glass", (settings.background === "solid" ? 0 : settings.glass / 100).toFixed(2));
  d.style.setProperty("--ct-bg-blur", Math.round(settings.bgBlur * 1.4) + "px");
  d.style.setProperty("--ct-bg-dim", (settings.bgDim / 100).toFixed(2));
  d.style.setProperty("--ct-radius", settings.radius + "px");
  d.style.setProperty("--ct-r-card", Math.round(settings.radius * .8) + "px");
  if (settings.accent === "custom") d.style.setProperty("--ct-custom", settings.accentColor);
  // Top glow: from the artwork (default), the accent, or three colors of your own.
  d.dataset.ctGlow = settings.glowMode;
  const glow = Array.isArray(settings.glowColors) ? settings.glowColors : DEFAULTS.glowColors;
  [ 0, 1, 2 ].forEach(i => settings.glowMode === "custom" && HEX.test(glow[i] || "") ? d.style.setProperty("--ct-glow" + (i + 1), glow[i]) : d.style.removeProperty("--ct-glow" + (i + 1)));
  d.classList.toggle("ct-float", settings.floatingPlayer);
  d.classList.toggle("ct-clean", settings.hideClutter);
  d.classList.toggle("ct-simple", settings.simple);
  d.classList.toggle("ct-still", !settings.motion);
  d.classList.toggle("ct-collapsed", settings.collapsed || narrow());
  syncVolume();
  applyCustomBg();
  if (artShown.p && artShown.key !== artShown.p.art + "|" + artBlurRadius()) applyArt(artShown.p, true);
  clearTimeout(applySettings.t);
  applySettings.t = setTimeout(() => window.dispatchEvent(new Event("resize")), 450);
  syncTitlebar();
  sendFrameVars();
  syncDiscord();
  renderSettings();
}

const FRAME_VARS = [ "--ct-bg", "--ct-panel", "--ct-hi", "--ct-hi2", "--ct-text", "--ct-sub", "--ct-mute", "--ct-accent", "--ct-on-accent", "--ct-radius", "--ct-font", "--ct-ease", "--ct-spring" ];

let frameVarsTimer = 0;

function sendFrameVars() {
  clearTimeout(frameVarsTimer);
  frameVarsTimer = setTimeout(() => {
    const cs = getComputedStyle(document.documentElement);
    const vars = FRAME_VARS.map(v => `${v}:${cs.getPropertyValue(v).trim()};`).join("");
    ipcRenderer.send("ct:frame-vars", {
      vars: vars,
      still: !settings.motion
    });
  }, 120);
}

function syncTitlebar() {
  requestAnimationFrame(() => {
    const cs = getComputedStyle(document.documentElement);
    const np = document.documentElement.classList.contains("ct-np-open");
    const color = np ? "#00000000" : cs.getPropertyValue("--ct-bg").trim() || "#000000";
    const symbol = np ? "#ffffff" : cs.getPropertyValue("--ct-sub").trim() || "#b3b3b3";
    ipcRenderer.send("ct:titlebar", {
      color: color,
      symbol: symbol
    });
  });
}

let discordSent = "", discordStatus = null, presenceSent = {
  key: "",
  start: 0
};

function syncDiscord() {
  const cfg = {
    enabled: !!settings.discord,
    showPaused: !!settings.discordPaused,
    button: !!settings.discordButton,
    clientId: settings.discordClientId || ""
  };
  if (JSON.stringify(cfg) === discordSent) return;
  discordSent = JSON.stringify(cfg);
  presenceSent.key = "";
  ipcRenderer.invoke("ct:discord-config", cfg).then(s => {
    discordStatus = s;
    renderDiscord();
  });
}

// Tells the main process what is playing. Only sent when the song, play state or artwork changes,
// or when the position jumps (a seek), since Discord works out the progress bar from the timestamps.
function syncPresence(p) {
  const dur = toSec(p.duration), pos = p.progress && dur ? p.progress * dur : toSec(p.passed);
  const key = [ p.has, p.title, p.artist, p.bigArt, p.playing, p.liked, p.shuffle, p.repeat ].join("|");
  const start = Date.now() - pos * 1e3;
  if (key === presenceSent.key && (!p.playing || Math.abs(start - presenceSent.start) < 2e3)) return;
  presenceSent = {
    key: key,
    start: start
  };
  ipcRenderer.send("ct:presence", p.has ? {
    title: p.title,
    artist: p.artist,
    titleHref: p.titleHref,
    artistHref: p.artistHref,
    liked: p.liked,
    shuffle: p.shuffle,
    repeat: p.repeat,
    art: p.bigArt,
    playing: p.playing,
    pos: pos,
    dur: dur
  } : null);
}

let customBg = null;

async function loadCustomBg() {
  customBg = await ipcRenderer.invoke("ct:bg-load");
  applyCustomBg();
}

function applyCustomBg() {
  const layer = $("#ct-ambient .ct-custom-img");
  if (layer) layer.style.backgroundImage = customBg ? `url("${customBg}")` : "";
  document.documentElement.classList.toggle("ct-has-custom", !!customBg);
  applyVideoBg();
}

// youtu.be/ID, youtube.com/watch?v=ID, /shorts/ID, /embed/ID, /live/ID or a bare ID, with an optional start time.
function parseYouTube(text) {
  const raw = String(text || "").trim();
  if (/^[\w-]{11}$/.test(raw)) return { id: raw, start: 0 };
  let u;
  try {
    u = new URL(/^https?:/i.test(raw) ? raw : "https://" + raw);
  } catch {
    return null;
  }
  if (!/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(u.hostname)) return null;
  const id = u.hostname.endsWith("youtu.be") ? u.pathname.slice(1, 12) : u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/) || [])[1];
  if (!/^[\w-]{11}$/.test(id || "")) return null;
  const t = u.searchParams.get("t") || u.searchParams.get("start") || "";
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  return { id: id, start: m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0 };
}

const fmtTime = t => {
  t = Math.max(0, Math.round(+t || 0));
  const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

// "1:23", "83", "1:02:03" or "1m23s" -> seconds; "" -> 0; anything else -> null.
function parseTime(text) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return 0;
  if (/^\d+(:\d{1,2}){0,2}$/.test(t)) return t.split(":").reduce((a, v) => a * 60 + +v, 0);
  const m = t.match(/^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/);
  return m && m[0] ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : null;
}

let videoLength = 0;

// The video layer only exists while the Video background is picked, so nothing plays in the background otherwise.
// Only the source (and for YouTube the start point) rebuilds it; speed, zoom and the loop end are applied live.
function applyVideoBg() {
  const host = $("#ct-ambient .ct-video"), v = settings.bgVideo;
  const on = settings.background === "video" && v;
  document.documentElement.classList.toggle("ct-has-video", !!on);
  if (!host) return;
  host.style.setProperty("--ct-vid-zoom", on ? (v.zoom || 100) / 100 : 1);
  const key = on ? JSON.stringify(v.src === "youtube" ? [ v.id, v.start || 0 ] : [ v.v ]) : "";
  if (host.dataset.key !== key) {
    host.dataset.key = key;
    host.innerHTML = "";
    videoLength = 0;
    if (!on) return;
    if (v.src === "youtube" && (OFFLINE_PAGE || !navigator.onLine)) {
      const img = document.createElement("img");
      img.className = "ct-yt-still";
      img.src = `ctmedia://bg/ytthumb?v=${v.id}`;
      img.alt = "";
      host.appendChild(img);
    } else if (v.src === "youtube") {
      const f = document.createElement("iframe");
      // No loop/playlist parameters: those break live streams. The player's message API loops it instead.
      f.src = `https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}${v.start ? "&start=" + v.start : ""}`;
      f.addEventListener("load", () => f.contentWindow && f.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1 }), "*"));
      f.allow = "autoplay; encrypted-media";
      f.referrerPolicy = "strict-origin-when-cross-origin";
      f.tabIndex = -1;
      f.setAttribute("aria-hidden", "true");
      host.appendChild(f);
    } else {
      const el = document.createElement("video");
      Object.assign(el, { muted: true, autoplay: true, playsInline: true, src: `ctmedia://bg/video?v=${v.v}` });
      el.setAttribute("aria-hidden", "true");
      el.addEventListener("error", () => showToast({ icon: "video", title: "Couldn't play that video", sub: "Try an MP4 (H.264) or WebM file. Some phone videos use formats that can't play here." }), { once: true });
      el.addEventListener("loadedmetadata", () => {
        videoLength = el.duration;
        const cfg = settings.bgVideo || {};
        if (cfg.start && cfg.start < el.duration) el.currentTime = cfg.start;
        renderSettings();
      });
      const loopBack = () => {
        const cfg = settings.bgVideo || {};
        el.currentTime = cfg.start && cfg.start < el.duration ? cfg.start : 0;
        el.play().catch(() => {});
      };
      el.addEventListener("timeupdate", () => {
        const end = (settings.bgVideo || {}).end;
        if (end && el.currentTime >= end) loopBack();
      });
      el.addEventListener("ended", loopBack);
      host.appendChild(el);
    }
  }
  const el = on && host.querySelector("video");
  if (el && el.readyState && (v.start && el.currentTime < v.start - .5 || v.end && el.currentTime >= v.end)) el.currentTime = v.start || 0;
  if (on) setVideoRate(v.rate || 1);
}

function ytCommand(func, args = []) {
  const f = $("#ct-ambient .ct-video iframe");
  if (f && f.contentWindow) f.contentWindow.postMessage(JSON.stringify({ event: "command", func: func, args: args }), "*");
}

function setVideoRate(rate) {
  const el = $("#ct-ambient .ct-video video");
  if (el) el.playbackRate = rate;
  else ytCommand("setPlaybackRate", [ rate ]);
}

// Messages from the YouTube background player: loop the chosen part, keep the speed,
// and explain when a video can't be embedded.
window.addEventListener("message", e => {
  if (!/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
  const f = $("#ct-ambient .ct-video iframe");
  if (!f || e.source !== f.contentWindow) return;
  let m;
  try {
    m = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
  } catch {
    return;
  }
  const v = settings.bgVideo || {}, restart = () => {
    ytCommand("seekTo", [ v.start || 0, true ]);
    ytCommand("playVideo");
  };
  if (m.event === "onReady" || m.event === "initialDelivery") setVideoRate(v.rate || 1);
  if ((m.event === "infoDelivery" || m.event === "initialDelivery") && m.info) {
    if (m.info.duration && m.info.duration !== videoLength) {
      videoLength = m.info.duration;
      renderSettings();
    }
    if (v.end && m.info.currentTime >= v.end) restart();
  }
  if (m.event === "onStateChange" && m.info === 0) restart();
  else if (m.event === "onError" && !f.dataset.warned) {
    f.dataset.warned = "1";
    showToast({
      icon: "youtube",
      title: m.info === 101 || m.info === 150 || m.info === 153 ? "This video can't play outside YouTube" : "YouTube couldn't play this video",
      sub: m.info === 101 || m.info === 150 || m.info === 153 ? "Its owner turned off embedding. Try another video, like a music visualizer or nature footage." : "Check the link, or try a different video.",
      ms: 8e3
    });
  }
});

document.addEventListener("visibilitychange", () => {
  const el = $("#ct-ambient .ct-video video");
  if (el) document.hidden ? el.pause() : el.play().catch(() => {});
});

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const img = new Image;
    img.onload = () => {
      const max = 2560, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", .9));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

const curPath = () => window.__mockPath || location.pathname;

const $ = (s, r = document) => r.querySelector(s);

const $$ = (s, r = document) => [ ...r.querySelectorAll(s) ];

const svg = (name, cls = "") => `<svg class="ct-svg ${cls}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">${I[name] || ""}</svg>`;

const esc = s => String(s).replace(/[&<>"']/g, c => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
}[c]));

const typing = () => {
  const a = document.activeElement;
  return a && (a.isContentEditable || /^(input|textarea|select)$/i.test(a.tagName));
};

const I = {
 "home": "<path d=\"M219.31,108.68l-80-80a16,16,0,0,0-22.62,0l-80,80A15.87,15.87,0,0,0,32,120v96a8,8,0,0,0,8,8h64a8,8,0,0,0,8-8V160h32v56a8,8,0,0,0,8,8h64a8,8,0,0,0,8-8V120A15.87,15.87,0,0,0,219.31,108.68ZM208,208H160V152a8,8,0,0,0-8-8H104a8,8,0,0,0-8,8v56H48V120l80-80,80,80Z\"/>",
 "homeFill": "<path d=\"M224,120v96a8,8,0,0,1-8,8H160a8,8,0,0,1-8-8V164a4,4,0,0,0-4-4H108a4,4,0,0,0-4,4v52a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V120a16,16,0,0,1,4.69-11.31l80-80a16,16,0,0,1,22.62,0l80,80A16,16,0,0,1,224,120Z\"/>",
 "devices": "<path d=\"M224,72H208V64a24,24,0,0,0-24-24H40A24,24,0,0,0,16,64v96a24,24,0,0,0,24,24H152v8a24,24,0,0,0,24,24h48a24,24,0,0,0,24-24V96A24,24,0,0,0,224,72ZM40,168a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H184a8,8,0,0,1,8,8v8H176a24,24,0,0,0-24,24v72Zm192,24a8,8,0,0,1-8,8H176a8,8,0,0,1-8-8V96a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8Zm-96,16a8,8,0,0,1-8,8H88a8,8,0,0,1,0-16h40A8,8,0,0,1,136,208Zm80-96a8,8,0,0,1-8,8H192a8,8,0,0,1,0-16h16A8,8,0,0,1,216,112Z\"/>",
 "desktop": "<path d=\"M208,40H48A24,24,0,0,0,24,64V176a24,24,0,0,0,24,24h72v16H96a8,8,0,0,0,0,16h64a8,8,0,0,0,0-16H136V200h72a24,24,0,0,0,24-24V64A24,24,0,0,0,208,40Zm8,136a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H208a8,8,0,0,1,8,8Z\"/>",
 "phone": "<path d=\"M176,16H80A24,24,0,0,0,56,40V216a24,24,0,0,0,24,24h96a24,24,0,0,0,24-24V40A24,24,0,0,0,176,16Zm8,200a8,8,0,0,1-8,8H80a8,8,0,0,1-8-8V40a8,8,0,0,1,8-8h96a8,8,0,0,1,8,8ZM108,48h40a8,8,0,0,1,0,16H108a8,8,0,0,1,0-16Z\"/>",
 "search": "<path d=\"M229.66,218.34l-50.07-50.06a88.11,88.11,0,1,0-11.31,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z\"/>",
 "searchFill": "<path d=\"M232.49,215.51,185,168a92.12,92.12,0,1,0-17,17l47.53,47.54a12,12,0,0,0,17-17ZM44,112a68,68,0,1,1,68,68A68.07,68.07,0,0,1,44,112Z\"/>",
 "feed": "<path d=\"M215.79,118.17a8,8,0,0,0-5-5.66L153.18,90.9l14.66-73.33a8,8,0,0,0-13.69-7l-112,120a8,8,0,0,0,3,13l57.63,21.61L88.16,238.43a8,8,0,0,0,13.69,7l112-120A8,8,0,0,0,215.79,118.17ZM109.37,214l10.47-52.38a8,8,0,0,0-5-9.06L62,132.71l84.62-90.66L136.16,94.43a8,8,0,0,0,5,9.06l52.8,19.8Z\"/>",
 "feedFill": "<path d=\"M213.85,125.46l-112,120a8,8,0,0,1-13.69-7l14.66-73.33L45.19,143.49a8,8,0,0,1-3-13l112-120a8,8,0,0,1,13.69,7L153.18,90.9l57.63,21.61a8,8,0,0,1,3,12.95Z\"/>",
 "library": "<path d=\"M231.65,194.55,198.46,36.75a16,16,0,0,0-19-12.39L132.65,34.42a16.08,16.08,0,0,0-12.3,19l33.19,157.8A16,16,0,0,0,169.16,224a16.25,16.25,0,0,0,3.38-.36l46.81-10.06A16.09,16.09,0,0,0,231.65,194.55ZM136,50.15c0-.06,0-.09,0-.09l46.8-10,3.33,15.87L139.33,66Zm6.62,31.47,46.82-10.05,3.34,15.9L146,97.53Zm6.64,31.57,46.82-10.06,13.3,63.24-46.82,10.06ZM216,197.94l-46.8,10-3.33-15.87L212.67,182,216,197.85C216,197.91,216,197.94,216,197.94ZM104,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V48A16,16,0,0,0,104,32ZM56,48h48V64H56Zm0,32h48v96H56Zm48,128H56V192h48v16Z\"/>",
 "libraryFill": "<path d=\"M231.65,194.55,198.46,36.75a16,16,0,0,0-19-12.39L132.65,34.42a16.08,16.08,0,0,0-12.3,19l33.19,157.8A16,16,0,0,0,169.16,224a16.25,16.25,0,0,0,3.38-.36l46.81-10.06A16.09,16.09,0,0,0,231.65,194.55ZM136,50.15c0-.06,0-.09,0-.09l46.8-10,3.33,15.87L139.33,66Zm10,47.38-3.35-15.9,46.82-10.06,3.34,15.9Zm70,100.41-46.8,10-3.33-15.87L212.67,182,216,197.85C216,197.91,216,197.94,216,197.94ZM104,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V48A16,16,0,0,0,104,32ZM56,48h48V64H56Zm48,160H56V192h48v16Z\"/>",
 "heart": "<path d=\"M178,40c-20.65,0-38.73,8.88-50,23.89C116.73,48.88,98.65,40,78,40a62.07,62.07,0,0,0-62,62c0,70,103.79,126.66,108.21,129a8,8,0,0,0,7.58,0C136.21,228.66,240,172,240,102A62.07,62.07,0,0,0,178,40ZM128,214.8C109.74,204.16,32,155.69,32,102A46.06,46.06,0,0,1,78,56c19.45,0,35.78,10.36,42.6,27a8,8,0,0,0,14.8,0c6.82-16.67,23.15-27,42.6-27a46.06,46.06,0,0,1,46,46C224,155.61,146.24,204.15,128,214.8Z\"/>",
 "heartFill": "<path d=\"M240,102c0,70-103.79,126.66-108.21,129a8,8,0,0,1-7.58,0C119.79,228.66,16,172,16,102A62.07,62.07,0,0,1,78,40c20.65,0,38.73,8.88,50,23.89C139.27,48.88,157.35,40,178,40A62.07,62.07,0,0,1,240,102Z\"/>",
 "playlist": "<path d=\"M32,64a8,8,0,0,1,8-8H216a8,8,0,0,1,0,16H40A8,8,0,0,1,32,64Zm8,72H160a8,8,0,0,0,0-16H40a8,8,0,0,0,0,16Zm72,48H40a8,8,0,0,0,0,16h72a8,8,0,0,0,0-16Zm135.66-57.7a8,8,0,0,1-10,5.36L208,122.75V192a32.05,32.05,0,1,1-16-27.69V112a8,8,0,0,1,10.3-7.66l40,12A8,8,0,0,1,247.66,126.3ZM192,192a16,16,0,1,0-16,16A16,16,0,0,0,192,192Z\"/>",
 "vinyl": "<path d=\"M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm0-144a56.06,56.06,0,0,0-56,56,8,8,0,0,1-16,0,72.08,72.08,0,0,1,72-72,8,8,0,0,1,0,16Zm72,56a72.08,72.08,0,0,1-72,72,8,8,0,0,1,0-16,56.06,56.06,0,0,0,56-56,8,8,0,0,1,16,0Zm-40,0a32,32,0,1,0-32,32A32,32,0,0,0,160,128Zm-48,0a16,16,0,1,1,16,16A16,16,0,0,1,112,128Z\"/>",
 "user": "<path d=\"M230.92,212c-15.23-26.33-38.7-45.21-66.09-54.16a72,72,0,1,0-73.66,0C63.78,166.78,40.31,185.66,25.08,212a8,8,0,1,0,13.85,8c18.84-32.56,52.14-52,89.07-52s70.23,19.44,89.07,52a8,8,0,1,0,13.85-8ZM72,96a56,56,0,1,1,56,56A56.06,56.06,0,0,1,72,96Z\"/>",
 "history": "<path d=\"M136,80v43.47l36.12,21.67a8,8,0,0,1-8.24,13.72l-40-24A8,8,0,0,1,120,128V80a8,8,0,0,1,16,0Zm-8-48A95.44,95.44,0,0,0,60.08,60.15C52.81,67.51,46.35,74.59,40,82V64a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H72a8,8,0,0,0,0-16H49c7.15-8.42,14.27-16.35,22.39-24.57a80,80,0,1,1,1.66,114.75,8,8,0,1,0-11,11.64A96,96,0,1,0,128,32Z\"/>",
 "palette": "<path d=\"M200.77,53.89A103.27,103.27,0,0,0,128,24h-1.07A104,104,0,0,0,24,128c0,43,26.58,79.06,69.36,94.17A32,32,0,0,0,136,192a16,16,0,0,1,16-16h46.21a31.81,31.81,0,0,0,31.2-24.88,104.43,104.43,0,0,0,2.59-24A103.28,103.28,0,0,0,200.77,53.89Zm13,93.71A15.89,15.89,0,0,1,198.21,160H152a32,32,0,0,0-32,32,16,16,0,0,1-21.31,15.07C62.49,194.3,40,164,40,128a88,88,0,0,1,87.09-88h.9a88.35,88.35,0,0,1,88,87.25A88.86,88.86,0,0,1,213.81,147.6ZM140,76a12,12,0,1,1-12-12A12,12,0,0,1,140,76ZM96,100A12,12,0,1,1,84,88,12,12,0,0,1,96,100Zm0,56a12,12,0,1,1-12-12A12,12,0,0,1,96,156Zm88-56a12,12,0,1,1-12-12A12,12,0,0,1,184,100Z\"/>",
 "sidebar": "<path d=\"M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM40,56H80V200H40ZM216,200H96V56H216V200Z\"/>",
 "expand": "<path d=\"M216,48V96a8,8,0,0,1-16,0V67.31l-50.34,50.35a8,8,0,0,1-11.32-11.32L188.69,56H160a8,8,0,0,1,0-16h48A8,8,0,0,1,216,48ZM106.34,138.34,56,188.69V160a8,8,0,0,0-16,0v48a8,8,0,0,0,8,8H96a8,8,0,0,0,0-16H67.31l50.35-50.34a8,8,0,0,0-11.32-11.32Z\"/>",
 "caretDown": "<path d=\"M216.49,104.49l-80,80a12,12,0,0,1-17,0l-80-80a12,12,0,0,1,17-17L128,159l71.51-71.52a12,12,0,0,1,17,17Z\"/>",
 "shuffle": "<path d=\"M240.49,175.51a12,12,0,0,1,0,17l-24,24a12,12,0,0,1-17-17L203,196h-2.09a76.17,76.17,0,0,1-61.85-31.83L97.38,105.78A52.1,52.1,0,0,0,55.06,84H32a12,12,0,0,1,0-24H55.06a76.17,76.17,0,0,1,61.85,31.83l41.71,58.39A52.1,52.1,0,0,0,200.94,172H203l-3.52-3.51a12,12,0,0,1,17-17Zm-95.62-72.62a12,12,0,0,0,16.93-1.13A52,52,0,0,1,200.94,84H203l-3.52,3.51a12,12,0,0,0,17,17l24-24a12,12,0,0,0,0-17l-24-24a12,12,0,0,0-17,17L203,60h-2.09a76,76,0,0,0-57.2,26A12,12,0,0,0,144.87,102.89Zm-33.74,50.22a12,12,0,0,0-16.93,1.13A52,52,0,0,1,55.06,172H32a12,12,0,0,0,0,24H55.06a76,76,0,0,0,57.2-26A12,12,0,0,0,111.13,153.11Z\"/>",
 "repeat": "<path d=\"M20,128A76.08,76.08,0,0,1,96,52h99l-3.52-3.51a12,12,0,1,1,17-17l24,24a12,12,0,0,1,0,17l-24,24a12,12,0,0,1-17-17L195,76H96a52.06,52.06,0,0,0-52,52,12,12,0,0,1-24,0Zm204-12a12,12,0,0,0-12,12,52.06,52.06,0,0,1-52,52H61l3.52-3.51a12,12,0,1,0-17-17l-24,24a12,12,0,0,0,0,17l24,24a12,12,0,1,0,17-17L61,204h99a76.08,76.08,0,0,0,76-76A12,12,0,0,0,224,116Z\"/>",
 "repeatOnce": "<path d=\"M20,128A76.08,76.08,0,0,1,96,52h99l-3.52-3.51a12,12,0,1,1,17-17l24,24a12,12,0,0,1,0,17l-24,24a12,12,0,0,1-17-17L195,76H96a52.06,52.06,0,0,0-52,52,12,12,0,0,1-24,0Zm204-12a12,12,0,0,0-12,12,52.06,52.06,0,0,1-52,52H61l3.52-3.51a12,12,0,1,0-17-17l-24,24a12,12,0,0,0,0,17l24,24a12,12,0,1,0,17-17L61,204h99a76.08,76.08,0,0,0,76-76A12,12,0,0,0,224,116Zm-88,48a12,12,0,0,0,12-12V104a12,12,0,0,0-17.36-10.74l-16,8a12,12,0,0,0,9.36,22V152A12,12,0,0,0,136,164Z\"/>",
 "prev": "<path d=\"M208,47.88V208.12a16,16,0,0,1-24.43,13.43L64,146.77V216a8,8,0,0,1-16,0V40a8,8,0,0,1,16,0v69.23L183.57,34.45A15.95,15.95,0,0,1,208,47.88Z\"/>",
 "next": "<path d=\"M208,40V216a8,8,0,0,1-16,0V146.77L72.43,221.55A15.95,15.95,0,0,1,48,208.12V47.88A15.95,15.95,0,0,1,72.43,34.45L192,109.23V40a8,8,0,0,1,16,0Z\"/>",
 "play": "<path d=\"M240,128a15.74,15.74,0,0,1-7.6,13.51L88.32,229.65a16,16,0,0,1-16.2.3A15.86,15.86,0,0,1,64,216.13V39.87a15.86,15.86,0,0,1,8.12-13.82,16,16,0,0,1,16.2.3L232.4,114.49A15.74,15.74,0,0,1,240,128Z\"/>",
 "pause": "<path d=\"M216,48V208a16,16,0,0,1-16,16H160a16,16,0,0,1-16-16V48a16,16,0,0,1,16-16h40A16,16,0,0,1,216,48ZM96,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16H96a16,16,0,0,0,16-16V48A16,16,0,0,0,96,32Z\"/>",
 "close": "<path d=\"M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z\"/>",
 "check": "<path d=\"M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z\"/>",
 "plus": "<path d=\"M228,128a12,12,0,0,1-12,12H140v76a12,12,0,0,1-24,0V140H40a12,12,0,0,1,0-24h76V40a12,12,0,0,1,24,0v76h76A12,12,0,0,1,228,128Z\"/>",
 "queue": "<path d=\"M32,64a8,8,0,0,1,8-8H216a8,8,0,0,1,0,16H40A8,8,0,0,1,32,64Zm104,56H40a8,8,0,0,0,0,16h96a8,8,0,0,0,0-16Zm0,64H40a8,8,0,0,0,0,16h96a8,8,0,0,0,0-16Zm112-24a8,8,0,0,1-3.76,6.78l-64,40A8,8,0,0,1,168,200V120a8,8,0,0,1,12.24-6.78l64,40A8,8,0,0,1,248,160Zm-23.09,0L184,134.43v51.14Z\"/>",
 "sparkle": "<path d=\"M208,144a15.78,15.78,0,0,1-10.42,14.94L146,178l-19,51.62a15.92,15.92,0,0,1-29.88,0L78,178l-51.62-19a15.92,15.92,0,0,1,0-29.88L78,110l19-51.62a15.92,15.92,0,0,1,29.88,0L146,110l51.62,19A15.78,15.78,0,0,1,208,144ZM152,48h16V64a8,8,0,0,0,16,0V48h16a8,8,0,0,0,0-16H184V16a8,8,0,0,0-16,0V32H152a8,8,0,0,0,0,16Zm88,32h-8V72a8,8,0,0,0-16,0v8h-8a8,8,0,0,0,0,16h8v8a8,8,0,0,0,16,0V96h8a8,8,0,0,0,0-16Z\"/>",
 "lyrics": "<path d=\"M168,16A72.07,72.07,0,0,0,96,88a73.29,73.29,0,0,0,.63,9.42L27.12,192.22A15.93,15.93,0,0,0,28.71,213L43,227.29a15.93,15.93,0,0,0,20.78,1.59l94.81-69.53A73.29,73.29,0,0,0,168,160a72,72,0,1,0,0-144Zm56,72a55.72,55.72,0,0,1-11.16,33.52L134.49,43.16A56,56,0,0,1,224,88ZM54.32,216,40,201.68,102.14,117A72.37,72.37,0,0,0,139,153.86ZM112,88a55.67,55.67,0,0,1,11.16-33.51l78.34,78.34A56,56,0,0,1,112,88Zm-2.35,58.34a8,8,0,0,1,0,11.31l-8,8a8,8,0,1,1-11.31-11.31l8-8A8,8,0,0,1,109.67,146.33Z\"/>",
 "image": "<path d=\"M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,16V158.75l-26.07-26.06a16,16,0,0,0-22.63,0l-20,20-44-44a16,16,0,0,0-22.62,0L40,149.37V56ZM40,172l52-52,80,80H40Zm176,28H194.63l-36-36,20-20L216,181.38V200ZM144,100a12,12,0,1,1,12,12A12,12,0,0,1,144,100Z\"/>",
 "upload": "<path d=\"M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0ZM93.66,77.66,120,51.31V144a8,8,0,0,0,16,0V51.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,77.66Z\"/>",
 "trash": "<path d=\"M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z\"/>",
 "text": "<path d=\"M87.24,52.59a8,8,0,0,0-14.48,0l-64,136a8,8,0,1,0,14.48,6.81L39.9,160h80.2l16.66,35.4a8,8,0,1,0,14.48-6.81ZM47.43,144,80,74.79,112.57,144ZM200,96c-12.76,0-22.73,3.47-29.63,10.32a8,8,0,0,0,11.26,11.36c3.8-3.77,10-5.68,18.37-5.68,13.23,0,24,9,24,20v3.22A42.76,42.76,0,0,0,200,128c-22.06,0-40,16.15-40,36s17.94,36,40,36a42.73,42.73,0,0,0,24-7.25,8,8,0,0,0,16-.75V132C240,112.15,222.06,96,200,96Zm0,88c-13.23,0-24-9-24-20s10.77-20,24-20,24,9,24,20S213.23,184,200,184Z\"/>",
 "brush": "<path d=\"M232,32a8,8,0,0,0-8-8c-44.08,0-89.31,49.71-114.43,82.63A60,60,0,0,0,32,164c0,30.88-19.54,44.73-20.47,45.37A8,8,0,0,0,16,224H92a60,60,0,0,0,57.37-77.57C182.3,121.31,232,76.08,232,32ZM92,208H34.63C41.38,198.41,48,183.92,48,164a44,44,0,1,1,44,44Zm32.42-94.45q5.14-6.66,10.09-12.55A76.23,76.23,0,0,1,155,121.49q-5.9,4.94-12.55,10.09A60.54,60.54,0,0,0,124.42,113.55Zm42.7-2.68a92.57,92.57,0,0,0-22-22c31.78-34.53,55.75-45,69.9-47.91C212.17,55.12,201.65,79.09,167.12,110.87Z\"/>",
 "layout": "<path d=\"M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,16V96H40V56ZM40,112H96v88H40Zm176,88H112V112H216v88Z\"/>",
 "keyboard": "<path d=\"M224,48H32A16,16,0,0,0,16,64V192a16,16,0,0,0,16,16H224a16,16,0,0,0,16-16V64A16,16,0,0,0,224,48Zm0,144H32V64H224V192Zm-16-64a8,8,0,0,1-8,8H56a8,8,0,0,1,0-16H200A8,8,0,0,1,208,128Zm0-32a8,8,0,0,1-8,8H56a8,8,0,0,1,0-16H200A8,8,0,0,1,208,96ZM72,160a8,8,0,0,1-8,8H56a8,8,0,0,1,0-16h8A8,8,0,0,1,72,160Zm96,0a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,160Zm40,0a8,8,0,0,1-8,8h-8a8,8,0,0,1,0-16h8A8,8,0,0,1,208,160Z\"/>",
 "account": "<path d=\"M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24ZM74.08,197.5a64,64,0,0,1,107.84,0,87.83,87.83,0,0,1-107.84,0ZM96,120a32,32,0,1,1,32,32A32,32,0,0,1,96,120Zm97.76,66.41a79.66,79.66,0,0,0-36.06-28.75,48,48,0,1,0-59.4,0,79.66,79.66,0,0,0-36.06,28.75,88,88,0,1,1,131.52,0Z\"/>",
 "help": "<path d=\"M140,180a12,12,0,1,1-12-12A12,12,0,0,1,140,180ZM128,72c-22.06,0-40,16.15-40,36v4a8,8,0,0,0,16,0v-4c0-11,10.77-20,24-20s24,9,24,20-10.77,20-24,20a8,8,0,0,0-8,8v8a8,8,0,0,0,16,0v-.72c18.24-3.35,32-17.9,32-35.28C168,88.15,150.06,72,128,72Zm104,56A104,104,0,1,1,128,24,104.11,104.11,0,0,1,232,128Zm-16,0a88,88,0,1,0-88,88A88.1,88.1,0,0,0,216,128Z\"/>",
 "drop": "<path d=\"M174,47.75a254.19,254.19,0,0,0-41.45-38.3,8,8,0,0,0-9.18,0A254.19,254.19,0,0,0,82,47.75C54.51,79.32,40,112.6,40,144a88,88,0,0,0,176,0C216,112.6,201.49,79.32,174,47.75ZM200,144a70.57,70.57,0,0,1-.46,8H136V136h63.64Q200,140,200,144ZM183.39,88H136V72h36.89A175.85,175.85,0,0,1,183.39,88ZM136,200h37.19A71.67,71.67,0,0,1,136,215.54Zm0-16V168h59.87a72,72,0,0,1-8,16Zm0-64V104h55.39a116.84,116.84,0,0,1,5.45,16Zm23.89-64H136V32.6A257.22,257.22,0,0,1,159.89,56ZM56,144c0-50,42.26-92.71,64-111.4V215.54A72.08,72.08,0,0,1,56,144Z\"/>",
 "sliders": "<path d=\"M40,88H73a32,32,0,0,0,62,0h81a8,8,0,0,0,0-16H135a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16Zm64-24A16,16,0,1,1,88,80,16,16,0,0,1,104,64ZM216,168H199a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16h97a32,32,0,0,0,62,0h17a8,8,0,0,0,0-16Zm-48,24a16,16,0,1,1,16-16A16,16,0,0,1,168,192Z\"/>",
 "checkCircle": "<path d=\"M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm45.66,85.66-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32Z\"/>",
 "speaker": "<path d=\"M155.51,24.81a8,8,0,0,0-8.42.88L77.25,80H32A16,16,0,0,0,16,96v64a16,16,0,0,0,16,16H77.25l69.84,54.31A8,8,0,0,0,160,224V32A8,8,0,0,0,155.51,24.81ZM32,96H72v64H32ZM144,207.64,88,164.09V91.91l56-43.55Zm54-106.08a40,40,0,0,1,0,52.88,8,8,0,0,1-12-10.58,24,24,0,0,0,0-31.72,8,8,0,0,1,12-10.58ZM248,128a79.9,79.9,0,0,1-20.37,53.34,8,8,0,0,1-11.92-10.67,64,64,0,0,0,0-85.33,8,8,0,1,1,11.92-10.67A79.83,79.83,0,0,1,248,128Z\"/>",
 "equalizer": "<path d=\"M80,96a8,8,0,0,1-8,8H24a8,8,0,0,1,0-16H72A8,8,0,0,1,80,96Zm-8,24H24a8,8,0,0,0,0,16H72a8,8,0,0,0,0-16Zm0,32H24a8,8,0,0,0,0,16H72a8,8,0,0,0,0-16Zm0,32H24a8,8,0,0,0,0,16H72a8,8,0,0,0,0-16Zm80-64H104a8,8,0,0,0,0,16h48a8,8,0,0,0,0-16Zm0,32H104a8,8,0,0,0,0,16h48a8,8,0,0,0,0-16Zm0,32H104a8,8,0,0,0,0,16h48a8,8,0,0,0,0-16Zm80-96H184a8,8,0,0,0,0,16h48a8,8,0,0,0,0-16ZM184,72h48a8,8,0,0,0,0-16H184a8,8,0,0,0,0,16Zm48,48H184a8,8,0,0,0,0,16h48a8,8,0,0,0,0-16Zm0,32H184a8,8,0,0,0,0,16h48a8,8,0,0,0,0-16Zm0,32H184a8,8,0,0,0,0,16h48a8,8,0,0,0,0-16Z\"/>",
 "discord": "<path d=\"M247.51,174.39,218,58a16.08,16.08,0,0,0-13-11.88l-36.06-5.92a16.22,16.22,0,0,0-18.26,11.88l-.21.85a4,4,0,0,0,3.27,4.93,155.62,155.62,0,0,1,24.41,5.62,8.2,8.2,0,0,1,5.62,9.7,8,8,0,0,1-10.19,5.64,155.4,155.4,0,0,0-90.8-.1,8.22,8.22,0,0,1-10.28-4.81,8,8,0,0,1,5.08-10.33,156.85,156.85,0,0,1,24.72-5.72,4,4,0,0,0,3.27-4.93l-.21-.85A16.21,16.21,0,0,0,87.08,40.21L51,46.13A16.08,16.08,0,0,0,38,58L8.49,174.39a15.94,15.94,0,0,0,9.06,18.51l67,29.71a16.17,16.17,0,0,0,21.71-9.1l3.49-9.45a4,4,0,0,0-3.27-5.35,158.13,158.13,0,0,1-28.63-6.2,8.2,8.2,0,0,1-5.61-9.67,8,8,0,0,1,10.2-5.66,155.59,155.59,0,0,0,91.12,0,8,8,0,0,1,10.19,5.65,8.19,8.19,0,0,1-5.61,9.68,157.84,157.84,0,0,1-28.62,6.2,4,4,0,0,0-3.27,5.35l3.49,9.45a16.18,16.18,0,0,0,21.71,9.1l67-29.71A15.94,15.94,0,0,0,247.51,174.39ZM92,152a12,12,0,1,1,12-12A12,12,0,0,1,92,152Zm72,0a12,12,0,1,1,12-12A12,12,0,0,1,164,152Z\"/>",
 "copy": "<path d=\"M184,64H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H184a8,8,0,0,0,8-8V72A8,8,0,0,0,184,64Zm-8,144H48V80H176ZM224,40V184a8,8,0,0,1-16,0V48H72a8,8,0,0,1,0-16H216A8,8,0,0,1,224,40Z\"/>",
 "download": "<path d=\"M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z\"/>",
 "wand": "<path d=\"M48,64a8,8,0,0,1,8-8H72V40a8,8,0,0,1,16,0V56h16a8,8,0,0,1,0,16H88V88a8,8,0,0,1-16,0V72H56A8,8,0,0,1,48,64ZM184,192h-8v-8a8,8,0,0,0-16,0v8h-8a8,8,0,0,0,0,16h8v8a8,8,0,0,0,16,0v-8h8a8,8,0,0,0,0-16Zm56-48H224V128a8,8,0,0,0-16,0v16H192a8,8,0,0,0,0,16h16v16a8,8,0,0,0,16,0V160h16a8,8,0,0,0,0-16ZM219.31,80,80,219.31a16,16,0,0,1-22.62,0L36.68,198.63a16,16,0,0,1,0-22.63L176,36.69a16,16,0,0,1,22.63,0l20.68,20.68A16,16,0,0,1,219.31,80Zm-54.63,32L144,91.31l-96,96L68.68,208ZM208,68.69,187.31,48l-32,32L176,100.69Z\"/>",
 "export": "<path d=\"M216,112v96a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V112A16,16,0,0,1,56,96H80a8,8,0,0,1,0,16H56v96H200V112H176a8,8,0,0,1,0-16h24A16,16,0,0,1,216,112ZM93.66,69.66,120,43.31V136a8,8,0,0,0,16,0V43.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,69.66Z\"/>",
 "video": "<path d=\"M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM40,88h80v80H40Zm96-16V56h32V72Zm-16,0H88V56h32Zm0,112v16H88V184Zm16,0h32v16H136Zm0-16V88h80v80Zm80-96H184V56h32ZM72,56V72H40V56ZM40,184H72v16H40Zm176,16H184V184h32v16Z\"/>",
 "youtube": "<path d=\"M234.33,69.52a24,24,0,0,0-14.49-16.4C185.56,39.88,131,40,128,40s-57.56-.12-91.84,13.12a24,24,0,0,0-14.49,16.4C19.08,79.5,16,97.74,16,128s3.08,48.5,5.67,58.48a24,24,0,0,0,14.49,16.41C69,215.56,120.4,216,127.34,216h1.32c6.94,0,58.37-.44,91.18-13.11a24,24,0,0,0,14.49-16.41c2.59-10,5.67-28.22,5.67-58.48S236.92,79.5,234.33,69.52Zm-73.74,65-40,28A8,8,0,0,1,108,156V100a8,8,0,0,1,12.59-6.55l40,28a8,8,0,0,1,0,13.1Z\"/>"
};

function go(href) {
  if (OFFLINE_PAGE && !String(href).startsWith("#")) {
    if (/^\/search/.test(href)) {
      const s = $(".headerSearch__input");
      return s && (s.focus(), s.select());
    }
    if (/^\/(feed|stream)/.test(href)) return needsNet("Your feed");
    href = "#dl=all";
  }
  if (curPath() + location.search === href) return;
  history.pushState({}, "", href);
  window.dispatchEvent(new PopStateEvent("popstate", {
    state: {}
  }));
}

document.addEventListener("click", e => {
  if (!booted) return;
  const a = e.target.closest("[data-ct-href]");
  if (!a || e.button !== 0 || e.ctrlKey) return;
  e.preventDefault();
  e.stopPropagation();
  closeNowPlaying();
  go(a.dataset.ctHref);
}, true);

const NAV = [ {
  label: "Home",
  href: "/discover",
  icon: "home"
}, {
  label: "Search",
  href: "/search",
  icon: "search"
}, {
  label: "Feed",
  href: "/feed",
  icon: "feed"
} ];

const SHORTCUTS = [ {
  title: "Liked tracks",
  sub: "Pinned · Your likes",
  href: "/you/likes",
  icon: "heartFill",
  grad: "linear-gradient(135deg,#4b20e8 0%,#8f7cf0 55%,#c9e7de 100%)"
}, {
  title: "Playlists",
  sub: "Your playlists",
  href: "/you/sets",
  icon: "playlist"
}, {
  title: "Albums",
  sub: "Saved albums",
  href: "/you/albums",
  icon: "vinyl"
}, {
  title: "Following",
  sub: "Artists",
  href: "/you/following",
  icon: "user"
}, {
  title: "History",
  sub: "Recently played",
  href: "/you/history",
  icon: "history"
} ];

let library = [];

let libFilter = "all";

let libQuery = "";

let libLoggedIn = null;

function buildSidebar() {
  if ($("#ct-sidebar")) return;
  const aside = document.createElement("aside");
  aside.id = "ct-sidebar";
  aside.innerHTML = `\n    <div class="ct-panel ct-nav">\n      ${NAV.map(n => `<a class="ct-link" data-ct-href="${n.href}" href="${n.href}" title="${n.label}">${svg(n.icon, "i-off")}${svg(n.icon + "Fill", "i-on")}<span>${n.label}</span></a>`).join("")}\n      <button class="ct-link" data-ct-act="settings" title="Customize and sign in (Ctrl+comma)">${svg("palette")}<span>Customize</span></button>\n      <button class="ct-link" data-ct-act="offline" title="Downloaded songs, playable without internet">${svg("download")}<span>Downloads</span></button>\n    </div>\n    <div class="ct-panel ct-lib">\n      <div class="ct-lib-head">\n        <button class="ct-lib-title" data-ct-act="collapse" title="Collapse sidebar (Ctrl+B)">${svg("library")}<span>Your Library</span></button>\n      </div>\n      <div class="ct-chips ct-hide-collapsed">\n        <button data-ct-filter="all" class="on">All</button>\n        <button data-ct-filter="Playlist">Playlists</button>\n        <button data-ct-filter="Album">Albums</button>\n        <button data-ct-filter="Liked">Liked</button>\n      </div>\n      <div class="ct-lib-search ct-hide-collapsed">${svg("search")}<input placeholder="Search in Your Library" spellcheck="false"></div>\n      <div class="ct-lib-list"></div>\n    </div>`;
  aside.addEventListener("click", e => {
    const act = e.target.closest("[data-ct-act]");
    if (act) {
      if (act.dataset.ctAct === "collapse") {
        settings.collapsed = !settings.collapsed;
        saveSettings();
      }
      if (act.dataset.ctAct === "settings") openSettings();
      if (act.dataset.ctAct === "offline") ipcRenderer.invoke("ct:open-offline");
      return;
    }
    const f = e.target.closest("[data-ct-filter]");
    if (f) {
      libFilter = f.dataset.ctFilter;
      $$("[data-ct-filter]", aside).forEach(b => b.classList.toggle("on", b === f));
      renderLibrary();
    }
  });
  $(".ct-lib-search input", aside).addEventListener("input", e => {
    libQuery = e.target.value.toLowerCase();
    renderLibrary();
  });
  document.body.appendChild(aside);
  renderLibrary();
}

function libItemHTML(it, i) {
  const thumb = it.art ? `<span class="ct-thumb" style="background-image:url('${esc(it.art)}')"></span>` : `<span class="ct-thumb ${it.grad ? "ct-grad" : "ct-plain"}" ${it.grad ? `style="background:${it.grad}"` : ""}>${svg(it.icon)}</span>`;
  return `<a class="ct-item" data-ct-href="${esc(it.href)}" href="${esc(it.href)}" title="${esc(it.title)}" style="--i:${Math.min(i, 12)}">\n    ${thumb}<span class="ct-item-text"><b>${esc(it.title)}</b><small>${esc(it.sub)}</small></span></a>`;
}

function renderLibrary() {
  const list = $("#ct-sidebar .ct-lib-list");
  if (!list) return;
  let items = library.filter(it => libFilter === "all" || it.sub.includes(libFilter));
  if (libQuery) items = items.filter(it => (it.title + " " + it.sub).toLowerCase().includes(libQuery));
  const pinned = libFilter === "all" && !libQuery ? OFFLINE_PAGE ? [ { title: "All downloads", sub: "Offline library", href: "#dl=all", icon: "download" } ] : SHORTCUTS : [];
  const hint = libLoggedIn === false && libFilter === "all" && !libQuery ? `<button class="ct-signin-card" data-ct-act="settings"><b>Can't sign in?</b><small>Use the session from your browser instead. Takes a minute.</small><span>Set it up</span></button>` : "";
  list.innerHTML = hint + pinned.map(libItemHTML).join("") + (pinned.length && items.length ? '<div class="ct-sep"></div>' : "") + items.map((it, i) => libItemHTML(it, i + pinned.length)).join("") + (!pinned.length && !items.length ? '<div class="ct-empty">Nothing here yet</div>' : "");
  markActive();
}

let libTries = 0;

async function loadOfflineLibrary() {
  const { songs, lists } = await ipcRenderer.invoke("ct:dl-list").catch(() => ({ songs: [], lists: [] }));
  const art = l => {
    const s = l.trackIds.map(id => songs.find(x => x.id === id)).find(x => x && x.art);
    return s ? `ctoffline://art/${s.id}` : "";
  };
  library = lists.map(l => ({ title: l.title, sub: `${l.kind === "likes" ? "Liked" : l.kind === "album" ? "Album" : "Playlist"} · ${l.saved} songs`, href: "#dl=" + encodeURIComponent(l.key), art: l.kind === "likes" ? "" : art(l), icon: "heartFill", grad: l.kind === "likes" ? SHORTCUTS[0].grad : "" }));
  libLoggedIn = true;
  renderLibrary();
}

async function loadLibrary() {
  if (OFFLINE_PAGE) return loadOfflineLibrary();
  const res = await ipcRenderer.invoke("ct:library");
  if (res.pending && libTries++ < 20) return setTimeout(loadLibrary, 1500);
  library = res.items || [];
  libLoggedIn = res.loggedIn;
  if (res.loggedIn) account.loggedIn = true;
  renderLibrary();
  renderQuickPicks();
}

function markActive() {
  $$("#ct-sidebar [data-ct-href]").forEach(a => {
    const h = a.dataset.ctHref;
    a.classList.toggle("active", curPath() === h || h !== "/discover" && h.length > 1 && curPath().startsWith(h + "/"));
  });
}

function greetingText() {
  const h = (new Date).getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function renderQuickPicks() {
  const host = $("#ct-home");
  if (!host) return;
  // Your library first, topped up with the standard shortcuts so the grid is never two lonely tiles.
  const seen = new Set(library.map(it => it.href));
  const picks = library.concat(SHORTCUTS.filter(it => !seen.has(it.href))).slice(0, 6);
  $(".ct-quick", host).innerHTML = picks.map((it, i) => `\n    <a class="ct-qp" data-ct-href="${esc(it.href)}" href="${esc(it.href)}" style="--i:${i}">\n      ${it.art ? `<span class="ct-qp-art" style="background-image:url('${esc(it.art)}')"></span>` : `<span class="ct-qp-art ${it.grad ? "ct-grad" : "ct-plain"}" ${it.grad ? `style="background:${it.grad}"` : ""}>${svg(it.icon)}</span>`}\n      <b>${esc(it.title)}</b>\n    </a>`).join("");
}

function syncHome() {
  const onHome = curPath() === "/discover" || curPath() === "/";
  const main = $(".l-content .l-main") || $(".l-content .l-container");
  let host = $("#ct-home");
  if (!onHome || !settings.greeting || !main) {
    host && host.remove();
    return;
  }
  if (host && host.parentElement === main && main.firstElementChild === host) {
    const h = $("h1", host);
    if (h.textContent !== greetingText()) h.textContent = greetingText();
    return;
  }
  host && host.remove();
  host = document.createElement("section");
  host.id = "ct-home";
  host.innerHTML = `<h1 class="ct-tfx-go">${greetingText()}</h1><div class="ct-quick"></div>`;
  main.prepend(host);
  if (settings.motion && settings.textFx === "wave") splitLetters($("h1", host), greetingText());
  renderQuickPicks();
  renderShelves(host);
}

// Home rows: what you played lately and what you liked, from your account (cached for a few minutes).
const shelfCache = { at: 0, data: null };

async function loadShelves() {
  if (shelfCache.data && Date.now() - shelfCache.at < 3e5) return shelfCache.data;
  const tok = (document.cookie.match(/(?:^|;\s*)oauth_token=([^;]+)/) || [])[1];
  const cid = (performance.getEntriesByType("resource").map(e => e.name).find(u => /api-v2\.soundcloud\.com.*[?&]client_id=/.test(u)) || "").replace(/^.*[?&]client_id=([^&]+).*$/, "$1");
  if (!tok || !cid) return null;
  const h = { headers: { Authorization: "OAuth " + decodeURIComponent(tok) } };
  const j = u => fetch(`https://api-v2.soundcloud.com${u}${u.includes("?") ? "&" : "?"}client_id=${cid}`, h).then(r => r.ok ? r.json() : null).catch(() => null);
  const me = await j("/me");
  const [hist, likes] = await Promise.all([ j("/me/play-history/tracks?limit=24"), me ? j(`/users/${me.id}/track_likes?limit=24`) : null ]);
  const tracks = res => {
    const seen = new Set();
    return (res && res.collection || []).map(x => x.track).filter(t => t && t.permalink_url && !seen.has(t.id) && seen.add(t.id));
  };
  const data = [ { title: "Recently played", items: tracks(hist) }, { title: "Your likes", more: "/you/likes", items: tracks(likes) } ].filter(r => r.items.length);
  if (data.length) Object.assign(shelfCache, { at: Date.now(), data });
  return data;
}

async function renderShelves(host) {
  let data = null;
  for (let i = 0; i < 8 && !data; i++) {
    data = await loadShelves();
    if (!data) await new Promise(r => setTimeout(r, 1200));
  }
  if (!data || !host.isConnected || $(".ct-shelves", host)) return;
  const card = (t, i) => {
    const art = (t.artwork_url || t.user && t.user.avatar_url || "").replace(/-(large|t\d+x\d+)\./, "-t500x500.");
    const path = new URL(t.permalink_url).pathname;
    return `<a class="ct-card" data-ct-href="${esc(path)}" href="${esc(path)}" style="--i:${i}">
      <span class="ct-card-art" style="--h:${t.id % 360}${art && !/default_avatar/.test(art) ? `;--art:url('${esc(art)}')` : ""}"><i>${svg("play")}</i></span>
      <b>${esc(t.title)}</b><small>${esc(t.user ? t.user.username : "")}</small></a>`;
  };
  const wrap = document.createElement("div");
  wrap.className = "ct-shelves";
  wrap.innerHTML = data.map(r => `<section class="ct-shelf"><header><h2>${esc(r.title)}</h2>${r.more ? `<a data-ct-href="${r.more}" href="${r.more}">Show all</a>` : ""}</header>
    <div class="ct-shelf-row">${r.items.slice(0, 16).map(card).join("")}</div></section>`).join("");
  $(".ct-quick", host).after(wrap);
}

function readPlayer() {
  const badge = $(".playbackSoundBadge");
  const artSpan = $(".playbackSoundBadge span.sc-artwork, .playbackSoundBadge .sc-artwork span");
  const bgi = artSpan ? artSpan.style.backgroundImage : "";
  const m = bgi.match(/url\("(.+)"\)$/) || bgi.match(/url\((.+)\)$/);
  const titleA = $(".playbackSoundBadge__titleLink");
  const artistA = $(".playbackSoundBadge__lightLink");
  const txt = s => {
    const el = $(s);
    if (!el) return "";
    const vis = $$("span", el).find(x => x.getAttribute("aria-hidden") === "true");
    return (vis || el).textContent.trim();
  };
  const bar = $(".playbackTimeline__progressBar"), wrap = $(".playbackTimeline__progressWrapper");
  const like = $(".playbackSoundBadge__like, .playbackSoundBadge .sc-button-like");
  return {
    has: !!(badge && titleA),
    art: m ? m[1] : "",
    bigArt: m ? m[1].replace(/-t\d+x\d+\./, "-t500x500.") : "",
    title: titleA ? (titleA.getAttribute("title") || titleA.dataset.ctTip || titleA.textContent).trim() : "",
    titleHref: titleA ? titleA.getAttribute("href") : "",
    artist: artistA ? (artistA.getAttribute("title") || artistA.dataset.ctTip || artistA.textContent).trim() : "",
    artistHref: artistA ? artistA.getAttribute("href") : "",
    playing: !!$(".playControls__play.playing"),
    passed: txt(".playbackTimeline__timePassed"),
    duration: txt(".playbackTimeline__duration"),
    progress: bar && wrap && wrap.clientWidth ? Math.min(1, bar.getBoundingClientRect().width / wrap.getBoundingClientRect().width) : 0,
    liked: !!(like && like.classList.contains("sc-button-selected")),
    shuffle: !!$(".shuffleControl.m-shuffling"),
    repeat: $(".repeatControl.m-one") ? "one" : $(".repeatControl.m-all") ? "all" : "none"
  };
}

const click = s => {
  const el = $(s);
  el && el.click();
};

// Play, pause, next and previous act on the device the music plays on (see "Listening on" below).
const CMD = {
  toggle: () => outCmd({ c: "toggle" }) || click(".playControls__play"),
  prev: () => outCmd({ c: "prev" }) || click(".playControls__prev"),
  next: () => outCmd({ c: "next" }) || click(".playControls__next"),
  shuffle: () => outCmd({ c: "shuffle" }) || click(".shuffleControl"),
  repeat: () => outCmd({ c: "repeat" }) || click(".repeatControl"),
  like: () => outCmd({ c: "like" }) || click(".playbackSoundBadge__like, .playbackSoundBadge .sc-button-like"),
  settings: () => openSettings()
};

ipcRenderer.on("ct:cmd", (_e, c) => booted && CMD[c] && CMD[c]());

function seek(frac, here) {
  const out = !here && outDev();
  if (out) return void outCmd({ c: "seek", t: Math.max(0, Math.min(1, frac)) * (+out.state.dur || 0) });
  const w = $(".playbackTimeline__progressWrapper");
  if (!w) return;
  const r = w.getBoundingClientRect();
  const x = r.left + r.width * Math.max(0, Math.min(1, frac)), y = r.top + r.height / 2;
  const opts = {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    view: window
  };
  w.dispatchEvent(new MouseEvent("mousedown", opts));
  document.dispatchEvent(new MouseEvent("mousemove", opts));
  document.dispatchEvent(new MouseEvent("mouseup", opts));
  w.dispatchEvent(new MouseEvent("click", opts));
}

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > .5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [ h * 360, s, l ];
}

let lastArt = null, artTimer = 0;

function syncColor(p) {
  if (p.art === lastArt) return;
  lastArt = p.art;
  clearTimeout(artTimer);
  artTimer = setTimeout(() => applyArt(p), 350);
}

// Blur strength for the pre-blurred background (0 = use the sharp cover with a light CSS blur).
const artBlurRadius = () => settings.background === "glow" ? 4 : settings.bgBlur < 10 ? 0 : Math.max(1, Math.round(settings.bgBlur * .065));

let artShown = { p: null, key: "" };

let npBg = null, npBgFor = null;

async function applyArt(p, onlyBackground) {
  if (lastArt !== p.art) return;
  const d = document.documentElement, radius = artBlurRadius();
  const blurred = p.art && radius ? await ipcRenderer.invoke("ct:art-blur", p.art, radius) : null;
  if (lastArt !== p.art) return;
  const npBlurred = p.art ? await ipcRenderer.invoke("ct:art-blur", p.art, 5) : null;
  if (lastArt !== p.art) return;
  npBg = npBlurred;
  npBgFor = p.art;
  artShown = { p: p, key: p.art + "|" + radius };
  d.classList.toggle("ct-preblurred", !!blurred);
  d.classList.toggle("ct-np-preblurred", !!npBlurred);
  $$(".ct-ambient-img:not(.ct-leaving)").forEach(el => {
    const inAmbient = !!el.closest("#ct-ambient");
    if (onlyBackground && !inAmbient) return;
    const next = el.cloneNode();
    const pre = inAmbient ? blurred : npBlurred;
    next.style.backgroundImage = pre ? `url("${pre}")` : p.bigArt ? `url("${p.bigArt}")` : "";
    next.classList.add("ct-fresh");
    el.after(next);
    el.classList.add("ct-leaving");
    setTimeout(() => el.remove(), 1400);
    requestAnimationFrame(() => requestAnimationFrame(() => next.classList.remove("ct-fresh")));
  });
  d.classList.toggle("ct-has-art", !!p.art);
  if (!p.art) {
    d.style.removeProperty("--ct-dyn");
    return;
  }
  const c = await ipcRenderer.invoke("ct:color", p.art);
  if (!c || lastArt !== p.art) return;
  let [h, s, l] = rgbToHsl(c.r, c.g, c.b);
  const accent = c.vivid ? `hsl(${h.toFixed(0)} ${Math.max(s, .55) * 100}% ${Math.min(Math.max(l, .6), .72) * 100}%)` : "hsl(0 0% 88%)";
  d.style.setProperty("--ct-dyn", accent);
  d.style.setProperty("--ct-dyn-deep", `hsl(${h.toFixed(0)} ${Math.min(s, .7) * 100}% ${Math.min(Math.max(l, .22), .32) * 100}%)`);
  sendFrameVars();
}

const toSec = t => {
  const p = String(t || "").split(":").map(Number);
  return p.some(isNaN) ? 0 : p.reduce((a, v) => a * 60 + v, 0);
};

function lyricsQuery(p) {
  let artist = p.artist, title = p.title;
  const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) {
    artist = dash[1];
    title = dash[2];
  }
  const junk = /\s*[([][^)\]]*(official|video|audio|lyrics?|visuali[sz]er|free\s*(dl|download)|prod\.?|remaster|hq|hd|out now|premiere|explicit|clean|4k)[^)\]]*[)\]]/gi;
  title = title.replace(junk, "").replace(/\s*\|.*$/, "").replace(/\s*\*+.*$/, "").trim();
  const bare = title.replace(/\s*[([]?\b(feat|ft)\.?\s[^)\]]*[)\]]?/i, "").trim();
  artist = artist.replace(/\s*(-\s*topic|official|music|vevo)$/i, "").replace(/(\s*,|\s+&|\s+x)\s.*$/i, "").trim();
  return {
    artist: artist,
    title: bare || title,
    altTitle: bare !== title ? title : "",
    duration: toSec(p.duration)
  };
}

function parseLrc(text) {
  const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    const stamps = [ ...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g) ];
    const words = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const m of stamps) lines.push({
      t: +m[1] * 60 + +m[2],
      text: words
    });
  }
  return lines.sort((a, b) => a.t - b.t);
}

function timeWords(lines) {
  lines.forEach((l, i) => {
    const words = l.text.split(/\s+/).filter(Boolean);
    const next = lines[i + 1] ? lines[i + 1].t : l.t + 4;
    const span = Math.max(.6, Math.min(next - l.t, 1 + words.length * .55) * .9);
    const weights = words.map(w => w.length + 2), total = weights.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    l.words = words.map((w, k) => {
      const at = l.t + acc / total * span;
      acc += weights[k];
      return {
        w: w,
        at: at
      };
    });
  });
  return lines;
}

const lyr = {
  key: "",
  status: "idle",
  lines: [],
  plain: "",
  active: -2,
  clock: {
    t: 0,
    at: 0,
    playing: false
  }
};

async function syncLyrics(p) {
  if (!settings.lyrics || !p.has) return;
  const key = p.title + "|" + p.artist;
  if (key === lyr.key) return;
  Object.assign(lyr, {
    key: key,
    status: "loading",
    lines: [],
    plain: "",
    active: -2
  });
  renderLyrics();
  await new Promise(r => setTimeout(r, 600));
  if (lyr.key !== key) return;
  const res = await ipcRenderer.invoke("ct:lyrics", { ...lyricsQuery(p), link: p.titleHref });
  if (lyr.key !== key) return;
  if (res && res.synced) Object.assign(lyr, {
    status: "synced",
    lines: timeWords(parseLrc(res.synced))
  }); else if (res && res.plain) Object.assign(lyr, {
    status: "plain",
    plain: res.plain
  }); else Object.assign(lyr, {
    status: res && res.instrumental ? "instrumental" : "none"
  });
  renderLyrics();
}

function playbackTime(p) {
  const dur = toSec(p.duration), t = p.progress * dur, now = performance.now(), c = lyr.clock;
  if (Math.abs(t - c.t) > .05 || p.playing !== c.playing) {
    c.t = t;
    c.at = now;
    c.playing = p.playing;
  }
  return c.playing ? c.t + Math.min(1.2, (now - c.at) / 1e3) : c.t;
}

let lyricsVisible = true;

function renderLyrics() {
  const np = $("#ct-np");
  if (!np) return;
  const box = $(".ct-lyr", np), inner = $(".ct-lyr-inner", np);
  const has = settings.lyrics && lyricsVisible && (lyr.status === "synced" || lyr.status === "plain");
  np.classList.toggle("ct-lyr-on", has);
  np.classList.toggle("ct-lyr-plain", lyr.status === "plain");
  $(".ct-np-lyrbtn", np).classList.toggle("on", has);
  $(".ct-np-lyrbtn", np).hidden = !settings.lyrics;
  box.dataset.status = lyr.status;
  if (lyr.status === "synced") {
    inner.innerHTML = lyr.lines.map((l, i) => l.text ? `<p class="ct-l" data-i="${i}"><span class="ct-txt">${l.words.map((w, k) => `<span class="ct-wd" style="--w:${k}">${esc(w.w)}</span>`).join(" ")}</span></p>` : `<p class="ct-l ct-l-gap" data-i="${i}"><span class="ct-txt">•••</span></p>`).join("");
  } else if (lyr.status === "plain") {
    inner.innerHTML = lyr.plain.split(/\r?\n/).map(l => `<p class="ct-l ct-l-static"><span>${esc(l) || "&nbsp;"}</span></p>`).join("");
  } else inner.innerHTML = "";
  const msg = $(".ct-lyr-msg", np);
  msg.textContent = lyr.status === "loading" ? "Looking for lyrics…" : lyr.status === "none" ? OFFLINE_PAGE && !navigator.onLine ? "No saved lyrics for this song (they're saved when you play it online)" : "No lyrics for this track" : lyr.status === "instrumental" ? "Instrumental" : "";
  msg.classList.toggle("show", !!msg.textContent);
  clearTimeout(renderLyrics.fade);
  if (lyr.status !== "loading") renderLyrics.fade = setTimeout(() => msg.classList.remove("show"), 4e3);
  lyr.active = -2;
  inner.style.transform = "";
}

function updateLyrics(p) {
  const np = $("#ct-np");
  if (!np || !np.classList.contains("ct-lyr-on") || lyr.status !== "synced") return;
  const t = playbackTime(p) + .25;
  let i = -1;
  for (let k = 0; k < lyr.lines.length && lyr.lines[k].t <= t; k++) i = k;
  const els = $$(".ct-l", np);
  if (i !== lyr.active) {
    lyr.active = i;
    els.forEach((el, k) => {
      el.classList.toggle("on", k === i);
      el.classList.toggle("past", k < i);
      el.style.setProperty("--dist", Math.min(4, Math.abs(k - i)));
    });
    // Every line moves on its own, each a beat after the one above it, so the lyrics roll up like a
    // wave (as in Apple Music) instead of the whole block snapping up at once.
    const target = els[Math.max(0, i)], box = $(".ct-lyr", np);
    if (target) {
      const y = Math.round(box.clientHeight * .36 - target.offsetTop - target.offsetHeight / 2) + "px";
      const from = Math.max(0, i) - 1;
      els.forEach((el, k) => {
        el.style.transitionDelay = k < from ? "0ms" : Math.min(9, k - from) * 48 + "ms";
        el.style.setProperty("--y", y);
      });
    }
  }
  if (i >= 0 && els[i] && lyr.lines[i].words) {
    // Each word fills from left to right over the time it's sung (--p 0 → 1), so the colour flows
    // through the line instead of words switching on one by one.
    const words = lyr.lines[i].words, spans = $$(".ct-wd", els[i]);
    const lineEnd = lyr.lines[i + 1] ? lyr.lines[i + 1].t : words.length ? words[words.length - 1].at + 1.5 : t;
    spans.forEach((sp, k) => {
      const a = words[k].at, b = k + 1 < words.length ? words[k + 1].at : Math.min(lineEnd, a + 1.2);
      const fill = Math.max(0, Math.min(1, (t - a) / Math.max(.12, b - a))).toFixed(3);
      if (sp.style.getPropertyValue("--p") !== fill) sp.style.setProperty("--p", fill);
      const sung = t >= a;
      if (sung !== sp.classList.contains("sung")) sp.classList.toggle("sung", sung);
    });
  }
}

function splitLetters(el, text) {
  let n = 0;
  el.innerHTML = text.split(/(\s+)/).map(w => /^\s+$/.test(w) ? w : `<span class="ct-w">${[ ...w ].map(ch => `<span class="ct-ch" style="--d:${n++}">${esc(ch)}</span>`).join("")}</span>`).join("");
  el.classList.remove("ct-tfx-go");
  void el.offsetWidth;
  el.classList.add("ct-tfx-go");
}

function buildNowPlaying() {
  if ($("#ct-np")) return;
  const np = document.createElement("div");
  np.id = "ct-np";
  np.innerHTML = `\n    <div class="ct-np-bg"><div class="ct-ambient-img b1"></div><div class="ct-ambient-img b2"></div><div class="ct-ambient-img b3"></div></div>\n    <div class="ct-np-top">\n      <button class="ct-icon-btn" data-np="close" title="Close (Esc)">${svg("caretDown")}</button>\n      <span>Now Playing</span>\n      <button class="ct-icon-btn ct-np-lyrbtn" data-np="lyrics" title="Lyrics (Y)">${svg("lyrics")}</button>\n    </div>\n    <div class="ct-np-main">\n      <div class="ct-np-left">\n      <div class="ct-np-art"></div>\n      <div class="ct-np-info">\n        <div class="ct-np-titles">\n          <a class="ct-np-title"></a>\n          <a class="ct-np-artist"></a>\n        </div>\n        <button class="ct-icon-btn ct-np-like" data-np="like" title="Like">${svg("heart", "off")}${svg("heartFill", "on")}</button>\n      </div>\n      <div class="ct-np-progress">\n        <span class="ct-np-passed">0:00</span>\n        <div class="ct-np-bar"><div class="ct-np-fill"><i></i></div></div>\n        <span class="ct-np-dur">0:00</span>\n      </div>\n      <div class="ct-np-controls">\n        <button class="ct-icon-btn ct-np-shuffle" data-np="shuffle" title="Shuffle">${svg("shuffle")}</button>\n        <button class="ct-icon-btn" data-np="prev" title="Previous">${svg("prev")}</button>\n        <button class="ct-np-play" data-np="toggle" title="Play/Pause (Space)">${svg("play", "pl")}${svg("pause", "pa")}</button>\n        <button class="ct-icon-btn" data-np="next" title="Next">${svg("next")}</button>\n        <button class="ct-icon-btn ct-np-repeat" data-np="repeat" title="Repeat">${svg("repeat", "r-all")}${svg("repeatOnce", "r-one")}</button>\n      </div>\n      </div>\n      <div class="ct-lyr"><div class="ct-lyr-inner"></div><div class="ct-lyr-msg"></div></div>\n    </div>`;
  np.addEventListener("click", e => {
    const line = e.target.closest(".ct-l[data-i]");
    if (line) {
      const dur = toSec(readNow().duration);
      if (dur) seek(lyr.lines[+line.dataset.i].t / dur);
      return;
    }
    const b = e.target.closest("[data-np]");
    if (b) {
      if (b.dataset.np === "close") closeNowPlaying(); else if (b.dataset.np === "lyrics") {
        lyricsVisible = !lyricsVisible;
        renderLyrics();
      } else CMD[b.dataset.np]();
      setTimeout(tick, 60);
      return;
    }
    const a = e.target.closest("a[data-href]");
    if (a) {
      e.preventDefault();
      closeNowPlaying();
      go(a.dataset.href);
    }
  });
  const bar = $(".ct-np-bar", np);
  let drag = false;
  const at = e => {
    const r = bar.getBoundingClientRect();
    return (e.clientX - r.left) / r.width;
  };
  bar.addEventListener("pointerdown", e => {
    drag = true;
    bar.setPointerCapture(e.pointerId);
    np.classList.add("ct-seeking");
    $(".ct-np-fill", np).style.width = at(e) * 100 + "%";
  });
  bar.addEventListener("pointermove", e => {
    if (drag) $(".ct-np-fill", np).style.width = Math.max(0, Math.min(1, at(e))) * 100 + "%";
  });
  bar.addEventListener("pointerup", e => {
    if (!drag) return;
    drag = false;
    np.classList.remove("ct-seeking");
    seek(at(e));
  });
  document.body.appendChild(np);
}

function openNowPlaying(withLyrics) {
  const p = readNow();
  if (!p.has) return showToast({ icon: "play", title: "Nothing playing yet", sub: "Start a track, then open Now Playing or lyrics." });
  const fresh = !$("#ct-np");
  buildNowPlaying();
  if (withLyrics) lyricsVisible = true;
  if (fresh || withLyrics) {
    lyr.key = "";
    syncLyrics(p);
  }
  document.documentElement.classList.add("ct-np-open");
  syncTitlebar();
  tick();
  startNpLoop();
}

let npLoopOn = false;

function startNpLoop() {
  if (npLoopOn) return;
  npLoopOn = true;
  const loop = () => {
    if (!npOpen()) {
      npLoopOn = false;
      return;
    }
    tick();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

function closeNowPlaying() {
  if (!document.documentElement.classList.contains("ct-np-open")) return;
  document.documentElement.classList.remove("ct-np-open");
  syncTitlebar();
}

const npOpen = () => document.documentElement.classList.contains("ct-np-open");

function renderNowPlaying(p) {
  const np = $("#ct-np");
  if (!np) return;
  const art = $(".ct-np-art", np);
  np.classList.toggle("ct-np-noart", !p.bigArt);
  if (art.dataset.src !== p.bigArt) {
    art.dataset.src = p.bigArt;
    art.classList.remove("ct-swap");
    void art.offsetWidth;
    art.classList.add("ct-swap");
    art.style.backgroundImage = p.bigArt ? `url("${p.bigArt}")` : "";
  }
  $$(".ct-np-bg .ct-ambient-img", np).forEach(el => {
    if (!el.style.backgroundImage && p.bigArt) el.style.backgroundImage = `url("${npBgFor === p.art && npBg || p.bigArt}")`;
  });
  const t = $(".ct-np-title", np), a = $(".ct-np-artist", np);
  if (t.dataset.v !== p.title) {
    t.dataset.v = p.title;
    t.dataset.href = p.titleHref;
    t.href = p.titleHref;
    if (settings.motion && settings.textFx === "wave") splitLetters(t, p.title); else {
      t.textContent = p.title;
      t.classList.remove("ct-tfx-go");
      void t.offsetWidth;
      t.classList.add("ct-tfx-go");
    }
  }
  if (a.textContent !== p.artist) {
    a.textContent = p.artist;
    a.dataset.href = p.artistHref;
    a.href = p.artistHref;
  }
  np.classList.toggle("ct-playing", p.playing);
  np.classList.toggle("ct-liked", p.liked);
  // Playing on another device: said in the header; like, shuffle and repeat act on that device.
  np.classList.toggle("ct-np-remote", !!p.remote);
  const head = $(".ct-np-top > span", np), label = p.remote ? "Playing on " + p.remote.name : "Now Playing";
  if (head && head.textContent !== label) head.textContent = label;
  $(".ct-np-shuffle", np).classList.toggle("on", p.shuffle);
  const rep = $(".ct-np-repeat", np);
  rep.classList.toggle("on", p.repeat !== "none");
  rep.classList.toggle("one", p.repeat === "one");
  if (!np.classList.contains("ct-seeking")) $(".ct-np-fill", np).style.width = (p.progress * 100).toFixed(2) + "%";
  $(".ct-np-passed", np).textContent = p.passed || "0:00";
  $(".ct-np-dur", np).textContent = p.duration || "0:00";
  syncLyrics(p);
  updateLyrics(p);
}

function syncPlayerBar() {
  const els = $(".playControls__elements");
  if (els && !$(".ct-np-btn", els)) {
    const b = document.createElement("button");
    b.className = "ct-np-btn ct-icon-btn";
    b.title = "Now Playing view (F)";
    b.innerHTML = svg("expand");
    b.addEventListener("click", e => {
      e.stopPropagation();
      npOpen() ? closeNowPlaying() : openNowPlaying();
    });
    els.appendChild(b);
    const l = document.createElement("button");
    l.className = "ct-lyr-btn ct-icon-btn";
    l.title = "Lyrics (Y)";
    l.innerHTML = svg("lyrics");
    l.addEventListener("click", e => {
      e.stopPropagation();
      npOpen() && lyricsVisible ? closeNowPlaying() : openNowPlaying(true);
    });
    els.appendChild(l);
    const v = document.createElement("button");
    v.className = "ct-vol-btn ct-icon-btn";
    v.title = "Dynamic volume: even out loudness (right-click for settings)";
    v.innerHTML = svg("equalizer");
    v.classList.toggle("on", !!settings.volNorm);
    v.addEventListener("click", e => {
      e.stopPropagation();
      settings.volNorm = !settings.volNorm;
      saveSettings();
      showToast({
        icon: "equalizer",
        title: settings.volNorm ? "Dynamic volume on" : "Dynamic volume off",
        sub: settings.volNorm ? `Every song plays at about ${String(volLufs()).replace("-", "−")} LUFS.` : "Songs play at their original loudness.",
        ms: 2500
      });
    });
    v.addEventListener("contextmenu", e => {
      e.preventDefault();
      openSettings("sound");
    });
    els.appendChild(v);
    const q = document.createElement("button");
    q.className = "ct-eq-btn ct-icon-btn";
    q.title = "Equalizer";
    q.innerHTML = svg("sliders");
    q.classList.toggle("on", settings.eq.some(x => x));
    q.addEventListener("click", e => {
      e.stopPropagation();
      toggleEq(q);
    });
    els.appendChild(q);
    const dl = document.createElement("button");
    dl.className = "ct-dl-btn ct-icon-btn";
    dl.title = "Download for offline listening";
    dl.innerHTML = `${svg("download", "d-get")}${svg("checkCircle", "d-done")}<i class="d-ring"></i>`;
    dl.addEventListener("click", e => {
      e.stopPropagation();
      downloadCurrent();
    });
    els.appendChild(dl);
    const dv = document.createElement("button");
    dv.className = "ct-dev-btn ct-icon-btn";
    dv.title = "Devices: your iPhone and other Cloudtune apps on this network";
    dv.innerHTML = svg("devices");
    dv.addEventListener("click", e => {
      e.stopPropagation();
      toggleDevices();
    });
    els.appendChild(dv);
  }
}

document.addEventListener("click", e => {
  if (!booted) return;
  if (e.target.closest(".playbackSoundBadge__avatar, .playbackSoundBadge .sc-artwork") && !e.ctrlKey) {
    e.preventDefault();
    e.stopPropagation();
    openNowPlaying();
  }
}, true);

const TABS = [ {
  id: "look",
  name: "Appearance",
  icon: "brush"
}, {
  id: "bg",
  name: "Background",
  icon: "image"
}, {
  id: "text",
  name: "Text & Lyrics",
  icon: "text"
}, {
  id: "sound",
  name: "Playback",
  icon: "speaker"
}, {
  id: "layout",
  name: "Layout",
  icon: "layout"
}, {
  id: "discord",
  name: "Discord",
  icon: "discord"
}, {
  id: "downloads",
  name: "Downloads",
  icon: "download"
}, {
  id: "account",
  name: "Account",
  icon: "account"
}, {
  id: "keys",
  name: "Shortcuts",
  icon: "keyboard"
} ];

let settingsTab = "look";

function openSettings(tab) {
  if (typeof tab === "string") settingsTab = tab;
  buildSettings();
  renderDownloads();
  refreshAccount();
  document.documentElement.classList.add("ct-settings-open");
  renderSettings();
}

function closeSettings() {
  document.documentElement.classList.remove("ct-settings-open");
}

const seg = (key, opts) => `<div class="ct-seg" data-key="${key}">${opts.map(([v, t]) => `<button data-val="${v}">${t}</button>`).join("")}</div>`;

const slider = (key, label, hint) => `<label class="ct-slider"><span><b>${label}</b><small>${hint}</small></span>\n  <input type="range" min="0" max="100" data-key="${key}"><output></output></label>`;

const toggle = (key, t, d) => `<label class="ct-toggle"><span><b>${t}</b><small>${d}</small></span><input type="checkbox" data-key="${key}"><i></i></label>`;

function buildSettings() {
  if ($("#ct-settings")) return;
  const el = document.createElement("div");
  el.id = "ct-settings";
  el.innerHTML = `<div class="ct-modal" role="dialog" aria-label="Customize Cloudtune">\n    <nav class="ct-rail">\n      <h2>Customize</h2>\n      ${TABS.map(t => `<button data-tab="${t.id}">${svg(t.icon)}<span>${t.name}</span></button>`).join("")}\n      <div class="ct-rail-foot">Changes apply instantly</div>\n    </nav>\n    <div class="ct-pane">\n      <button class="ct-icon-btn ct-close" data-set="close" title="Close (Esc)">${svg("close")}</button>\n\n      <section data-pane="look">\n        <h3>Theme</h3>\n        <div class="ct-themes"></div>\n        <div class="ct-share">\n          <div class="ct-share-row">\n            <span class="ct-share-ico">${svg("export")}</span>\n            <span><b>Share your look</b><small>Copies a code with the current theme, colors, font, corners, accent and background style. Send it to a friend and they paste it below.</small></span>\n            <button class="ct-btn" data-tact="export">${svg("copy")} Copy code</button>\n          </div>\n          <div class="ct-import">\n            <input type="text" placeholder="Paste a theme code here (cloudtune-theme:…)" spellcheck="false" autocomplete="off">\n            <button class="ct-btn ct-btn-ghost" data-tact="import-go">${svg("download")} Add theme</button>\n          </div>\n        </div>\n        <div class="ct-tweak">\n          <span><b>Want to tweak this theme?</b><small>Make an editable copy, change any color and it's saved as your own.</small></span>\n          <button class="ct-btn ct-btn-ghost" data-tact="dup">${svg("brush")} Customize a copy</button>\n        </div>\n        <div class="ct-editor">\n          <div class="ct-editor-head">\n            <input class="ct-theme-name" maxlength="32" spellcheck="false" aria-label="Theme name">\n            <button class="ct-btn ct-btn-ghost" data-tact="art" title="Build a palette from the current song's artwork">${svg("wand")} From artwork</button>\n            <button class="ct-btn ct-btn-ghost" data-tact="export" title="Copy a code you can share or paste back later">${svg("copy")} Copy code</button>\n            <button class="ct-btn ct-btn-ghost" data-tact="dup" title="Duplicate">${svg("plus")} Duplicate</button>\n            <button class="ct-icon-btn" data-tact="delete" title="Delete theme">${svg("trash")}</button>\n          </div>\n          <div class="ct-swatches">${THEME_COLORS.map(([k, n, h]) => `<label class="ct-swatch"><span class="ct-sw-chip"><input type="color" data-tcolor="${k}"></span><span><b>${n}</b><small>${h}</small></span><code></code></label>`).join("")}</div>\n          <p class="ct-note">Edits save automatically. Corners and font below are saved with this theme too.</p>\n        </div>\n        <h3>Accent color</h3>\n        <div class="ct-row">${seg("accent", [ [ "dynamic", "From artwork" ], [ "theme", "Theme color" ], [ "custom", "Pick my own" ] ])}\n          <label class="ct-color" title="Custom accent"><input type="color" data-key="accentColor"><span></span></label></div>\n        <h3>Font</h3>\n        <div class="ct-fonts">${FONTS.map(f => `<button class="ct-card ct-font-card" data-font="${f.id}"><span class="ct-font-sample" data-f="${f.id}">Aa</span><b>${f.name}</b><small>${f.desc}</small></button>`).join("")}</div>\n        <h3>Corners</h3>\n        <label class="ct-slider"><span><b>Roundness</b><small>Panels, cards and artwork</small></span><input type="range" min="0" max="24" data-key="radius" data-raw="1"><output></output></label>\n      </section>\n\n      <section data-pane="bg">\n        <h3>Background</h3>\n        <div class="ct-bgs">${BACKGROUNDS.map(b => `<button class="ct-card ct-bg-card" data-bgmode="${b.id}"><span class="ct-bg-prev" data-p="${b.id}"><i></i><i></i><i></i></span><b>${b.name}</b><small>${b.desc}</small></button>`).join("")}</div>\n        <div class="ct-glow-pick">\n          <span class="ct-image-text"><b>Glow colors</b><small>The light at the top of every page.</small></span>\n          ${seg("glowMode", [ [ "art", "From artwork" ], [ "accent", "Accent" ], [ "custom", "My colors" ] ])}\n          <div class="ct-glow-sws">${[ 0, 1, 2 ].map(i => `<label class="ct-color ct-glow-sw" title="Glow color ${i + 1}"><input type="color" data-glow="${i}"><span></span></label>`).join("")}<i class="ct-glow-sep"></i>${GLOW_SETS.map(([n, c]) => `<button class="ct-glow-set" data-glowset="${c.join(",")}" title="${n}" aria-label="${n}" style="background:linear-gradient(135deg, ${c.join(", ")})"></button>`).join("")}</div>\n        </div>\n        <div class="ct-image-pick">\n          <span class="ct-image-thumb"></span>\n          <span class="ct-image-text"><b>Your image</b><small>JPG, PNG or WebP. Big photos are resized automatically.</small></span>\n          <button class="ct-btn ct-btn-ghost" data-bgimg="pick">${svg("upload")} Choose image</button>\n          <button class="ct-icon-btn" data-bgimg="clear" title="Remove image">${svg("trash")}</button>\n          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>\n        </div>\n        <div class="ct-video-pick">\n          <div class="ct-vp-row">\n            <span class="ct-vp-ico">${svg("video")}</span>\n            <span class="ct-image-text"><b>Video file</b><small>MP4 or WebM from your PC. It plays muted and loops behind everything.</small></span>\n            <button class="ct-btn ct-btn-ghost" data-bgvid="pick">${svg("upload")} Choose video</button>\n            <input type="file" class="ct-vid-file" accept="video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov" hidden>\n          </div>\n          <div class="ct-vp-row">\n            <span class="ct-vp-ico ct-vp-yt">${svg("youtube")}</span>\n            <span class="ct-image-text"><b>YouTube video</b><small>Paste a link. It plays muted, looped and without controls. A few videos don't allow this and show an error instead.</small></span>\n          </div>\n          <div class="ct-acc-form ct-vp-form">\n            <input type="text" class="ct-yt-url" placeholder="https://www.youtube.com/watch?v=…" spellcheck="false" autocomplete="off">\n            <button class="ct-btn" data-bgvid="yt">Use video</button>\n          </div>\n          <div class="ct-vp-now"><span></span><button class="ct-icon-btn" data-bgvid="clear" title="Remove video">${svg("trash")}</button></div>\n          <div class="ct-vp-opts">
            <div class="ct-vp-line"><span class="ct-label">Loop</span><input type="text" class="ct-vp-time" data-vopt="start" placeholder="0:00" aria-label="Loop from" spellcheck="false"><span class="ct-vp-to">to</span><input type="text" class="ct-vp-time" data-vopt="end" placeholder="End" aria-label="Loop to" spellcheck="false"><small class="ct-vp-len"></small><button class="ct-btn ct-btn-ghost ct-vp-reset" data-bgvid="loop-reset">Whole video</button></div>
            <div class="ct-vp-line"><span class="ct-label">Speed</span><div class="ct-seg ct-vp-rate">${[ .5, .75, 1, 1.25, 1.5, 2 ].map(r => `<button data-vrate="${r}">${r}×</button>`).join("")}</div></div>
            <label class="ct-slider"><span><b>Zoom</b><small>Crop in to hide black bars, logos or burned-in subtitles</small></span><input type="range" min="100" max="200" data-vzoom="1"><output></output></label>
          </div>
          <p class="ct-note">Tip: videos look best with Background blur low and Dim around 40%. Your music always plays; the video is always muted.</p>\n        </div>\n        <h3>Frosted glass</h3>\n        ${slider("glass", "Glass", "How see-through the panels are")}\n        ${slider("bgBlur", "Background blur", "Soften the background behind the glass")}\n        ${slider("bgDim", "Dim", "Darken the background for readability")}\n      </section>\n\n      <section data-pane="text">\n        <h3>Title animation</h3>\n        <div class="ct-fx">${TEXT_FX.map(f => `<button class="ct-card ct-fx-card" data-fx="${f.id}"><span class="ct-fx-demo" data-fx-demo="${f.id}">Cloudtune</span><b>${f.name}</b></button>`).join("")}</div>\n        <h3>Lyrics</h3>\n        <div class="ct-toggles">${toggle("lyrics", "Show lyrics", "Synced lyrics in Now Playing when available")}</div>\n        <div class="ct-row ct-gap"><span class="ct-label">Style</span>${seg("lyricsStyle", [ [ "karaoke", "Karaoke" ], [ "focus", "Focus" ], [ "plain", "Simple" ] ])}</div>\n        <div class="ct-row ct-gap"><span class="ct-label">Size</span>${seg("lyricsSize", [ [ "m", "Medium" ], [ "l", "Large" ], [ "xl", "Huge" ] ])}</div>\n        <p class="ct-note">Lyrics come from LRCLIB, a free community lyrics database. Not every SoundCloud upload has a match.</p>\n      </section>\n\n      <section data-pane="sound">
        <h3>Dynamic volume</h3>
        <div class="ct-toggles">${toggle("volNorm", "Even out loudness", "Quiet songs are turned up and loud songs turned down so every track plays at the same level")}</div>
        <label class="ct-slider"><span><b>Target loudness</b><small>The level every song is brought to. −14 matches Spotify, −9 is club loud, −6 is as loud as it goes. SoundCloud's volume slider still works on top.</small></span><input type="range" min="-30" max="-6" step="1" data-key="loudTarget" data-fmt="lufs"><output></output></label>
        <label class="ct-slider"><span><b>Max boost</b><small>How far a quiet song may be turned up.</small></span><input type="range" min="0" max="24" step="1" data-key="maxBoost" data-fmt="db"><output></output></label>
        <div class="ct-toggles">${toggle("pushPeaks", "Louder quiet songs", "Boost quiet songs past their peaks and let the limiter catch them. Gets quiet tracks much louder; at very loud targets drums can sound a little squashed")}</div>
        <p class="ct-note ct-vol-now"></p>
        <p class="ct-note">Each song is measured while it plays, so the level of a new song can shift a little in its first seconds. Songs you've played before are remembered and start at the right level. Quiet songs are boosted up to your Max boost, but normally only as far as their peaks allow without distorting; turn on Louder quiet songs to go past that. Loud songs are simply turned down.</p>
        <h3>Smooth transitions</h3>
        <div class="ct-row"><span class="ct-label">Mode</span>${seg("transition", [ [ "off", "Off" ], [ "fade", "Fade out & in" ], [ "crossfade", "Crossfade" ], [ "automix", "Automix" ] ])}</div>
        <label class="ct-slider ct-gap"><span><b>Transition length</b><small>How long two songs overlap when crossfading, or how long the fade out takes.</small></span><input type="range" min="1" max="12" data-key="fadeSec" data-fmt="sec"><output></output></label>

        <p class="ct-note ct-xf-now"></p>
        <div class="ct-row ct-xf-copy"><button class="ct-btn ct-btn-ghost" data-xf="copy">${svg("copy")} Copy crossfade details</button><small>If crossfade isn't working, paste this to whoever is helping you.</small></div>
        <p class="ct-note"><b>Fade out &amp; in</b> lowers the end of each song and brings the next one up. <b>Crossfade</b> overlaps them: Cloudtune loads the start of the next song in your queue ahead of time and plays it under the end of the current one. <b>Automix</b> mixes like a DJ: it finds both songs' tempo and beats, speeds the next song up or down to match (without changing its pitch), drops it in on the bar, swaps the bass lines halfway and skips silent intros and quiet outros. When the tempos are too different or the beat isn't clear, it does a smooth crossfade on the beat instead. If a song can't be mixed at all (Go+ previews, ads, skipping, repeat one), it quietly uses the fade.</p>
      </section>

      <section data-pane="layout">\n        <h3>Layout</h3>\n        <div class="ct-toggles">\n          ${toggle("floatingPlayer", "Floating player bar", "Rounded, detached player like Comfy")}\n          ${toggle("simple", "Simple pages", "Hides comments, side panels and waveforms in lists, like Spotify")}\n          ${toggle("greeting", "Home greeting", "Good morning header and quick picks on Home")}\n          ${toggle("hideClutter", "Hide clutter", "Removes upsells, app banners and footers")}\n          ${toggle("motion", "Animations", "Page transitions, hover lifts and fades")}\n        </div>\n      </section>\n\n      <section data-pane="discord">\n        <p class="ct-offline-note">You're offline, so your Discord status is paused. It picks up again by itself when you reconnect.</p>\n        <h3>Discord status</h3>\n        <div class="ct-rpc"></div>\n        <div class="ct-toggles">\n          ${toggle("discord", "Show what I'm listening to", "Your Discord profile shows the song, artist and artwork as Listening to Cloudtune")}\n          ${toggle("discordPaused", "Keep it while paused", "Leave the song on your status when you pause instead of clearing it")}\n          ${toggle("discordButton", "Listen button", "Adds a Listen on SoundCloud button so friends can open the track")}\n        </div>\n        <h3>Setup</h3>\n        <div class="ct-rpc-setup">\n          <p class="ct-rpc-lead">Discord only shows an app on your profile after you register it once. It's free, takes about two minutes and you only do it once.</p>\n          <ol class="ct-acc-steps">\n            <li>Click <b>Open Discord Developer Portal</b> below and log in with your Discord account.</li>\n            <li>Click <b>New Application</b> in the top right.</li>\n            <li>Name it <b>Cloudtune</b>, tick the box to agree to Discord's terms and click <b>Create</b>. Friends see this name after <i>Listening to</i>.</li>\n            <li>You land on <b>General Information</b>. Find <b>Application ID</b> and click <b>Copy</b> under it. It's a long number like 1234567890123456789.</li>\n            <li>Paste it below and click <b>Connect</b>. Keep the Discord app open on this PC.</li>\n          </ol>\n          <div class="ct-rpc-form">\n            <button class="ct-btn ct-btn-ghost" data-rpc="portal">${svg("discord")} Open Discord Developer Portal</button>\n          </div>\n          <div class="ct-acc-form ct-rpc-form">\n            <input type="text" class="ct-rpc-id" placeholder="Paste your Application ID" spellcheck="false" autocomplete="off">\n            <button class="ct-btn" data-rpc="save">Connect</button>\n            <button class="ct-icon-btn" data-rpc="clear" title="Remove ID">${svg("trash")}</button>\n          </div>\n          <div class="ct-acc-msg ct-rpc-msg" role="status"></div>\n          <p class="ct-note">You don't need a bot, a token or a secret key, only the Application ID. Ignore the other pages in the portal too: App Verification, Bot and OAuth2 are only for bots, and your status works without them. Optional: upload an icon under <b>Rich Presence</b> → <b>Art Assets</b> in the portal. Song artwork shows either way.</p>\n        </div>\n        <p class="ct-note">If friends can't see it: in Discord go to Settings → Activity Privacy and turn on <b>Share your detected activities with others</b>. The Listen button only shows for other people, not on your own profile.</p>\n      </section>\n\n      <section data-pane="downloads">
        <p class="ct-offline-note">You're offline. You can play and delete downloads; downloading new songs, playlists or likes needs internet.</p>
        <h3>Offline listening</h3>
        <div class="ct-dl-top"><span><b>Downloads</b><small class="ct-dl-sum"></small></span>
          <button class="ct-btn ct-btn-ghost" data-dl="likes">${svg("heart")} Download my likes</button>
          <button class="ct-btn" data-dl="open">${svg("download")} Open offline library</button></div>
        <h3>Playlists &amp; likes</h3>
        <div class="ct-dl-lists"></div>
        <div class="ct-dl-songs-head"><b></b><input type="search" class="ct-dl-filter" placeholder="Search downloads" spellcheck="false"><button class="ct-btn ct-btn-ghost ct-dl-delall" data-dl="all">${svg("trash")} Delete all</button></div>
        <div class="ct-dl-list"></div>
        <p class="ct-note">Save a single song with the download button in the player bar, or a whole playlist, album or your likes with the Download button on its page. Downloading a playlist again only adds its new songs. Deleting a playlist keeps songs that are also in your likes, another saved playlist, or saved on their own. Without internet, Cloudtune opens your offline library automatically.</p>
        <p class="ct-note">Downloads are encrypted (AES-256) with a key locked to your Windows account, so they only play inside Cloudtune on this PC. Songs SoundCloud copy-protects, and Go+ previews, are never saved.</p>
      </section>\n\n      <section data-pane="account">\n        <p class="ct-offline-note">You're offline. Signing in and out needs internet; your account is still saved and works again when you reconnect.</p>\n        <h3>Account</h3>\n        <div class="ct-account"></div>\n      </section>\n\n      <section data-pane="keys">\n        <h3>Shortcuts</h3>\n        <div class="ct-keys">\n          <span><kbd>Space</kbd> Play / pause</span><span><kbd>F</kbd> Now Playing</span>\n          <span><kbd>Y</kbd> Lyrics</span><span><kbd>Ctrl</kbd><kbd>K</kbd> Search</span>\n          <span><kbd>Ctrl</kbd><kbd>B</kbd> Collapse sidebar</span><span><kbd>Ctrl</kbd><kbd>,</kbd> (comma) Customize</span>\n          <span><kbd>Shift</kbd><kbd>←</kbd><kbd>→</kbd> Prev / next</span><span><kbd>L</kbd> Like track</span>\n          <span><kbd>Ctrl</kbd><kbd>0</kbd> Reset zoom</span><span><kbd>F11</kbd> Full screen</span>\n        </div>\n      </section>\n    </div></div>`;
  const fileInput = $("input[type=file]", el);
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files[0];
    fileInput.value = "";
    if (!f) return;
    const url = await fileToDataUrl(f).catch(() => null);
    if (url && await ipcRenderer.invoke("ct:bg-save", url)) {
      customBg = url;
      settings.background = "image";
      saveSettings();
    }
  });
  el.addEventListener("click", e => {
    if (e.target === el || e.target.closest('[data-set="close"]')) return closeSettings();
    const t = e.target.closest("[data-tab]");
    if (t) {
      settingsTab = t.dataset.tab;
      renderSettings();
      return;
    }
    const acc = e.target.closest("[data-acc]");
    if (acc) return accountAction(acc.dataset.acc);
    const rb = e.target.closest("[data-rpc]");
    if (rb) return discordAction(rb.dataset.rpc);
    const th = e.target.closest("[data-theme]");
    if (th) return selectTheme(th.dataset.theme);
    const ta = e.target.closest("[data-tact]");
    if (ta) return themeAction(ta.dataset.tact);
    const fo = e.target.closest("[data-font]");
    if (fo) {
      settings.font = fo.dataset.font;
      saveSettings();
      return;
    }
    const fx = e.target.closest("[data-fx]");
    if (fx) {
      settings.textFx = fx.dataset.fx;
      saveSettings();
      replayFx(fx);
      return;
    }
    const bm = e.target.closest("[data-bgmode]");
    if (bm) {
      if (bm.dataset.bgmode === "image" && !customBg) return fileInput.click();
      settings.background = bm.dataset.bgmode;
      saveSettings();
      return;
    }
    if (e.target.closest('[data-xf="copy"]')) return copyXfDetails();
    if (e.target.closest("[data-dl], [data-dl-update], [data-dl-cancel], [data-dl-remove-list], [data-dl-remove]")) return void downloadsAction(e.target);
    const bv = e.target.closest("[data-bgvid]");
    if (bv) return videoAction(bv.dataset.bgvid);
    const vr = e.target.closest("[data-vrate]");
    if (vr) {
      if (!settings.bgVideo) return;
      settings.bgVideo = { ...settings.bgVideo, rate: +vr.dataset.vrate };
      return saveSettings();
    }
    const bi = e.target.closest("[data-bgimg]");
    if (bi) {
      if (bi.dataset.bgimg === "pick") return fileInput.click();
      ipcRenderer.invoke("ct:bg-clear");
      customBg = null;
      if (settings.background === "image") settings.background = "artwork";
      saveSettings();
      return;
    }
    const gs = e.target.closest("[data-glowset]");
    if (gs) {
      settings.glowColors = gs.dataset.glowset.split(",");
      settings.glowMode = "custom";
      saveSettings();
      renderSettings();
      return;
    }
    const sg = e.target.closest(".ct-seg button");
    if (sg && sg.parentElement.dataset.key === "transition") {
      settings.fade = sg.dataset.val !== "off";
      if (settings.fade) settings.fadeMode = sg.dataset.val;
      saveSettings();
    } else if (sg) {
      settings[sg.parentElement.dataset.key] = sg.dataset.val;
      saveSettings();
    }
  });
  el.addEventListener("input", e => {
    if (e.target.dataset.vzoom) {
      if (settings.bgVideo) settings.bgVideo = { ...settings.bgVideo, zoom: +e.target.value };
      saveSettings();
      return;
    }
    const t = customTheme();
    if (t && e.target.dataset.tcolor) {
      t.c[e.target.dataset.tcolor] = e.target.value;
      saveSettings();
      return;
    }
    if (t && e.target.matches(".ct-theme-name")) {
      t.name = e.target.value.slice(0, 32);
      saveSettings();
      return;
    }
    if (e.target.dataset.glow !== undefined) {
      settings.glowColors = (Array.isArray(settings.glowColors) ? settings.glowColors : DEFAULTS.glowColors).slice();
      settings.glowColors[+e.target.dataset.glow] = e.target.value;
      settings.glowMode = "custom";
      e.target.nextElementSibling.style.background = e.target.value;
      saveSettings();
      return;
    }
    const k = e.target.dataset.key;
    if (!k) return;
    if (e.target.type === "range") {
      settings[k] = +e.target.value;
      saveSettings();
    }
    if (e.target.type === "color") {
      settings.accentColor = e.target.value;
      settings.accent = "custom";
      saveSettings();
    }
  });
  el.addEventListener("change", e => {
    const k = e.target.dataset.key;
    if (k && e.target.type === "checkbox") {
      settings[k] = e.target.checked;
      saveSettings();
    }
    if (e.target.dataset.vopt && settings.bgVideo) {
      const which = e.target.dataset.vopt, t = parseTime(e.target.value), v = { ...settings.bgVideo };
      if (t === null) {
        e.target.value = v[which] ? fmtTime(v[which]) : "";
        return showToast({ icon: "video", title: "Use minutes:seconds", sub: "For example 1:30 or 0:45. Leave it empty to use the start or end of the video." });
      }
      v[which] = t || 0;
      if (v.end && v.end <= (v.start || 0)) {
        e.target.value = v[which] ? fmtTime(v[which]) : "";
        return showToast({ icon: "video", title: "The loop has to end after it starts", sub: `It starts at ${fmtTime(v.start || 0)}, so pick an end time after that.` });
      }
      if (videoLength && v[which] >= videoLength) v[which] = which === "end" ? 0 : v[which];
      settings.bgVideo = v;
      saveSettings();
      return;
    }
    if (k && e.target.type === "text") {
      settings[k] = e.target.value.trim();
      saveSettings();
    }
    if (e.target.matches(".ct-theme-name") && customTheme() && !customTheme().name.trim()) {
      customTheme().name = "Untitled theme";
      saveSettings();
    }
  });
  $(".ct-yt-url", el).addEventListener("keydown", e => {
    if (e.key === "Enter") videoAction("yt");
  });
  const vidInput = $(".ct-vid-file", el);
  vidInput.addEventListener("change", async () => {
    const f = vidInput.files[0];
    vidInput.value = "";
    if (!f) return;
    const src = webUtils && webUtils.getPathForFile ? webUtils.getPathForFile(f) : "";
    if (!src) return showToast({ icon: "video", title: "Couldn't read that file", sub: "Pick a video saved on this PC." });
    showToast({ icon: "video", title: "Adding your video…", sub: f.size > 200 * 1024 * 1024 ? "It's a big file, so this can take a moment." : "", ms: 6e4 });
    const res = await ipcRenderer.invoke("ct:video-save", src);
    if (!res || !res.ok) return showToast({ icon: "video", title: "Couldn't add that video", sub: res && res.error === "size" ? "It's over 2 GB. Pick a shorter or smaller video." : res && res.error === "type" ? "Use an MP4, WebM or MOV file." : "Copying it failed. Check the file isn't open in another app." });
    settings.bgVideo = { src: "file", name: res.name, v: res.v };
    settings.background = "video";
    saveSettings();
    showToast({ icon: "checkCircle", title: "Video background on", sub: res.name, ms: 2500 });
  });
  $(".ct-dl-filter", el).addEventListener("input", e => {
    dlFilter = e.target.value;
    renderDownloads();
  });
  $(".ct-rpc-id", el).addEventListener("keydown", e => {
    if (e.key === "Enter") discordAction("save");
  });
  $(".ct-import input", el).addEventListener("keydown", e => {
    if (e.key === "Enter") themeAction("import-go");
  });
  document.body.appendChild(el);
}

function selectTheme(id) {
  const t = customTheme(id), b = THEMES.find(x => x.id === id);
  if (!t && !b) return;
  settings.theme = id;
  settings.radius = t ? t.radius : b.radius;
  if (t && t.font) settings.font = t.font;
  saveSettings();
}

// The colors currently on screen, so a copy of a built-in theme starts out identical to it.
function currentColors() {
  const t = customTheme();
  if (t) return {
    ...t.c
  };
  const cs = getComputedStyle(document.documentElement), v = n => toHex(cs.getPropertyValue(n));
  return {
    bg: v("--ct-bg"),
    panel: v("--ct-panel"),
    hi: v("--ct-hi"),
    text: v("--ct-text"),
    sub: v("--ct-sub"),
    accent: v("--ct-theme-accent")
  };
}

function uniqueName(base) {
  const names = new Set(settings.customThemes.map(t => t.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

const ACCENT_CODES = { d: "dynamic", t: "theme", c: "custom" };

// Settings a shared code may carry besides the theme itself. The custom background picture is
// never shared (it's a local file), so an "image" background arrives as artwork instead.
function lookFrom(data) {
  const look = {}, int = (v, lo, hi) => Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : undefined;
  if (ACCENT_CODES[data.a]) look.accent = ACCENT_CODES[data.a];
  if (/^[0-9a-f]{6}$/i.test(data.ac || "")) look.accentColor = "#" + data.ac.toLowerCase();
  if (BACKGROUNDS.some(b => b.id === data.b)) look.background = data.b === "image" || data.b === "video" ? "artwork" : data.b;
  if (TEXT_FX.some(f => f.id === data.x)) look.textFx = data.x;
  for (const [k, key] of [ [ "g", "glass" ], [ "bl", "bgBlur" ], [ "dm", "bgDim" ] ]) {
    const v = int(data[k], 0, 100);
    if (v !== undefined) look[key] = v;
  }
  return look;
}

function addTheme(t) {
  if (settings.customThemes.length >= 40) {
    showToast({ icon: "palette", title: "Theme limit reached", sub: "Delete a theme you no longer use to make room." });
    return null;
  }
  const theme = {
    id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: uniqueName(String(t.name || "My theme").trim().slice(0, 32) || "My theme"),
    c: t.c,
    radius: Math.max(0, Math.min(24, Math.round(+t.radius))) || 0,
    font: FONTS.some(f => f.id === t.font) ? t.font : settings.font
  };
  settings.customThemes = [ ...settings.customThemes, theme ];
  if (t.look) Object.assign(settings, t.look);
  selectTheme(theme.id);
  return theme;
}

const THEME_CODE = "cloudtune-theme:";

const ACCENT_KEYS = { dynamic: "d", theme: "t", custom: "c" };

function exportTheme(t) {
  const data = {
    n: t.name,
    c: THEME_COLORS.map(([k]) => t.c[k].slice(1)).join(""),
    r: t.radius,
    f: t.font,
    a: ACCENT_KEYS[settings.accent],
    ac: settings.accentColor.slice(1),
    b: settings.background,
    g: settings.glass,
    bl: settings.bgBlur,
    dm: settings.bgDim,
    x: settings.textFx
  };
  return THEME_CODE + btoa(unescape(encodeURIComponent(JSON.stringify(data))));
}

function importTheme(code) {
  code = String(code || "").trim();
  const at = code.indexOf(THEME_CODE);
  if (at > 0) code = code.slice(at);
  let data;
  try {
    data = JSON.parse(decodeURIComponent(escape(atob(code.replace(THEME_CODE, "").replace(/[^A-Za-z0-9+/=]/g, "")))));
  } catch {
    return null;
  }
  const hex = String(data && data.c || "");
  if (!/^[0-9a-f]{36}$/i.test(hex)) return null;
  const c = {};
  THEME_COLORS.forEach(([k], i) => {
    c[k] = "#" + hex.slice(i * 6, i * 6 + 6).toLowerCase();
  });
  return {
    name: data.n,
    c: c,
    radius: data.r,
    font: data.f,
    look: lookFrom(data)
  };
}

function addFromCode(code) {
  const data = importTheme(code);
  if (!data) {
    showToast({ icon: "palette", title: "That isn't a theme code", sub: "Paste the whole code, starting with cloudtune-theme:" });
    return false;
  }
  if (!addTheme(data)) return false;
  showToast({ icon: "checkCircle", title: `Added "${customTheme().name}"`, sub: "It's in Customize → Appearance under Your themes.", ms: 3500 });
  return true;
}

// Pasting a code anywhere in the app (outside a text box) offers to add it.
document.addEventListener("paste", e => {
  if (!booted || typing()) return;
  const text = (e.clipboardData && e.clipboardData.getData("text") || "").trim();
  if (!text.includes(THEME_CODE)) return;
  const data = importTheme(text);
  if (!data) return;
  e.preventDefault();
  showToast({
    icon: "palette",
    title: `Theme code: "${String(data.name || "Shared theme").slice(0, 32)}"`,
    sub: "Someone shared a Cloudtune look. Add it to your themes?",
    action: { label: "Add theme", run: () => addFromCode(text) },
    ms: 12e3
  });
}, true);

// Dark palette in the hue of the current artwork, with its most vivid color as the accent.
async function artworkPalette() {
  const p = readPlayer();
  const col = p.art ? await ipcRenderer.invoke("ct:color", p.art) : null;
  if (!col) return null;
  const [h, s] = rgbToHsl(col.r, col.g, col.b), tint = col.vivid ? Math.min(s, .6) : 0;
  return {
    bg: hslToHex(h, tint * .55, .055),
    panel: hslToHex(h, tint * .45, .1),
    hi: hslToHex(h, tint * .4, .165),
    text: hslToHex(h, tint * .3, .96),
    sub: hslToHex(h, tint * .25, .7),
    accent: col.vivid ? hslToHex(h, Math.max(s, .6), .66) : "#e0e0e0"
  };
}

let deletedTheme = null;

async function themeAction(act) {
  const el = $("#ct-settings"), t = customTheme(), imp = $(".ct-share", el);
  if (act === "new") {
    addTheme({ name: "My theme", c: currentColors(), radius: settings.radius, font: settings.font });
    requestAnimationFrame(() => $(".ct-theme-name", el).select());
  } else if (act === "dup") {
    const src = t || THEMES.find(x => x.id === settings.theme);
    addTheme({ name: src ? `${src.name} copy` : "My theme", c: currentColors(), radius: settings.radius, font: settings.font });
  } else if (act === "import") {
    imp.scrollIntoView({ behavior: "smooth", block: "center" });
    $("input", imp).focus();
  } else if (act === "import-go") {
    const input = $("input", imp);
    if (addFromCode(input.value)) input.value = "";
  } else if (act === "export") {
    const b = THEMES.find(x => x.id === settings.theme);
    const code = exportTheme(t || { name: b ? b.name : "My theme", c: currentColors(), radius: settings.radius, font: settings.font });
    try {
      await navigator.clipboard.writeText(code);
      showToast({ icon: "copy", title: "Theme code copied", sub: "Paste it to a friend. They paste it into Cloudtune to get your exact look.", ms: 4e3 });
    } catch {
      $("input", imp).value = code;
      $("input", imp).select();
      showToast({ icon: "copy", title: "Copy the code from the box", sub: "Cloudtune couldn't reach the clipboard, so the code is selected for you to copy." });
    }
  } else if (!t) return;
  else if (act === "art") {
    const pal = await artworkPalette();
    if (!pal) return showToast({ icon: "wand", title: "Play something first", sub: "The palette is made from the current song's artwork." });
    Object.assign(t.c, pal);
    saveSettings();
  } else if (act === "delete") {
    const i = settings.customThemes.indexOf(t);
    deletedTheme = { t: t, i: i };
    settings.customThemes = settings.customThemes.filter(x => x !== t);
    selectTheme("midnight");
    showToast({
      icon: "trash",
      title: `Deleted "${t.name}"`,
      action: {
        label: "Undo",
        run: () => {
          if (!deletedTheme) return;
          settings.customThemes.splice(Math.min(deletedTheme.i, settings.customThemes.length), 0, deletedTheme.t);
          selectTheme(deletedTheme.t.id);
          deletedTheme = null;
        }
      },
      ms: 8e3
    });
  }
}

const themeCard = (id, name, desc, sw, radius, extra = "") => `
    <button class="ct-theme ${settings.theme === id ? "on" : ""} ${extra}" data-theme="${esc(id)}">
      <span class="ct-theme-prev" style="--a:${sw[0]};--b:${sw[1]};--c:${sw[2]};--d:${sw[3]};--r:${radius / 3}px"><i></i><i></i><i></i></span>
      <b>${esc(name)}</b><small>${esc(desc)}</small>
    </button>`;

function renderThemes(el) {
  const t = customTheme();
  const html = THEMES.map(x => themeCard(x.id, x.name, x.desc, x.sw, x.radius)).join("") +
    settings.customThemes.map(x => themeCard(x.id, x.name, "Your theme", [ x.c.bg, x.c.panel, x.c.accent, x.c.sub ], x.radius, "ct-mine")).join("") +
    `<button class="ct-theme ct-theme-add" data-tact="new"><span class="ct-theme-prev">${svg("plus")}</span><b>New theme</b><small>Start from the current look</small></button>` +
    `<button class="ct-theme ct-theme-add" data-tact="import"><span class="ct-theme-prev">${svg("download")}</span><b>Import</b><small>Paste a code from a friend</small></button>`;
  const grid = $(".ct-themes", el);
  if (grid.dataset.html !== html) {
    grid.dataset.html = html;
    grid.innerHTML = html;
  }
  el.classList.toggle("ct-editing", !!t);
  if (!t) return;
  const name = $(".ct-theme-name", el);
  if (document.activeElement !== name) name.value = t.name;
  $$("[data-tcolor]", el).forEach(i => {
    const v = t.c[i.dataset.tcolor];
    if (i.value !== v) i.value = v;
    i.parentElement.style.background = v;
    i.closest(".ct-swatch").querySelector("code").textContent = v.toUpperCase();
  });
}

function discordAction(act) {
  const el = $("#ct-settings"), input = $(".ct-rpc-id", el), msg = $(".ct-rpc-msg", el);
  if (act === "portal") return ipcRenderer.invoke("ct:discord-portal");
  if (act === "clear") {
    input.value = "";
    settings.discordClientId = "";
    msg.textContent = "";
    return saveSettings();
  }
  const id = input.value.replace(/\s+/g, "");
  if (!/^\d{15,25}$/.test(id)) {
    msg.textContent = /[a-f]/i.test(id) && id.length >= 32 ? "That looks like the Public Key. Copy the Application ID instead: it's only numbers." : "That doesn't look like an Application ID. It's a long number with only digits, like 1234567890123456789.";
    msg.className = "ct-acc-msg ct-rpc-msg err";
    return;
  }
  input.value = id;
  msg.textContent = "Connecting to Discord…";
  msg.className = "ct-acc-msg ct-rpc-msg";
  settings.discordClientId = id;
  settings.discord = true;
  discordSent = "";
  saveSettings();
  // The first answer from Discord usually takes a second or two.
  for (const ms of [ 1500, 4e3 ]) setTimeout(async () => {
    discordStatus = await ipcRenderer.invoke("ct:discord-status");
    renderDiscord();
  }, ms);
}

function discordProblem(err) {
  if (!err) return [ "wait", "Connecting…", "Cloudtune keeps trying in the background." ];
  if (/No Discord application ID/.test(err)) return [ "setup", "Needs a one-time setup", "Follow the steps below to register Cloudtune with Discord." ];
  if (/isn't running/.test(err)) return [ "wait", "Waiting for Discord", "Open the Discord app on this PC and Cloudtune connects by itself." ];
  if (/client.?id/i.test(err)) return [ "err", "Discord didn't accept that ID", "Copy the Application ID again from the developer portal and click Connect." ];
  return [ "err", "Discord error", err ];
}

function renderDiscord() {
  const box = $("#ct-settings .ct-rpc");
  if (!box) return;
  const s = discordStatus || {}, p = readPlayer();
  const state = !settings.discord ? [ "off", "Off", "Your Discord status won't show what you play." ] :
    s.connected ? [ "on", s.user ? `Connected as ${s.user}` : "Connected", p.has ? p.playing || settings.discordPaused ? "Friends can see what you're listening to right now." : "Paused, so nothing is shown. Press play to show it again." : "Play a song and it shows up on your profile." ] :
    discordProblem(s.error);
  const setup = $("#ct-settings .ct-rpc-setup"), input = $(".ct-rpc-id", setup), msg = $(".ct-rpc-msg", setup);
  if (!input.dataset.filled) {
    input.dataset.filled = "1";
    input.value = settings.discordClientId || "";
  }
  setup.classList.toggle("done", !!s.connected);
  if (s.connected && msg.textContent) msg.textContent = "";
  else if (state[0] === "err" && settings.discordClientId) {
    msg.textContent = state[2];
    msg.className = "ct-acc-msg ct-rpc-msg err";
  }
  const art = p.art ? `<span class="ct-rpc-art" style="background-image:url('${esc(p.art)}')"></span>` : `<span class="ct-rpc-art ct-rpc-noart">${svg("vinyl")}</span>`;
  box.innerHTML = `<div class="ct-rpc-state" data-s="${state[0]}"><span class="ct-acc-dot"></span><span><b>${esc(state[1])}</b><small>${esc(state[2])}</small></span></div>
    <div class="ct-rpc-card ${settings.discord ? "" : "dim"}">
      <small class="ct-rpc-kicker">Listening to Cloudtune</small>
      <div class="ct-rpc-body">${art}<span><b>${esc(p.title || "Song title")}</b><small>${esc(p.artist ? "by " + p.artist : "by Artist")}</small></span></div>
      ${settings.discordButton ? `<span class="ct-rpc-btn">Listen on SoundCloud</span>` : ""}
    </div>`;
}

setInterval(async () => {
  const el = $("#ct-settings");
  if (!el || settingsTab !== "discord" || !document.documentElement.classList.contains("ct-settings-open")) return;
  discordStatus = await ipcRenderer.invoke("ct:discord-status");
  renderDiscord();
}, 2e3);

async function videoAction(act) {
  const el = $("#ct-settings");
  if (act === "loop-reset") {
    if (settings.bgVideo) settings.bgVideo = { ...settings.bgVideo, start: 0, end: 0 };
    return saveSettings();
  }
  if (act === "pick") return $(".ct-vid-file", el).click();
  if (act === "clear") {
    if (settings.bgVideo && settings.bgVideo.src === "file") ipcRenderer.invoke("ct:video-clear");
    settings.bgVideo = null;
    if (settings.background === "video") settings.background = "artwork";
    return saveSettings();
  }
  const input = $(".ct-yt-url", el), yt = parseYouTube(input.value);
  if (!yt) return showToast({ icon: "youtube", title: "That isn't a YouTube link", sub: "Copy the link from the address bar or the Share button, like youtube.com/watch?v=… or youtu.be/…" });
  if (settings.bgVideo && settings.bgVideo.src === "file") ipcRenderer.invoke("ct:video-clear");
  settings.bgVideo = { src: "youtube", id: yt.id, start: yt.start };
  ipcRenderer.invoke("ct:yt-thumb", yt.id);
  settings.background = "video";
  input.value = "";
  saveSettings();
}

const EQ_LABELS = [ "60", "250", "1k", "4k", "12k" ];

const EQ_PRESETS = [ [ "flat", "Flat", [ 0, 0, 0, 0, 0 ] ], [ "bass", "Bass boost", [ 6, 3, 0, 0, 0 ] ], [ "lessbass", "Less bass", [ -6, -3, 0, 0, 0 ] ], [ "vocal", "Vocal", [ -2, -1, 3, 3, 1 ] ], [ "treble", "Treble", [ 0, 0, 0, 3, 6 ] ], [ "loud", "Loudness", [ 5, 1, -1, 1, 4 ] ], [ "warm", "Warm", [ 3, 2, 0, -1, -3 ] ], [ "bright", "Bright", [ -1, 0, 1, 3, 5 ] ] ];

function buildEq() {
  let el = $("#ct-eq");
  if (el) return el;
  el = document.createElement("div");
  el.id = "ct-eq";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Equalizer");
  el.innerHTML = `<div class="ct-eq-head"><b>Equalizer</b><button class="ct-eq-reset" data-eq="flat" title="Reset to flat">Reset</button></div>
    <div class="ct-eq-presets">${EQ_PRESETS.map(([id, name]) => `<button data-eq="${id}">${name}</button>`).join("")}<button data-eq="custom" class="ct-eq-custom" tabindex="-1">Custom</button></div>
    <div class="ct-eq-bands">${EQ_LABELS.map((l, i) => `<label class="ct-eq-band"><output>0</output><input type="range" min="-12" max="12" step="1" data-band="${i}" aria-label="${l} Hz"><span>${l}</span></label>`).join("")}</div>
    <p class="ct-eq-note">Hz · dB. Applies to everything you play, including Automix transitions.</p>`;
  el.addEventListener("click", e => {
    e.stopPropagation();
    const b = e.target.closest("[data-eq]");
    if (!b || b.dataset.eq === "custom") return;
    const pr = EQ_PRESETS.find(x => x[0] === b.dataset.eq);
    settings.eq = [ ...pr[2] ];
    settings.eqPreset = pr[0];
    saveSettings();
    renderEq();
  });
  el.addEventListener("input", e => {
    const i = e.target.dataset.band;
    if (i === undefined) return;
    settings.eq = settings.eq.map((v, k) => k === +i ? +e.target.value : v);
    const match = EQ_PRESETS.find(p => p[2].every((v, k) => v === settings.eq[k]));
    settings.eqPreset = match ? match[0] : "custom";
    saveSettings();
    renderEq();
  });
  el.addEventListener("dblclick", e => {
    const inp = e.target.closest(".ct-eq-band") && $("input", e.target.closest(".ct-eq-band"));
    if (!inp) return;
    inp.value = 0;
    inp.dispatchEvent(new Event("input", { bubbles: true }));
  });
  document.body.appendChild(el);
  return el;
}

function renderEq() {
  const el = $("#ct-eq");
  if (!el) return;
  $$("[data-eq]", el).forEach(b => b.classList.toggle("on", b.dataset.eq === settings.eqPreset));
  $(".ct-eq-custom", el).hidden = settings.eqPreset !== "custom";
  $$(".ct-eq-band", el).forEach((lab, i) => {
    const inp = $("input", lab), v = settings.eq[i] || 0;
    if (document.activeElement !== inp) inp.value = v;
    inp.style.setProperty("--v", (v + 12) / 24 * 100 + "%");
    $("output", lab).textContent = (v > 0 ? "+" : "") + v;
  });
}

function toggleEq(btn) {
  const el = buildEq();
  if (el.classList.contains("show")) return closeEq();
  renderEq();
  const r = btn.getBoundingClientRect();
  el.classList.add("show");
  const w = el.offsetWidth;
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  el.style.bottom = innerHeight - r.top + 12 + "px";
}

function closeEq() {
  const el = $("#ct-eq");
  if (el) el.classList.remove("show");
}

document.addEventListener("click", e => {
  if (!e.target.closest("#ct-eq, .ct-eq-btn")) closeEq();
}, true);

window.addEventListener("keydown", e => {
  if (e.key === "Escape" && $("#ct-eq.show")) {
    closeEq();
    e.stopPropagation();
  }
}, true);

// ---- Offline downloads ----
// Songs, playlists and likes are saved encrypted by the main process (src/offline.js).
const dlState = { path: "", state: "none", pct: 0 };
const listJobs = {};

function renderDlButton() {
  const b = $(".ct-dl-btn");
  if (!b) return;
  b.dataset.state = dlState.state;
  b.style.setProperty("--p", (dlState.pct || 0) + "%");
  b.title = dlState.state === "done" ? "Downloaded: plays without internet (click to remove)" : dlState.state === "working" ? `Downloading… ${dlState.pct || 0}%` : "Download for offline listening";
}

async function syncDownloadState(p) {
  if (!p.titleHref || p.titleHref === dlState.path) return;
  dlState.path = p.titleHref;
  dlState.state = "none";
  renderDlButton();
  const st = await ipcRenderer.invoke("ct:dl-status", [ p.titleHref ]).catch(() => ({}));
  if (dlState.path === p.titleHref) {
    dlState.state = st[p.titleHref] || "none";
    renderDlButton();
  }
}

async function downloadCurrent() {
  const p = readPlayer();
  if (!p.has || !p.titleHref) return showToast({ icon: "download", title: "Nothing playing", sub: "Play a song, then download it." });
  if (dlState.state === "working") return;
  if (dlState.state === "done") {
    const { songs } = await ipcRenderer.invoke("ct:dl-list");
    const entry = songs.find(x => x.path === p.titleHref.replace(/\/$/, ""));
    return showToast({
      icon: "checkCircle",
      title: "Downloaded",
      sub: `"${p.title}" plays without internet from Downloads.`,
      action: entry ? { label: "Remove", run: async () => {
        await ipcRenderer.invoke("ct:dl-remove", entry.id);
        dlState.path = "";
        syncDownloadState(readPlayer());
        renderDownloads();
      } } : null,
      ms: 6e3
    });
  }
  dlState.state = "working";
  dlState.pct = 0;
  renderDlButton();
  ipcRenderer.invoke("ct:dl-start", p.titleHref);
}

// Which page-level collection (playlist/album or your likes) the current page is, if any.
function pageCollection() {
  const path = curPath().replace(/\/$/, "");
  if (/^\/you\/likes$/.test(path)) return { what: "likes", key: "likes", label: "likes" };
  if (/^\/[^/]+\/sets\/[^/]+$/.test(path) && !/^\/(discover|you|search)\//.test(path)) return { what: path, key: "list:" + path, label: "playlist" };
  return null;
}

let pageDl = { key: "", state: "none" };

async function syncPageDownload() {
  const c = pageCollection();
  let b = $("#ct-page-dl");
  if (!c) {
    b && b.remove();
    pageDl.key = "";
    return;
  }
  if (!b) {
    b = document.createElement("button");
    b.id = "ct-page-dl";
    b.addEventListener("click", () => {
      const cc = pageCollection();
      if (!cc) return;
      if (listJobs[cc.key] && listJobs[cc.key].state === "working") {
        ipcRenderer.invoke("ct:dl-list-cancel", cc.key);
        return;
      }
      listJobs[cc.key] = { state: "working", done: 0, total: 0 };
      renderPageDl();
      ipcRenderer.invoke("ct:dl-list-start", cc.what);
    });
    document.body.appendChild(b);
  }
  if (pageDl.key !== c.key) {
    pageDl.key = c.key;
    const st = await ipcRenderer.invoke("ct:dl-status", [ c.what === "likes" ? "/you/likes" : c.what ]).catch(() => ({}));
    pageDl.state = Object.values(st)[0] || "none";
  }
  renderPageDl();
}

function renderPageDl() {
  const b = $("#ct-page-dl"), c = pageCollection();
  if (!b || !c) return;
  const j = listJobs[c.key], working = j && j.state === "working";
  const saved = pageDl.state === "done";
  b.dataset.state = working ? "working" : saved ? "done" : "none";
  b.innerHTML = working ? `<i class="ct-spin"></i><span>${j.total ? `Saving ${j.done}/${j.total}` : "Getting songs…"}</span>` : saved ? svg("checkCircle") : `${svg("download")}<span>Download ${c.label}</span>`;
  b.title = working ? "Click to stop" : saved ? `Downloaded. Click to add any new songs in this ${c.label}.` : `Save every song in this ${c.label} for offline listening`;
}

ipcRenderer.on("ct:dl", (_e, d) => {
  if (!booted) return;
  if (d.list) {
    listJobs[d.list] = d;
    if (d.state !== "working") {
      if (d.list === pageDl.key && d.state === "done") pageDl.state = "done";
      if (d.state === "done") showToast({ icon: "checkCircle", title: `Saved ${d.title || "for offline"}`, sub: `${d.done - (d.failed || 0)} song${d.done - (d.failed || 0) === 1 ? "" : "s"} ready offline${d.failed ? `, ${d.failed} couldn't be saved (copy-protected or preview-only)` : ""}.`, ms: 5e3 });
      if (d.state === "error") showToast({ icon: "download", title: "Couldn't download", sub: d.error || "Something went wrong.", ms: 6e3 });
      delete listJobs[d.list];
      renderDownloads();
    } else throttleRenderDownloads();
    renderPageDl();
    return;
  }
  const mine = d.path === (dlState.path || "").replace(/\/$/, "");
  if (d.state === "working" && mine) {
    dlState.state = "working";
    dlState.pct = d.pct || 0;
  } else if (d.state === "done") {
    if (mine) dlState.state = "done";
    showToast({ icon: "checkCircle", title: "Saved for offline", sub: "It's in Downloads and plays without internet.", ms: 3e3 });
    renderDownloads();
  } else if (d.state === "error") {
    if (mine) dlState.state = "none";
    showToast({ icon: "download", title: "Couldn't download", sub: d.error || "Something went wrong.", ms: 6e3 });
  }
  renderDlButton();
});

const fmtSize = b => b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(b / 1e6)) + " MB";

let dlFilter = "", dlRenderTimer = 0;

const throttleRenderDownloads = () => {
  if (dlRenderTimer) return;
  dlRenderTimer = setTimeout(() => {
    dlRenderTimer = 0;
    renderDownloads();
  }, 700);
};

async function renderDownloads() {
  const pane = $('#ct-settings [data-pane="downloads"]');
  if (!pane) return;
  const { songs, lists } = await ipcRenderer.invoke("ct:dl-list").catch(() => ({ songs: [], lists: [] }));
  const total = songs.reduce((n, e) => n + e.size, 0);
  $(".ct-dl-sum", pane).textContent = songs.length ? `${songs.length} song${songs.length === 1 ? "" : "s"} · ${fmtSize(total)} on this PC` : "Nothing saved yet";
  const likes = lists.find(l => l.key === "likes");
  $('[data-dl="likes"]', pane).innerHTML = `${svg("heart")} ${likes ? "Update my likes" : "Download my likes"}`;
  $('[data-dl="all"]', pane).hidden = !songs.length;
  const rows = lists.map(l => {
    const j = listJobs[l.key], working = j && j.state === "working";
    const art = l.art ? `background-image:url('${esc(l.art)}')` : "";
    return `<div class="ct-dl-row ct-dl-list-row">
      <span class="ct-dl-art ${l.kind === "likes" ? "ct-dl-likes" : ""}" style="${art}">${l.kind === "likes" ? svg("heartFill") : ""}</span>
      <span class="ct-dl-text"><b>${esc(l.title)}</b><small>${working ? `Saving ${j.done}/${j.total || "…"}` : `${l.saved}/${l.trackIds.length} songs · ${fmtSize(l.size)}${l.failed ? ` · ${l.failed} not available` : ""}`}</small>${working && j.total ? `<i class="ct-dl-bar" style="--p:${j.done / j.total * 100}%"></i>` : ""}</span>
      ${working ? `<button class="ct-btn ct-btn-ghost" data-dl-cancel="${esc(l.key)}">Stop</button>` : `<button class="ct-icon-btn" data-dl-update="${esc(l.key === "likes" ? "likes" : l.path)}" title="Add new songs">${svg("download")}</button>`}
      <button class="ct-icon-btn" data-dl-remove-list="${esc(l.key)}" title="Delete this download">${svg("trash")}</button>
    </div>`;
  }).join("");
  $(".ct-dl-lists", pane).innerHTML = rows || `<p class="ct-note">Open a playlist, album or your likes and press <b>Download</b> to save all of it.</p>`;
  const q = dlFilter.toLowerCase(), shown = songs.filter(e => !q || (e.title + " " + e.artist).toLowerCase().includes(q));
  $(".ct-dl-songs-head b", pane).textContent = `All songs (${songs.length})`;
  $(".ct-dl-songs-head", pane).hidden = !songs.length;
  $(".ct-dl-list", pane).innerHTML = shown.slice(0, 400).map(e => `<div class="ct-dl-row">
      <span class="ct-dl-art" style="${e.art ? `background-image:url('ctoffline://art/${esc(e.id)}')` : ""}"></span>
      <span class="ct-dl-text"><b>${esc(e.title)}</b><small>${esc(e.artist)} · ${fmtSize(e.size)}${e.owners.length > 1 || e.owners[0] !== "single" ? ` · in ${e.owners.map(o => o === "single" ? "saved on its own" : o === "likes" ? "likes" : (lists.find(l => l.key === o) || {}).title || "a playlist").map(esc).join(", ")}` : ""}</small></span>
      <button class="ct-icon-btn" data-dl-remove="${esc(e.id)}" title="Delete this song">${svg("trash")}</button>
    </div>`).join("") + (shown.length > 400 ? `<p class="ct-note">Showing 400 of ${shown.length}. Search to find the rest.</p>` : "");
}

async function downloadsAction(t) {
  if (t.closest('[data-dl="open"]')) return ipcRenderer.invoke("ct:open-offline"), true;
  if (t.closest('[data-dl="likes"]')) {
    listJobs.likes = { state: "working", done: 0, total: 0 };
    renderDownloads();
    ipcRenderer.invoke("ct:dl-list-start", "likes");
    return true;
  }
  if (t.closest('[data-dl="all"]')) {
    showToast({ icon: "trash", title: "Delete every download?", sub: "All saved songs and playlists will be removed from this PC.", action: { label: "Delete all", run: async () => {
      await ipcRenderer.invoke("ct:dl-remove-all");
      dlState.path = "";
      pageDl.key = "";
      renderDownloads();
    } }, ms: 8e3 });
    return true;
  }
  const up = t.closest("[data-dl-update]");
  if (up) {
    const what = up.dataset.dlUpdate;
    listJobs[what === "likes" ? "likes" : "list:" + what] = { state: "working", done: 0, total: 0 };
    renderDownloads();
    ipcRenderer.invoke("ct:dl-list-start", what);
    return true;
  }
  const cancel = t.closest("[data-dl-cancel]");
  if (cancel) return ipcRenderer.invoke("ct:dl-list-cancel", cancel.dataset.dlCancel), true;
  const rl = t.closest("[data-dl-remove-list]");
  if (rl) {
    await ipcRenderer.invoke("ct:dl-list-remove", rl.dataset.dlRemoveList);
    dlState.path = "";
    pageDl.key = "";
    renderDownloads();
    return true;
  }
  const rs = t.closest("[data-dl-remove]");
  if (rs) {
    await ipcRenderer.invoke("ct:dl-remove", rs.dataset.dlRemove);
    dlState.path = "";
    renderDownloads();
    return true;
  }
  return false;
}

// Offline: SoundCloud-only features say so, and come back by themselves once online.
function needsNet(what) {
  showToast({ icon: "help", title: `${what} needs internet`, sub: "It comes back as soon as you're online. Meanwhile your downloads, themes and settings all work.", ms: 4500 });
}

if (OFFLINE_PAGE) {
  addEventListener("online", () => booted && showToast({ icon: "checkCircle", title: "You're back online", sub: "Everything SoundCloud does is available again.", action: { label: "Open SoundCloud", run: () => ipcRenderer.invoke("ct:open-online") }, ms: 15e3 }));
  addEventListener("offline", () => booted && showToast({ icon: "download", title: "You're offline", sub: "Playing from your downloads.", ms: 4e3 }));
}

function replayFx(card) {
  const demo = $(".ct-fx-demo", card);
  demo.classList.remove("ct-play");
  void demo.offsetWidth;
  demo.classList.add("ct-play");
}

let account = {
  loggedIn: null
};

async function refreshAccount() {
  account = await ipcRenderer.invoke("ct:account");
  renderAccount();
  syncSigninHelp();
}

function renderAccount() {
  const box = $("#ct-settings .ct-account");
  if (!box) return;
  if (account.loggedIn) {
    box.innerHTML = `<div class="ct-acc-row"><span class="ct-acc-dot"></span><span><b>Signed in</b><small>Your SoundCloud session is saved in Cloudtune.</small></span>\n      <button class="ct-btn ct-btn-ghost" data-acc="signout">Sign out</button></div>`;
    return;
  }
  if ($("input", box)) return;
  box.innerHTML = `\n    <p class="ct-acc-lead"><b>Sign-in blocked inside the app?</b> SoundCloud and Google often block sign-in inside desktop apps. Sign in on soundcloud.com in your normal browser, then bring that session here. You only do this once.</p>\n    <ol class="ct-acc-steps">\n      <li>In Chrome or Edge, open <b>soundcloud.com</b> and make sure you're signed in.</li>\n      <li>Press <kbd>F12</kbd>, open the <b>Application</b> tab, then <b>Cookies</b> → <b>https://soundcloud.com</b>.</li>\n      <li>Find <b>oauth_token</b>, double-click its <b>Value</b> and copy it.</li>\n      <li>Paste it below. Treat it like a password: never share it with anyone.</li>\n    </ol>\n    <div class="ct-acc-form">\n      <input type="password" placeholder="Paste oauth_token value" spellcheck="false" autocomplete="off">\n      <button class="ct-btn" data-acc="save">Sign in</button>\n    </div>\n    <div class="ct-acc-msg" role="status"></div>`;
  $("input", box).addEventListener("keydown", e => {
    if (e.key === "Enter") accountAction("save");
  });
}

async function accountAction(kind) {
  const box = $("#ct-settings .ct-account");
  if (kind === "signout") {
    await ipcRenderer.invoke("ct:sign-out");
    return;
  }
  const input = $("input", box), msg = $(".ct-acc-msg", box);
  const tok = input.value.trim().replace(/^"|"$/g, "");
  if (!/^[\w.-]{10,}$/.test(tok)) {
    msg.textContent = "That doesn't look like a token. Copy only the Value column.";
    msg.className = "ct-acc-msg err";
    return;
  }
  msg.textContent = "Signing in…";
  msg.className = "ct-acc-msg";
  const ok = await ipcRenderer.invoke("ct:set-token", tok);
  if (!ok) {
    msg.textContent = "SoundCloud didn't accept that token. Copy it again and check you're signed in in your browser.";
    msg.className = "ct-acc-msg err";
  }
}

function renderSettings() {
  const el = $("#ct-settings");
  if (!el) return;
  $$("[data-tab]", el).forEach(b => b.classList.toggle("on", b.dataset.tab === settingsTab));
  $$("[data-pane]", el).forEach(p => {
    p.hidden = p.dataset.pane !== settingsTab;
  });
  renderAccount();
  renderThemes(el);
  renderDiscord();
  $$("input[type=text][data-key]", el).forEach(i => {
    if (document.activeElement !== i) i.value = settings[i.dataset.key] || "";
  });
  const transition = settings.fade ? settings.fadeMode : "off";
  $$(".ct-seg", el).forEach(sg => $$("button", sg).forEach(b => b.classList.toggle("on", (sg.dataset.key === "transition" ? transition : settings[sg.dataset.key]) === b.dataset.val)));
  $$(".ct-toggle input", el).forEach(i => {
    i.checked = !!settings[i.dataset.key];
  });
  $$("input[type=range][data-key]", el).forEach(i => {
    if (document.activeElement !== i) i.value = settings[i.dataset.key];
    i.style.setProperty("--v", (settings[i.dataset.key] - +i.min) / (+i.max - +i.min) * 100 + "%");
    i.nextElementSibling.textContent = i.dataset.fmt === "lufs" ? String(volLufs()).replace("-", "−") + " LUFS" : i.dataset.fmt === "db" ? "+" + settings[i.dataset.key] + " dB" : i.dataset.fmt === "sec" ? settings[i.dataset.key] + " s" : i.dataset.raw ? settings[i.dataset.key] + "px" : settings[i.dataset.key] + "%";
  });
  const col = $(".ct-color input", el);
  col.value = settings.accentColor;
  col.nextElementSibling.style.background = settings.accentColor;
  $(".ct-color", el).classList.toggle("on", settings.accent === "custom");
  const glow = Array.isArray(settings.glowColors) ? settings.glowColors : DEFAULTS.glowColors;
  $$("[data-glow]", el).forEach(i => {
    const c = HEX.test(glow[+i.dataset.glow] || "") ? glow[+i.dataset.glow] : "#888888";
    if (document.activeElement !== i) i.value = c;
    i.nextElementSibling.style.background = c;
    i.parentElement.classList.toggle("on", settings.glowMode === "custom");
  });
  $$("[data-glowset]", el).forEach(b => b.classList.toggle("on", settings.glowMode === "custom" && b.dataset.glowset === glow.join(",")));
  $$("[data-font]", el).forEach(b => b.classList.toggle("on", b.dataset.font === settings.font));
  $$("[data-fx]", el).forEach(b => b.classList.toggle("on", b.dataset.fx === settings.textFx));
  $$("[data-bgmode]", el).forEach(b => b.classList.toggle("on", b.dataset.bgmode === settings.background));
  $(".ct-image-thumb", el).style.backgroundImage = customBg ? `url("${customBg}")` : "";
  $(".ct-image-pick", el).classList.toggle("has", !!customBg);
  const vid = settings.bgVideo;
  $(".ct-vp-now span", el).innerHTML = vid ? `Playing: <b>${esc(vid.src === "youtube" ? "YouTube · " + vid.id : vid.name || "Your video")}</b>` : "No video yet. Pick a file or paste a YouTube link.";
  $(".ct-vp-now", el).classList.toggle("has", !!vid);
  $(".ct-video-pick", el).classList.toggle("has-video", !!vid);
  if (vid) {
    $$(".ct-vp-time", el).forEach(i => {
      if (document.activeElement !== i) i.value = vid[i.dataset.vopt] ? fmtTime(vid[i.dataset.vopt]) : "";
    });
    $(".ct-vp-len", el).textContent = videoLength ? `of ${fmtTime(videoLength)}` : "";
    $(".ct-vp-reset", el).hidden = !vid.start && !vid.end;
    $$("[data-vrate]", el).forEach(b => b.classList.toggle("on", +b.dataset.vrate === (vid.rate || 1)));
    const z = $("[data-vzoom]", el), zv = vid.zoom || 100;
    if (document.activeElement !== z) z.value = zv;
    z.style.setProperty("--v", (zv - 100) + "%");
    z.nextElementSibling.textContent = zv + "%";
  }
}

function syncSigninHelp() {
  const out = account.loggedIn === false || libLoggedIn === false;
  const right = $(".header__right");
  let btn = $("#ct-signin-help");
  if (out && right && !btn) {
    btn = document.createElement("button");
    btn.id = "ct-signin-help";
    btn.innerHTML = `${svg("help")}<span>Can't sign in?</span>`;
    btn.addEventListener("click", () => openSettings("account"));
    right.prepend(btn);
  } else if (!out && btn) btn.remove();
  const modalOpen = out && [ ...document.querySelectorAll(".modal") ].some(m => m.offsetParent !== null && m.querySelector("iframe"));
  let tip = $("#ct-signin-tip");
  if (modalOpen && !tip) {
    tip = document.createElement("div");
    tip.id = "ct-signin-tip";
    tip.innerHTML = `${svg("help")}<span><b>Trouble signing in?</b> Google and some logins are blocked inside apps. You can use the session from your browser instead.</span>\n      <button class="ct-btn">Show me how</button>`;
    $("button", tip).addEventListener("click", () => {
      const close = $('.modal__closeButton, .modal button[title="Close"]');
      close && close.click();
      openSettings("account");
    });
    document.body.appendChild(tip);
  } else if (!modalOpen && tip) tip.remove();
}

let lastAction = {
  url: "",
  at: 0
};

document.addEventListener("click", e => {
  if (!booted) return;
  const btn = e.target.closest('.sc-button-like, .sc-button-repost, .sc-button-follow, [data-np="like"]');
  if (!btn) return;
  const scope = btn.closest(".soundList__item, .trackList__item, .systemPlaylistTrackList__item, .playableTile, .soundBadgeList__item, .compactTrackList__item, .playbackSoundBadge, .userBadge");
  const link = scope && scope.querySelector('a.soundTitle__title, a.trackItem__trackTitle, a.playableTile__mainHeading, a.playbackSoundBadge__titleLink, a.soundTitle__username, a[href^="/"]');
  const inPlayer = btn.matches('[data-np="like"]') || !!btn.closest(".playbackSoundBadge");
  const href = inPlayer ? readPlayer().titleHref : link ? link.getAttribute("href") : curPath();
  lastAction = {
    url: new URL(href || "/", "https://soundcloud.com").href,
    at: Date.now()
  };
}, true);

const ACTION_NAMES = {
  like: "like",
  repost: "repost",
  follow: "follow"
};

ipcRenderer.on("ct:action-blocked", (_e, info) => {
  if (!booted) return;
  const url = Date.now() - lastAction.at < 15e3 ? lastAction.url : location.href;
  showBlockedToast(ACTION_NAMES[info.kind] || "action", url);
});

function showToast({ icon = "help", title, sub = "", action = null, ms = 4e3 }) {
  let t = $("#ct-toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "ct-toast";
    t.setAttribute("role", "status");
    document.body.appendChild(t);
  }
  t.innerHTML = `${svg(icon)}<span><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>` +
    (action ? `<button class="ct-btn" data-toast="act">${esc(action.label)}</button>` : "") +
    `<button class="ct-icon-btn" data-toast="close" title="Dismiss">${svg("close")}</button>`;
  t.onclick = e => {
    const b = e.target.closest("[data-toast]");
    if (!b) return;
    if (b.dataset.toast === "act" && action) action.run();
    t.classList.remove("show");
  };
  t.classList.remove("show");
  void t.offsetWidth;
  t.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => t.classList.remove("show"), ms);
}

function showBlockedToast(kind, url) {
  showToast({
    title: `SoundCloud blocked this ${kind} inside the app`,
    sub: "Their anti-bot check sometimes flags desktop apps. Do it in your browser instead; it still counts on your account.",
    action: { label: "Open in browser", run: () => ipcRenderer.invoke("ct:open-external", url) },
    ms: 12e3
  });
}

const TIP_SCOPE = "#ct-sidebar, #ct-np, .playControls, #ct-settings, header.header, #ct-toast";

let tipEl = null, tipFor = null, tipTimer = 0;

const OURS = "#ct-sidebar, #ct-np, #ct-settings, #ct-toast, #ct-signin-help";

function hideTip() {
  clearTimeout(tipTimer);
  if (tipFor && tipFor.dataset.ctTipRestore) {
    tipFor.setAttribute("title", tipFor.dataset.ctTip);
    delete tipFor.dataset.ctTip;
    delete tipFor.dataset.ctTipRestore;
  }
  tipFor = null;
  tipEl && tipEl.classList.remove("show");
}

document.addEventListener("mouseover", e => {
  if (!booted) return;
  const el = e.target.closest("[title], [data-ct-tip]");
  if (!el || !el.closest(TIP_SCOPE) || el.matches("input, textarea")) return;
  if (el.hasAttribute("title")) {
    el.dataset.ctTip = el.getAttribute("title");
    el.removeAttribute("title");
    if (!el.closest(OURS)) el.dataset.ctTipRestore = "1";
  }
  if (!el.dataset.ctTip || el === tipFor) return;
  if (!settings.collapsed && el.matches("#ct-sidebar :is(.ct-link, .ct-lib-title)")) return;
  hideTip();
  tipFor = el;
  tipTimer = setTimeout(() => {
    if (tipFor !== el || !el.isConnected) return;
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.id = "ct-tip";
      document.body.appendChild(tipEl);
    }
    tipEl.textContent = el.dataset.ctTip;
    const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    const above = r.top > h + 16;
    tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
    tipEl.style.top = (above ? r.top - h - 8 : r.bottom + 8) + "px";
    tipEl.classList.add("show");
  }, 450);
}, true);

document.addEventListener("mouseout", e => {
  if (tipFor && !tipFor.contains(e.relatedTarget)) hideTip();
}, true);

document.addEventListener("mousedown", hideTip, true);

window.addEventListener("scroll", hideTip, {
  passive: true,
  capture: true
});

window.addEventListener("keydown", e => {
  if (!booted) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === "k") {
    e.preventDefault();
    closeNowPlaying();
    const s = $(".headerSearch__input");
    s && (s.focus(), s.select());
    return;
  }
  if (e.ctrlKey && k === "b") {
    e.preventDefault();
    settings.collapsed = !settings.collapsed;
    saveSettings();
    return;
  }
  if (k === "escape") {
    if (document.documentElement.classList.contains("ct-settings-open")) {
      closeSettings();
      e.stopPropagation();
      return;
    }
    if (npOpen()) {
      closeNowPlaying();
      e.stopPropagation();
      return;
    }
  }
  if (typing() || e.ctrlKey || e.altKey || e.metaKey) return;
  if (k === "f") {
    e.preventDefault();
    npOpen() ? closeNowPlaying() : openNowPlaying();
  }
  if (k === "y") {
    e.preventDefault();
    if (!npOpen()) openNowPlaying(true); else {
      lyricsVisible = !lyricsVisible;
      renderLyrics();
    }
  }
}, true);

const ARTIST_TABS = [ "tracks", "albums", "sets", "reposts", "popular-tracks", "likes", "following", "followers", "comments", "spotlight" ];

let lastPath = "";

function onRoute() {
  if (curPath() === lastPath) return;
  const first = !lastPath;
  lastPath = curPath();
  const seg = curPath().split("/").filter(Boolean);
  document.documentElement.dataset.ctRoute = !seg.length || seg[0] === "discover" && seg.length === 1 ? "home" : seg[0] === "discover" && seg[1] === "sets" ? "playlist" : seg[0] === "discover" ? "discover" : [ "feed", "search", "you", "stream", "charts", "stations" ].includes(seg[0]) ? seg[0] : seg.length === 1 || seg.length === 2 && ARTIST_TABS.includes(seg[1]) ? "artist" : seg[1] === "sets" ? "playlist" : "track";
  markActive();
  setTimeout(() => window.dispatchEvent(new Event("resize")), 450);
  if (!first && settings.motion) {
    const c = $("#app > .l-container.l-content");
    if (c) {
      c.classList.remove("ct-enter");
      void c.offsetWidth;
      c.classList.add("ct-enter");
    }
  }
  if (!first) {
    window.scrollTo({
      top: 0
    });
    const c = panel();
    if (c) c.scrollTop = 0;
  }
  checkBlank();
}

let blankReported = false;

function layoutReport(reason) {
  const st = el => {
    const cs = getComputedStyle(el), b = el.getBoundingClientRect();
    return `[${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)} ${cs.position}/${cs.display}` + `${cs.visibility !== "visible" ? " vis:" + cs.visibility : ""}${cs.opacity !== "1" ? " op:" + cs.opacity : ""}` + `${cs.transform !== "none" ? " tf:" + cs.transform : ""}${cs.clipPath !== "none" ? " clip:" + cs.clipPath : ""}` + `${cs.overflow !== "visible" ? " of:" + cs.overflow : ""}${cs.animationName !== "none" ? " anim:" + cs.animationName : ""} z${cs.zIndex}]`;
  };
  const name = el => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 5).join(".") : "");
  const skel = (el, d, maxD) => {
    if (!el || d > maxD) return "";
    let out = "  ".repeat(d) + name(el) + " " + st(el) + (el.children.length ? "" : ' "' + el.textContent.trim().slice(0, 30) + '"') + "\n";
    [ ...el.children ].filter(k => !/^(script|style|svg|link|meta|path)$/i.test(k.tagName)).slice(0, 10).forEach(k => {
      out += skel(k, d + 1, maxD);
    });
    return out;
  };
  const c = $("#app > .l-content");
  const cx = innerWidth / 2 + 100, cy = innerHeight / 2;
  const hit = document.elementFromPoint(cx, cy);
  let chain = "", n = hit;
  while (n && n !== document.documentElement) {
    chain = "  " + name(n) + " " + st(n) + "\n" + chain;
    n = n.parentElement;
  }
  const text = [ `reason: ${reason}`, `url: ${location.pathname}  route: ${document.documentElement.dataset.ctRoute}`, `scrollY ${Math.round(scrollY)}  docHeight ${document.documentElement.scrollHeight}  viewport ${innerWidth}x${innerHeight}`, `element at centre (${Math.round(cx)},${Math.round(cy)}), outermost first:`, chain, `--- #app children ---`, [ ...$("#app").children ].map(k => "  " + name(k) + " " + st(k)).join("\n"), `--- content (.l-content) ---`, c ? skel(c, 0, 7) : "NO .l-content", `--- iframes ---`, [ ...document.querySelectorAll("iframe") ].map(f => {
    let u = "";
    try {
      const x = new URL(f.src, location.href);
      u = x.origin + x.pathname;
    } catch {}
    return "  " + name(f) + " " + st(f) + " src:" + u;
  }).join(String.fromCharCode(10)), `body class: ${document.body.className}`, `--- body children ---`, [ ...document.body.children ].filter(k => !/^(script|style|link)$/i.test(k.tagName)).map(k => "  " + name(k) + " " + st(k)).join("\n") ].join("\n");
  ipcRenderer.send("ct:layout-report", text);
}

function looksBlank() {
  const hit = document.elementFromPoint(innerWidth / 2 + 100, innerHeight / 2);
  if (!hit) return true;
  if (hit.closest("#ct-np, #ct-settings, .modal, #ct-sidebar, .playControls")) return false;
  const c = $("#app > .l-content");
  return hit === document.body || hit === document.documentElement || hit.id === "app" || hit === c || hit.id === "ct-ambient" || !!hit.closest("#ct-ambient");
}

function checkBlank() {
  if (blankReported) return;
  const path = curPath();
  setTimeout(() => {
    if (blankReported || curPath() !== path || !looksBlank()) return;
    blankReported = true;
    layoutReport("page looked blank 3s after navigating");
  }, 3e3);
}

window.addEventListener("keydown", e => {
  if (booted && e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "l") {
    e.preventDefault();
    layoutReport("Ctrl+Shift+L");
    showToast({ icon: "checkCircle", title: "Layout report saved", sub: "Cloudtune wrote layout-report.txt to its data folder." });
  }
}, true);


// The Cloudtune mark (same as the app icon: a sound wave in a circle) and name, top left.
const BRAND = `<svg class="ct-brand-mark" viewBox="0 0 512 512" aria-hidden="true"><circle cx="256" cy="256" r="240"/><g><rect x="130" y="216" width="36" height="80" rx="18"/><rect x="188" y="170" width="36" height="172" rx="18"/><rect x="246" y="120" width="36" height="272" rx="18"/><rect x="304" y="180" width="36" height="152" rx="18"/><rect x="362" y="216" width="36" height="80" rx="18"/></g></svg><span>Cloudtune</span>`;

function ensureBrand() {
  const left = $(".header__left");
  if (!left || $(".ct-brand", left)) return;
  const a = document.createElement("a");
  a.className = "ct-brand";
  a.href = "/discover";
  a.dataset.ctHref = "/discover";
  a.title = "Home";
  a.innerHTML = BRAND;
  left.prepend(a);
}

function ensureChrome() {
  buildSidebar();
  ensureBrand();
  if (!$("#ct-ambient")) {
    const amb = document.createElement("div");
    amb.id = "ct-ambient";
    amb.innerHTML = '<div class="ct-aurora"><i></i><i></i><i></i><i></i></div><div class="ct-ambient-img"></div><div class="ct-glowfx"><i></i><i></i><i></i></div><div class="ct-custom-img"></div><div class="ct-video"></div><div class="ct-noise"></div>';
    document.body.appendChild(amb);
    lastArt = null;
    applyCustomBg();
  }
  syncPlayerBar();
}

const narrow = () => innerWidth < 760;

let wasNarrow = null;

window.addEventListener("resize", () => {
  if (!booted || narrow() === wasNarrow) return;
  wasNarrow = narrow();
  document.documentElement.classList.toggle("ct-collapsed", settings.collapsed || wasNarrow);
});

// Dynamic volume. SoundCloud plays through its own <audio> element, which may never be in the DOM,
// so the engine runs in the page's world and catches it on play(). Audio is routed
// element -> gain -> limiter -> speakers, while a K-weighted tap measures loudness (roughly LUFS)
// in 400 ms blocks. The element volume (SoundCloud's slider) scales that tap, so it is divided back out.
// The gain moves each track toward the target, but never boosts past the track's measured peak
// (so nothing clips); the limiter only engages while boosting. Measurements are cached per track.
// Smooth transitions add a second gain after it that fades each song out at its end and the next in.
// SoundCloud plays one song at a time, so this is a fade out/in rather than an overlapping crossfade.
function volumeEngine() {
  if (window.__ctVol) return;
  const KEY = "ct:loudness:v1", MAX_BOOST = 12, MAX_CUT = -24;
  let cache = {};
  try {
    cache = JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {}
  const V = window.__ctVol = {
    on: false,
    fade: 0,
    xfade: false,
    mix: "fade",
    target: -14,
    now: null
  };
  const active = () => V.on || V.fade > 0;
  const chains = new WeakMap;
  let ctx = null, cur = null, last = null, track = "", blocks = [], peak = 0, volWas = -1;
  const trackKey = () => {
    const a = document.querySelector(".playbackSoundBadge__titleLink");
    return a && a.getAttribute("href") || "";
  };
  const tainted = el => {
    const src = el.currentSrc || el.src || "";
    if (!src || /^(blob|data):/.test(src) || el.crossOrigin) return false;
    try {
      return new URL(src, location.href).origin !== location.origin;
    } catch {
      return true;
    }
  };
  const energy = ls => 10 * Math.log10(ls.reduce((a, l) => a + 10 ** (l / 10), 0) / ls.length);
  const integrated = bs => {
    const abs = bs.filter(l => l > -70);
    if (!abs.length) return null;
    const rel = energy(abs) - 10, g = abs.filter(l => l > rel);
    return energy(g.length ? g : abs);
  };
  const typical = () => {
    const ls = Object.values(cache).map(c => c.l).sort((a, b) => a - b);
    return ls.length >= 3 ? ls[ls.length >> 1] : -10;
  };
  // Processing chain: source -> gain (loudness) -> fade -> [limiter] -> speakers, plus analyser taps.
  // Every node Cloudtune creates is marked so the connect() hook below leaves it alone.
  const own = n => (n.__ctOwn = true, n);
  const EQ_BANDS = [ [ 60, "lowshelf" ], [ 250, "peaking" ], [ 1e3, "peaking" ], [ 4e3, "peaking" ], [ 12e3, "highshelf" ] ];
  V.eq = [ 0, 0, 0, 0, 0 ];
  const allChains = new Set;
  const eqHeadroom = () => 10 ** (-Math.max(0, ...V.eq) * .6 / 20);
  V.setEq = bands => {
    V.eq = bands.map(v => Math.max(-12, Math.min(12, +v || 0)));
    for (const c of allChains) {
      const t = c.ctx.currentTime;
      c.eq.forEach((b, i) => b.gain.setTargetAtTime(V.eq[i], t, .03));
      c.pre.gain.setTargetAtTime(eqHeadroom(), t, .03);
    }
  };
  function build(c, src, el) {
    const gain = own(c.createGain()), fade = own(c.createGain()), limiter = own(c.createDynamicsCompressor());
    limiter.threshold.value = -.5;
    limiter.knee.value = 0;
    limiter.attack.value = .003;
    limiter.release.value = .25;
    limiter.ratio.value = 1;
    const hp = own(c.createBiquadFilter()), shelf = own(c.createBiquadFilter()), an = own(c.createAnalyser()), pk = own(c.createAnalyser());
    pk.fftSize = 16384;
    src.connect(pk);
    hp.type = "highpass";
    hp.frequency.value = 38;
    hp.Q.value = .5;
    shelf.type = "highshelf";
    shelf.frequency.value = 1680;
    shelf.gain.value = 4;
    an.fftSize = 16384;
    src.connect(gain);
    src.connect(hp);
    hp.connect(shelf);
    shelf.connect(an);
    // Bass swap shelf for Automix, then the user's equalizer and a little headroom when it boosts.
    const swap = own(c.createBiquadFilter()), pre = own(c.createGain());
    swap.type = "lowshelf";
    swap.frequency.value = 200;
    swap.gain.value = 0;
    const eq = EQ_BANDS.map(([f, type], i) => {
      const b = own(c.createBiquadFilter());
      b.type = type;
      b.frequency.value = f;
      b.Q.value = type === "peaking" ? 1 : .7;
      b.gain.value = V.eq[i] || 0;
      return b;
    });
    for (let i = 0; i < eq.length - 1; i++) eq[i].connect(eq[i + 1]);
    eq[eq.length - 1].connect(pre);
    pre.gain.value = eqHeadroom();
    const ch = { ctx: c, el: el, gain: gain, fade: fade, swap: swap, eq: eq, pre: pre, limiter: limiter, an: an, pk: pk, buf: new Float32Array(an.fftSize), routed: null };
    allChains.add(ch);
    return ch;
  }
  // SoundCloud's player plays its <audio> through its own Web Audio graph (for its pause/seek fades)
  // and connects that to the speakers. A media element can only feed one graph, so instead of
  // tapping the element, Cloudtune catches that final connection and puts its own bus in between.
  const buses = new Map;
  const origConnect = AudioNode.prototype.connect, origDisconnect = AudioNode.prototype.disconnect;
  const origSource = AudioContext.prototype.createMediaElementSource;
  function bus(c) {
    let b = buses.get(c);
    if (!b) {
      const input = own(c.createGain());
      b = build(c, input, null);
      b.input = input;
      b.isBus = true;
      buses.set(c, b);
      route(b);
    }
    return b;
  }
  AudioContext.prototype.createMediaElementSource = function(el) {
    const node = origSource.call(this, el);
    if (!this.__ctOwn) el.__ctCtx = this;
    return node;
  };
  AudioNode.prototype.connect = function(dest) {
    if (dest instanceof AudioDestinationNode && !this.__ctOwn && !dest.context.__ctOwn) {
      this.__ctRedirected = true;
      origConnect.call(this, bus(dest.context).input);
      return dest;
    }
    return origConnect.apply(this, arguments);
  };
  AudioNode.prototype.disconnect = function(dest) {
    if (dest instanceof AudioDestinationNode && this.__ctRedirected) {
      try {
        origDisconnect.call(this, bus(dest.context).input);
      } catch {}
      return;
    }
    return origDisconnect.apply(this, arguments);
  };
  // For automated tests: the node carrying the final mix.
  V.outNode = () => cur && cur.pre;
  V.diag = () => ({ buses: buses.size, cur: cur ? cur.isBus ? "soundcloud-bus" : "element" : "none", ctx: ctx ? ctx.state : "none", queue: !!playQueue(), fade: cur ? +cur.fade.gain.value.toFixed(2) : null, el: cur && cur.el ? { t: +cur.el.currentTime.toFixed(1), paused: cur.el.paused, vol: cur.el.volume } : null });
  function chain(el) {
    if (chains.has(el)) return chains.get(el);
    if (tainted(el)) return null;
    ctx = ctx || own(new AudioContext({
      latencyHint: "playback"
    }));
    let src;
    try {
      src = origSource.call(ctx, el);
    } catch {
      return null;
    }
    const c = build(ctx, src, el);
    chains.set(el, c);
    return c;
  }
  function route(c = cur) {
    if (!c || c.routed === V.on) return;
    c.gain.disconnect();
    c.fade.disconnect();
    c.swap.disconnect();
    c.pre.disconnect();
    c.limiter.disconnect();
    c.gain.connect(c.fade);
    c.fade.connect(c.swap);
    c.swap.connect(c.eq[0]);
    if (V.on) {
      c.pre.connect(c.limiter);
      c.limiter.connect(c.ctx.destination);
    } else c.pre.connect(c.ctx.destination);
    c.routed = V.on;
  }
  function adopt(el) {
    if (!(el instanceof HTMLMediaElement)) return;
    last = el;
    let c;
    if (el.__ctCtx) {
      // SoundCloud's own graph: its audio already flows through our bus.
      c = bus(el.__ctCtx);
      c.el = el;
    } else {
      if (!active()) return;
      c = chain(el);
    }
    if (!c) {
      V.now = {
        unsupported: true
      };
      return;
    }
    if (cur !== c) {
      if (cur) cur.gain.gain.value = 1;
      cur = c;
    }
    ctx = c.ctx;
    route();
    if (!active()) return;
    if (ctx.state !== "running") ctx.resume();
    apply(true);
  }
  function finish() {
    if (!track || blocks.length < 25) return;
    const prev = cache[track];
    if (prev && prev.n >= blocks.length) return;
    delete cache[track];
    cache[track] = {
      l: Math.round(integrated(blocks) * 10) / 10,
      n: blocks.length,
      p: Math.round(peak * 1e3) / 1e3
    };
    const keys = Object.keys(cache);
    for (let i = 0; i < keys.length - 3000; i++) delete cache[keys[i]];
    try {
      localStorage.setItem(KEY, JSON.stringify(cache));
    } catch {}
  }
  function estimate() {
    const known = cache[track];
    if (known && known.n >= blocks.length) return known.l;
    const prior = typical(), live = blocks.length >= 8 ? integrated(blocks) : null;
    if (live == null) return prior;
    const w = Math.min(1, blocks.length / 60);
    return prior * (1 - w) + live * w;
  }
  function apply(fast) {
    if (!cur) return;
    const est = estimate(), known = cache[track];
    const top = Math.max(peak, known && known.p || 0), headroom = top ? -1 - 20 * Math.log10(top) : -1;
    const g = V.on ? Math.max(MAX_CUT, Math.min(V.maxBoost != null ? V.maxBoost : MAX_BOOST, V.pushPeaks ? Infinity : headroom, V.target - est)) : 0;
    const lim = cur.limiter.ratio, want = g > 0 ? 20 : 1;
    if (lim.value !== want) lim.setValueAtTime(want, ctx.currentTime);
    V.now = V.on ? {
      loudness: Math.round(est * 10) / 10,
      gain: Math.round(g * 10) / 10,
      seconds: Math.round(blocks.length * .4),
      known: !!cache[track] && cache[track].n >= blocks.length
    } : null;
    const p = cur.gain.gain, lin = 10 ** (g / 20), t = ctx.currentTime;
    if (!fast && Math.abs(20 * Math.log10(p.value) - g) < .25) return;
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.setTargetAtTime(lin, t, fast ? .05 : blocks.length < 60 ? 1 : 4);
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function() {
    try {
      adopt(this);
    } catch {}
    return play.apply(this, arguments);
  };
  document.addEventListener("play", e => adopt(e.target), true);
  setInterval(() => {
    if (!cur || !V.on) return;
    const k = trackKey();
    if (k !== track) {
      finish();
      track = k;
      blocks = [];
      peak = 0;
      apply(true);
    }
    const el = cur.el;
    if (el.paused || el.seeking || el.readyState < 3 || el.muted || !el.volume) return;
    if (el.volume !== volWas) {
      volWas = el.volume;
      return;
    }
    cur.an.getFloatTimeDomainData(cur.buf);
    let sum = 0;
    for (let i = 0; i < cur.buf.length; i++) sum += cur.buf[i] * cur.buf[i];
    const ms = sum / cur.buf.length / (el.volume * el.volume);
    cur.pk.getFloatTimeDomainData(cur.buf);
    let top = 0;
    for (let i = 0; i < cur.buf.length; i++) top = Math.max(top, Math.abs(cur.buf[i]));
    peak = Math.max(peak, top / el.volume);
    const l = -.691 + 3.01 + 10 * Math.log10(ms || 1e-12);
    if (l > -70) blocks.push(l);
    apply(false);
  }, 400);
  addEventListener("pagehide", finish);
  V.blocks = () => blocks.slice();
  V.gainDb = () => cur ? 20 * Math.log10(cur.gain.gain.value) : null;
  let fadeTrack = "", fadeAt = 0, fadingOut = false;
  const ramp = (to, secs) => {
    const f = cur.fade.gain, t = ctx.currentTime;
    f.cancelScheduledValues(t);
    f.setValueAtTime(f.value, t);
    f.linearRampToValueAtTime(to, t + Math.max(.05, secs));
  };
  const attrs = x => x && (x.attributes || x) || {};

  // Crossfade. SoundCloud plays one song at a time, so Cloudtune downloads and decodes the first
  // ~20 s of the next song in the queue itself, plays that underneath the end of the current song,
  // then asks SoundCloud to start the next song at the same point and fades back over to it.
  // Any surprise (no preload, an ad, a skip, a pause) falls back to the plain fade.
  let queueApi = null, queueTried = 0, clientId = "";
  const playQueue = () => {
    if (queueApi || Date.now() - queueTried < 3e4) return queueApi;
    queueTried = Date.now();
    try {
      let req;
      window.webpackJsonp.push([ [ "ct" + Date.now() ], { ctxf: (m, e, r) => { req = r; } }, [ [ "ctxf" ] ] ]);
      queueApi = Object.values(req.c).map(m => m.exports).find(e => e && typeof e.getQueue === "function" && typeof e.getCurrentQueueItem === "function" && typeof e.playNext === "function") || null;
    } catch {}
    return queueApi;
  };
  const sniff = u => {
    const m = String(u || "").match(/api-v2\.soundcloud\.com[^?]*\?(?:.*&)?client_id=([^&]+)/);
    if (m) clientId = m[1];
  };
  const realFetch = window.fetch, realOpen = XMLHttpRequest.prototype.open;
  window.fetch = function(u) {
    try {
      if (!clientId) sniff(u && u.url || u);
    } catch {}
    return realFetch.apply(this, arguments);
  };
  XMLHttpRequest.prototype.open = function(m, u) {
    try {
      if (!clientId) sniff(u);
    } catch {}
    return realOpen.apply(this, arguments);
  };
  const getClientId = () => clientId || (clientId = (performance.getEntriesByType("resource").map(e => e.name).find(u => /api-v2\.soundcloud\.com.*[?&]client_id=/.test(u)) || "").replace(/^.*[?&]client_id=([^&]+).*$/, "$1") || "");
  // Signed-in requests, like SoundCloud's own app makes (needed for full-length Go+ streams).
  const authHeaders = () => {
    const m = document.cookie.match(/(?:^|;\s*)oauth_token=([^;]+)/);
    return m ? { Authorization: "OAuth " + decodeURIComponent(m[1]) } : {};
  };
  const get = (u, opt = {}) => window.fetch(u, { ...opt, signal: AbortSignal.timeout(15e3) });
  // A short log of what the crossfade did, for "Copy crossfade details".
  V.xfLog = [];
  const xlog = msg => {
    V.xfLog.push(new Date().toTimeString().slice(0, 8) + " " + msg);
    if (V.xfLog.length > 60) V.xfLog.shift();
  };
  const repeatOne = () => !!document.querySelector(".repeatControl.m-one");
  // In autoplay (recommendations after a single track), SoundCloud only adds the next song to the
  // queue when the current one ends. Its recommendation stream can be asked for one song early,
  // which just queues it (the song SoundCloud would have played anyway) without jumping to it.
  let pulledFor = null;
  function nextSound() {
    const pq = playQueue();
    if (!pq || repeatOne()) return null;
    const q = pq.getQueue(), item = pq.getCurrentQueueItem();
    const i = q && item ? q.indexOf(item) : -1;
    const nx = i >= 0 ? q.at(i + 1) : null;
    if (nx && nx.sound) return nx.sound;
    const id = item && attrs(item.sound).id;
    if (id && pulledFor !== id && typeof pq.hasMoreAhead === "function" && pq.hasMoreAhead() && cur && cur.el && timing(cur.el).left < 90) {
      pulledFor = id;
      try {
        pq.pullNext(1);
        xlog("asked SoundCloud's autoplay for the next recommended song early");
      } catch {}
    }
    return null;
  }
  const currentSoundId = () => {
    const pq = playQueue(), sound = pq && pq.getCurrentSound && pq.getCurrentSound();
    return sound ? attrs(sound).id : null;
  };
  function pickTranscoding(a) {
    const score = t => {
      const f = t.format || {}, mime = f.mime_type || "";
      if (t.snipped || /mpegurl/.test(mime) || /encrypted/.test(f.protocol || "")) return 99;
      if (f.protocol === "progressive" && /mpeg/.test(mime)) return 0;
      if (f.protocol === "hls" && /mp4/.test(mime)) return /160/.test(t.preset || "") ? 1 : 3;
      if (f.protocol === "hls" && /mpeg/.test(mime)) return 2;
      return 9;
    };
    return (a.media && a.media.transcodings || []).filter(t => score(t) < 99).sort((x, y) => score(x) - score(y))[0] || null;
  }
  async function hlsHead(url, secs) {
    const text = await (await get(url)).text();
    const lines = text.split("\n"), map = (text.match(/#EXT-X-MAP:URI="([^"]+)"/) || [])[1];
    const segs = [];
    let dur = 0;
    for (let i = 0; i < lines.length && dur < secs; i++) {
      const m = lines[i].match(/^#EXTINF:([\d.]+)/);
      if (m && lines[i + 1]) {
        dur += +m[1];
        segs.push(new URL(lines[i + 1].trim(), url).href);
      }
    }
    const parts = await Promise.all([ ...map ? [ new URL(map, url).href ] : [], ...segs ].map(u => get(u).then(r => r.arrayBuffer())));
    const out = new Uint8Array(parts.reduce((n, x) => n + x.byteLength, 0));
    let o = 0;
    for (const x of parts) {
      out.set(new Uint8Array(x), o);
      o += x.byteLength;
    }
    return out.buffer;
  }
  const pre = { id: null, buf: null, busy: false, failed: new Map };
  V.xfStatus = "";
  async function preload(sound, needSecs) {
    let a = attrs(sound);
    const id = a.id;
    if (!id || pre.id === id || pre.busy || Date.now() - (pre.failed.get(id) || 0) < 3e4) return;
    Object.assign(pre, { id: id, buf: null, busy: true });
    V.xfStatus = "loading";
    xlog(`preloading next song ${id} "${String(a.title || "").slice(0, 40)}"`);
    try {
      const cid = getClientId();
      if (!cid) throw new Error("no client id");
      if (!a.media || !a.track_authorization) {
        const r = await get(`https://api-v2.soundcloud.com/tracks?ids=${id}&client_id=${cid}`, { headers: authHeaders() });
        if (!r.ok) throw new Error("track info " + r.status);
        a = (await r.json())[0] || a;
      }
      if (/SNIP|BLOCK/.test(a.policy || "") || a.full_duration && a.duration && a.full_duration - a.duration > 2e3) throw new Error("preview only (" + a.policy + ")");
      const all = a.media && a.media.transcodings || [];
      const tc = pickTranscoding(a);
      if (!tc) throw new Error(all.length ? "only protected streams: " + all.map(t => t.format && t.format.protocol).join(",") : "no streams listed");
      xlog(`using ${tc.format.protocol} ${tc.preset || tc.format.mime_type}`);
      const r = await get(`${tc.url}${tc.url.includes("?") ? "&" : "?"}client_id=${cid}&track_authorization=${a.track_authorization}`, { headers: authHeaders() });
      if (!r.ok) throw new Error("stream link " + r.status);
      const url = (await r.json()).url;
      const need = needSecs || V.fade + 14;
      const data = tc.format.protocol === "progressive" ? await (await get(url, { headers: { Range: `bytes=0-${Math.round(need * 2e4 + 6e4)}` } })).arrayBuffer() : await hlsHead(url, need);
      const buf = await ctx.decodeAudioData(data);
      if (pre.id !== id) return;
      if (buf.duration < V.fade + 3) throw new Error("too short");
      pre.buf = buf;
      V.xfStatus = "ready";
      xlog(`ready: ${buf.duration.toFixed(1)}s decoded`);
    } catch (e) {
      pre.failed.set(id, Date.now());
      if (pre.id === id) pre.id = null;
      V.xfStatus = "failed: " + (e && e.message || "error");
      xlog("preload failed: " + (e && e.message || e));
    } finally {
      pre.busy = false;
    }
  }
  const timing = el => {
    const a = attrs(playQueue() && playQueue().getCurrentSound && playQueue().getCurrentSound());
    const dur = a.duration ? a.duration / 1e3 : el.duration;
    return { dur: dur, left: dur - el.currentTime };
  };
  let xf = null;
  const xfPos = () => ctx.currentTime - xf.start;
  function xfEnd(secs, reason) {
    if (!xf) return;
    const g = xf.gain.gain, t = ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + secs);
    try {
      xf.src.stop(t + secs + .05);
    } catch {}
    xf = null;
    V.xfStatus = reason;
    if (reason) xlog("finished: " + reason);
  }
  // Returns true while the crossfade is in charge, so the plain fade logic stays out of the way.
  function xfTick(el, now) {
    if (!xf) {
      const pq = playQueue();
      if (!pq || el.paused) return false;
      const { dur, left } = timing(el), nx = nextSound(), key = currentSoundId();
      if (!nx && left < 75 && xfTick.noNext !== key) {
        xfTick.noNext = key;
        V.xfStatus = repeatOne() ? "repeat one" : "no next";
        xlog(repeatOne() ? "repeat one is on: no crossfade" : playQueue() && playQueue().hasMoreAhead && playQueue().hasMoreAhead() ? "waiting for SoundCloud to add the next autoplay song" : "no next song: SoundCloud starts autoplay only when this song ends");
      }
      if (!nx || !isFinite(left)) return false;
      const nid = attrs(nx).id;
      if (left < 75 && left > V.fade && pre.id !== nid) preload(nx);
      if (pre.buf && pre.id === nid && left <= V.fade && left > 1.2 && dur > V.fade * 3) {
        const src = own(ctx.createBufferSource()), gain = own(ctx.createGain()), t = ctx.currentTime;
        src.buffer = pre.buf;
        src.connect(gain);
        gain.connect(cur.eq[0]);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(el.muted ? 0 : el.volume * cur.gain.gain.value, t + left);
        src.start(t);
        xf = { id: nid, from: currentSoundId(), src: src, gain: gain, start: t, phase: "mix", len: pre.buf.duration };
        Object.assign(pre, { id: null, buf: null });
        V.xfStatus = "mixing";
        xlog(`mixing: ${left.toFixed(1)}s left, song volume ${(el.volume * cur.gain.gain.value).toFixed(2)}`);
        fadingOut = true;
        ramp(0, left);
        return true;
      }
      return false;
    }
    const id = currentSoundId();
    if (ctx.state === "suspended") ctx.resume();
    if (xfPos() > xf.len - .4) {
      // Ran out of preloaded audio before SoundCloud caught up: let SoundCloud's own playback take over.
      ramp(1, .3);
      xfEnd(.3, "fallback: slow handover");
      fadingOut = false;
      fadeAt = now;
      fadeTrack = trackKey();
      return true;
    }
    if (xf.phase === "mix") {
      if (id === xf.from) {
        if (el.paused && !el.ended) {
          xfEnd(.25, "fallback: paused");
          fadingOut = false;
          ramp(1, .05);
          return true;
        }
        const { left } = timing(el);
        if (left > V.fade + 1) {
          xfEnd(.3, "fallback: seeked");
          fadingOut = false;
          ramp(1, .3);
          return true;
        }
        if (left <= .45 || el.ended) {
          xf.phase = "handover";
          xf.at = now;
          xlog(`asking SoundCloud to start the next song at ${(xfPos() + .4).toFixed(1)}s`);
          try {
            playQueue().playNext({ seek: Math.round((xfPos() + .4) * 1e3) });
          } catch {}
        }
        return true;
      }
      xf.phase = "handover";
      xf.at = now;
    }
    if (id !== xf.id) {
      if (id && id !== xf.from || now - xf.at > 4e3) {
        // Something else started (an ad, a skip): drop the preloaded song.
        xfEnd(.4, "fallback: different song");
        fadingOut = false;
        fadeAt = 0;
        fadeTrack = "";
      }
      return true;
    }
    const e = cur.el;
    if (e.paused || e.seeking || e.readyState < 3) return true;
    const diff = e.currentTime - xfPos();
    if (Math.abs(diff) > 1.5 && !xf.fixed) {
      xlog(`SoundCloud started at ${e.currentTime.toFixed(1)}s instead of ${xfPos().toFixed(1)}s, correcting`);
      xf.fixed = true;
      e.currentTime = xfPos() + .3;
      return true;
    }
    if (Math.abs(diff) < .6 || now - xf.at > 5e3) {
      ramp(1, .35);
      xfEnd(.35, Math.abs(diff) < .6 ? "done" : "done (rough)");
      fadingOut = false;
      fadeAt = now;
      fadeTrack = trackKey();
    }
    return true;
  }
  // ===================== Automix =====================
  // A DJ-style transition: beat-matched, bar-aligned, with a bass swap, and a sample-accurate
  // handover to SoundCloud's own player at the end.
  //   1. An AudioWorklet records what SoundCloud plays (graph-time stamped) near the end of a song.
  //   2. Tempo, beat grid and bar starts come from that recording (current song) and from the
  //      preloaded start of the next song; SoundCloud's waveform finds quiet outros.
  //   3. If the tempos are within 8% (half/double time counts), the next song is time-stretched
  //      (WSOLA, pitch unchanged) to match, dropped in on a bar, its bass swapped in at the midpoint,
  //      then eased back to its own tempo. Otherwise it's a smooth, beat-aligned crossfade.
  //   4. SoundCloud starts the next song muted; Cloudtune compares SoundCloud's audio against its own
  //      copy and nudges SoundCloud's playback speed until they line up to a few milliseconds,
  //      then switches over.
  const AM = { node: null, loading: null, failed: false, active: false, chunks: [], waves: new Map };
  function tapOn() {
    if (!cur || !cur.isBus || AM.failed) return false;
    AM.active = true;
    if (AM.node && AM.node.context === cur.ctx) return true;
    if (AM.loading) return false;
    const c = cur.ctx, code = `registerProcessor("ct-tap", class extends AudioWorkletProcessor {
      constructor() { super(); this.b = new Float32Array(4096); this.n = 0; this.t = 0; }
      process(inputs) {
        const x = inputs[0];
        if (!x || !x.length) return true;
        const L = x[0], R = x[1] || x[0];
        if (this.n === 0) this.t = currentTime;
        for (let k = 0; k < L.length; k++) this.b[this.n++] = (L[k] + R[k]) * .5;
        if (this.n >= 4096) { this.port.postMessage({ t: this.t, d: this.b }, [ this.b.buffer ]); this.b = new Float32Array(4096); this.n = 0; }
        return true;
      }
    });`;
    AM.loading = c.audioWorklet.addModule(URL.createObjectURL(new Blob([ code ], { type: "application/javascript" }))).then(() => {
      const node = own(new AudioWorkletNode(c, "ct-tap", { numberOfOutputs: 1, outputChannelCount: [ 1 ] })), sink = own(c.createGain());
      sink.gain.value = 0;
      cur.input.connect(node);
      node.connect(sink);
      sink.connect(c.destination);
      node.port.onmessage = e => {
        if (!AM.active) return;
        AM.chunks.push(e.data);
        const cut = e.data.t - 45;
        while (AM.chunks.length && AM.chunks[0].t < cut) AM.chunks.shift();
      };
      AM.node = node;
    }).catch(e => {
      AM.failed = true;
      xlog("automix: can't record audio (" + (e && e.message || e) + "), using plain crossfade");
    }).finally(() => {
      AM.loading = null;
    });
    return false;
  }
  // Captured audio between two audio-clock times, as mono samples.
  function grab(a, b) {
    const sr = ctx.sampleRate, n = Math.max(0, Math.round((b - a) * sr)), out = new Float32Array(n);
    for (const ch of AM.chunks) {
      const s0 = Math.round((ch.t - a) * sr);
      if (s0 >= n || s0 + ch.d.length <= 0) continue;
      for (let i = Math.max(0, -s0), m = Math.min(ch.d.length, n - s0); i < m; i++) out[s0 + i] = ch.d[i];
    }
    return out;
  }
  const power = x => {
    let s = 0;
    for (let i = 0; i < x.length; i += 4) s += x[i] * x[i];
    return s / Math.max(1, x.length / 4);
  };
  function monoOf(buf) {
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, m = new Float32Array(L.length);
    for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) * .5;
    return m;
  }
  // First moment the song is really audible (skips silent or near-silent intros), in seconds.
  function audibleStart(m, sr) {
    const w = Math.round(sr * .05), rms = [];
    for (let i = 0; i + w <= Math.min(m.length, sr * 40); i += w) {
      let s = 0;
      for (let j = i; j < i + w; j += 2) s += m[j] * m[j];
      rms.push(Math.sqrt(s / (w / 2)));
    }
    const p95 = [ ...rms ].sort((a, b) => a - b)[Math.floor(rms.length * .95)] || 0;
    const i = rms.findIndex(v => v > p95 * .12);
    return Math.min(15, Math.max(0, i) * .05);
  }
  // SoundCloud's waveform (1800 points over the whole track) shows where a song goes quiet at the end.
  function loadWave(a) {
    AM.waves.set(a.id, null);
    get(a.waveform_url).then(r => r.json()).then(w => AM.waves.set(a.id, w && w.samples)).catch(() => {});
  }
  function effectiveEnd(a, dur) {
    const s = AM.waves.get(a.id);
    if (!s || !s.length) return dur;
    const loud = s.filter(v => v > 0).sort((x, y) => x - y), med = loud[loud.length >> 1] || 0, thr = Math.max(3, med * .3);
    let i = s.length - 1;
    while (i > 0 && s[i] < thr) i--;
    return Math.max(dur - 25, Math.min(dur, (i + 1) / s.length * dur + .3));
  }

  // ---- Beat analysis ----
  // Beat analysis: tempo, beat grid and bar starts from mono PCM.
  // Onset strength (low band + full band energy rises) at 200 frames/s, tempo from its
  // autocorrelation with a soft preference around 120 BPM, then the beat phase by comb
  // matching and a least-squares refinement over detected onset peaks.
  function analyzeBeats(x, sr) {
    const R = 200, hop = sr / R, nF = Math.floor(x.length / hop) - 1;
    if (nF < R * 6) return null;
    // Three bands: kick (<150 Hz), snare/body (150 Hz-2 kHz), hats (>2 kHz).
    const lowE = new Float32Array(nF), midE = new Float32Array(nF), hiE = new Float32Array(nF);
    const a1 = 1 - Math.exp(-2 * Math.PI * 150 / sr), a2 = 1 - Math.exp(-2 * Math.PI * 2000 / sr);
    let l1 = 0, l2 = 0;
    for (let f = 0; f < nF; f++) {
      let sl = 0, sm = 0, sh = 0;
      const s1 = Math.floor((f + 1) * hop);
      for (let i = Math.floor(f * hop); i < s1; i++) {
        const v = x[i];
        l1 += a1 * (v - l1);
        l2 += a2 * (v - l2);
        sl += l1 * l1;
        sm += (l2 - l1) * (l2 - l1);
        sh += (v - l2) * (v - l2);
      }
      lowE[f] = Math.log(1e-10 + sl);
      midE[f] = Math.log(1e-10 + sm);
      hiE[f] = Math.log(1e-10 + sh);
    }
    const raw = new Float32Array(nF);
    for (let f = 1; f < nF; f++) raw[f] = 1 * Math.max(0, lowE[f] - lowE[f - 1]) + 1 * Math.max(0, midE[f] - midE[f - 1]) + .5 * Math.max(0, hiE[f] - hiE[f - 1]);
    // Subtract a local average so steady sections don't dominate.
    const o = new Float32Array(nF), W = 50;
    let acc = 0;
    for (let f = 0; f < nF; f++) {
      acc += raw[f] - (f >= 2 * W ? raw[f - 2 * W] : 0);
      const m = acc / Math.min(f + 1, 2 * W);
      o[Math.max(0, f - W)] = Math.max(0, raw[Math.max(0, f - W)] - m);
    }
    const lagMin = Math.floor(R * 60 / 190), lagMax = Math.ceil(R * 60 / 65);
    const ac = new Float32Array(4 * lagMax + 6);
    for (let L = 1; L < ac.length; L++) {
      let s = 0;
      for (let f = L; f < nF; f++) s += o[f] * o[f - L];
      ac[L] = s / (nF - L);
    }
    let best = -Infinity, bestL = 0, sum = 0, cnt = 0;
    const score = new Float32Array(lagMax + 2);
    for (let L = lagMin; L <= lagMax; L++) {
      // The true beat also repeats at 2, 3 and 4 beats (the bar); a 3:4 or 2:3 lookalike does not.
      const bpm = 60 * R / L, prior = Math.exp(-.5 * (Math.log2(bpm / 125) / .8) ** 2);
      score[L] = (ac[L] + .8 * ac[2 * L] + .6 * ac[3 * L] + .7 * ac[4 * L]) * prior;
      sum += score[L];
      cnt++;
      if (score[L] > best) {
        best = score[L];
        bestL = L;
      }
    }
    if (!bestL || best <= 0) return null;
    const y0 = score[bestL - 1] || best, y2 = score[bestL + 1] || best, den = y0 - 2 * best + y2;
    let P = bestL + (den < 0 ? .5 * (y0 - y2) / den : 0);
    const conf = best / (sum / cnt);
    // Ambiguity: how close the usual lookalike tempos (4:3, 3:4, 3:2, 2:3) come to the winner.
    let rival = 0;
    for (const k of [ 4 / 3, 3 / 4, 3 / 2, 2 / 3 ]) {
      const c = Math.round(bestL * k);
      for (let L = c - 1; L <= c + 1; L++) if (L >= lagMin && L <= lagMax) rival = Math.max(rival, score[L]);
    }
    const clarity = rival > 0 ? best / rival : 9;
    // Phase: comb over the onset curve.
    const at = t => {
      const i = Math.round(t);
      return i >= 0 && i < nF ? o[i] + .5 * ((o[i - 1] || 0) + (o[i + 1] || 0)) : 0;
    };
    let bestPh = 0, bestS = -1;
    for (let ph = 0; ph < P; ph += .5) {
      let s = 0;
      for (let t = ph; t < nF; t += P) s += at(t);
      if (s > bestS) {
        bestS = s;
        bestPh = ph;
      }
    }
    // Refine period and phase with a weighted fit through the strongest onset near each predicted beat.
    let sw = 0, sk = 0, sp = 0, skk = 0, skp = 0;
    for (let k = 0; bestPh + k * P < nF - 3; k++) {
      const c = Math.round(bestPh + k * P);
      let mi = c, mv = 0;
      for (let i = c - 3; i <= c + 3; i++) if (i >= 0 && i < nF && o[i] > mv) {
        mv = o[i];
        mi = i;
      }
      if (mv <= 0) continue;
      sw += mv; sk += mv * k; sp += mv * mi; skk += mv * k * k; skp += mv * k * mi;
    }
    const d = sw * skk - sk * sk;
    if (d > 0) {
      const P2 = (sw * skp - sk * sp) / d, ph2 = (sp - P2 * sk) / sw;
      if (Math.abs(P2 / P - 1) < .02) {
        P = P2;
        bestPh = ((ph2 % P) + P) % P;
      }
    }
    // Bar start: which of every 4 beats carries the most low end.
    const bars = [ 0, 0, 0, 0 ], nb = [ 0, 0, 0, 0 ];
    for (let k = 0; bestPh + k * P < nF - 4; k++) {
      const c = Math.round(bestPh + k * P);
      let e = 0;
      for (let i = c; i < c + 8; i++) e += Math.exp(lowE[i]);
      bars[k % 4] += e;
      nb[k % 4]++;
    }
    const down = bars.map((v, i) => v / (nb[i] || 1)).reduce((m, v, i, arr) => v > arr[m] ? i : m, 0);
    return { bpm: 60 * R / P, period: P / R, phase: bestPh / R, conf: conf, clarity: clarity, down: down };
  }


  // ---- Time-stretch (WSOLA): tempo change without changing pitch ----
  // sched(outSeconds) gives the stretch factor (output length / input length) over time.
  // Returns the stretched AudioBuffer and a map from output time to song time.
  function stretchRender(buf, inStart, sched, outSecs) {
    const sr = buf.sampleRate, N = 2048, Hs = N / 2, tol = 512, D = 4, M = N / 2;
    const chans = buf.numberOfChannels, ins = [];
    for (let c = 0; c < chans; c++) ins.push(buf.getChannelData(c));
    const mono = monoOf(buf), inLen = mono.length;
    const outLen = Math.floor(outSecs * sr), outs = ins.map(() => new Float32Array(outLen + N));
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / N);
    const dec = new Float32Array(Math.ceil(inLen / D));
    for (let i = 0; i < dec.length; i++) {
      let s = 0;
      for (let j = 0; j < D; j++) s += mono[i * D + j] || 0;
      dec[i] = s;
    }
    const mapOut = [], mapIn = [];
    let nominal = inStart * sr, prev = -1, op = 0;
    for (; op < outLen; op += Hs) {
      const s = sched(op / sr);
      let pos;
      if (prev < 0) pos = Math.round(nominal);
      else if (Math.abs(s - 1) < 1e-4) pos = prev + Hs;
      else {
        // Pick the frame near the nominal position that best continues the previous one.
        const nat = prev + Hs, c0 = Math.round(nominal);
        let best = -Infinity, bestP = c0;
        const nd = Math.floor(nat / D), md = M / D;
        for (let p = c0 - tol; p <= c0 + tol; p += D) {
          const pd = Math.floor(p / D);
          if (pd < 0 || pd + md >= dec.length || nd + md >= dec.length) continue;
          let dot = 0, e = 0;
          for (let i = 0; i < md; i++) {
            const v = dec[pd + i];
            dot += v * dec[nd + i];
            e += v * v;
          }
          const sc = dot / Math.sqrt(e + 1e-9);
          if (sc > best) {
            best = sc;
            bestP = p;
          }
        }
        best = -Infinity;
        let fine = bestP;
        for (let p = bestP - D; p <= bestP + D; p++) {
          if (p < 0 || p + M >= inLen) continue;
          let dot = 0, e = 0;
          for (let i = 0; i < M; i += 2) {
            const v = mono[p + i];
            dot += v * mono[nat + i];
            e += v * v;
          }
          const sc = dot / Math.sqrt(e + 1e-9);
          if (sc > best) {
            best = sc;
            fine = p;
          }
        }
        pos = fine;
      }
      if (pos < 0 || pos + N >= inLen) break;
      for (let c = 0; c < chans; c++) {
        const x = ins[c], y = outs[c];
        for (let i = 0; i < N; i++) y[op + i] += x[pos + i] * win[i];
      }
      mapOut.push((op + M) / sr);
      mapIn.push((pos + M) / sr);
      prev = pos;
      nominal = (Math.abs(s - 1) < 1e-4 ? pos : nominal) + Hs / s;
    }
    const len = Math.max(1, Math.min(outLen, op));
    const out = ctx.createBuffer(chans, len, sr);
    for (let c = 0; c < chans; c++) out.copyToChannel(outs[c].subarray(0, len), c);
    const inAt = t => {
      if (!mapOut.length) return inStart + t;
      if (t <= mapOut[0]) return mapIn[0] - (mapOut[0] - t) / sched(0);
      let lo = 0, hi = mapOut.length - 1;
      if (t >= mapOut[hi]) return mapIn[hi] + (t - mapOut[hi]);
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        mapOut[mid] <= t ? lo = mid : hi = mid;
      }
      const f = (t - mapOut[lo]) / (mapOut[hi] - mapOut[lo]);
      return mapIn[lo] + f * (mapIn[hi] - mapIn[lo]);
    };
    return { buffer: out, inAt: inAt, secs: len / sr };
  }
  function identityRender(buf, inStart) {
    const sr = buf.sampleRate, from = Math.floor(inStart * sr), len = buf.length - from, out = ctx.createBuffer(buf.numberOfChannels, len, sr);
    for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(from), c);
    return { buffer: out, inAt: t => inStart + t, secs: len / sr };
  }
  // Loudness gain the next song will get from Dynamic volume, so the overlap is level-matched.
  const gainForPath = path => {
    if (!V.on) return 1;
    const k = cache[path], est = k ? k.l : typical(), hr = k && k.p ? -1 - 20 * Math.log10(k.p) : -1;
    return 10 ** (Math.max(MAX_CUT, Math.min(V.maxBoost != null ? V.maxBoost : MAX_BOOST, V.pushPeaks ? Infinity : hr, V.target - est)) / 20);
  };
  const upCurve = (to, n = 64) => Float32Array.from({ length: n }, (_, i) => to * Math.sin(i / (n - 1) * Math.PI / 2));
  const downCurve = (from, n = 64) => Float32Array.from({ length: n }, (_, i) => from * Math.cos(i / (n - 1) * Math.PI / 2));
  const hold = (p, v, t) => {
    p.cancelScheduledValues(t);
    p.setValueAtTime(v, t);
  };

  let am = null, amPlannedFor = null;
  function planAutomix(el, a, E, nx) {
    const g = ctx.currentTime, sr = ctx.sampleRate, buf = pre.buf;
    const capA = grab(g - 20, g - .05);
    if (power(capA) < 1e-7) throw new Error("nothing recorded yet");
    const A = analyzeBeats(capA, sr), t0A = g - 20;
    const Bm = monoOf(buf), S0 = audibleStart(Bm, sr);
    const B = analyzeBeats(Bm.subarray(Math.floor(S0 * sr), Math.floor((S0 + 25) * sr)), sr);
    const eGraph = g + (E - el.currentTime), L = Math.max(4, V.fade);
    const na = attrs(nx);
    let path = "";
    try {
      path = new URL(na.permalink_url).pathname;
    } catch {}
    const vol = el.muted ? 0 : el.volume * gainForPath(path);
    const okA = A && A.conf >= 1.5, okB = B && B.conf >= 1.5;
    let s = 1, mode = "smooth";
    if (okA && okB) {
      s = [ A.period / B.period, A.period / (2 * B.period), 2 * A.period / B.period ].reduce((m, v) => Math.abs(v - 1) < Math.abs(m - 1) ? v : m);
      if (Math.abs(s - 1) <= .08) mode = "beat"; else s = 1;
    }
    let plan = null, why = okA && okB ? `tempos too far apart: ${A.bpm.toFixed(0)} vs ${B.bpm.toFixed(0)} BPM` : "no clear beat";
    if (mode === "beat") {
      const PA = A.period, beatA = k => t0A + A.phase + k * PA;
      let kEnd = Math.floor((eGraph - .1 - t0A - A.phase) / PA);
      while (((kEnd - A.down) % 4 + 4) % 4) kEnd--;
      const Tend = beatA(kEnd);
      let nBeats = Math.max(8, Math.min(32, Math.round(L / PA / 8) * 8));
      while (Tend - nBeats * PA < g + 1.5 && nBeats > 8) nBeats -= 8;
      const Tstart = Tend - nBeats * PA;
      const j0 = ((B.down % 4) + 4) % 4, dbB = S0 + B.phase + j0 * B.period;
      const inStart = Math.max(0, dbB - 1), outDB = (dbB - inStart) * s;
      const holdEnd = outDB + (nBeats + 4) * PA, rampLen = 8 * PA;
      const sched = t => t <= holdEnd ? s : t >= holdEnd + rampLen ? 1 : s + (1 - s) * (t - holdEnd) / rampLen;
      if (Tstart >= g + 1.2) {
        const r = Math.abs(s - 1) < .004 ? identityRender(buf, inStart) : stretchRender(buf, inStart, sched, holdEnd + rampLen + 16);
        // SoundCloud takes over (muted) just before the old song ends and follows our tempo ramp.
        const Thand = Tend - .15, Tsync = Tstart - outDB + holdEnd + rampLen;
        if (Tsync - (Tstart - outDB) < r.secs - 8) plan = { mode: "beat", r: r, Tstart: Tstart, Tmid: Tstart + nBeats / 2 * PA, Tend: Tend, Thand: Thand, offset: outDB, s: s, nBeats: nBeats, sched: Math.abs(s - 1) < .004 ? null : sched };
      }
      if (!plan) {
        mode = "smooth";
        why = "not enough time left for a beat-matched mix";
      }
    }
    if (!plan) {
      const Tend = Math.max(g + 2.5, eGraph - .05);
      let Tstart = Math.max(g + 1, Tend - L);
      if (okA) {
        const k = Math.round((Tstart - t0A - A.phase) / A.period);
        const snapped = t0A + A.phase + k * A.period;
        if (snapped >= g + .8) Tstart = snapped;
      }
      let inStart = S0;
      if (okB && B.phase < 2) inStart = S0 + B.phase;
      const r = identityRender(buf, inStart);
      plan = { mode: "smooth", r: r, Tstart: Tstart, Tmid: (Tstart + Tend) / 2, Tend: Tend, Thand: Math.max(g + 1, Tend - .15), offset: 0, s: 1, sched: null };
    }
    // Build the incoming chain and schedule every fade on the audio clock.
    const src = own(ctx.createBufferSource()), inSwap = own(ctx.createBiquadFilter()), inGain = own(ctx.createGain());
    src.buffer = plan.r.buffer;
    inSwap.type = "lowshelf";
    inSwap.frequency.value = 200;
    src.connect(inSwap);
    inSwap.connect(inGain);
    inGain.connect(cur.eq[0]);
    const beat = plan.mode === "beat", cut = beat ? -26 : -10;
    hold(inGain.gain, 0, g);
    inGain.gain.setValueCurveAtTime(upCurve(vol), plan.Tstart, (beat ? plan.Tmid : plan.Tend) - plan.Tstart);
    hold(inSwap.gain, cut, g);
    inSwap.gain.setValueAtTime(cut, plan.Tmid);
    inSwap.gain.linearRampToValueAtTime(0, plan.Tmid + .05);
    const f = cur.fade.gain, sw = cur.swap.gain;
    hold(f, f.value, g);
    const outFrom = beat ? plan.Tmid : plan.Tstart;
    f.setValueAtTime(f.value, outFrom);
    f.setValueCurveAtTime(downCurve(f.value), outFrom, plan.Tend - outFrom);
    hold(sw, 0, g);
    if (beat) {
      sw.setValueAtTime(0, plan.Tmid);
      sw.linearRampToValueAtTime(-26, plan.Tmid + .05);
    }
    src.start(plan.Tstart, plan.offset);
    const songPos = gt => plan.r.inAt(plan.offset + (gt - plan.Tstart));
    // How fast our copy moves through the song right now (1 = normal speed).
    const rateAt = gt => plan.sched ? 1 / plan.sched(plan.offset + (gt - plan.Tstart)) : 1;
    const desc = beat ? `beat-matched ${A.bpm.toFixed(0)} → ${B.bpm.toFixed(0)} BPM (${((plan.s - 1) * 100).toFixed(1)}% tempo), ${plan.nBeats} beats, bass swap on the bar` : `smooth crossfade (${why})${S0 > .5 ? `, skipping ${S0.toFixed(1)}s of silent intro` : ""}`;
    xlog(`automix plan: ${desc}; starts in ${(plan.Tstart - g).toFixed(1)}s` + (E < attrs(playQueue().getCurrentSound()).duration / 1e3 - 1 ? `, ending before the quiet outro` : ""));
    V.xfStatus = "Automix: " + desc;
    return { ...plan, src: src, inGain: inGain, inSwap: inSwap, vol: vol, id: na.id, from: attrs(playQueue().getCurrentSound()).id, Bm: Bm, songPos: songPos, rateAt: rateAt, bufEnd: plan.Tstart - plan.offset + plan.r.secs, phase: "mix", stable: 0, tau: null };
  }
  // fast: our copy of the next song goes quiet straight away instead of fading out, for when
  // SoundCloud has started that same song itself (you skipped mid-fade): two copies of one song
  // must never be heard over each other.
  function amCleanup(reason, restore, fast) {
    if (!am) return;
    const g = ctx.currentTime, out = fast ? .05 : restore ? .3 : .08;
    try {
      hold(am.inGain.gain, am.inGain.gain.value, g);
      am.inGain.gain.linearRampToValueAtTime(0, g + out);
      am.src.stop(g + out + .1);
    } catch {}
    hold(cur.swap.gain, cur.swap.gain.value, g);
    cur.swap.gain.linearRampToValueAtTime(0, g + .05);
    hold(cur.fade.gain, cur.fade.gain.value, g);
    cur.fade.gain.linearRampToValueAtTime(1, g + out);
    if (cur.el) cur.el.playbackRate = 1;
    am = null;
    AM.active = false;
    AM.chunks = [];
    fadingOut = false;
    fadeAt = performance.now();
    fadeTrack = trackKey();
    V.xfStatus = reason;
    xlog("automix: " + reason);
  }
  // Where SoundCloud's copy of the next song is, relative to ours (seconds; + means SoundCloud is ahead).
  function measureOffset(g, el) {
    const sr = ctx.sampleRate, D = 8, end = g - .04, X = grab(end - .3, end);
    if (power(X) < 1e-8) return null;
    const ours = am.songPos(end), Bm = am.Bm;
    const center = am.tau != null ? am.tau + (end - am.tauAt) * (am.rateUsed || 1) : el.currentTime - .05, range = am.tau != null ? .12 : .6;
    const xd = [];
    for (let i = 0; i + D <= X.length; i += D) xd.push(X[i] + X[i + 1] + X[i + 2] + X[i + 3] + X[i + 4] + X[i + 5] + X[i + 6] + X[i + 7]);
    const lenS = X.length, lo = Math.max(0, Math.floor((center - range) * sr) - lenS), hi = Math.min(Bm.length - lenS, Math.floor((center + range) * sr) - lenS);
    if (hi <= lo) return null;
    let best = -Infinity, bestS = lo;
    for (let st = lo; st <= hi; st += D) {
      let dot = 0, e = 0;
      for (let k = 0, i = st; k < xd.length; k++, i += D) {
        const v = Bm[i] + Bm[i + 1] + Bm[i + 2] + Bm[i + 3] + Bm[i + 4] + Bm[i + 5] + Bm[i + 6] + Bm[i + 7];
        dot += v * xd[k];
        e += v * v;
      }
      const sc = dot / Math.sqrt(e + 1e-9);
      if (sc > best) {
        best = sc;
        bestS = st;
      }
    }
    best = -Infinity;
    let fine = bestS;
    for (let st = Math.max(0, bestS - D); st <= Math.min(Bm.length - lenS, bestS + D); st++) {
      let dot = 0, e = 0;
      for (let i = 0; i < lenS; i += 2) {
        dot += Bm[st + i] * X[i];
        e += Bm[st + i] * Bm[st + i];
      }
      const sc = dot / Math.sqrt(e + 1e-9);
      if (sc > best) {
        best = sc;
        fine = st;
      }
    }
    am.tau = (fine + lenS) / sr;
    am.tauAt = end;
    am.rateUsed = el.playbackRate;
    return am.tau - ours;
  }
  // A song playing in an element the engine couldn't join (on iPhone, a protected MediaSource
  // stream): nothing here can turn it down, so a mix alongside it is simply heard twice.
  const looseAudio = () => [ ...document.querySelectorAll("audio,video") ].find(m => !m.paused && !m.ended && !m.muted && m.volume > 0 && m.currentTime > 0 && !m.__ctCtx && !chains.has(m) && !(m.closest && m.closest("#ct-ambient, .ct-np-bg")));
  function amStep(el, now) {
    const loose = looseAudio();
    if (loose && loose !== el) {
      amCleanup("fallback: SoundCloud is playing the song itself", true, true);
      return true;
    }
    const g = ctx.currentTime, id = currentSoundId();
    if (ctx.state === "suspended") ctx.resume();
    if (am.phase === "mix") {
      if (id === am.id) {
        // SoundCloud is on the next song: the handover, as long as we asked for it. If we didn't,
        // you skipped during the fade (or SoundCloud moved on by itself) and our copy of that very
        // song stops at once, instead of playing over SoundCloud's.
        if (!am.asked) {
          amCleanup("Automix: stopped (the next song started on its own)", true, true);
          return true;
        }
        am.phase = "hand";
        am.at = now;
      } else if (id !== am.from) {
        amCleanup("fallback: different song", true);
        return true;
      } else if (el.paused && !el.ended) {
        amCleanup("fallback: paused", true);
        return true;
      } else {
        if (g >= am.Thand) {
          am.phase = "hand";
          am.at = now;
          am.asked = true;
          const seek = am.songPos(g) + .8;
          xlog(`automix: asking SoundCloud to start the next song at ${seek.toFixed(2)}s`);
          try {
            playQueue().playNext({ seek: Math.round(seek * 1e3) });
          } catch {}
        }
        return true;
      }
    }
    if (id !== am.id) {
      if (id && id !== am.from || now - am.at > 6e3) amCleanup("fallback: different song", true);
      return true;
    }
    // SoundCloud's copy stays muted until it lines up with ours.
    if (!am.muted) {
      am.muted = true;
      hold(cur.fade.gain, 0, g);
      hold(cur.swap.gain, 0, g);
    }
    if (g > am.bufEnd - 1) {
      amCleanup("Automix: done (the handover ran out of time, small jump)", false);
      return true;
    }
    const e = cur.el;
    if (!e || e.paused || e.seeking || e.readyState < 3) return true;
    if (!am.rateSet) {
      am.rateSet = true;
      e.playbackRate = am.rateAt(g);
    }
    if (now - (am.lastAdj || 0) < 180) return true;
    const d = measureOffset(g, e);
    if (d === null) return true;
    am.lastAdj = now;
    if (Math.abs(d) > 1.2) {
      xlog(`automix: SoundCloud is ${d.toFixed(2)}s off, jumping`);
      e.currentTime = Math.max(0, e.currentTime - d);
      am.tau = null;
      am.lastAdj = now + 400;
      am.stable = 0;
      return true;
    }
    const feed = am.rateAt(g), settled = Math.abs(feed - 1) < 1e-3;
    if (settled && !am.settledAt) am.settledAt = now;
    const tolerance = settled && now - am.settledAt > 2e3 ? .02 : .008;
    if (Math.abs(d) > tolerance || !settled) {
      e.playbackRate = Math.max(.5, Math.min(1.5, feed * (1 - d * 1.6)));
      am.stable = 0;
      return true;
    }
    e.playbackRate = 1;
    if (++am.stable >= 2) {
      xlog(`automix: in sync with SoundCloud (${(d * 1e3).toFixed(1)} ms), switching over`);
      amCleanup("Automix: done", false);
    }
    return true;
  }
  function amTick(el, now) {
    if (am) return amStep(el, now);
    const pq = playQueue();
    if (!pq || el.paused || !cur || !cur.isBus) return false;
    const a = attrs(pq.getCurrentSound()), curId = a.id;
    const { dur, left } = timing(el);
    if (!isFinite(left)) return false;
    if (left < 100 && a.waveform_url && !AM.waves.has(curId)) loadWave(a);
    const E = effectiveEnd(a, dur), leftE = E - el.currentTime, nx = nextSound();
    if (!nx) {
      if (left < 75 && xfTick.noNext !== curId) {
        xfTick.noNext = curId;
        V.xfStatus = repeatOne() ? "repeat one" : "no next";
        xlog(repeatOne() ? "repeat one is on: no crossfade" : playQueue() && playQueue().hasMoreAhead && playQueue().hasMoreAhead() ? "waiting for SoundCloud to add the next autoplay song" : "no next song: SoundCloud starts autoplay only when this song ends");
      }
      return false;
    }
    const nid = attrs(nx).id;
    if (leftE < 70) tapOn();
    if (leftE < 80 && leftE > 8 && pre.id !== nid) preload(nx, 55);
    if (amPlannedFor !== curId && pre.buf && pre.id === nid && leftE <= 22 && AM.node && !AM.failed) {
      amPlannedFor = curId;
      try {
        am = planAutomix(el, a, E, nx);
        Object.assign(pre, { id: null, buf: null });
        fadingOut = true;
        return true;
      } catch (e) {
        am = null;
        xlog("automix: couldn't plan (" + (e && e.message || e) + "), using plain crossfade");
      }
    }
    // No plan (or recording unavailable): the plain crossfade takes this transition.
    if (amPlannedFor === curId || AM.failed || leftE <= 6) return xfTick(el, now);
    return false;
  }

  setInterval(() => {
    if (!cur || !V.fade) {
      if (xf) xfEnd(.2, "");
      if (am) amCleanup("", true);
      return;
    }
    const el = cur.el, k = trackKey(), now = performance.now();
    if (V.xfade && (V.mix === "automix" ? amTick(el, now) : xfTick(el, now))) return;
    if (!V.xfade && xf) xfEnd(.3, "");
    if ((!V.xfade || V.mix !== "automix") && am) amCleanup("", true);
    if (k !== fadeTrack) {
      fadeTrack = k;
      // The badge can update a moment after the audio switches; don't restart a fade-in already running.
      if (now - fadeAt > 1500) {
        fadeAt = now;
        // Only a song that follows an automatic fade-out fades in, and briefly. A song you pick
        // or skip to yourself starts at full volume straight away.
        const faded = fadingOut || cur.fade.gain.value < .5;
        fadingOut = false;
        if (faded) ramp(1, Math.min(1.5, V.fade * .2)); else if (cur.fade.gain.value < .99) ramp(1, .05);
      }
      return;
    }
    const { dur, left } = timing(el);
    if (!isFinite(left) || el.paused) return;
    if (!fadingOut && left > .05 && left <= V.fade && dur > V.fade * 3) {
      fadingOut = true;
      ramp(0, left);
    } else if (fadingOut && left > V.fade + .5) {
      // Seeked back or repeating the song: bring it back up.
      fadingOut = false;
      ramp(1, .4);
    } else if (!fadingOut && cur.fade.gain.value < .99 && now - fadeAt > 5e3) ramp(1, .4);
  }, 100);
  V.set = cfg => {
    Object.assign(V, cfg);
    if (cfg.eq) V.setEq(cfg.eq);
    if (!V.fade && cur) cur.fade.gain.value = 1;
    if (active() && last) adopt(last); else if (cur) {
      route();
      apply(true);
    }
  };
}

const inPage = code => webFrame ? webFrame.executeJavaScript(code) : Promise.resolve().then(() => (0, eval)(code));

const volLufs = () => Math.max(-30, Math.min(-6, Math.round(settings.loudTarget)));

let volSent = "";

function syncVolume() {
  const cfg = JSON.stringify({
    on: !!settings.volNorm,
    fade: settings.fade ? settings.fadeSec : 0,
    xfade: !!(settings.fade && (settings.fadeMode === "crossfade" || settings.fadeMode === "automix")),
    mix: settings.fadeMode,
    target: volLufs(),
    maxBoost: settings.maxBoost,
    pushPeaks: !!settings.pushPeaks,
    eq: settings.eq
  });
  const eqb = $(".ct-eq-btn");
  if (eqb) eqb.classList.toggle("on", settings.eq.some(v => v));
  const btn = $(".ct-vol-btn");
  if (btn) btn.classList.toggle("on", !!settings.volNorm);
  if (cfg === volSent) return;
  volSent = cfg;
  inPage(`window.__ctVol && window.__ctVol.set(${cfg})`).catch(() => {});
}

const XF_TEXT = {
  "": "Waiting for the end of the current song.",
  loading: "Loading the start of the next song…",
  ready: "Next song is ready to crossfade.",
  mixing: "Crossfading now.",
  done: "Last transition: crossfaded.",
  "done (rough)": "Last transition: crossfaded (the handover was a little late).",
  "fallback: paused": "Last transition: paused during the crossfade, so it was cancelled.",
  "fallback: seeked": "Last transition: you jumped back in the song, so it was cancelled.",
  "fallback: different song": "Last transition: a different song came next (an ad or a skip), so it used the fade.",
  "fallback: slow handover": "Last transition: SoundCloud was slow to start the next song, so it switched over without the overlap.",
  "Automix: done": "Last transition: mixed and handed back to SoundCloud in sync.",
  "no next": "No next song yet. Right after a single track you picked, SoundCloud only chooses the first autoplay song when it ends, so that one transition is a plain fade. The autoplay songs after it get mixed.",
  "repeat one": "Repeat one is on, so there's no next song to crossfade into."
};

async function copyXfDetails() {
  const info = await inPage("window.__ctVol && JSON.stringify({ status: window.__ctVol.xfStatus, diag: window.__ctVol.diag(), fade: window.__ctVol.fade, xfade: window.__ctVol.xfade, log: window.__ctVol.xfLog })").catch(e => String(e));
  const text = `Cloudtune crossfade details\n${info}\nsettings: ${JSON.stringify({ fade: settings.fade, fadeMode: settings.fadeMode, fadeSec: settings.fadeSec, volNorm: settings.volNorm })}`;
  try {
    await navigator.clipboard.writeText(text);
    showToast({ icon: "copy", title: "Crossfade details copied", sub: "Paste them into the chat.", ms: 3e3 });
  } catch {
    showToast({ icon: "copy", title: "Couldn't copy", sub: "Try again with the Cloudtune window focused." });
  }
}

async function renderXfNow() {
  const box = $("#ct-settings .ct-xf-now");
  if (!box || box.closest("[hidden]")) return;
  if (!settings.fade || settings.fadeMode === "fade") return void (box.textContent = "");
  const r = await inPage("window.__ctVol && [window.__ctVol.xfStatus, window.__ctVol.diag()]").catch(() => null) || [ "", {} ];
  const st = r[0] || "", diag = r[1] || {};
  if (diag.cur === "none") return void (box.textContent = "Status: play a song and Cloudtune connects to the player.");
  box.textContent = "Status: " + (XF_TEXT[st] || (st.startsWith("Automix") ? st.replace(/^Automix: /, "") : st.startsWith("fallback") ? st.replace(/^fallback: /, "used the fade: ") : st.startsWith("failed") ? `Couldn't preload the next song (${st.slice(8)}), so it will use the fade.` : st));
}

async function renderVolumeNow() {
  renderXfNow();
  const box = $("#ct-settings .ct-vol-now");
  if (!box || box.closest("[hidden]")) return;
  const n = settings.volNorm ? await inPage("window.__ctVol && window.__ctVol.now").catch(() => null) : null;
  const signed = v => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v).toFixed(1);
  box.textContent = !settings.volNorm ? "" : !n ? "Start a song to see it adjusted." : n.unsupported ? "This stream can't be adjusted, so it plays at its normal level." : `Now playing: about ${signed(n.loudness).replace("+", "")} LUFS, adjusted ${signed(n.gain)} dB` + (n.known ? " (remembered)" : n.seconds < 24 ? ` (measuring, ${n.seconds}s)` : "");
}

if (CT_PAGE) {
  inPage(`(${volumeEngine})()`).catch(() => {});
  setInterval(renderVolumeNow, 1e3);
}

let clipQueued = false;

// The content panel is its own scroller (so its rounded edges never move); the page keeps a
// matching scroll height and position because SoundCloud's own code watches window scrolling.
const panelObserver = new ResizeObserver(() => queueClip());

const panelChildren = new MutationObserver(() => {
  panelObserved = null;
  queueClip();
});

let panelObserved = null, panelSent = -1;

const panel = () => $("#app > .l-content");

function clipContent() {
  clipQueued = false;
  const c = panel();
  if (!c) return;
  if (c !== panelObserved) {
    panelObserver.disconnect();
    panelChildren.disconnect();
    for (const k of c.children) panelObserver.observe(k);
    panelChildren.observe(c, {
      childList: true
    });
    if (!c.ctScroll) {
      c.ctScroll = true;
      c.addEventListener("scroll", () => {
        panelSent = c.scrollTop;
        if (Math.abs(scrollY - panelSent) >= 1) scrollTo(0, panelSent);
      }, {
        passive: true
      });
    }
    panelObserved = c;
  }
  // Set on #app directly: a variable on <html> would restyle the whole page on every resize frame.
  const h = c.scrollHeight - c.clientHeight + innerHeight + "px", app = $("#app");
  if (app && app.style.height !== h) app.style.height = h;
}

window.addEventListener("scroll", () => {
  const c = panel();
  if (!c || Math.abs(scrollY - panelSent) < 1 || Math.abs(scrollY - c.scrollTop) < 1) return;
  panelSent = scrollY;
  c.scrollTop = scrollY;
}, {
  passive: true
});

const queueClip = () => {
  if (!clipQueued) {
    clipQueued = true;
    requestAnimationFrame(clipContent);
  }
};

window.addEventListener("resize", queueClip);

let resizeTimer = 0;

window.addEventListener("resize", () => {
  document.documentElement.classList.add("ct-resizing");
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => document.documentElement.classList.remove("ct-resizing"), 250);
});

let lastPlaying = null;

function tick() {
  const p = readPlayer(), n = outDev() ? readNow() : p;
  document.documentElement.classList.toggle("ct-has-player", p.has || n.has);
  if (p.playing !== lastPlaying) {
    lastPlaying = p.playing;
    ipcRenderer.send("ct:state", {
      playing: p.playing
    });
  }
  document.documentElement.classList.toggle("ct-is-playing", n.playing);
  document.documentElement.classList.toggle("ct-out-remote", !!n.remote && n.has);
  syncColor(n);
  syncPresence(p);
  syncDownloadState(p);
  if (npOpen()) renderNowPlaying(n); else if (settings.lyrics && n.has) syncLyrics(n);
}

let booted = false;

// ===================== Cloudtune on other devices =====================
// The iPhone app and Cloudtune on the PC (same network; remote.js, main-ios.js) are one player. Each
// sees what the other plays, and the music plays on one of them ("Listening on"): on the iPhone, with
// the PC chosen (or by itself, when a song starts on the PC while the iPhone is quiet), the mini player,
// Now Playing, lyrics and every play button act on the PC. The equalizer, Dynamic volume and
// transitions of the other device can be changed from either side.
let remoteDevices = [], remoteInfo = null, remoteGot = Date.now();
const REMOTE_MODES = [ [ "off", "Off" ], [ "fade", "Fade" ], [ "crossfade", "Crossfade" ], [ "automix", "Automix" ] ];
const remoteSettings = () => ({ eq: settings.eq.slice(), eqPreset: settings.eqPreset, volNorm: !!settings.volNorm, transition: settings.fade ? settings.fadeMode : "off", out: remoteOut ? 1 : 0 });
let remoteSettingsSent = "";
setInterval(() => {
  const s = remoteSettings(), k = JSON.stringify(s);
  if (k === remoteSettingsSent) return;
  remoteSettingsSent = k;
  try {
    ipcRenderer.send("ct:remote-local", s);
  } catch {}
}, 1e3);

function remoteSet(key, value) {
  if (key === "eq" && Array.isArray(value) && value.length === 5) {
    settings.eq = value.map(v => Math.max(-12, Math.min(12, Math.round(+v || 0))));
    const match = EQ_PRESETS.find(p => p[2].every((v, k) => v === settings.eq[k]));
    settings.eqPreset = match ? match[0] : "custom";
  } else if (key === "volNorm") settings.volNorm = !!value;
  else if (key === "transition" && REMOTE_MODES.some(m => m[0] === value)) {
    settings.fade = value !== "off";
    if (settings.fade) settings.fadeMode = value;
  } else return;
  saveSettings();
  if ($("#ct-eq.show")) renderEq();
  if (document.documentElement.classList.contains("ct-settings-open")) renderSettings();
}
const waitUntil = async (fn, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = fn();
    if (r) return r;
    await new Promise(r => setTimeout(r, 150));
  }
  return null;
};
const devTime = s => {
  s = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const absUrl = href => /^\/[^/]/.test(href || "") ? "https://soundcloud.com" + href : /^https:\/\/soundcloud\.com\//.test(href || "") ? href : "";
const cleanPath = u => {
  try {
    return new URL(u, "https://soundcloud.com").pathname.replace(/\/$/, "");
  } catch {
    return "";
  }
};
const localPos = p => p.passed ? toSec(p.passed) : p.progress * toSec(p.duration);

// ---- Playing a song (or a list from one of its songs on) here, asked by the other device ----
// The way a click would: the page the list comes from opens and that song's play button is pressed
// there (so SoundCloud queues the rest of the list after it), or else the play button on the song's
// own page. Then the page that was open before comes back.
const HERO_PLAY = ".fullHero__playerArea .sc-button-play, .listenEngagement .sc-button-play, .fullHero .sc-button-play";
const LIST_ITEMS = ".trackList__item, .systemPlaylistTrackList__item, .soundList__item, .searchList__item, .badgeList__item, .lazyLoadingList__list > li.sc-list-item";
const normTitle = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
let remotePlaySeq = 0;
function seekSec(t) {
  const dur = toSec(readPlayer().duration);
  if (dur && t > 0) seek(Math.min(.99, t / dur), true);
}
async function remotePlay(c) {
  if (window.__ctmPlayCtx) return window.__ctmPlayCtx(c);
  const seq = ++remotePlaySeq, live = () => seq === remotePlaySeq;
  const tr = c.track || {}, tpath = cleanPath(tr.url || ""), title = normTitle(tr.title).slice(0, 40);
  const badgePath = () => {
    const a = $(".playbackSoundBadge__titleLink");
    return a ? cleanPath(a.getAttribute("href") || "") : "";
  };
  const onSong = () => !!tpath && badgePath() === tpath && !!$(".playControls__play.playing");
  if (!onSong()) {
    const from = location.pathname + location.search;
    let pushed = 0, last = "";
    // Opens a page; the play buttons already there belong to the page before it.
    const open = path => {
      if (cleanPath(location.pathname) === cleanPath(path)) return null;
      const stale = new Set($$(".sc-button-play, .playButton"));
      history.pushState({}, "", path);
      dispatchEvent(new PopStateEvent("popstate", { state: {} }));
      pushed++;
      last = location.pathname + location.search;
      return stale;
    };
    const fresh = (stale, b) => b && !(stale && stale.has(b)) ? b : null;
    const shuffle = $(".shuffleControl");
    if (shuffle && shuffle.classList.contains("m-shuffling") !== !!c.shuffle) shuffle.click();
    let btn = null;
    if (c.path) {
      const stale = open(c.path), i = Math.max(0, +c.i || 0);
      let seen = -1, since = Date.now();
      btn = await waitUntil(() => {
        if (!live()) return "stop";
        const items = $$(LIST_ITEMS).filter(el => fresh(stale, el.querySelector(".sc-button-play, .playButton")));
        const titleOf = el => normTitle((el.querySelector(".trackItem__trackTitle, .soundTitle__title, .playableTile__mainHeading, .playableTile__heading, a.sc-link-primary") || {}).textContent);
        const btnOf = el => el.querySelector(".sc-button-play, .playButton");
        if (title) {
          for (const k of [ i, i - 1, i + 1, i - 2, i + 2, i - 3, i + 3 ]) if (items[k] && titleOf(items[k]).includes(title)) return btnOf(items[k]);
          const any = items.find(el => titleOf(el).includes(title));
          if (any) return btnOf(any);
        } else if (items[i]) return btnOf(items[i]);
        // Not loaded yet: scroll so SoundCloud loads more; once the list stops growing without it, the
        // song's own page is used instead.
        if (items.length !== seen) {
          seen = items.length;
          since = Date.now();
        } else if (items.length && Date.now() - since > 2500) return "none";
        if (items.length && items.length <= i + 3) {
          const lc = $(".l-content"), sc = lc && lc.scrollHeight > lc.clientHeight + 10 ? lc : document.scrollingElement;
          sc.scrollTop = sc.scrollHeight;
          dispatchEvent(new Event("scroll"));
        }
        return null;
      }, 9e3);
      if (btn === "stop") return;
      if (btn === "none") btn = null;
    }
    if (!btn && tpath) {
      const stale = open(tpath);
      btn = await waitUntil(() => !live() ? "stop" : cleanPath(location.pathname) === tpath && $$(HERO_PLAY).find(b => fresh(stale, b)), 1e4);
      if (btn === "stop") return;
    }
    if (!btn) return;
    for (let tries = 0; tries < 3 && live() && !onSong(); tries++) {
      await new Promise(r => setTimeout(r, tries ? 400 : 500));
      if (tpath && badgePath() === tpath) {
        // SoundCloud has the song and is loading it: wait; press play only if it's still paused then.
        if (await waitUntil(onSong, 7e3)) break;
        const pb = $(".playControls__play");
        if (pb && !pb.classList.contains("playing") && badgePath() === tpath) pb.click();
      } else {
        const b = btn.isConnected ? btn : $(HERO_PLAY);
        if (b && !b.classList.contains("sc-button-pause")) b.click();
      }
      if (!tpath || await waitUntil(onSong, 7e3)) break;
    }
    // The song is in the player but paused: play.
    if (live() && tpath && badgePath() === tpath && !onSong()) click(".playControls__play");
    // The page that was open comes back (unless another one was opened meanwhile).
    if (pushed && live()) setTimeout(() => {
      if (location.pathname + location.search === last && last !== from) history.go(-pushed);
    }, 900);
  }
  const started = live() && !!await waitUntil(onSong, 3e3);
  if (started) {
    await new Promise(r => setTimeout(r, 250));
    const t = typeof c.t === "function" ? c.t() : c.t;
    if (t > 2) seekSec(t);
  }
  return started;
}
const playUrlAt = (url, t) => window.__ctmPlayUrl ? window.__ctmPlayUrl(url, t) : remotePlay({ track: { url }, t });

function runRemote(c) {
  if (!c || !booted) return;
  const playing = !!$(".playControls__play.playing");
  // Music sent here from the other device: it plays here now.
  if ((c.c === "playUrl" || c.c === "playCtx") && remoteOut) setOut("", false);
  if (c.c === "toggle") click(".playControls__play");
  else if (c.c === "play") playing || click(".playControls__play");
  else if (c.c === "pause") {
    handoffTo = null;
    pauseHere();
  }
  else if (c.c === "next") click(".playControls__next");
  else if (c.c === "prev") click(".playControls__prev");
  else if (c.c === "like") click(".playbackSoundBadge__like, .playbackSoundBadge .sc-button-like");
  else if (c.c === "shuffle") click(".shuffleControl");
  else if (c.c === "repeat") click(".repeatControl");
  else if (c.c === "seek") {
    const dur = toSec(readPlayer().duration);
    if (dur) seek(Math.max(0, Math.min(1, +c.t / dur)), true);
  } else if (c.c === "playUrl" && absUrl(c.url)) handoffHere(absUrl(c.url), +c.t || 0, +c.handoff || 0);
  else if (c.c === "playCtx" && (!c.path || /^\/[^/]/.test(c.path)) && (!c.track || absUrl(c.track.url))) remotePlay({ path: c.path || "", i: +c.i || 0, track: c.track && { id: c.track.id, title: String(c.track.title || ""), url: absUrl(c.track.url) }, shuffle: !!c.shuffle, t: +c.t || 0 });
  else if (c.c === "set") remoteSet(c.key, c.value);
}

// ---- Moving the music between devices without a gap ----
// The song keeps playing where it was until it has started here, at the second it has reached there
// by then; only then does the other device stop.
const livePos = d => {
  const st = d.state;
  return Math.max(0, st.playing ? (+st.pos || 0) + (Date.now() - remoteGot) / 1e3 : +st.pos || 0);
};
const sourceOf = url => {
  const playing = remoteDevices.filter(d => d.online && d.state && d.state.playing);
  return playing.find(d => d.state.url && cleanPath(d.state.url) === cleanPath(url)) || (playing.length === 1 ? playing[0] : null);
};
async function takeOver(url, from, t, stopped) {
  const at = Date.now();
  const pos = () => {
    if (stopped) return t;
    const d = from && remoteDevices.find(x => x.id === from.id && x.online && x.state && x.state.playing);
    return d ? livePos(d) : t + (Date.now() - at) / 1e3;
  };
  const ok = await playUrlAt(url, pos);
  if (ok && from) remoteSend(from.id, { c: "pause" }).catch(() => {});
  return ok;
}
// handoff 2: the other device already stopped at t (it went quiet first); continue from exactly there.
const handoffHere = (url, t, handoff) => handoff === 2 ? takeOver(url, null, t, true) : takeOver(url, handoff ? sourceOf(url) : null, t);
// Sent away: this device stops by itself as soon as it sees the other one playing the song.
let handoffTo = null;
// Pausing here once: the other device's "pause" and seeing it play the song usually arrive together,
// and a second press before the player has caught up would start the music again.
let pausedHereAt = 0;
function pauseHere() {
  if (Date.now() - pausedHereAt < 2500 || !$(".playControls__play.playing")) return;
  pausedHereAt = Date.now();
  click(".playControls__play");
  // Still playing once the player has caught up (and the music plays elsewhere now): once more.
  setTimeout(() => {
    if ($(".playControls__play.playing") && outDev()) click(".playControls__play");
  }, 3e3);
}
function handOff(id, url) {
  handoffTo = { id, path: cleanPath(url), until: Date.now() + 3e4 };
}
function finishHandoff() {
  if (!handoffTo) return;
  if (Date.now() > handoffTo.until) return void (handoffTo = null);
  const d = remoteDevices.find(x => x.id === handoffTo.id && x.online && x.state && x.state.playing && x.state.url);
  if (!d || cleanPath(d.state.url) !== handoffTo.path) return;
  handoffTo = null;
  pauseHere();
}

// ---- Listening on: the device the music plays on ----
let remoteOut = "", outSetAt = 0, outOpt = null, outFlags = null;
// Like and shuffle show as tapped right away, until the device's answer comes.
const outFlag = (d, k) => outFlags && Date.now() < outFlags.until && k in outFlags ? outFlags[k] : !!d.state[k];
try {
  remoteOut = localStorage.getItem("ct:out") || "";
} catch {}
const outDev = () => remoteOut && remoteDevices.find(d => d.id === remoteOut && d.online && d.state) || null;
// Right after a command the device's answer takes a moment: until then it shows as asked.
const outLive = (d, k) => outOpt && Date.now() < outOpt.until ? outOpt[k] : d.state[k];
function outPos(d) {
  const st = d.state, o = outOpt && Date.now() < outOpt.until ? outOpt : { pos: +st.pos || 0, playing: st.playing, at: remoteGot };
  const pos = o.playing && !o.hold ? o.pos + (Date.now() - o.at) / 1e3 : o.pos, dur = o.song ? o.song.dur : st.dur;
  return Math.max(0, dur ? Math.min(dur, pos) : pos);
}
// The song on its way to the device (until the device plays it), shown in its place meanwhile.
const outSong = d => outOpt && Date.now() < outOpt.until && outOpt.song && cleanPath(d.state.url || "") !== outOpt.path ? outOpt.song : null;
// What plays, here or on the chosen device, the way readPlayer() describes it.
function readNow() {
  const d = outDev();
  if (!d) return readPlayer();
  const st = { ...d.state, ...outSong(d) }, dur = +st.dur || 0, pos = outPos(d), art = st.art || "";
  return {
    has: !!st.title,
    remote: d,
    art: art.replace(/-t500x500\./, "-t200x200."),
    bigArt: art,
    title: st.title || "",
    titleHref: st.url ? cleanPath(st.url) : "",
    artist: st.artist || "",
    artistHref: st.artistUrl ? cleanPath(st.artistUrl) : "",
    playing: !!outLive(d, "playing"),
    passed: devTime(pos),
    duration: devTime(dur),
    progress: dur ? Math.min(1, pos / dur) : 0,
    liked: outFlag(d, "liked"),
    shuffle: outFlag(d, "shuffle"),
    repeat: /^(one|all)$/.test(st.repeat) ? st.repeat : "none"
  };
}
// A command for the music: sent to the device it plays on (true), or false when it plays here.
function outCmd(c) {
  const d = outDev();
  if (!d) return false;
  const now = Date.now(), pos = outPos(d), playing = !!outLive(d, "playing");
  // A song still on its way stays shown through a pause or a seek.
  const keep = outOpt && now < outOpt.until && outOpt.path ? { path: outOpt.path, song: outOpt.song, until: outOpt.until } : {};
  if (c.c === "toggle") outOpt = { until: now + 4e3, ...keep, playing: !playing, pos, at: now };
  if (c.c === "toggle" && playing || c.c === "pause") pauseHere();
  else if (c.c === "seek") outOpt = { until: now + 4e3, ...keep, playing, pos: +c.t || 0, at: now };
  else if (/^(next|prev)$/.test(c.c)) outOpt = { playing: true, pos: 0, at: now, until: now + 2500 };
  // A song sent there: playing from the start (or its place) until the device says it plays it.
  else if (c.c === "playCtx" || c.c === "playUrl") outOpt = { playing: true, pos: +c.t || 0, at: now, until: now + 15e3, path: cleanPath(c.url || c.track && c.track.url || "") };
  if (c.c === "like" || c.c === "shuffle") {
    const k = c.c === "like" ? "liked" : "shuffle";
    outFlags = { ...(outFlags && now < outFlags.until ? outFlags : {}), [k]: !outFlag(d, k), until: now + 4e3 };
  }
  if (/^(next|prev|playCtx|playUrl)$/.test(c.c)) outFlags = null;
  remoteSend(d.id, c).catch(() => {});
  if (booted) tick();
  return true;
}
// Chooses where the music plays; with move, what plays now continues there from the same place.
function setOut(id, move = true) {
  id = id || "";
  const prev = outDev();
  if (id === remoteOut) return syncOut();
  const prevPos = prev ? outPos(prev) : 0, prevPlaying = prev && !!outLive(prev, "playing");
  remoteOut = id;
  outOpt = null;
  outSetAt = Date.now();
  try {
    localStorage.setItem("ct:out", id);
  } catch {}
  const d = outDev(), here = readPlayer();
  // The device that takes over stops the other one once it plays (see takeOver).
  if (move && d && here.has && here.playing && absUrl(here.titleHref)) {
    const url = absUrl(here.titleHref);
    handOff(d.id, url);
    outCmd({ c: "playUrl", url, t: localPos(here), handoff: 2 });
    outOpt.song = { title: here.title, artist: here.artist, art: here.bigArt, url, artistUrl: absUrl(here.artistHref), dur: toSec(here.duration) };
    outOpt.hold = true; // the clock waits at this second until the other device plays from it
    // SoundCloud plays on one device of an account at a time: this one stops first, so the other can
    // start (from this second; the screen carries on as if nothing happened).
    pauseHere();
  }
  else if (move && !id && prev && prev.state.title) {
    if (prevPlaying && absUrl(prev.state.url)) takeOver(absUrl(prev.state.url), prev, prevPos);
    else remoteSend(prev.id, { c: "pause" }).catch(() => {});
  }
  syncOut();
}
function syncOut() {
  if (booted) tick();
  renderDevices();
  try {
    window.dispatchEvent(new CustomEvent("ct-out"));
  } catch {}
}
// The iPhone follows the PC: a song starting there while nothing plays here makes the PC the place the
// music plays, and music started here again (lock screen, headphones) makes it this iPhone.
const devWasPlaying = new Map();
function followOut() {
  if (!document.documentElement.classList.contains("ct-mobile")) return;
  const herePlaying = !!$(".playControls__play.playing");
  if (remoteOut && herePlaying && Date.now() - outSetAt > 15e3) {
    remoteOut = "";
    try {
      localStorage.setItem("ct:out", "");
    } catch {}
  }
  for (const dv of remoteDevices) {
    const on = !!(dv.online && dv.state && dv.state.playing && dv.state.title), was = devWasPlaying.get(dv.id);
    devWasPlaying.set(dv.id, on);
    if (on && !was && !remoteOut && !herePlaying) {
      remoteOut = dv.id;
      outSetAt = Date.now();
      try {
        localStorage.setItem("ct:out", dv.id);
      } catch {}
    }
  }
}
window.__ctOut = {
  dev: outDev,
  set: setOut,
  cmd: outCmd,
  now: readNow,
  id: () => remoteOut,
  seekFrac: f => {
    const d = outDev();
    return !!d && outCmd({ c: "seek", t: Math.max(0, Math.min(1, f)) * (+d.state.dur || 0) });
  }
};
window.__ctOpenNp = withLyrics => openNowPlaying(withLyrics);

// ---- Interrupted music (iPhone) ----
// A call, Siri, a video in another app: iOS stops the song and WebKit leaves it paused, even once
// the other sound is over. The app says when the interruption starts and ends (CTWebController), and
// the song carries on from the exact second it stopped — unless you paused it yourself meanwhile, or
// the song was already paused when the interruption came.
let interruptedAt = 0, userPausedAt = 0, resuming = false;
document.addEventListener("click", e => {
  const t = e.target;
  if (e.isTrusted && t && t.closest && t.closest('.playControls__play, .ct-np-play, [data-np="toggle"], [data-ct-cmd="toggle"]')) userPausedAt = Date.now();
}, true);
ipcRenderer.on("ct:audio-interrupt", (_e, p) => {
  if (p && p.state === "began") {
    // Nothing was playing: there is nothing to carry on with.
    interruptedAt = p.playing === false ? 0 : Date.now();
    return;
  }
  // The app only says it's over for music that was playing. If the page was asleep when it began,
  // the app's own time of the interruption counts.
  const since = interruptedAt || +(p && p.since) || Date.now() - 1e3;
  if (resuming) return;
  // You pressed pause while it was interrupted: it stays paused.
  if (userPausedAt > since - 500) return void (interruptedAt = 0);
  // SoundCloud's player can take a moment to accept play again: a few tries. The audio is woken up
  // every time (iOS leaves it suspended), whatever SoundCloud's play button shows.
  resuming = true;
  let tries = 0;
  const done = () => {
    resuming = false;
    interruptedAt = 0;
  };
  const go = async () => {
    if (userPausedAt > since - 500 || !$(".playbackSoundBadge__titleLink")) return done();
    const st = await inPage("window.__ctResume ? window.__ctResume() : (window.__ctWake && window.__ctWake(), null)").catch(() => null);
    if (st && st.playing && $(".playControls__play.playing")) return done();
    // Only pressed when SoundCloud shows it paused, and well apart: SoundCloud marks itself as
    // playing a moment after it starts, and pressing again too soon would pause the song instead.
    if (!$(".playControls__play.playing")) click(".playControls__play");
    if (++tries < 6) setTimeout(go, 2500);
    else done();
  };
  setTimeout(go, 200);
});

ipcRenderer.on("ct:remote-cmd", (_e, c) => runRemote(c));
ipcRenderer.on("ct:remote", (_e, l) => {
  remoteDevices = Array.isArray(l) ? l : [];
  remoteGot = Date.now();
  // The device now plays the song sent to it: its own state from here on.
  nudgeOut();
  finishHandoff();
  followOut();
  syncOut();
});
// A song sent to the device: done once it plays it; if it has the song but sits paused (SoundCloud held
// it back), play is pressed there, up to three times.
function nudgeOut() {
  const od = outDev();
  if (outOpt && outOpt.path && od && od.state.playing && cleanPath(od.state.url || "") === outOpt.path) outOpt = null;
  else if (outOpt && outOpt.path && outOpt.playing && od && cleanPath(od.state.url || "") === outOpt.path && !od.state.playing && Date.now() < outOpt.until) {
    // Paused there for a moment first (not just starting up: a press then would pause it).
    outOpt.pausedSince = outOpt.pausedSince || Date.now();
    if (Date.now() - outOpt.pausedSince < 1500 || (outOpt.nudges || 0) >= 3 || Date.now() - (outOpt.nudgedAt || 0) < 2500) return;
    outOpt.nudges = (outOpt.nudges || 0) + 1;
    outOpt.nudgedAt = Date.now();
    remoteSend(od.id, { c: "play" }).catch(() => {});
  }
}
setInterval(() => outOpt && outOpt.path && nudgeOut(), 1e3);
ipcRenderer.on("ct:remote-pair", (_e, d) => showToast({
  icon: "devices",
  title: `${d.name} wants to connect`,
  sub: "Once allowed, it plays with this PC as one: it shows what's playing here and can play music here.",
  action: { label: "Allow", run: () => ipcRenderer.invoke("ct:remote-answer", d.id, true).then(l => { remoteDevices = l || remoteDevices; renderDevices(); }) },
  ms: 6e4
}));

// ---- Vertical equalizer bars (Devices panels): drag a bar up or down, -12 to +12 dB ----
const veqFmt = v => v > 0 ? "+" + v : String(v);
const veqHtml = (eq, labels, attrs) => `<div class="ct-veq">${labels.map((l, i) => {
  const v = Math.max(-12, Math.min(12, Math.round(+(eq || [])[i] || 0)));
  return `<div class="ct-veq-band" data-band="${i}" ${attrs} style="--v:${((v + 12) / 24).toFixed(3)}"><output>${veqFmt(v)}</output><div class="ct-veq-track"><i class="ct-veq-fill"></i><b class="ct-veq-knob"></b></div><span>${l}</span></div>`;
}).join("")}</div>`;
function veqBind(root, onSet) {
  let drag = null;
  const move = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = drag.track.getBoundingClientRect();
    const v = Math.round(Math.max(-12, Math.min(12, (1 - (e.clientY - r.top) / r.height) * 24 - 12)));
    if (v === drag.v) return;
    drag.v = v;
    drag.band.style.setProperty("--v", ((v + 12) / 24).toFixed(3));
    drag.band.querySelector("output").textContent = veqFmt(v);
  };
  root.addEventListener("pointerdown", e => {
    const band = e.target.closest(".ct-veq-band");
    if (!band || e.button > 0) return;
    e.preventDefault();
    drag = { band, track: band.querySelector(".ct-veq-track"), id: e.pointerId, v: null };
    try {
      band.setPointerCapture(e.pointerId);
    } catch {}
    band.classList.add("drag");
    move(e);
  });
  root.addEventListener("pointermove", move);
  root.addEventListener("touchmove", e => {
    if (drag || e.target.closest(".ct-veq-band")) e.preventDefault();
  }, { passive: false });
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    d.band.classList.remove("drag");
    if (d.v !== null) onSet(d.band, +d.band.dataset.band, d.v);
  };
  root.addEventListener("pointerup", end);
  root.addEventListener("pointercancel", end);
}
window.__ctVeq = { html: veqHtml, bind: veqBind };

// ---- The Devices panel (PC): where the music plays, each device's song, controls and sound ----
const remoteSend = (id, cmd) => ipcRenderer.invoke("ct:remote-send", id, cmd);
let devEq = null; // the bars just moved, shown until the device confirms them: { id, eq, until }
const devFlip = new Map; // like and shuffle just clicked, the same way: id -> { liked, shuffle, until }
function toggleDevices() {
  let el = $("#ct-dev");
  if (el && el.classList.contains("show")) return el.classList.remove("show");
  if (!el) {
    el = document.createElement("div");
    el.id = "ct-dev";
    document.body.appendChild(el);
    el.addEventListener("click", onDevicesClick);
    el.addEventListener("change", onDevicesInput);
    veqBind(el, (band, i, v) => {
      const id = band.dataset.id, d = remoteDevices.find(x => x.id === id);
      const eq = (devEq && devEq.id === id && Date.now() < devEq.until ? devEq.eq : d && d.state && d.state.settings && d.state.settings.eq || [ 0, 0, 0, 0, 0 ]).slice();
      eq[i] = v;
      devEq = { id, eq, until: Date.now() + 5e3 };
      remoteSend(id, { c: "set", key: "eq", value: eq });
    });
    document.addEventListener("click", e => {
      if (el.classList.contains("show") && !e.target.closest("#ct-dev, .ct-dev-btn, #ct-toast")) el.classList.remove("show");
    });
    setInterval(() => el.classList.contains("show") && renderDevices(), 1e3);
  }
  ipcRenderer.invoke("ct:remote-info").then(i => {
    remoteInfo = i;
    renderDevices();
  }).catch(() => {});
  ipcRenderer.invoke("ct:remote-list").then(l => {
    remoteDevices = l || [];
    renderDevices();
  }).catch(() => {});
  el.classList.add("show");
  renderDevices();
}
const devBars = '<span class="ct-dev-bars" aria-hidden="true"><i></i><i></i><i></i></span>';
function renderDevices() {
  const btn = $(".ct-dev-btn");
  if (btn) btn.classList.toggle("on", remoteDevices.some(d => d.online && d.state && d.state.playing));
  const el = $("#ct-dev");
  if (!el || !el.classList.contains("show") || el.querySelector(".ct-veq-band.drag")) return;
  const p = readPlayer();
  // The same phone paired again (a reinstall gives it a new id): only the connected one is listed.
  const list = remoteDevices.filter(d => d.online || d.pending || !remoteDevices.some(o => o !== d && o.online && o.name === d.name));
  const line = (st, sub) => st && st.title ? `<b>${esc(st.title)}</b><small>${esc(st.artist || "")}${sub ? " · " + sub : ""}</small>` : `<b class="dim">Nothing playing</b><small>${sub || ""}</small>`;
  const herePlays = p.has && p.playing;
  const row = d => {
    const id = esc(d.id);
    if (d.pending) return `<div class="ct-dev-row"><span class="ct-dev-ico">${svg("phone")}</span><span class="ct-dev-txt"><b>${esc(d.name)}</b><small>Wants to connect</small></span>
      <span class="ct-dev-act"><button class="ct-btn" data-dev="allow" data-id="${id}">Allow</button><button class="ct-btn ct-btn-ghost" data-dev="deny" data-id="${id}">Not now</button></span></div>`;
    if (!d.online) return `<div class="ct-dev-row off"><span class="ct-dev-ico">${svg("phone")}</span><span class="ct-dev-txt"><b>${esc(d.name)}</b><small>Not connected · open Cloudtune on it, on this Wi-Fi</small></span>
      <span class="ct-dev-act"><button class="ct-icon-btn" data-dev="forget" data-id="${id}" title="Forget this device">${svg("close")}</button></span></div>`;
    const st = d.state, plays = !!(st && st.playing), ctl = !!(st && st.settings && st.settings.out);
    return `<div class="ct-dev-row pick${plays ? " on" : ""}" data-dev="pick" data-id="${id}" title="${p.has ? "Move the music to " + esc(d.name) : esc(d.name)}">
      <span class="ct-dev-ico">${svg("phone")}</span>
      <span class="ct-dev-txt"><small class="ct-dev-who">${esc(d.name)}${plays ? devBars : ""}</small>${ctl && !plays ? `<b>Controlling this PC</b><small>Plays everything here</small>` : line(st, st && st.title && !plays ? `${devTime(st.pos)} / ${devTime(st.dur)}` : "")}</span>
      ${st && st.title || herePlays ? `<span class="ct-dev-act">
        ${plays ? `<button class="ct-icon-btn" data-dev="prev" data-id="${id}" title="Previous">${svg("prev")}</button>` : ""}
        <button class="ct-icon-btn ct-dev-pp" data-dev="${!plays && herePlays ? "pick" : "toggle"}" data-id="${id}" title="${!plays && herePlays ? "Play this PC's song on " + esc(d.name) : "Play/Pause"}">${svg(plays ? "pause" : "play")}</button>
        ${plays ? `<button class="ct-icon-btn" data-dev="next" data-id="${id}" title="Next">${svg("next")}</button>` : ""}</span>` : ""}
      ${plays ? (() => {
        // Like, shuffle and repeat of the song playing there (shown as clicked until it answers).
        const f = devFlip.get(d.id), flag = k => f && Date.now() < f.until && k in f ? f[k] : !!st[k], rep = st.repeat === "one" ? "one" : st.repeat === "all" ? "all" : "none";
        const frac = st.dur ? Math.min(1, st.pos / st.dur) : 0;
        return `<span class="ct-dev-more">
        <button class="ct-icon-btn${flag("liked") ? " on" : ""}" data-dev="like" data-id="${id}" title="${flag("liked") ? "Remove from" : "Add to"} liked tracks">${svg(flag("liked") ? "heartFill" : "heart")}</button>
        <button class="ct-icon-btn${flag("shuffle") ? " on" : ""}" data-dev="shuffle" data-id="${id}" title="Shuffle">${svg("shuffle")}</button>
        <button class="ct-icon-btn${rep !== "none" ? " on" : ""}" data-dev="repeat" data-id="${id}" title="Repeat${rep === "one" ? " one" : rep === "all" ? " all" : ""}">${svg(rep === "one" ? "repeatOnce" : "repeat")}</button>
        <small>${devTime(st.pos)}</small><i class="ct-dev-tl"><i style="width:${(frac * 100).toFixed(1)}%"></i></i><small>${devTime(st.dur)}</small></span>`;
      })() : ""}
    </div>`;
  };
  const sound = list.find(d => d.online && d.state && d.state.settings);
  let soundHtml = "";
  if (sound) {
    const s = sound.state.settings, id = esc(sound.id), eq = devEq && devEq.id === sound.id && Date.now() < devEq.until ? devEq.eq : s.eq;
    soundHtml = `<div class="ct-dev-sound">
      <h4>Sound on ${esc(sound.name)}</h4>
      <label class="ct-dev-tog"><span><b>Dynamic volume</b><small>Every song at the same loudness</small></span><input type="checkbox" data-devset="volNorm" data-id="${id}" ${s.volNorm ? "checked" : ""}><i></i></label>
      <div class="ct-dev-lbl">Transitions</div>
      <div class="ct-dev-seg">${REMOTE_MODES.map(([v, n]) => `<button data-devmode="${v}" data-id="${id}" class="${s.transition === v ? "on" : ""}">${n}</button>`).join("")}</div>
      <div class="ct-dev-lbl">Equalizer</div>
      <div class="ct-dev-chips">${EQ_PRESETS.slice(0, 6).map(([v, n]) => `<button data-deveq="${v}" data-id="${id}" class="${s.eqPreset === v ? "on" : ""}">${n}</button>`).join("")}</div>
      ${veqHtml(eq, EQ_LABELS, `data-id="${id}"`)}
    </div>`;
  }
  el.innerHTML = `<div class="ct-dev-head"><b>Devices</b><small>Click one to move the music there</small></div>
    <div class="ct-dev-list">
      <div class="ct-dev-row pick here${herePlays ? " on" : ""}" data-dev="pick" data-id="">
        <span class="ct-dev-ico">${svg("desktop")}</span>
        <span class="ct-dev-txt"><small class="ct-dev-who">This PC${remoteInfo ? " · " + esc(remoteInfo.name) : ""}${herePlays ? devBars : ""}</small>${line(p.has ? { title: p.title, artist: p.artist } : null, "")}</span>
      </div>
      ${list.map(row).join("")}
    </div>
    ${list.length ? "" : `<p class="ct-dev-empty">${svg("phone")}<span><b>No other devices yet</b>Open Cloudtune on your iPhone on the same Wi-Fi and it shows up here.</span></p>`}
    ${soundHtml}
    <p class="ct-dev-note">Windows may ask once to let Cloudtune use the local network: allow it on private networks.</p>`;
}
function onDevicesClick(e) {
  e.stopPropagation();
  const b = e.target.closest("[data-dev], [data-devmode], [data-deveq]");
  if (!b) return;
  const id = b.dataset.id, d = remoteDevices.find(x => x.id === id), st = d && d.state;
  const a = b.dataset.dev;
  if (b.dataset.devmode) remoteSend(id, { c: "set", key: "transition", value: b.dataset.devmode });
  else if (b.dataset.deveq) {
    const pr = EQ_PRESETS.find(x => x[0] === b.dataset.deveq);
    if (pr) {
      devEq = { id, eq: pr[2].slice(), until: Date.now() + 5e3 };
      remoteSend(id, { c: "set", key: "eq", value: pr[2] });
    }
  } else if (a === "allow" || a === "deny") ipcRenderer.invoke("ct:remote-answer", id, a === "allow").then(l => { remoteDevices = l || []; renderDevices(); });
  else if (a === "forget") ipcRenderer.invoke("ct:remote-forget", id).then(l => { remoteDevices = l || []; renderDevices(); });
  else if (a === "pick") {
    const p = readPlayer();
    if (!id) {
      // Back to this PC: the song playing on the device continues here.
      const other = remoteDevices.find(x => x.online && x.state && x.state.playing && x.state.title);
      if (other && absUrl(other.state.url)) takeOver(absUrl(other.state.url), other, livePos(other));
    } else if (d && d.online && p.has && p.playing && absUrl(p.titleHref)) {
      // The song playing here continues on the device, from the same second; this PC stops once it plays.
      handOff(id, absUrl(p.titleHref));
      remoteSend(id, { c: "playUrl", url: absUrl(p.titleHref), t: localPos(p), handoff: 1 });
      showToast({ icon: "devices", title: "Moving to " + d.name, sub: "It keeps playing here until it starts there.", ms: 3e3 });
    }
  } else if (a) {
    if ((a === "like" || a === "shuffle") && st) {
      const k = a === "like" ? "liked" : "shuffle", f = devFlip.get(id), cur = f && Date.now() < f.until && k in f ? f[k] : !!st[k];
      devFlip.set(id, { ...(f && Date.now() < f.until ? f : {}), [k]: !cur, until: Date.now() + 4e3 });
    }
    remoteSend(id, { c: a });
  }
  setTimeout(renderDevices, a === "like" || a === "shuffle" ? 0 : 300);
}
function onDevicesInput(e) {
  const t = e.target, id = t.dataset.id;
  if (t.dataset.devset === "volNorm") remoteSend(id, { c: "set", key: "volNorm", value: t.checked });
}

function boot() {
  booted = true;
  if (OFFLINE_PAGE && !navigator.onLine) setTimeout(() => showToast({ icon: "download", title: "No internet: playing your downloads", sub: "Your themes, backgrounds, equalizer and mixing all still work. SoundCloud features come back when you reconnect.", ms: 6e3 }), 800);
  if (!OFFLINE_PAGE) ipcRenderer.send("ct:settings-save", JSON.stringify(settings));
  applySettings();
  ensureChrome();
  onRoute();
  loadLibrary();
  loadCustomBg();
  refreshAccount();
  setInterval(() => {
    ensureChrome();
    onRoute();
    syncHome();
    syncSigninHelp();
    syncPageDownload();
    queueClip();
    if (!npOpen()) tick();
  }, 400);
  setInterval(loadLibrary, 5 * 60 * 1e3);
  window.addEventListener("focus", () => {
    if (!library.length) loadLibrary();
  });
}

if (CT_PAGE) {
  window.addEventListener("DOMContentLoaded", boot);
}