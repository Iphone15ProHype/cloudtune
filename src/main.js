const { app, BrowserWindow, shell, session, ipcMain, nativeImage, screen, protocol, safeStorage } = require("electron");

const { Readable } = require("stream");

// ctmedia://bg/video serves the user's background video to the page. It's a private scheme so the
// https page can stream a local file, with range requests so looping and seeking work.
// ctoffline:// serves downloaded songs, decrypted in memory, to Cloudtune's own window only.
protocol.registerSchemesAsPrivileged([ "ctmedia", "ctoffline" ].map(scheme => ({
  scheme: scheme,
  privileges: {
    standard: true,
    secure: true,
    stream: true,
    supportFetchAPI: true,
    corsEnabled: true,
    bypassCSP: true
  }
})));

const fs = require("fs");

const path = require("path");

const crypto = require("crypto");

const { DiscordPresence } = require("./discord");

const { createOffline } = require("./offline");
const createRemote = require("./remote");

const OFFLINE_PAGE = path.join(__dirname, "offline.html");

const TEST = !!process.env.CT_SHOT;

if (TEST && process.env.CT_USERDATA) app.setPath("userData", process.env.CT_USERDATA);

const PARTITION = TEST && !process.env.CT_REAL ? "persist:cloudtune-test" : "persist:cloudtune";

const CSS_PATH = path.join(__dirname, "theme.css");

const fontFace = (file, range) => `@font-face{font-family:"Figtree";font-style:normal;font-weight:300 900;font-display:swap;` + `src:url(data:font/woff2;base64,${fs.readFileSync(path.join(__dirname, "assets", file)).toString("base64")}) format("woff2");unicode-range:${range}}`;

const FONT_CSS = fontFace("figtree.woff2", "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD") + fontFace("figtree-ext.woff2", "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF") + fontFace("outfit.woff2", "U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122").replace('"Figtree"', '"Outfit"') + fontFace("space-grotesk.woff2", "U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122").replace('"Figtree"', '"Space Grotesk"');

let win = null;

let clientId = null;

const primary = TEST || app.requestSingleInstanceLock();

if (!primary) app.quit();

app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

const statePath = () => path.join(app.getPath("userData"), "window-state.json");

function loadState() {
  const fallback = {
    width: +process.env.CT_W || 1400,
    height: +process.env.CT_H || 900
  };
  if (TEST) return fallback;
  try {
    const st = JSON.parse(fs.readFileSync(statePath(), "utf8"));
    const visible = screen.getAllDisplays().some(d => {
      const a = d.workArea;
      return st.x < a.x + a.width - 100 && st.x + st.width > a.x + 100 && st.y >= a.y - 10 && st.y < a.y + a.height - 100;
    });
    return visible ? st : {
      width: st.width || 1400,
      height: st.height || 900,
      maximized: st.maximized
    };
  } catch {
    return fallback;
  }
}

function saveState() {
  if (TEST || !win || win.isDestroyed()) return;
  const b = win.getNormalBounds();
  fs.writeFileSync(statePath(), JSON.stringify({
    ...b,
    maximized: win.isMaximized(),
    zoom: userZoom
  }));
}

let userZoom = null, overlay = {
  color: "#00000000",
  symbolColor: "#b3b3b3"
};

function autoZoom() {
  const w = screen.getDisplayMatching(win.getBounds()).workAreaSize.width;
  return w >= 3200 ? 1.5 : w >= 2300 ? 1.25 : 1;
}

function applyZoom() {
  if (!win || win.isDestroyed()) return;
  const f = userZoom || autoZoom();
  if (Math.abs(win.webContents.getZoomFactor() - f) > .001) win.webContents.setZoomFactor(f);
  try {
    win.setTitleBarOverlay({
      ...overlay,
      height: Math.round(56 * f)
    });
  } catch {}
}

function stepZoom(dir) {
  const cur = win.webContents.getZoomFactor();
  userZoom = dir ? Math.round(Math.min(2, Math.max(.6, cur + dir * .1)) * 100) / 100 : null;
  applyZoom();
}

function icon(shapes) {
  const S = 20, buf = Buffer.alloc(S * S * 4);
  const inside = (x, y, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let hit = 0;
    for (const [dx, dy] of [ [ .25, .25 ], [ .75, .25 ], [ .25, .75 ], [ .75, .75 ] ]) if (shapes.some(p => inside(x + dx, y + dy, p))) hit++;
    const o = (y * S + x) * 4;
    buf[o] = buf[o + 1] = buf[o + 2] = 255;
    buf[o + 3] = Math.round(hit / 4 * 255);
  }
  return nativeImage.createFromBitmap(buf, {
    width: S,
    height: S
  });
}

const rect = (x, y, w, h) => [ [ x, y ], [ x + w, y ], [ x + w, y + h ], [ x, y + h ] ];

const ICONS = {
  play: icon([ [ [ 6, 3 ], [ 17, 10 ], [ 6, 17 ] ] ]),
  pause: icon([ rect(5, 3, 3.5, 14), rect(11.5, 3, 3.5, 14) ]),
  prev: icon([ rect(3, 4, 2.5, 12), [ [ 17, 4 ], [ 7, 10 ], [ 17, 16 ] ] ]),
  next: icon([ rect(14.5, 4, 2.5, 12), [ [ 3, 4 ], [ 13, 10 ], [ 3, 16 ] ] ])
};

let lastPlaying = null;

function setThumbar(playing) {
  if (!win || process.platform !== "win32" || playing === lastPlaying) return;
  lastPlaying = playing;
  const send = cmd => () => win.webContents.send("ct:cmd", cmd);
  win.setThumbarButtons([ {
    tooltip: "Previous",
    icon: ICONS.prev,
    click: send("prev")
  }, {
    tooltip: playing ? "Pause" : "Play",
    icon: playing ? ICONS.pause : ICONS.play,
    click: send("toggle")
  }, {
    tooltip: "Next",
    icon: ICONS.next,
    click: send("next")
  } ]);
}

function remember(map, key, value, max = 300) {
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
  return value;
}

const colorCache = new Map;

async function artworkColor(url) {
  if (colorCache.has(url)) return colorCache.get(url);
  const res = await session.fromPartition(PARTITION).fetch(url, {
    signal: AbortSignal.timeout(8e3)
  });
  const img = nativeImage.createFromBuffer(Buffer.from(await res.arrayBuffer())).resize({
    width: 40,
    height: 40,
    quality: "good"
  });
  const px = img.toBitmap();
  const bins = Array.from({
    length: 12
  }, () => ({
    w: 0,
    r: 0,
    g: 0,
    b: 0
  }));
  let ar = 0, ag = 0, ab = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const b = px[i], g = px[i + 1], r = px[i + 2];
    ar += r;
    ag += g;
    ab += b;
    n++;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const v = max / 255, s = max ? (max - min) / max : 0;
    if (v < .18 || s < .22) continue;
    let h;
    if (max === r) h = (g - b) / (max - min) % 6; else if (max === g) h = (b - r) / (max - min) + 2; else h = (r - g) / (max - min) + 4;
    const bin = bins[Math.floor((h * 60 + 360) % 360 / 30)];
    const w = s * s * v;
    bin.w += w;
    bin.r += r * w;
    bin.g += g * w;
    bin.b += b * w;
  }
  const best = bins.reduce((a, c) => c.w > a.w ? c : a);
  const out = best.w > n * .02 ? {
    r: Math.round(best.r / best.w),
    g: Math.round(best.g / best.w),
    b: Math.round(best.b / best.w),
    vivid: true
  } : {
    r: Math.round(ar / n),
    g: Math.round(ag / n),
    b: Math.round(ab / n),
    vivid: false
  };
  return remember(colorCache, url, out);
}

async function library() {
  const ses = session.fromPartition(PARTITION);
  const [tok] = await ses.cookies.get({
    name: "oauth_token"
  });
  if (!tok) return {
    loggedIn: false,
    items: []
  };
  if (!clientId) return {
    loggedIn: true,
    items: [],
    pending: true
  };
  const headers = {
    Authorization: `OAuth ${tok.value}`,
    Accept: "application/json"
  };
  let next = `https://api-v2.soundcloud.com/me/library/all?limit=50&offset=0&linked_partitioning=1&client_id=${clientId}`;
  const collection = [];
  for (let page = 0; next && page < 4; page++) {
    const res = await ses.fetch(next, {
      headers: headers,
      signal: AbortSignal.timeout(1e4)
    });
    if (!res.ok) {
      if (!collection.length) return {
        loggedIn: true,
        items: [],
        error: res.status
      };
      break;
    }
    const data = await res.json();
    collection.push(...data.collection || []);
    next = data.next_href ? data.next_href + (data.next_href.includes("client_id=") ? "" : `&client_id=${clientId}`) : null;
  }
  const items = collection.map(it => {
    const p = it.playlist || it.system_playlist || it.track || it;
    if (!p || !p.permalink_url) return null;
    const art = p.artwork_url || p.calculated_artwork_url || p.tracks && p.tracks[0] && p.tracks[0].artwork_url || p.user && p.user.avatar_url || "";
    return {
      title: p.title || p.short_title || "Untitled",
      sub: [ /like/.test(it.type || "") ? "Liked" : null, p.kind === "track" ? "Track" : p.is_album ? "Album" : "Playlist", p.user && p.user.username ].filter(Boolean).join(" · "),
      href: new URL(p.permalink_url).pathname,
      art: art ? art.replace(/-(large|t\d+x\d+)\./, "-t200x200.") : ""
    };
  }).filter(Boolean);
  return {
    loggedIn: true,
    items: items
  };
}

const FRAME_CSS_PATH = path.join(__dirname, "frame.css");

let frameVars = "", frameStill = false;

const isThemeFrame = url => {
  try {
    const u = new URL(url);
    if (TEST && u.protocol === "about:") return true;
    return u.hostname === "soundcloud.com" && u.pathname.startsWith("/n/") && !u.pathname.startsWith("/n/embeds");
  } catch {
    return false;
  }
};

// win: the frame to theme (default: the one this runs in). Desktop calls it from the top window.
function frameScript(css, still, key, win) {
  const w = win || window, d = w.document;
  if (!w.__ct || w.__ct.doc !== d) {
    w.__ct = { base: new w.CSSStyleSheet(), hero: new w.CSSStyleSheet(), sel: "", color: "", key: "", doc: d };
    d.adoptedStyleSheets = [ ...d.adoptedStyleSheets, w.__ct.base, w.__ct.hero ];
    const clear = c => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);
    const pathOf = el => {
      const p = [];
      for (; el && el !== d.body; el = el.parentElement) p.unshift(el.tagName.toLowerCase() + ":nth-child(" + ([ ...el.parentElement.children ].indexOf(el) + 1) + ")");
      return "body > " + p.join(" > ");
    };
    const findHero = () => {
      // The song page header has its own look (frame.css); leave it alone.
      if (d.querySelector('section[aria-label="Track header"]')) return null;
      const cur = w.__ct.sel && d.querySelector(w.__ct.sel);
      if (cur && cur.getBoundingClientRect().height >= 180) return cur;
      const all = d.querySelectorAll("body *");
      for (let i = 0; i < all.length && i < 600; i++) {
        const r = all[i].getBoundingClientRect();
        if (r.top > 160 || r.width < 500 || r.height < 180 || r.height > 720) continue;
        if (!clear(w.getComputedStyle(all[i]).backgroundColor)) return all[i];
      }
      return null;
    };
    const tone = (rgb, l, sat) => {
      const m = (rgb.match(/[0-9.]+/g) || [ 51, 51, 51 ]).map(Number);
      const R = m[0] / 255, G = m[1] / 255, B = m[2] / 255, mx = Math.max(R, G, B), mn = Math.min(R, G, B), L = (mx + mn) / 2;
      let H = 0, S = 0;
      if (mx !== mn) {
        const dd = mx - mn;
        S = L > .5 ? dd / (2 - mx - mn) : dd / (mx + mn);
        H = (mx === R ? (G - B) / dd + (G < B ? 6 : 0) : mx === G ? (B - R) / dd + 2 : (R - G) / dd + 4) * 60;
      }
      return "hsl(" + Math.round(H) + " " + Math.round(Math.min(1, S * sat) * 100) + "% " + Math.round(l(L) * 100) + "%)";
    };
    w.setInterval(() => {
      // SoundCloud swaps the frame's page in place (from its "standby" page to a song) and resets the
      // document's style sheets as it does; put the theme back when that happens.
      if (!d.adoptedStyleSheets.includes(w.__ct.base)) d.adoptedStyleSheets = [ ...d.adoptedStyleSheets, w.__ct.base, w.__ct.hero ];
      if (d.hidden) return;
      const el = findHero();
      if (!el) {
        if (w.__ct.sel) {
          w.__ct.hero.replaceSync("");
          w.__ct.sel = w.__ct.color = "";
        }
        return;
      }
      const sel = pathOf(el);
      w.__ct.hero.disabled = true;
      const color = w.getComputedStyle(el).backgroundColor;
      w.__ct.hero.disabled = false;
      if (sel === w.__ct.sel && color === w.__ct.color) return;
      w.__ct.sel = sel;
      w.__ct.color = color;
      const top = tone(color, L => Math.min(.3, Math.max(.1, L * .42)), 1.15);
      const mid = tone(color, L => Math.min(.16, Math.max(.07, L * .2)), 1);
      w.__ct.hero.replaceSync(
        sel + " { background-image: linear-gradient(160deg, " + top + " 0%, " + mid + " 58%, var(--ct-panel, #121212) 100%) !important;" +
        " border-radius: var(--ct-radius, 8px) !important; box-shadow: 0 16px 40px rgba(0,0,0,.35), inset 0 0 0 1px rgba(255,255,255,.06) !important; color: #fff !important; }" +
        sel + " :is(h1, h2, h3) { color: #fff !important; text-shadow: 0 2px 20px rgba(0,0,0,.3); letter-spacing: -.02em; }");
    }, 400);
  }
  w.__ct.base.replaceSync(css + (still ? "*, *::before, *::after { animation: none !important; transition: none !important; }" : ""));
  w.__ct.key = key;
}

let frameCss = "", frameKey = "", frameFile = null;

function themeFrames() {
  if (!win || win.isDestroyed()) return;
  if (frameFile === null || !app.isPackaged) frameFile = fs.readFileSync(FRAME_CSS_PATH, "utf8");
  const css = FONT_CSS + `:root{${frameVars}}` + frameFile;
  if (css !== frameCss || !frameKey.endsWith(frameStill ? "s" : "m")) {
    frameCss = css;
    frameKey = crypto.createHash("sha1").update(css).digest("hex").slice(0, 12) + (frameStill ? "s" : "m");
  }
  const key = frameKey;
  for (const f of win.webContents.mainFrame.framesInSubtree) {
    if (f === win.webContents.mainFrame || !isThemeFrame(f.url)) continue;
    f.executeJavaScript(`!!(window.__ct && window.__ct.key === ${JSON.stringify(key)})`).then(done => {
      if (!done) return f.executeJavaScript(`(${frameScript})(${JSON.stringify(css)}, ${frameStill}, ${JSON.stringify(key)})`);
    }).catch(() => {});
  }
}

setInterval(themeFrames, 2500);

let varsSaveTimer = 0;

ipcMain.on("ct:frame-vars", (_e, v) => {
  frameVars = String(v.vars || "").slice(0, 6e3);
  frameStill = !!v.still;
  themeFrames();
  // Remember the theme so the offline library looks the same without SoundCloud.
  clearTimeout(varsSaveTimer);
  varsSaveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(path.join(app.getPath("userData"), "theme-vars.txt"), frameVars);
    } catch {}
  }, 2e3);
});

function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    x: st.x,
    y: st.y,
    width: st.width,
    height: st.height,
    minWidth: 480,
    minHeight: 480,
    backgroundColor: "#000000",
    title: "Cloudtune",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#00000000",
      symbolColor: "#b3b3b3",
      height: 56
    },
    show: false,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      partition: PARTITION,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  if (st.maximized) win.maximize();
  userZoom = TEST ? +process.env.CT_ZOOM || null : typeof st.zoom === "number" ? st.zoom : null;
  win.on("moved", applyZoom);
  win.once("ready-to-show", () => {
    if (!TEST) return win.show();
    win.setOpacity(0);
    win.setSkipTaskbar(true);
    win.setFocusable(false);
    win.showInactive();
  });
  win.on("close", saveState);
  let cssKey = null;
  const applyCss = async () => {
    const still = TEST && !process.env.CT_ANIM ? "*,*::before,*::after{animation-delay:-10s!important;animation-duration:0s!important;transition:none!important}" : "";
    const css = FONT_CSS + fs.readFileSync(CSS_PATH, "utf8") + still;
    if (cssKey) await win.webContents.removeInsertedCSS(cssKey).catch(() => {});
    cssKey = await win.webContents.insertCSS(css, {
      cssOrigin: "author"
    });
  };
  const logFile = path.join(app.getPath("userData"), "crash.log");
  try {
    if (fs.statSync(logFile).size > 256 * 1024) fs.writeFileSync(logFile, fs.readFileSync(logFile, "utf8").slice(-64 * 1024));
  } catch {}
  const crashLog = m => {
    try {
      fs.appendFileSync(logFile, `${(new Date).toISOString()} ${m}\n`);
    } catch {}
  };
  win.webContents.on("dom-ready", () => {
    applyZoom();
    cssKey = null;
    applyCss();
  });
  // No connection: show the offline library instead of an error page.
  win.webContents.on("did-fail-load", (_e, code, _desc, url, isMain) => {
    if (!isMain || code > -100 || code < -199 || !/soundcloud\.com/.test(url || "")) return;
    win.loadFile(OFFLINE_PAGE, { query: { reason: "offline" } });
  });
  win.webContents.on("did-frame-finish-load", (_e, isMain) => {
    if (!isMain) themeFrames();
  });
  win.webContents.on("did-frame-navigate", (_e, _u, _c, _t, isMain) => {
    if (!isMain) setTimeout(themeFrames, 300);
  });
  if (!app.isPackaged) {
    let t;
    fs.watch(CSS_PATH, () => {
      clearTimeout(t);
      t = setTimeout(applyCss, 100);
    });
    fs.watch(FRAME_CSS_PATH, () => {
      clearTimeout(t);
      t = setTimeout(themeFrames, 100);
    });
  }
  const IN_APP = /(^|\.)(soundcloud\.com|google\.com|apple\.com|facebook\.com|captcha-delivery\.com|datadome\.co)$/;
  win.webContents.setWindowOpenHandler(({url: url}) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return {
        action: "deny"
      };
    }
    const inApp = u.protocol === "about:" || IN_APP.test(u.hostname);
    if (inApp) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 500,
          height: 700,
          autoHideMenuBar: true,
          backgroundColor: "#ffffff",
          webPreferences: {
            partition: PARTITION
          }
        }
      };
    }
    if (u.protocol === "http:" || u.protocol === "https:") shell.openExternal(url);
    return {
      action: "deny"
    };
  });
  win.webContents.on("will-navigate", (e, url) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return e.preventDefault();
    }
    if (!/(^|\.)(soundcloud\.com|captcha-delivery\.com|datadome\.co)$/.test(u.hostname)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
  let lastCrash = 0;
  win.webContents.on("render-process-gone", (_e, d) => {
    crashLog(`renderer gone: ${d.reason} (${d.exitCode}) at ${win.webContents.getURL()}`);
    if (Date.now() - lastCrash > 1e4) {
      lastCrash = Date.now();
      setTimeout(() => !win.isDestroyed() && win.webContents.reload(), 300);
    }
  });
  win.on("unresponsive", () => crashLog("window unresponsive at " + win.webContents.getURL()));
  let logged = 0;
  win.webContents.on("console-message", e => {
    if ((e.level === "error" || e.level === 3) && logged++ < 100) crashLog("console: " + String(e.message).slice(0, 300));
  });
  win.removeMenu();
  win.loadURL(process.env.CT_URL || "https://soundcloud.com/discover");
  win.on("closed", () => {
    win = null;
  });
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    const k = input.key.toLowerCase();
    if (input.control && !input.shift && (input.code === "Comma" || k === ",")) {
      win.webContents.send("ct:cmd", "settings");
      e.preventDefault();
      return;
    }
    if (k === "f12" || input.control && input.shift && k === "i") {
      win.webContents.toggleDevTools();
      e.preventDefault();
    } else if (input.control && k === "r") {
      win.webContents.reload();
      e.preventDefault();
    } else if (input.control && (k === "=" || k === "+")) {
      stepZoom(1);
      e.preventDefault();
    } else if (input.control && k === "-") {
      stepZoom(-1);
      e.preventDefault();
    } else if (input.control && k === "0") {
      stepZoom(0);
      e.preventDefault();
    } else if (input.key === "F11") {
      win.setFullScreen(!win.isFullScreen());
      e.preventDefault();
    }
  });
  if (TEST) {
    const log = m => fs.appendFileSync(process.env.CT_SHOT + ".log", m + "\n");
    win.webContents.on("preload-error", (_e, p, err) => log("PRELOAD " + err.stack));
    win.webContents.on("console-message", e => {
      if (/ct|Cloudtune|preload|Uncaught/i.test(e.message)) log("CONSOLE " + e.message);
    });
    win.webContents.once("did-finish-load", () => setTimeout(async () => {
      if (process.env.CT_JS) {
        const out = await win.webContents.executeJavaScript(process.env.CT_JS, true).catch(e => String(e));
        fs.writeFileSync(process.env.CT_SHOT + ".json", JSON.stringify(out, null, 1));
      }
      setTimeout(async () => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.CT_SHOT, img.toPNG());
        app.quit();
      }, +(process.env.CT_AFTER || 2500));
    }, +(process.env.CT_WAIT || 6e3)));
  }
}

ipcMain.handle("ct:color", (_e, url) => artworkColor(url).catch(() => null));

// Background artwork is blurred once here into a small image; the page just stretches it, which is
// far cheaper than a full-window CSS blur that repaints on every resize and animation frame.
const blurCache = new Map;

function boxBlur(px, w, h, r) {
  const tmp = new Float32Array(px.length);
  const pass = (src, dst, horizontal) => {
    const len = horizontal ? w : h, lines = horizontal ? h : w;
    for (let l = 0; l < lines; l++) for (let c = 0; c < 4; c++) {
      let sum = 0;
      const at = i => (horizontal ? l * w + Math.min(len - 1, Math.max(0, i)) : Math.min(len - 1, Math.max(0, i)) * w + l) * 4 + c;
      for (let i = -r; i <= r; i++) sum += src[at(i)];
      for (let i = 0; i < len; i++) {
        dst[at(i)] = sum / (2 * r + 1);
        sum += src[at(i + r + 1)] - src[at(i - r)];
      }
    }
  };
  let a = Float32Array.from(px);
  for (let k = 0; k < 3; k++) {
    pass(a, tmp, true);
    pass(tmp, a, false);
  }
  return Buffer.from(a.map(v => Math.round(v)));
}

async function blurredArt(url, radius) {
  const key = url + "|" + radius;
  if (blurCache.has(key)) return blurCache.get(key);
  const res = await session.fromPartition(PARTITION).fetch(url, {
    signal: AbortSignal.timeout(8e3)
  });
  const S = 72, img = nativeImage.createFromBuffer(Buffer.from(await res.arrayBuffer())).resize({
    width: S,
    height: S,
    quality: "good"
  });
  const out = nativeImage.createFromBitmap(boxBlur(img.toBitmap(), S, S, Math.max(1, Math.min(8, Math.round(radius)))), {
    width: S,
    height: S
  }).toDataURL();
  return remember(blurCache, key, out, 60);
}

ipcMain.handle("ct:art-blur", (_e, url, radius) => typeof url === "string" && /^https:\/\/[^/]*sndcdn\.com\//.test(url) ? blurredArt(url, +radius || 3).catch(() => null) : null);

const LRCLIB = "https://lrclib.net/api";

const lyricsCache = new Map;

async function lrclib(pathAndQuery) {
  const res = await fetch(LRCLIB + pathAndQuery, {
    headers: {
      "User-Agent": `Cloudtune/${app.getVersion()} (SoundCloud desktop client)`
    },
    signal: AbortSignal.timeout(8e3)
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("lrclib " + res.status);
  return res.json();
}

// Some LRCLIB entries were typed in with words masked ("f**k"). When another version of the same
// song exists without that, prefer it; a masked synced version still beats unsynced text.
const masked = r => /[a-z]\*+[a-z]|[a-z]\*{2,}/i.test(r.syncedLyrics || r.plainLyrics || "");

function bestMatch(list, duration) {
  if (!Array.isArray(list) || !list.length) return null;
  const score = r => (r.syncedLyrics ? 0 : 1e3) + (masked(r) ? 500 : 0) + (duration && r.duration ? Math.abs(r.duration - duration) : 50);
  const sorted = [ ...list ].filter(r => r.syncedLyrics || r.plainLyrics || r.instrumental).sort((a, b) => score(a) - score(b));
  const top = sorted[0];
  if (!top) return null;
  if (duration && top.duration && Math.abs(top.duration - duration) > 12) return null;
  return top;
}

async function findLyrics({artist: artist, title: title, altTitle: altTitle, duration: duration}) {
  const key = `${artist}|${title}|${duration}`;
  if (lyricsCache.has(key)) return lyricsCache.get(key);
  const q = new URLSearchParams;
  let hit = null;
  if (artist && title) {
    q.set("artist_name", artist);
    q.set("track_name", title);
    if (duration) q.set("duration", String(Math.round(duration)));
    hit = await lrclib("/get?" + q).catch(() => null);
    if (hit && duration && hit.duration && Math.abs(hit.duration - duration) > 12) hit = null;
    if (hit && masked(hit)) {
      const more = await lrclib("/search?" + new URLSearchParams({
        track_name: title,
        artist_name: artist
      })).catch(() => null);
      hit = bestMatch([ hit, ...Array.isArray(more) ? more : [] ], duration) || hit;
    }
  }
  if (!hit && artist && title) hit = bestMatch(await lrclib("/search?" + new URLSearchParams({
    track_name: title,
    artist_name: artist
  })).catch(() => null), duration);
  for (const t of [ title, altTitle ].filter(Boolean)) {
    if (hit) break;
    hit = bestMatch(await lrclib("/search?" + new URLSearchParams({
      q: `${artist} ${t}`.trim()
    })).catch(() => null), duration);
  }
  const out = hit ? {
    synced: hit.syncedLyrics || "",
    plain: hit.plainLyrics || "",
    instrumental: !!hit.instrumental,
    source: `${hit.artistName} - ${hit.trackName}`
  } : null;
  return remember(lyricsCache, key, out);
}

// Same cleanup the page uses (preload.js lyricsQuery), for downloads fetched here.
function lyricsQueryFor(track) {
  let artist = track.user && track.user.username || "", title = track.title || "";
  const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) {
    artist = dash[1];
    title = dash[2];
  }
  const junk = /\s*[([][^)\]]*(official|video|audio|lyrics?|visuali[sz]er|free\s*(dl|download)|prod\.?|remaster|hq|hd|out now|premiere|explicit|clean|4k)[^)\]]*[)\]]/gi;
  title = title.replace(junk, "").replace(/\s*\|.*$/, "").replace(/\s*\*+.*$/, "").trim();
  const bare = title.replace(/\s*[([]?(feat|ft)\.?\s[^)\]]*[)\]]?/i, "").trim();
  artist = artist.replace(/\s*(-\s*topic|official|music|vevo)$/i, "").replace(/(\s*,|\s+&|\s+x)\s.*$/i, "").trim();
  return { artist: artist, title: bare || title, altTitle: bare !== title ? title : "", duration: Math.round((track.duration || 0) / 1e3) };
}

// Lyrics for a downloaded song come from the offline store first; lyrics fetched online for a
// downloaded song are saved there, so they show without internet next time.
ipcMain.handle("ct:lyrics", async (_e, q) => {
  q = q || {};
  let id = null;
  try {
    id = q.link ? offline.idFor(q.link) : null;
  } catch {}
  const saved = id && offline.getLyrics(id);
  if (saved) return saved;
  const found = await findLyrics(q).catch(() => null);
  if (found && id) offline.saveLyrics(id, found);
  return found;
});

const bgPath = () => path.join(app.getPath("userData"), "custom-background.dat");

ipcMain.handle("ct:bg-save", (_e, dataUrl) => {
  if (typeof dataUrl !== "string" || !/^data:image\/(png|jpe?g|webp|gif);base64,/.test(dataUrl) || dataUrl.length > 25e6) return false;
  fs.writeFileSync(bgPath(), dataUrl);
  return true;
});

ipcMain.handle("ct:bg-load", () => {
  try {
    return fs.readFileSync(bgPath(), "utf8");
  } catch {
    return null;
  }
});

ipcMain.handle("ct:bg-clear", () => {
  try {
    fs.unlinkSync(bgPath());
  } catch {}
  return true;
});

const VIDEO_TYPES = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/mp4"
};

const videoBase = () => path.join(app.getPath("userData"), "custom-background-video");

function videoFile() {
  for (const ext of Object.keys(VIDEO_TYPES)) if (fs.existsSync(videoBase() + ext)) return videoBase() + ext;
  return null;
}

const ytThumbPath = () => path.join(app.getPath("userData"), "youtube-background.jpg");

ipcMain.handle("ct:yt-thumb", async (_e, id) => {
  if (!/^[\w-]{11}$/.test(String(id || ""))) return false;
  for (const name of [ "maxresdefault", "hqdefault" ]) try {
    const res = await session.fromPartition(PARTITION).fetch(`https://i.ytimg.com/vi/${id}/${name}.jpg`, { signal: AbortSignal.timeout(1e4) });
    if (!res.ok) continue;
    fs.writeFileSync(ytThumbPath(), Buffer.from(await res.arrayBuffer()));
    return true;
  } catch {}
  return false;
});

async function serveVideo(req) {
  if (new URL(req.url).pathname === "/ytthumb") {
    try {
      return new Response(fs.readFileSync(ytThumbPath()), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-cache" } });
    } catch {
      return new Response(null, { status: 404 });
    }
  }
  const f = videoFile();
  if (!f || new URL(req.url).hostname !== "bg") return new Response(null, {
    status: 404
  });
  const size = (await fs.promises.stat(f)).size;
  const headers = {
    "Content-Type": VIDEO_TYPES[path.extname(f)],
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache"
  };
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") || "");
  if (!m || !m[1] && !m[2]) return new Response(Readable.toWeb(fs.createReadStream(f)), {
    status: 200,
    headers: {
      ...headers,
      "Content-Length": String(size)
    }
  });
  let start = m[1] ? +m[1] : Math.max(0, size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (start >= size || start > end) return new Response(null, {
    status: 416,
    headers: {
      "Content-Range": `bytes */${size}`
    }
  });
  return new Response(Readable.toWeb(fs.createReadStream(f, {
    start: start,
    end: end
  })), {
    status: 206,
    headers: {
      ...headers,
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(end - start + 1)
    }
  });
}

ipcMain.handle("ct:video-save", async (_e, src) => {
  const ext = path.extname(String(src || "")).toLowerCase();
  if (!VIDEO_TYPES[ext]) return {
    error: "type"
  };
  try {
    const st = await fs.promises.stat(src);
    if (!st.isFile()) return {
      error: "type"
    };
    if (st.size > 2 * 1024 ** 3) return {
      error: "size"
    };
    const tmp = videoBase() + ".part";
    await fs.promises.copyFile(src, tmp);
    for (const e of Object.keys(VIDEO_TYPES)) await fs.promises.rm(videoBase() + e, {
      force: true
    });
    await fs.promises.rename(tmp, videoBase() + ext);
    return {
      ok: true,
      name: path.basename(src),
      v: Date.now()
    };
  } catch {
    return {
      error: "copy"
    };
  }
});

ipcMain.handle("ct:video-clear", async () => {
  for (const e of Object.keys(VIDEO_TYPES)) await fs.promises.rm(videoBase() + e, {
    force: true
  }).catch(() => {});
  return true;
});

async function tokenWorks(tok) {
  if (!clientId) return true;
  const res = await session.fromPartition(PARTITION).fetch(`https://api-v2.soundcloud.com/me?client_id=${clientId}`, {
    headers: {
      Authorization: `OAuth ${tok}`,
      Accept: "application/json"
    }
  });
  return res.ok;
}

ipcMain.handle("ct:account", async () => {
  const [tok] = await session.fromPartition(PARTITION).cookies.get({
    name: "oauth_token"
  });
  return {
    loggedIn: !!tok
  };
});

ipcMain.handle("ct:set-token", async (_e, tok) => {
  if (typeof tok !== "string" || !/^[\w.-]{10,}$/.test(tok)) return false;
  if (!await tokenWorks(tok).catch(() => false)) return false;
  await session.fromPartition(PARTITION).cookies.set({
    url: "https://soundcloud.com",
    domain: ".soundcloud.com",
    path: "/",
    name: "oauth_token",
    value: tok,
    secure: true,
    sameSite: "no_restriction",
    expirationDate: Math.floor(Date.now() / 1e3) + 365 * 24 * 3600
  });
  if (win && !win.isDestroyed()) win.webContents.reload();
  return true;
});

ipcMain.handle("ct:sign-out", async () => {
  const ses = session.fromPartition(PARTITION);
  for (const c of await ses.cookies.get({
    name: "oauth_token"
  })) await ses.cookies.remove(`https://${c.domain.replace(/^\./, "")}${c.path}`, c.name);
  if (win && !win.isDestroyed()) win.webContents.reload();
  return true;
});

ipcMain.handle("ct:library", () => library().catch(e => ({
  loggedIn: false,
  items: [],
  error: String(e)
})));

ipcMain.on("ct:state", (_e, s) => setThumbar(!!s.playing));

// Discord Rich Presence. The application's name on Discord is what shows as "Listening to ___",
// so the app registered under this ID should be called "Cloudtune". Users can override it in settings.
const DISCORD_CLIENT_ID = "";

const rpc = new DiscordPresence;

let rpcCfg = {
  enabled: false,
  showPaused: false,
  button: true
}, rpcTrack = null;

const clip = (s, n = 128) => {
  s = String(s || "").trim();
  if (s.length > n) s = s.slice(0, n - 1) + "…";
  return s.length < 2 ? s.padEnd(2, "⠀") : s;
};

function buildActivity(t) {
  if (!t || !t.title || !t.playing && !rpcCfg.showPaused) return null;
  const now = Date.now();
  const url = /^\/[^/]/.test(t.titleHref || "") ? "https://soundcloud.com" + t.titleHref.split("?")[0] : "";
  const a = {
    type: 2,
    details: clip(t.title),
    state: clip(t.playing ? t.artist ? `by ${t.artist}` : "SoundCloud" : `Paused${t.artist ? " · " + t.artist : ""}`),
    assets: {
      large_text: clip("Listening on Cloudtune")
    },
    instance: false
  };
  if (/^https:\/\//.test(t.art || "") && t.art.length < 256) a.assets.large_image = t.art;
  if (t.playing && t.dur > 0) {
    const start = Math.round(now - t.pos * 1e3);
    a.timestamps = {
      start: start,
      end: start + Math.round(t.dur * 1e3)
    };
  }
  if (rpcCfg.button && url && url.length <= 512) a.buttons = [ {
    label: "Listen on SoundCloud",
    url: url
  } ];
  return a;
}

ipcMain.on("ct:presence", (_e, t) => {
  rpcTrack = t;
  rpc.set(buildActivity(t));
  remote.setState(t && {
    title: t.title,
    artist: t.artist,
    url: /^\//.test(t.titleHref || "") ? "https://soundcloud.com" + t.titleHref : /^https:\/\//.test(t.titleHref || "") ? t.titleHref : "",
    artistUrl: /^\//.test(t.artistHref || "") ? "https://soundcloud.com" + t.artistHref : "",
    art: t.art,
    playing: !!t.playing,
    liked: !!t.liked,
    shuffle: !!t.shuffle,
    repeat: /^(one|all)$/.test(t.repeat) ? t.repeat : "none",
    pos: +t.pos || 0,
    dur: +t.dur || 0
  });
});

// Cloudtune on other devices (the iPhone app on the same network): see remote.js.
const toPage = (ch, d) => win && !win.isDestroyed() && win.webContents.send(ch, d);
const remote = createRemote({
  app: app,
  onPair: d => toPage("ct:remote-pair", d),
  onChange: l => toPage("ct:remote", l),
  onCmd: (c, from) => toPage("ct:remote-cmd", { ...c, from: from && from.name })
});
ipcMain.on("ct:remote-local", (_e, s) => s && typeof s === "object" && remote.setSettings(s));
ipcMain.handle("ct:remote-list", () => remote.list());
ipcMain.handle("ct:remote-answer", (_e, id, ok) => remote.answer(String(id), !!ok));
ipcMain.handle("ct:remote-forget", (_e, id) => remote.forget(String(id)));
ipcMain.handle("ct:remote-send", (_e, id, cmd) => cmd && typeof cmd === "object" ? remote.send(String(id), cmd) : false);
ipcMain.handle("ct:remote-info", () => remote.info());

ipcMain.handle("ct:discord-config", (_e, c) => {
  const id = String(c && c.clientId || "").trim();
  rpcCfg = {
    enabled: !!(c && c.enabled),
    showPaused: !!(c && c.showPaused),
    button: !(c && c.button === false)
  };
  rpc.configure({
    enabled: rpcCfg.enabled,
    clientId: /^\d{15,25}$/.test(id) ? id : DISCORD_CLIENT_ID
  });
  rpc.set(buildActivity(rpcTrack));
  return rpc.status();
});

ipcMain.handle("ct:discord-status", () => rpc.status());

const offline = createOffline({
  app: app,
  safeStorage: safeStorage,
  session: session,
  partition: PARTITION,
  getClientId: () => clientId,
  notify: d => win && !win.isDestroyed() && win.webContents.send("ct:dl", d),
  fetchLyrics: track => findLyrics(lyricsQueryFor(track))
});

ipcMain.handle("ct:dl-start", (_e, p) => typeof p === "string" ? offline.download(p) : null);

ipcMain.handle("ct:dl-status", (_e, paths) => Array.isArray(paths) ? offline.status(paths.slice(0, 200)) : {});

ipcMain.handle("ct:dl-list", () => {
  try {
    return offline.list();
  } catch {
    return { songs: [], lists: [] };
  }
});

ipcMain.handle("ct:dl-remove", (_e, id) => offline.remove(String(id)));

// Whole playlists/albums (by link) or "likes".
ipcMain.handle("ct:dl-list-start", (_e, what) => typeof what === "string" ? offline.downloadList(what) : null);

ipcMain.handle("ct:dl-list-cancel", (_e, key) => offline.cancelList(String(key)));

ipcMain.handle("ct:dl-list-remove", (_e, key) => offline.removeList(String(key)));

ipcMain.handle("ct:dl-remove-all", () => offline.removeAll());

ipcMain.handle("ct:open-offline", () => win && win.loadFile(OFFLINE_PAGE));

ipcMain.handle("ct:open-online", () => win && win.loadURL("https://soundcloud.com/discover"));

// Settings are mirrored here so the offline page (a different origin) shows the same Cloudtune.
const settingsPath = () => path.join(app.getPath("userData"), "settings.json");

ipcMain.on("ct:settings-save", (_e, json) => {
  if (typeof json !== "string" || json.length > 2e6) return;
  try {
    fs.writeFileSync(settingsPath(), json);
  } catch {}
});

ipcMain.on("ct:settings-load", e => {
  try {
    e.returnValue = fs.readFileSync(settingsPath(), "utf8");
  } catch {
    e.returnValue = "";
  }
});

ipcMain.handle("ct:theme-vars", () => {
  try {
    return frameVars || fs.readFileSync(path.join(app.getPath("userData"), "theme-vars.txt"), "utf8");
  } catch {
    return "";
  }
});

ipcMain.handle("ct:discord-portal", () => shell.openExternal("https://discord.com/developers/applications"));

const FRAME_DUMP_JS = `(() => {\n  const skel = (el, dp) => {\n    if (!el || dp > 10) return '';\n    const cs = getComputedStyle(el), b = el.getBoundingClientRect();\n    const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).slice(0, 5).join('.') : '';\n    let s = '  '.repeat(dp) + el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') +\n      ' [' + Math.round(b.left) + ',' + Math.round(b.top) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' bg=' + cs.backgroundColor + ' color=' + cs.color + ' r=' + cs.borderRadius + ']' +\n      (el.children.length ? '' : ' "' + el.textContent.trim().slice(0, 25) + '"') + '\\n';\n    [...el.children].filter(k => !/^(script|style|svg|path|link|meta)$/i.test(k.tagName)).slice(0, 7).forEach(k => { s += skel(k, dp + 1); });\n    return s;\n  };\n  return location.origin + location.pathname + '\\nhtml class: ' + document.documentElement.className + '\\n' + skel(document.body, 0).split('\\n').slice(0, 400).join('\\n');\n})()`;

ipcMain.on("ct:layout-report", async (_e, text) => {
  let frames = "";
  if (win && !win.isDestroyed()) {
    for (const f of win.webContents.mainFrame.framesInSubtree) {
      if (f === win.webContents.mainFrame || !isThemeFrame(f.url)) continue;
      frames += "\n--- frame ---\n" + await f.executeJavaScript(FRAME_DUMP_JS).catch(e => "dump failed: " + e);
    }
  }
  try {
    fs.writeFileSync(path.join(app.getPath("userData"), "layout-report.txt"), `${(new Date).toISOString()}\n${String(text).slice(0, 2e5)}${frames.slice(0, 3e5)}`);
  } catch {}
});

ipcMain.on("ct:titlebar", (_e, c) => {
  overlay = {
    color: c.color,
    symbolColor: c.symbol
  };
  applyZoom();
});

if (primary) app.whenReady().then(() => {
  remote.start();
  const ses = session.fromPartition(PARTITION);
  ses.protocol.handle("ctmedia", serveVideo);
  ses.protocol.handle("ctoffline", req => offline.serve(req));
  ses.webRequest.onSendHeaders({
    urls: [ "https://api-v2.soundcloud.com/*" ]
  }, d => {
    const m = d.url.match(/[?&]client_id=([^&]+)/);
    if (m) clientId = m[1];
  });
  const GRAPH = {
    urls: [ "https://graph.soundcloud.com/*" ]
  };
  const pending = new Map;
  ses.webRequest.onBeforeSendHeaders(GRAPH, (d, cb) => {
    const h = Object.fromEntries(Object.entries(d.requestHeaders).map(([k, v]) => [ k.toLowerCase(), v ]));
    if (h.origin === "https://soundcloud.com") pending.set(d.id, h["access-control-request-headers"] || "");
    cb({
      requestHeaders: d.requestHeaders
    });
  });
  ses.webRequest.onHeadersReceived(GRAPH, (d, cb) => {
    if (!pending.has(d.id)) return cb({});
    const asked = pending.get(d.id);
    pending.delete(d.id);
    const headers = Object.fromEntries(Object.entries(d.responseHeaders || {}).filter(([k]) => !/^access-control-/i.test(k)));
    Object.assign(headers, {
      "Access-Control-Allow-Origin": [ "https://soundcloud.com" ],
      "Access-Control-Allow-Credentials": [ "true" ],
      "Access-Control-Allow-Methods": [ "GET, POST, OPTIONS" ],
      "Access-Control-Allow-Headers": [ asked || "content-type, authorization" ],
      "Access-Control-Max-Age": [ "600" ]
    });
    cb({
      responseHeaders: headers
    });
  });
  ses.webRequest.onErrorOccurred(GRAPH, d => pending.delete(d.id));
  const ACTION = /\/(track_likes|playlist_likes|system_playlist_likes|likes|reposts|track_reposts|playlist_reposts|followings)\//;
  ses.webRequest.onCompleted({
    urls: [ "https://api-v2.soundcloud.com/*" ]
  }, d => {
    if (![ "PUT", "POST", "DELETE" ].includes(d.method) || !ACTION.test(d.url) || d.statusCode < 400) return;
    const kind = /repost/.test(d.url) ? "repost" : /following/.test(d.url) ? "follow" : "like";
    if (win && !win.isDestroyed()) win.webContents.send("ct:action-blocked", {
      kind: kind,
      status: d.statusCode
    });
  });
  ipcMain.handle("ct:open-external", (_e, url) => {
    try {
      const u = new URL(url, "https://soundcloud.com");
      if (/(^|\.)soundcloud\.com$/.test(u.hostname)) shell.openExternal(u.href);
    } catch {}
  });
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on("window-all-closed", () => app.quit());