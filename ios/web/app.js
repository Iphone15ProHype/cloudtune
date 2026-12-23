// Cloudtune for iPhone: the phone interface.
// SoundCloud's website is laid out for desktops, so on a phone Cloudtune draws its own screens
// (Home, Search, Library, playlists, artists...) from SoundCloud's API, following iOS conventions:
// large titles, a navigation stack per tab with swipe-back, list rows and card carousels.
// SoundCloud's page keeps running underneath as the player: tapping a song opens the matching
// SoundCloud page out of sight and presses that song's own play button, so queues, autoplay,
// the equalizer, Dynamic volume and Automix work exactly as they do on desktop.
(() => {
  if (window.__ctm || window !== top || location.hostname !== "soundcloud.com" || window.opener) return;
  window.__ctm = true;
  // At document start there may be no <html> element yet.
  const boot = () => {

  const d = document.documentElement;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [ ...r.querySelectorAll(s) ];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ipc = typeof ipcRenderer !== "undefined" ? ipcRenderer : null;
  const bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ct;
  const haptic = style => bridge && bridge.postMessage({ t: "haptic", style: style || "light" }).catch(() => {});
  const phone = () => d.classList.contains("ct-mobile");

  // ---------------------------------------------------------------- SoundCloud API
  const auth = { cid: null, token: null, me: null };
  try {
    auth.cid = localStorage.getItem("ctm:cid");
  } catch {}
  const sniffCid = () => {
    for (const e of performance.getEntriesByType("resource")) {
      const m = /api-v2\.soundcloud\.com\/[^#]*[?&]client_id=([^&#]+)/.exec(e.name);
      if (m) return m[1];
    }
    return null;
  };
  let authAt = 0;
  async function refreshAuth(force) {
    if (!force && Date.now() - authAt < 6e4 && auth.cid) return auth;
    authAt = Date.now();
    if (ipc) {
      const a = await ipc.invoke("ct:auth").catch(() => null);
      if (a) {
        if (a.clientId) auth.cid = a.clientId;
        auth.token = a.token || null;
      }
    }
    // SoundCloud's login cookie as the page sees it (the app's cookie store can still be loading
    // right after the app starts, which made a signed-in Home show "Sign in").
    const ck = /(?:^|;\s*)oauth_token=([^;]+)/.exec(document.cookie);
    if (!auth.token && ck) auth.token = decodeURIComponent(ck[1]);
    const s = sniffCid();
    if (!auth.cid || force && s) auth.cid = s || auth.cid;
    try {
      if (auth.cid) localStorage.setItem("ctm:cid", auth.cid);
    } catch {}
    return auth;
  }
  async function ready() {
    for (let i = 0; i < 40 && !auth.cid; i++) {
      await refreshAuth(true);
      if (!auth.cid) await wait(400);
    }
    if (!auth.cid) throw new Error("SoundCloud isn't ready yet");
  }
  const cache = new Map;
  async function api(path, params = {}, opts = {}) {
    await ready();
    await refreshAuth();
    const u = new URL(/^https?:/.test(path) ? path : "https://api-v2.soundcloud.com" + path);
    for (const [ k, v ] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
    u.searchParams.set("client_id", auth.cid);
    const method = opts.method || "GET", key = method + u.href;
    if (method === "GET" && !opts.fresh && cache.has(key) && Date.now() - cache.get(key).at < 12e4) return cache.get(key).data;
    const headers = { Accept: "application/json" };
    if (auth.token) headers.Authorization = "OAuth " + auth.token;
    let res = await fetch(u.href, { method, headers });
    if ((res.status === 401 || res.status === 403) && !opts.retried) {
      await refreshAuth(true);
      return api(path, params, { ...opts, retried: true });
    }
    if (!res.ok) throw Object.assign(new Error("SoundCloud answered " + res.status), { status: res.status });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (method === "GET") {
      cache.set(key, { at: Date.now(), data });
      if (cache.size > 200) cache.delete(cache.keys().next().value);
    } else cache.clear();
    return data;
  }
  // Signed in (SoundCloud's login cookie is there): the account is fetched, retrying for a while if
  // SoundCloud can't be reached yet (just back from offline), so you're never shown "Sign in" then.
  async function me() {
    await refreshAuth();
    for (let i = 0; i < 3 && !auth.token; i++) {
      await wait(700);
      await refreshAuth(true);
    }
    if (!auth.token) return null;
    if (auth.me) return auth.me;
    for (let i = 0; i < 6 && !auth.me; i++) {
      if (i) await wait(1500);
      auth.me = await api("/me", {}, { fresh: true }).catch(() => null);
    }
    return auth.me;
  }
  // Fills in the tracks SoundCloud only lists by id (big playlists).
  async function fullTracks(list) {
    const missing = list.filter(t => !t.title).map(t => t.id);
    const got = new Map;
    for (let i = 0; i < missing.length; i += 50) {
      const batch = await api("/tracks", { ids: missing.slice(i, i + 50).join(",") }).catch(() => []);
      for (const t of batch || []) got.set(t.id, t);
    }
    return list.map(t => t.title ? t : got.get(t.id)).filter(Boolean);
  }

  // ---------------------------------------------------------------- formatting
  const art = (url, size = 300) => url ? url.replace(/-(large|t\d+x\d+|crop|original)\.(jpg|png)/, `-t${size}x${size}.$2`) : "";
  const trackArt = t => art(t.artwork_url || t.user && t.user.avatar_url || "");
  const listArt = p => art(p.artwork_url || p.calculated_artwork_url || p.tracks && p.tracks[0] && p.tracks[0].artwork_url || p.user && p.user.avatar_url || "");
  const pathOf = u => {
    try {
      return new URL(u, "https://soundcloud.com").pathname.replace(/\/$/, "");
    } catch {
      return "";
    }
  };
  const count = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M" : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K" : String(n || 0);
  const dur = ms => {
    const s = Math.round((ms || 0) / 1e3), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`;
  };
  const totalDur = ms => {
    const m = Math.round((ms || 0) / 6e4);
    return m >= 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m} min`;
  };
  const greeting = () => {
    const h = new Date().getHours();
    return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  };
  const kindLabel = p => p.kind === "system-playlist" ? "Station" : p.is_album ? (p.set_type === "single" ? "Single" : p.set_type === "ep" ? "EP" : "Album") : "Playlist";

  // Icons (Phosphor, matching Cloudtune's desktop icon set).
  const ICON = {
    back: '<svg viewBox="0 0 256 256"><path d="M165.66,202.34a8,8,0,0,1-11.32,11.32l-80-80a8,8,0,0,1,0-11.32l80-80a8,8,0,0,1,11.32,11.32L91.31,128Z"/></svg>',
    chevron: '<svg viewBox="0 0 256 256"><path d="M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z"/></svg>',
    play: '<svg viewBox="0 0 256 256"><path d="M240,128a15.74,15.74,0,0,1-7.6,13.51L88.32,229.65a16,16,0,0,1-16.2.3A15.86,15.86,0,0,1,64,216.13V39.87a15.86,15.86,0,0,1,8.12-13.82,16,16,0,0,1,16.2.3L232.4,114.49A15.74,15.74,0,0,1,240,128Z"/></svg>',
    shuffle: '<svg viewBox="0 0 256 256"><path d="M237.66,178.34a8,8,0,0,1,0,11.32l-24,24a8,8,0,0,1-11.32-11.32L212.69,192H200.94a72.12,72.12,0,0,1-58.59-30.15l-41.72-58.4A56.1,56.1,0,0,0,55.06,80H32a8,8,0,0,1,0-16H55.06a72.12,72.12,0,0,1,58.59,30.15l41.72,58.4A56.1,56.1,0,0,0,200.94,176h11.75l-10.35-10.34a8,8,0,0,1,11.32-11.32ZM143,107a8,8,0,0,0,11.16-1.86l1.2-1.67A56.1,56.1,0,0,1,200.94,80h11.75L202.34,90.34a8,8,0,0,0,11.32,11.32l24-24a8,8,0,0,0,0-11.32l-24-24a8,8,0,0,0-11.32,11.32L212.69,64H200.94a72.12,72.12,0,0,0-58.59,30.15l-1.2,1.67A8,8,0,0,0,143,107Zm-30,42a8,8,0,0,0-11.16,1.86l-1.2,1.67A56.1,56.1,0,0,1,55.06,176H32a8,8,0,0,0,0,16H55.06a72.12,72.12,0,0,0,58.59-30.15l1.2-1.67A8,8,0,0,0,113,149Z"/></svg>',
    more: '<svg viewBox="0 0 256 256"><path d="M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128ZM128,72a12,12,0,1,0-12-12A12,12,0,0,0,128,72Zm0,112a12,12,0,1,0,12,12A12,12,0,0,0,128,184Z"/></svg>',
    moreH: '<svg viewBox="0 0 256 256"><path d="M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128Zm56-12a12,12,0,1,0,12,12A12,12,0,0,0,196,116ZM60,116a12,12,0,1,0,12,12A12,12,0,0,0,60,116Z"/></svg>',
    search: '<svg viewBox="0 0 256 256"><path d="M229.66,218.34l-50.07-50.06a88.11,88.11,0,1,0-11.31,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z"/></svg>',
    x: '<svg viewBox="0 0 256 256"><path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm37.66,130.34a8,8,0,0,1-11.32,11.32L128,139.31l-26.34,26.35a8,8,0,0,1-11.32-11.32L116.69,128,90.34,101.66a8,8,0,0,1,11.32-11.32L128,116.69l26.34-26.35a8,8,0,0,1,11.32,11.32L139.31,128Z"/></svg>',
    heart: '<svg viewBox="0 0 256 256"><path d="M178,40c-20.65,0-38.73,8.88-50,23.89C116.73,48.88,98.65,40,78,40a62.07,62.07,0,0,0-62,62c0,70,103.79,126.66,108.21,129a8,8,0,0,0,7.58,0C136.21,228.66,240,172,240,102A62.07,62.07,0,0,0,178,40ZM128,214.8C109.74,204.16,32,155.69,32,102A46.06,46.06,0,0,1,78,56c19.45,0,35.78,10.36,42.6,27a8,8,0,0,0,14.8,0c6.82-16.67,23.15-27,42.6-27a46.06,46.06,0,0,1,46,46C224,155.61,146.24,204.15,128,214.8Z"/></svg>',
    heartFill: '<svg viewBox="0 0 256 256"><path d="M240,102c0,70-103.79,126.66-108.21,129a8,8,0,0,1-7.58,0C119.79,228.66,16,172,16,102A62.07,62.07,0,0,1,78,40c20.65,0,38.73,8.88,50,23.89C139.27,48.88,157.35,40,178,40A62.07,62.07,0,0,1,240,102Z"/></svg>',
    history: '<svg viewBox="0 0 256 256"><path d="M136,80v43.47l36.12,21.67a8,8,0,0,1-8.24,13.72l-40-24A8,8,0,0,1,120,128V80a8,8,0,0,1,16,0Zm-8-48A95.44,95.44,0,0,0,60.08,60.15C52.81,67.51,46.35,74.59,40,82V64a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H72a8,8,0,0,0,0-16H49c7.15-8.42,14.27-16.35,22.36-24.54a80,80,0,1,1,1.66,114.75,8,8,0,1,0-11,11.64A96,96,0,1,0,128,32Z"/></svg>',
    user: '<svg viewBox="0 0 256 256"><path d="M230.92,212c-15.23-26.33-38.7-45.21-66.09-54.16a72,72,0,1,0-73.66,0C63.78,166.78,40.31,185.66,25.08,212a8,8,0,1,0,13.85,8c18.84-32.56,52.14-52,89.07-52s70.23,19.44,89.07,52a8,8,0,1,0,13.85-8ZM72,96a56,56,0,1,1,56,56A56.06,56.06,0,0,1,72,96Z"/></svg>',
    download: '<svg viewBox="0 0 256 256"><path d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z"/></svg>',
    share: '<svg viewBox="0 0 256 256"><path d="M216,112v96a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V112A16,16,0,0,1,56,96H80a8,8,0,0,1,0,16H56v96H200V112H176a8,8,0,0,1,0-16h24A16,16,0,0,1,216,112ZM93.66,69.66,120,43.31V136a8,8,0,0,0,16,0V43.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,69.66Z"/></svg>',
    globe: '<svg viewBox="0 0 256 256"><path d="M128,24h0A104,104,0,1,0,232,128,104.12,104.12,0,0,0,128,24Zm87.62,96H175.79c-1.85-29.28-12.94-55.58-31.85-75A88.21,88.21,0,0,1,215.62,120ZM96.23,136h63.54c-2.31,29.31-14.13,55.37-31.77,73C110.36,191.37,98.54,165.31,96.23,136Zm0-16C98.54,90.69,110.36,64.63,128,47c17.64,17.63,29.46,43.69,31.77,73Zm15.83-75c-18.91,19.42-30,45.72-31.85,75H40.38A88.21,88.21,0,0,1,112.06,45ZM40.38,136H80.21c1.85,29.28,12.94,55.58,31.85,75A88.21,88.21,0,0,1,40.38,136Zm103.56,75c18.91-19.42,30-45.72,31.85-75h39.83A88.21,88.21,0,0,1,143.94,211Z"/></svg>',
    music: '<svg viewBox="0 0 256 256"><path d="M212.92,17.69a8,8,0,0,0-6.86-1.45l-128,32A8,8,0,0,0,72,56V166.08A36,36,0,1,0,88,196V110.25l112-28v51.83A36,36,0,1,0,216,164V24A8,8,0,0,0,212.92,17.69Z"/></svg>',
    devices: '<svg viewBox="0 0 256 256"><path d="M224,72H208V64a24,24,0,0,0-24-24H40A24,24,0,0,0,16,64v96a24,24,0,0,0,24,24H152v8a24,24,0,0,0,24,24h48a24,24,0,0,0,24-24V96A24,24,0,0,0,224,72ZM40,168a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H184a8,8,0,0,1,8,8v8H176a24,24,0,0,0-24,24v72Zm192,24a8,8,0,0,1-8,8H176a8,8,0,0,1-8-8V96a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8Zm-96,16a8,8,0,0,1-8,8H88a8,8,0,0,1,0-16h40A8,8,0,0,1,136,208Zm80-96a8,8,0,0,1-8,8H192a8,8,0,0,1,0-16h16A8,8,0,0,1,216,112Z"/></svg>',
    pause: '<svg viewBox="0 0 256 256"><path d="M216,48V208a16,16,0,0,1-16,16H160a16,16,0,0,1-16-16V48a16,16,0,0,1,16-16h40A16,16,0,0,1,216,48ZM96,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16H96a16,16,0,0,0,16-16V48A16,16,0,0,0,96,32Z"/></svg>',
    next: '<svg viewBox="0 0 256 256"><path d="M208,40V216a8,8,0,0,1-16,0V146.77L72.43,221.55A15.95,15.95,0,0,1,48,208.12V47.88A15.95,15.95,0,0,1,72.43,34.45L192,109.23V40a8,8,0,0,1,16,0Z"/></svg>',
    phone: '<svg viewBox="0 0 256 256"><path d="M176,16H80A24,24,0,0,0,56,40V216a24,24,0,0,0,24,24h96a24,24,0,0,0,24-24V40A24,24,0,0,0,176,16Zm8,200a8,8,0,0,1-8,8H80a8,8,0,0,1-8-8V40a8,8,0,0,1,8-8h96a8,8,0,0,1,8,8ZM108,48h40a8,8,0,0,1,0,16H108a8,8,0,0,1,0-16Z"/></svg>',
    desktop: '<svg viewBox="0 0 256 256"><path d="M208,40H48A24,24,0,0,0,24,64V176a24,24,0,0,0,24,24h72v16H96a8,8,0,0,0,0,16h64a8,8,0,0,0,0-16H136V200h72a24,24,0,0,0,24-24V64A24,24,0,0,0,208,40Zm8,136a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H208a8,8,0,0,1,8,8Z"/></svg>',
    check: '<svg viewBox="0 0 256 256"><path d="M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z"/></svg>',
    prev: '<svg viewBox="0 0 256 256"><path d="M208,47.88V208.12a16,16,0,0,1-24.43,13.43L64,146.77V216a8,8,0,0,1-16,0V40a8,8,0,0,1,16,0v69.23L183.57,34.45A15.95,15.95,0,0,1,208,47.88Z"/></svg>',
    queue: '<svg viewBox="0 0 256 256"><path d="M32,64a8,8,0,0,1,8-8H216a8,8,0,0,1,0,16H40A8,8,0,0,1,32,64Zm8,72H160a8,8,0,0,0,0-16H40a8,8,0,0,0,0,16Zm72,48H40a8,8,0,0,0,0,16h72a8,8,0,0,0,0-16Zm135.66-57.7a8,8,0,0,1-10,5.36L208,122.75V192a32.05,32.05,0,1,1-16-27.69V112a8,8,0,0,1,10.3-7.66l40,12A8,8,0,0,1,247.66,126.3Z"/></svg>'
  };

  // ---------------------------------------------------------------- shell, tabs and navigation
  const TABS = [ "home", "search", "library", "downloads" ];
  let root = null, current = "home";
  const stacks = { home: [], search: [], library: [], downloads: [] };

  function buildShell() {
    if (root || !document.body) return;
    // Read what was open before a reload first: building the tabs below saves the fresh state.
    const saved = readState();
    restoring = true;
    root = document.createElement("div");
    root.id = "ctm";
    root.innerHTML = TABS.map(t => `<section class="ctm-tab" data-tab="${t}"></section>`).join("");
    document.body.appendChild(root);
    root.addEventListener("click", onClick);
    for (const t of TABS) push(t, { screen: t }, true);
    showTab("home");
    restoreState(saved);
    d.classList.add("ctm-on");
    setTimeout(() => $(".ctm-tab.on", root) || showTab(current), 500);
  }
  const tabEl = t => $(`.ctm-tab[data-tab="${t}"]`, root);
  const topScreen = (t = current) => stacks[t][stacks[t].length - 1];

  // Only what's needed to draw a screen again (big lists are fetched again).
  const slimUser = u => u && { id: u.id, kind: u.kind, username: u.username, permalink_url: u.permalink_url, avatar_url: u.avatar_url, verified: u.verified, followers_count: u.followers_count };
  const slimList = p => p && { id: p.id, kind: p.kind, title: p.title, short_title: p.short_title, permalink_url: p.permalink_url, artwork_url: p.artwork_url, calculated_artwork_url: p.calculated_artwork_url, track_count: p.track_count, is_album: p.is_album, set_type: p.set_type, user: slimUser(p.user) };
  const slimRoute = r => {
    const out = { ...r };
    if (out.p) out.p = slimList(out.p);
    if (out.u) out.u = slimUser(out.u);
    if (out.items) out.items = out.items.slice(0, 60).map(x => x.kind === "user" ? slimUser(x) : slimList(x));
    return out;
  };
  let restoring = false;
  function saveState() {
    if (restoring) return;
    try {
      sessionStorage.setItem("ctm:state", JSON.stringify({ at: Date.now(), current, stacks: Object.fromEntries(TABS.map(t => [ t, stacks[t].slice(1).map(s => slimRoute(s.route)) ])) }));
    } catch {}
  }
  const readState = () => {
    try {
      const st = JSON.parse(sessionStorage.getItem("ctm:state") || "null");
      return st && Date.now() - st.at < 6 * 3600e3 ? st : null;
    } catch {
      return null;
    }
  };
  function restoreState(st) {
    if (st) {
      for (const t of TABS) for (const r of st.stacks && st.stacks[t] || []) push(t, r, true);
      if (TABS.includes(st.current)) showTab(st.current);
    }
    restoring = false;
    saveState();
  }

  function showTab(t) {
    current = t;
    saveState();
    for (const el of $$(".ctm-tab", root)) el.classList.toggle("on", el.dataset.tab === t);
    d.classList.remove("ctm-sc");
  }

  // Tab bar taps (from the system tab bar or Cloudtune's own). Tapping the current tab goes back to
  // its first screen, or scrolls it to the top, as in iOS apps.
  // Coming back from Settings or Now Playing (revealOnly) keeps the screen you were on.
  function tab(t, revealOnly) {
    if (!root || !phone() || !TABS.includes(t)) return false;
    if (d.classList.contains("ctm-sc")) showTab(current);
    if (t === current && revealOnly) return true;
    if (t === current) {
      if (stacks[t].length > 1) popTo(t, 1);
      else {
        const s = topScreen(t);
        if (s && s.scroller) s.scroller.scrollTo({ top: 0, behavior: "smooth" });
        if (t === "search") focusSearch();
      }
    } else showTab(t);
    if (t === "search" && stacks.search.length === 1) setTimeout(focusSearch, 50);
    // Downloads may have changed since it was last shown.
    if (t === "downloads" && stacks.downloads.length === 1) render(stacks.downloads[0]);
    return true;
  }
  window.__ctmTab = tab;
  window.__ctmCurrentTab = () => root && !d.classList.contains("ctm-sc") ? current : "";

  function makeScreen(route) {
    const el = document.createElement("div");
    el.className = "ctm-screen";
    el.innerHTML = `<header class="ctm-bar"><button class="ctm-back" data-act="back" aria-label="Back">${ICON.back}<span></span></button><b class="ctm-bar-title"></b><div class="ctm-bar-actions"></div></header><div class="ctm-scroll"><div class="ctm-body"></div></div>`;
    const s = { route, el, scroller: $(".ctm-scroll", el), body: $(".ctm-body", el), title: "", backTitle: "" };
    s.scroller.addEventListener("scroll", () => onScroll(s), { passive: true });
    return s;
  }
  function onScroll(s) {
    const y = s.scroller.scrollTop;
    s.el.classList.toggle("scrolled", y > (s.largeTitleAt || 44));
    if (s.onEnd && y + s.scroller.clientHeight > s.scroller.scrollHeight - 600) s.onEnd();
  }
  function setTitle(s, title, { large = true } = {}) {
    s.title = title;
    $(".ctm-bar-title", s.el).textContent = title;
    s.el.classList.toggle("no-large", !large);
  }

  function push(t, route, instant) {
    const stack = stacks[t], prev = stack[stack.length - 1];
    const s = makeScreen(route);
    stack.push(s);
    const back = $(".ctm-back", s.el);
    back.hidden = stack.length < 2;
    $("span", back).textContent = prev ? prev.title.length > 12 ? "Back" : prev.title : "";
    tabEl(t).appendChild(s.el);
    render(s);
    if (!instant) {
      s.el.classList.add("enter");
      if (prev) prev.el.classList.add("behind");
      requestAnimationFrame(() => requestAnimationFrame(() => s.el.classList.remove("enter")));
    } else if (prev) prev.el.classList.add("behind");
    if (prev) setTimeout(() => prev.el.classList.contains("behind") && prev.el.classList.add("covered"), instant ? 0 : 450);
    saveState();
    return s;
  }
  function pop(t = current) {
    const stack = stacks[t];
    if (stack.length < 2) return;
    const s = stack.pop(), prev = stack[stack.length - 1];
    prev.el.classList.remove("behind", "covered");
    s.el.classList.add("leave");
    setTimeout(() => s.el.remove(), 380);
    saveState();
  }
  function popTo(t, depth) {
    const stack = stacks[t];
    while (stack.length > depth + 1) stack.splice(stack.length - 2, 1)[0].el.remove();
    pop(t);
  }
  const go = route => {
    if (d.classList.contains("ctm-sc")) showTab(current);
    haptic("light");
    push(current, route);
  };

  // Swipe from the left edge goes back, following the finger.
  {
    let s = null, prev = null, x0 = 0, y0 = 0, dx = 0, t0 = 0, active = false;
    document.addEventListener("touchstart", e => {
      active = false;
      if (!root || d.classList.contains("ctm-sc") || !d.classList.contains("ctm-on") || e.touches.length !== 1 || !root.contains(e.target) || d.classList.contains("ct-np-open") || d.classList.contains("ct-settings-open")) return;
      const t = e.touches[0];
      if (t.clientX > 24 || stacks[current].length < 2) return;
      s = topScreen();
      prev = stacks[current][stacks[current].length - 2];
      x0 = t.clientX;
      y0 = t.clientY;
      dx = 0;
      t0 = Date.now();
      active = true;
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (!active) return;
      const t = e.touches[0];
      dx = Math.max(0, t.clientX - x0);
      if (Math.abs(t.clientY - y0) > 40 && dx < 20) {
        active = false;
        return;
      }
      s.el.classList.add("dragging");
      prev.el.classList.add("dragging");
      prev.el.classList.remove("covered");
      s.el.style.transform = `translateX(${dx}px)`;
      prev.el.style.transform = `translateX(${-28 + dx / innerWidth * 28}%)`;
    }, { passive: true });
    const end = () => {
      if (!active) return;
      active = false;
      s.el.classList.remove("dragging");
      prev.el.classList.remove("dragging");
      s.el.style.transform = prev.el.style.transform = "";
      if (dx > innerWidth * .35 || dx > 60 && Date.now() - t0 < 250) {
        haptic("light");
        pop();
      } else prev.el.classList.add("covered");
    };
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });
  }

  // ---------------------------------------------------------------- rendering helpers
  const spinner = '<div class="ctm-loading"><i></i></div>';
  const errorBox = (e, retry) => `<div class="ctm-empty"><b>Couldn't load this</b><p>${esc(e && e.status === 404 ? "It's not available on SoundCloud any more." : navigator.onLine ? "SoundCloud didn't answer. Try again in a moment." : "You're offline. Your downloads still play in the Downloads tab.")}</p>${retry ? '<button class="ctm-pill" data-act="retry">Try again</button>' : ""}</div>`;
  const signIn = what => `<div class="ctm-empty"><b>Sign in to see ${esc(what)}</b><p>Your likes, playlists and history come from your SoundCloud account.</p><button class="ctm-pill accent" data-act="signin">Sign in</button></div>`;

  // Rows and cards carry their data in a registry, so taps know exactly what was tapped.
  const reg = new Map;
  let regSeq = 0;
  const keep = obj => {
    const k = "r" + ++regSeq;
    reg.set(k, obj);
    if (reg.size > 4000) reg.delete(reg.keys().next().value);
    return k;
  };

  function trackRow(t, ctx, i, opts = {}) {
    const k = keep({ type: "track", t, ctx, i });
    const lead = opts.number ? `<span class="ctm-num">${i + 1}</span>` : trackArt(t) ? `<img class="ctm-art" loading="lazy" src="${esc(art(trackArt(t), 120))}" alt="">` : `<span class="ctm-art icon">${ICON.music}</span>`;
    const sub = [ t.user && t.user.username, opts.plays && t.playback_count ? count(t.playback_count) + " plays" : null ].filter(Boolean).join(" · ");
    return `<div class="ctm-row ctm-track" data-k="${k}">${lead}<div class="ctm-row-text"><b>${esc(t.title)}</b><small>${esc(sub)}</small></div><span class="ctm-dur">${dur(t.full_duration || t.duration)}</span><button class="ctm-icon" data-act="more" aria-label="More">${ICON.more}</button></div>`;
  }
  function listRow(p) {
    const k = keep({ type: "list", p });
    const sub = [ kindLabel(p), p.user && p.user.username, p.track_count ? p.track_count + " songs" : null ].filter(Boolean).join(" · ");
    return `<div class="ctm-row ctm-link" data-k="${k}"><img class="ctm-art" loading="lazy" src="${esc(art(listArt(p), 120))}" alt=""><div class="ctm-row-text"><b>${esc(p.title)}</b><small>${esc(sub)}</small></div><i class="ctm-chev">${ICON.chevron}</i></div>`;
  }
  function userRow(u) {
    const k = keep({ type: "user", u });
    return `<div class="ctm-row ctm-link" data-k="${k}"><img class="ctm-art round" loading="lazy" src="${esc(art(u.avatar_url, 120))}" alt=""><div class="ctm-row-text"><b>${esc(u.username)}${u.verified ? ' <span class="ctm-verified">✓</span>' : ""}</b><small>${count(u.followers_count)} followers</small></div><i class="ctm-chev">${ICON.chevron}</i></div>`;
  }
  function card(x) {
    if (!x) return "";
    if (x.kind === "user") {
      const k = keep({ type: "user", u: x });
      return `<div class="ctm-card user" data-k="${k}"><img loading="lazy" src="${esc(art(x.avatar_url, 300))}" alt=""><b>${esc(x.username)}</b><small>Artist</small></div>`;
    }
    if (x.kind === "track") {
      const k = keep({ type: "track", t: x, ctx: { kind: "track", path: pathOf(x.permalink_url) }, i: 0 });
      return `<div class="ctm-card" data-k="${k}"><img loading="lazy" src="${esc(art(trackArt(x), 300))}" alt=""><b>${esc(x.title)}</b><small>${esc(x.user && x.user.username || "")}</small></div>`;
    }
    const k = keep({ type: "list", p: x });
    const sub = x.kind === "system-playlist" ? x.short_description || x.description || "SoundCloud" : x.user && x.user.username || "";
    return `<div class="ctm-card" data-k="${k}"><img loading="lazy" src="${esc(art(listArt(x), 300))}" alt=""><b>${esc(x.short_title || x.title)}</b><small>${esc(sub)}</small></div>`;
  }
  const shelf = (title, items, see) => items && items.length ? `<section class="ctm-section"><div class="ctm-section-head"><h2>${esc(title)}</h2>${see ? `<button class="ctm-see" data-k="${keep(see)}">See All</button>` : ""}</div><div class="ctm-shelf">${items.map(card).join("")}</div></section>` : "";

  // ---------------------------------------------------------------- screens
  async function render(s) {
    const r = s.route;
    try {
      if (r.screen === "home") return await homeScreen(s);
      if (r.screen === "search") return searchScreen(s);
      if (r.screen === "library") return await libraryScreen(s);
      if (r.screen === "downloads") return await downloadsScreen(s);
      if (r.screen === "list") return await listScreen(s);
      if (r.screen === "user") return await userScreen(s);
      if (r.screen === "tracks") return await tracksScreen(s);
      if (r.screen === "users") return await usersScreen(s);
      if (r.screen === "lists") return await listsScreen(s);
    } catch (e) {
      console.error("ctm", e);
      s.body.innerHTML = errorBox(e, true);
    }
  }

  // ---------------------------------------------------------------- what played last
  // The song, and the exact second it reached, from this iPhone or from Cloudtune on the PC —
  // whichever played most recently (main-ios.js keeps the newer of the two records and the two swap
  // them whenever they see each other). Home shows it at the top and tapping it carries on from
  // exactly that second, so both devices always agree on what was playing.
  let lastRec = null;
  const loadLast = () => {
    if (!ipc) return Promise.resolve(null);
    return ipc.invoke("ct:last-played").then(r => {
      if (r && (!lastRec || r.at >= lastRec.at)) lastRec = r;
      paintResume();
      return r;
    }).catch(() => null);
  };
  function resumeCard() {
    const r = lastRec;
    if (!r || !r.url || !r.title || playingHere() || outDev()) return "";
    const pos = r.dur ? Math.max(0, Math.min(r.pos, r.dur - 2)) : Math.max(0, r.pos);
    const where = r.device && r.device !== "iPhone" ? "Last played on " + r.device : "Last played";
    const sub = [ r.artist, dur(pos * 1e3) + (r.dur ? " of " + dur(r.dur * 1e3) : "") ].filter(Boolean).join(" · ");
    const pct = r.dur ? Math.max(1, Math.min(100, pos / r.dur * 100)) : 0;
    const lead = r.art ? `<img class="ctm-res-art" loading="lazy" src="${esc(art(r.art, 160))}" alt="">` : `<span class="ctm-res-art icon">${ICON.music}</span>`;
    return `<div class="ctm-resume" data-k="${keep({ type: "resume", rec: r })}">${lead}<div class="ctm-res-txt"><small>${esc(where)}</small><b>${esc(r.title)}</b><span>${esc(sub)}</span></div><button class="ctm-res-play" aria-label="Carry on">${ICON.play}</button><i class="ctm-res-line"><i style="width:${pct.toFixed(1)}%"></i></i></div>`;
  }
  function paintResume() {
    const s = stacks.home[0];
    const slot = s && s.body ? $(".ctm-resume-slot", s.body) : null;
    if (slot) slot.innerHTML = resumeCard();
  }

  async function homeScreen(s) {
    // The greeting is Home's large title only; the bar above stays empty (screens opened from Home
    // show "Home" on their back button).
    setTitle(s, "Home");
    s.el.classList.add("ctm-home");
    s.body.innerHTML = `<h1 class="ctm-large">${esc(greeting())}</h1><div class="ctm-resume-slot">${resumeCard()}</div>${spinner}`;
    loadLast();
    const [ user, mixed ] = await Promise.all([ me(), api("/mixed-selections", { limit: 10 }).catch(() => null) ]);
    let shortcuts = "";
    if (user) {
      const lib = await api("/me/library/all", { limit: 8, offset: 0, linked_partitioning: 1 }).catch(() => null);
      const recent = (lib && lib.collection || []).map(it => it.playlist || it.system_playlist).filter(Boolean).slice(0, 5);
      const tiles = [ `<div class="ctm-tile" data-k="${keep({ type: "likes" })}"><span class="ctm-tile-art likes">${ICON.heartFill}</span><b>Liked Songs</b></div>` ]
        .concat(recent.map(p => `<div class="ctm-tile" data-k="${keep({ type: "list", p })}"><img class="ctm-tile-art" loading="lazy" src="${esc(art(listArt(p), 120))}" alt=""><b>${esc(p.short_title || p.title)}</b></div>`));
      shortcuts = `<div class="ctm-tiles">${tiles.join("")}</div>`;
    }
    const sections = (mixed && mixed.collection || []).map(sec => {
      const items = sec.items && sec.items.collection || [];
      return shelf(sec.title, items.slice(0, 12), items.length > 12 ? { type: "shelf", title: sec.title, items } : null);
    }).join("");
    s.body.innerHTML = `<h1 class="ctm-large">${esc(greeting())}</h1><div class="ctm-resume-slot">${resumeCard()}</div>${user ? wrapBanner() : ""}${shortcuts}${user ? "" : '<div class="ctm-banner"><b>Your music, your way</b><p>Sign in to see your likes, playlists and history here.</p><button class="ctm-pill accent" data-act="signin">Sign in to SoundCloud</button></div>'}${sections || (mixed ? "" : errorBox(null, true))}`;
  }

  // Search: an iOS search field with recent searches; results switch between Top, Tracks, Artists,
  // Playlists and Albums.
  const SEARCH_KINDS = [ [ "", "Top" ], [ "tracks", "Tracks" ], [ "users", "Artists" ], [ "playlists_without_albums", "Playlists" ], [ "albums", "Albums" ] ];
  let searchState = { q: "", kind: "" }, searchTimer = 0, searchSeq = 0;
  const recentSearches = () => {
    try {
      return JSON.parse(localStorage.getItem("ctm:recent") || "[]");
    } catch {
      return [];
    }
  };
  const addRecent = q => {
    const list = [ q, ...recentSearches().filter(x => x.toLowerCase() !== q.toLowerCase()) ].slice(0, 12);
    try {
      localStorage.setItem("ctm:recent", JSON.stringify(list));
    } catch {}
  };
  function searchScreen(s) {
    setTitle(s, "Search");
    s.largeTitleAt = 44;
    s.body.innerHTML = `<h1 class="ctm-large">Search</h1>
      <div class="ctm-searchbar"><label class="ctm-field">${ICON.search}<input type="search" enterkeyhint="search" placeholder="Artists, songs, playlists" autocomplete="off" autocorrect="off" spellcheck="false"><button class="ctm-clear" data-act="clear" hidden>${ICON.x}</button></label><button class="ctm-cancel" data-act="cancel">Cancel</button></div>
      <div class="ctm-seg" hidden>${SEARCH_KINDS.map(([ k, l ]) => `<button data-kind="${k}">${l}</button>`).join("")}</div>
      <div class="ctm-results"></div>`;
    const input = $("input", s.body);
    input.addEventListener("input", () => {
      $(".ctm-clear", s.body).hidden = !input.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearch(s, input.value.trim()), 380);
    });
    input.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.blur();
        clearTimeout(searchTimer);
        if (input.value.trim()) addRecent(input.value.trim());
        runSearch(s, input.value.trim());
      }
    });
    input.addEventListener("focus", () => s.el.classList.add("searching"));
    input.addEventListener("blur", () => setTimeout(() => s.el.classList.remove("searching"), 150));
    $(".ctm-seg", s.body).addEventListener("click", e => {
      const b = e.target.closest("[data-kind]");
      if (!b) return;
      haptic("selection");
      searchState.kind = b.dataset.kind;
      runSearch(s, searchState.q, true);
    });
    runSearch(s, "");
  }
  function focusSearch() {
    const s = stacks.search[0];
    const input = s && $("input", s.body);
    if (input) input.focus();
  }
  async function runSearch(s, q, keepKind) {
    const out = $(".ctm-results", s.body), seg = $(".ctm-seg", s.body);
    if (!keepKind && q !== searchState.q) searchState.kind = "";
    searchState.q = q;
    for (const b of $$("button", seg)) b.classList.toggle("on", b.dataset.kind === searchState.kind);
    if (!q) {
      seg.hidden = true;
      const recent = recentSearches();
      out.innerHTML = recent.length ? `<div class="ctm-section-head"><h2>Recent Searches</h2><button class="ctm-see" data-act="clear-recent">Clear</button></div><div class="ctm-group">${recent.map(r => `<div class="ctm-row ctm-recent" data-q="${esc(r)}">${ICON.search}<div class="ctm-row-text"><b>${esc(r)}</b></div></div>`).join("")}</div>` : '<div class="ctm-empty soft"><b>Find music you love</b><p>Search for artists, songs, playlists and albums.</p></div>';
      return;
    }
    seg.hidden = false;
    const seq = ++searchSeq;
    out.innerHTML = spinner;
    try {
      const path = "/search" + (searchState.kind ? "/" + searchState.kind : "");
      const res = await api(path, { q, limit: 30, linked_partitioning: 1 });
      if (seq !== searchSeq) return;
      const items = res && res.collection || [];
      const tracks = items.filter(x => x.kind === "track");
      const ctx = { kind: "search", path: `/search/sounds?q=${encodeURIComponent(q)}`, tracks };
      out.innerHTML = items.length ? `<div class="ctm-group">${items.map(x => x.kind === "track" ? trackRow(x, ctx, tracks.indexOf(x)) : x.kind === "user" ? userRow(x) : listRow(x)).join("")}</div>` : `<div class="ctm-empty soft"><b>No results for “${esc(q)}”</b><p>Check the spelling or try other words.</p></div>`;
    } catch (e) {
      if (seq === searchSeq) out.innerHTML = errorBox(e);
    }
  }

  const LIB_FILTERS = [ [ "all", "All" ], [ "playlist", "Playlists" ], [ "album", "Albums" ], [ "station", "Stations" ] ];
  let libFilter = "all";
  async function libraryScreen(s) {
    setTitle(s, "Library");
    s.body.innerHTML = `<h1 class="ctm-large">Library</h1>${spinner}`;
    const user = await me();
    if (!user) {
      s.body.innerHTML = `<h1 class="ctm-large">Library</h1>${signIn("your library")}`;
      return;
    }
    const pinned = `<div class="ctm-group">
      <div class="ctm-row ctm-link" data-k="${keep({ type: "likes" })}"><span class="ctm-art icon likes">${ICON.heartFill}</span><div class="ctm-row-text"><b>Liked Songs</b><small>${count(user.likes_count || 0)} songs</small></div><i class="ctm-chev">${ICON.chevron}</i></div>
      ${wrapRow()}
      <div class="ctm-row ctm-link" data-k="${keep({ type: "history" })}"><span class="ctm-art icon">${ICON.history}</span><div class="ctm-row-text"><b>Recently Played</b></div><i class="ctm-chev">${ICON.chevron}</i></div>
      <div class="ctm-row ctm-link" data-k="${keep({ type: "following" })}"><span class="ctm-art icon">${ICON.user}</span><div class="ctm-row-text"><b>Following</b><small>${count(user.followings_count || 0)} artists</small></div><i class="ctm-chev">${ICON.chevron}</i></div>
      <div class="ctm-row ctm-link" data-act="downloads"><span class="ctm-art icon">${ICON.download}</span><div class="ctm-row-text"><b>Downloads</b><small>Play without internet</small></div><i class="ctm-chev">${ICON.chevron}</i></div>
    </div>`;
    s.body.innerHTML = `<h1 class="ctm-large">Library</h1>${pinned}<div class="ctm-chips">${LIB_FILTERS.map(([ k, l ]) => `<button data-lib="${k}" class="${k === libFilter ? "on" : ""}">${l}</button>`).join("")}</div><div class="ctm-group ctm-libitems">${spinner}</div>`;
    const items = [];
    let next = null;
    const draw = () => {
      const list = items.filter(p => libFilter === "all" || (libFilter === "album" ? p.is_album : libFilter === "station" ? p.kind === "system-playlist" : p.kind === "playlist" && !p.is_album));
      $(".ctm-libitems", s.body).innerHTML = list.length ? list.map(listRow).join("") : '<div class="ctm-empty soft"><p>Nothing here yet.</p></div>';
    };
    const more = async () => {
      if (more.busy) return;
      more.busy = true;
      const res = await (next ? api(next) : api("/me/library/all", { limit: 50, offset: 0, linked_partitioning: 1 })).catch(() => null);
      more.busy = false;
      for (const it of res && res.collection || []) {
        const p = it.playlist || it.system_playlist;
        if (p) items.push(p);
      }
      next = res && res.next_href || null;
      s.onEnd = next ? more : null;
      draw();
    };
    $(".ctm-chips", s.body).addEventListener("click", e => {
      const b = e.target.closest("[data-lib]");
      if (!b) return;
      haptic("selection");
      libFilter = b.dataset.lib;
      for (const x of $$("[data-lib]", s.body)) x.classList.toggle("on", x === b);
      draw();
    });
    await more();
  }

  // A playlist, album or station.
  async function listScreen(s) {
    const r = s.route;
    setTitle(s, r.p && r.p.title || "", { large: false });
    s.body.innerHTML = spinner;
    let p = r.p;
    if (p && p.permalink_url && (!p.tracks || p.tracks.length < p.track_count || p.kind === "system-playlist")) {
      p = await api("/resolve", { url: p.permalink_url }).catch(() => p);
    }
    const tracks = await fullTracks(p.tracks || []);
    const album = !!p.is_album;
    const ctx = { kind: "list", path: pathOf(p.permalink_url), tracks };
    const total = tracks.reduce((n, t) => n + (t.full_duration || t.duration || 0), 0);
    const meta = [ kindLabel(p), p.release_date || p.display_date ? new Date(p.release_date || p.display_date).getFullYear() : null, `${tracks.length} songs, ${totalDur(total)}` ].filter(Boolean).join(" · ");
    setTitle(s, p.title, { large: false });
    s.largeTitleAt = 300;
    s.body.innerHTML = `<div class="ctm-hero">
      <img class="ctm-hero-art" src="${esc(art(listArt(p), 500))}" alt="">
      <h1>${esc(p.title)}</h1>
      ${p.user ? `<button class="ctm-hero-owner" data-k="${keep({ type: "user", u: p.user })}">${esc(p.user.username)}</button>` : ""}
      <p class="ctm-hero-meta">${esc(meta)}</p>
      <div class="ctm-actions"><button class="ctm-pill accent big" data-k="${keep({ type: "playall", ctx })}">${ICON.play}Play</button><button class="ctm-pill big" data-k="${keep({ type: "shuffle", ctx })}">${ICON.shuffle}Shuffle</button></div>
      <div class="ctm-actions small"><button class="ctm-icon" data-k="${keep({ type: "dl-list", p })}" aria-label="Download">${ICON.download}</button><button class="ctm-icon" data-k="${keep({ type: "listmore", p })}" aria-label="More">${ICON.moreH}</button></div>
    </div>
    <div class="ctm-group tracks">${tracks.map((t, i) => trackRow(t, ctx, i, { number: album })).join("") || '<div class="ctm-empty soft"><p>No songs.</p></div>'}</div>`;
  }

  async function userScreen(s) {
    const u0 = s.route.u;
    setTitle(s, u0.username || "", { large: false });
    s.largeTitleAt = 220;
    s.body.innerHTML = spinner;
    const u = await api(`/users/${u0.id}`).catch(() => u0);
    const [ top, albums, playlists ] = await Promise.all([
      api(`/users/${u.id}/toptracks`, { limit: 10 }).catch(() => null),
      api(`/users/${u.id}/albums`, { limit: 12 }).catch(() => null),
      api(`/users/${u.id}/playlists_without_albums`, { limit: 12 }).catch(() => null)
    ]);
    let topTracks = top && top.collection || [];
    if (!topTracks.length) topTracks = (await api(`/users/${u.id}/tracks`, { limit: 10 }).catch(() => null) || {}).collection || [];
    const path = pathOf(u.permalink_url);
    const ctx = { kind: "user", path: path + (top && top.collection && top.collection.length ? "/popular-tracks" : "/tracks"), tracks: topTracks };
    const banner = u.visuals && u.visuals.visuals && u.visuals.visuals[0] && u.visuals.visuals[0].visual_url;
    s.body.innerHTML = `<div class="ctm-artist">
      <div class="ctm-artist-banner" style="${banner ? `background-image:url('${esc(banner)}')` : ""}"></div>
      <img class="ctm-artist-avatar" src="${esc(art(u.avatar_url, 300))}" alt="">
      <h1>${esc(u.username)}${u.verified ? ' <span class="ctm-verified">✓</span>' : ""}</h1>
      <p class="ctm-hero-meta">${count(u.followers_count)} followers${u.city ? " · " + esc(u.city) : ""}</p>
      <div class="ctm-actions">${topTracks.length ? `<button class="ctm-pill accent big" data-k="${keep({ type: "playall", ctx })}">${ICON.play}Play</button><button class="ctm-pill big" data-k="${keep({ type: "shuffle", ctx })}">${ICON.shuffle}Shuffle</button>` : ""}</div>
    </div>
    ${topTracks.length ? `<div class="ctm-section-head"><h2>Popular</h2><button class="ctm-see" data-k="${keep({ type: "usertracks", u })}">See All</button></div><div class="ctm-group">${topTracks.slice(0, 5).map((t, i) => trackRow(t, ctx, i, { plays: true })).join("")}</div>` : ""}
    ${shelf("Albums", albums && albums.collection, null)}
    ${shelf("Playlists", playlists && playlists.collection, null)}
    ${u.description ? `<section class="ctm-section"><div class="ctm-section-head"><h2>About</h2></div><p class="ctm-about">${esc(u.description).slice(0, 600)}</p></section>` : ""}`;
  }

  // Long track lists: liked songs, history, an artist's tracks. Paged as you scroll.
  async function tracksScreen(s) {
    const r = s.route;
    setTitle(s, r.title);
    s.body.innerHTML = `<h1 class="ctm-large">${esc(r.title)}</h1>${spinner}`;
    const needsMe = r.kind === "likes" || r.kind === "history";
    const user = needsMe ? await me() : null;
    if (needsMe && !user) {
      s.body.innerHTML = `<h1 class="ctm-large">${esc(r.title)}</h1>${signIn(r.title.toLowerCase())}`;
      return;
    }
    const tracks = [];
    const SOURCES = {
      likes: () => ({ path: `/users/${user.id}/track_likes`, scPath: "/you/likes" }),
      history: () => ({ path: "/me/play-history/tracks", scPath: "/you/history" }),
      user: () => ({ path: `/users/${r.uid}/tracks`, scPath: r.scPath })
    };
    const src = SOURCES[r.kind]();
    const ctx = { kind: r.kind, path: src.scPath, tracks };
    let next = null;
    const first = { path: src.path, params: { limit: 50, linked_partitioning: 1 } };
    s.body.innerHTML = `<h1 class="ctm-large">${esc(r.title)}</h1><div class="ctm-actions start"><button class="ctm-pill accent big" data-k="${keep({ type: "playall", ctx })}">${ICON.play}Play</button><button class="ctm-pill big" data-k="${keep({ type: "shuffle", ctx })}">${ICON.shuffle}Shuffle</button></div><div class="ctm-group tracks"></div><div class="ctm-more"></div>`;
    const list = $(".ctm-group.tracks", s.body), moreEl = $(".ctm-more", s.body);
    const more = async () => {
      if (more.busy) return;
      more.busy = true;
      moreEl.innerHTML = spinner;
      const res = await (next ? api(next) : api(first.path, first.params)).catch(() => null);
      more.busy = false;
      moreEl.innerHTML = "";
      const add = (res && res.collection || []).map(x => x.track || x).filter(t => t && t.kind === "track");
      const start = tracks.length;
      tracks.push(...add);
      list.insertAdjacentHTML("beforeend", add.map((t, i) => trackRow(t, ctx, start + i)).join(""));
      if (!tracks.length) list.innerHTML = '<div class="ctm-empty soft"><p>Nothing here yet.</p></div>';
      next = res && res.next_href || null;
      s.onEnd = next ? more : null;
    };
    await more();
  }
  async function usersScreen(s) {
    const r = s.route;
    setTitle(s, r.title);
    s.body.innerHTML = `<h1 class="ctm-large">${esc(r.title)}</h1>${spinner}`;
    const user = await me();
    if (!user) {
      s.body.innerHTML = `<h1 class="ctm-large">${esc(r.title)}</h1>${signIn("who you follow")}`;
      return;
    }
    const res = await api(`/users/${user.id}/followings`, { limit: 200 }).catch(() => null);
    const users = res && res.collection || [];
    s.body.innerHTML = `<h1 class="ctm-large">${esc(r.title)}</h1><div class="ctm-group">${users.map(userRow).join("") || '<div class="ctm-empty soft"><p>Nothing here yet.</p></div>'}</div>`;
  }
  // Downloads: what's saved on the iPhone, inside the interface (no separate page). With internet,
  // a downloaded song plays through SoundCloud like any other; without, the offline library plays
  // the files themselves.
  // Tells the page which songs are downloaded (they then play from the iPhone).
  const dlTrack = x => ({ id: /^\d+$/.test(x.id) ? +x.id : x.id, kind: "track", title: x.title, user: { username: x.artist }, permalink_url: "https://soundcloud.com" + x.path, duration: (x.duration || 0) * 1e3, artwork_url: x.art ? "ctoffline://art/" + encodeURIComponent(x.id) : "", dl: x.id });
  async function syncDownloaded(d) {
    if (!ipc || !bridge) return;
    d = d || await ipc.invoke("ct:dl-list").catch(() => null);
    if (!d) return;
    const list = (d.songs || []).map(x => [ String(x.id), /mp4/.test(x.mime || "") ]);
    bridge.postMessage({ t: "page", code: `window.__ctSetDownloaded ? window.__ctSetDownloaded(${JSON.stringify(list)}) : 0` }).catch(() => {});
  }
  // Back online from the offline library: the downloaded song that was playing carries on here.
  async function resumeLocal(id, t) {
    const d = ipc && await ipc.invoke("ct:dl-list").catch(() => null);
    const x = (d && d.songs || []).find(s => String(s.id) === String(id));
    if (!x) return;
    await syncDownloaded(d);
    const tr = dlTrack(x);
    await play({ kind: "downloads", tracks: [ tr ] }, 0, tr, { here: true });
    if (t > 3 && bridge) {
      const seq = playSeq;
      if (await waitFor(() => $(".playControls__play.playing"), 9000, seq)) bridge.postMessage({ t: "page", code: `window.__ctSeek ? window.__ctSeek(${t}) : false` }).catch(() => {});
    }
  }

  async function downloadsScreen(s) {
    setTitle(s, "Downloads");
    s.body.innerHTML = `<h1 class="ctm-large">Downloads</h1>${spinner}`;
    const d = ipc ? await ipc.invoke("ct:dl-list").catch(() => null) : null;
    const songs = d && d.songs || [], lists = d && d.lists || [];
    const size = songs.reduce((n, x) => n + (x.size || 0), 0);
    if (d) syncDownloaded(d);
    const tracks = songs.map(dlTrack);
    const ctx = { kind: "downloads", tracks };
    const listRows = lists.map(l => {
      const k = keep({ type: "dl-list", l });
      const lead = l.kind === "likes" ? `<span class="ctm-art icon likes">${ICON.heartFill}</span>` : `<img class="ctm-art" loading="lazy" src="${esc(art(l.art, 120))}" alt="">`;
      return `<div class="ctm-row ctm-link" data-k="${k}">${lead}<div class="ctm-row-text"><b>${esc(l.title)}</b><small>${l.saved} of ${l.trackIds.length} songs${l.working ? " · downloading…" : ""}</small></div><i class="ctm-chev">${ICON.chevron}</i></div>`;
    }).join("");
    const mb = size / 1048576;
    s.body.innerHTML = `<h1 class="ctm-large">Downloads</h1>
      ${songs.length ? `<p class="ctm-hero-meta ctm-dl-meta">${songs.length} song${songs.length === 1 ? "" : "s"} · ${mb >= 1024 ? (mb / 1024).toFixed(1) + " GB" : Math.round(mb) + " MB"} on this iPhone</p>
      <div class="ctm-actions start"><button class="ctm-pill accent big" data-k="${keep({ type: "playall", ctx })}">${ICON.play}Play</button><button class="ctm-pill big" data-k="${keep({ type: "shuffle", ctx })}">${ICON.shuffle}Shuffle</button></div>` : ""}
      ${listRows ? `<div class="ctm-group">${listRows}</div>` : ""}
      <div class="ctm-group tracks">${tracks.map((t, i) => trackRow(t, ctx, i)).join("") || '<div class="ctm-empty soft"><b>No downloads yet</b><p>Download a song from its ⋯ menu, or a whole playlist with its Download button. Downloads also show in the Files app.</p></div>'}</div>
`;
  }
  async function listsScreen(s) {
    const r = s.route;
    setTitle(s, r.title);
    s.body.innerHTML = `<h1 class="ctm-large">${esc(r.title)}</h1><div class="ctm-grid">${r.items.map(card).join("")}</div>`;
  }

  // ---------------------------------------------------------------- Cloudtune Wrapped
  // Your year in music, from your SoundCloud account: listening history, the songs you liked, and
  // SoundCloud's own year playlist when it's in your library. Cloudtune also keeps its own count of
  // what plays here (time and plays per song), which makes the numbers exact for this year onwards.
  // Shown in December and January for that year (January looks back at the year just ended).
  const wrapYear = () => {
    const n = new Date();
    return n.getMonth() === 0 ? n.getFullYear() - 1 : n.getFullYear();
  };
  const wrapSeason = () => {
    const m = new Date().getMonth();
    return m === 11 || m === 0;
  };
  const WLOG = y => "ctm:wrap:" + y;
  const wlogRead = y => {
    try {
      const v = JSON.parse(localStorage.getItem(WLOG(y)) || "null");
      if (v && v.tracks) return v;
    } catch {}
    return { tracks: {}, months: {}, hours: Array(24).fill(0) };
  };
  {
    let curPath = "", runS = 0, counted = false, last = Date.now(), dirty = 0, log = null, logYear = 0;
    const save = () => {
      if (!log || !dirty) return;
      dirty = 0;
      try {
        localStorage.setItem(WLOG(logYear), JSON.stringify(log));
      } catch {}
    };
    setInterval(() => {
      const now = Date.now(), dt = Math.min(now - last, 15e3) / 1e3;
      last = now;
      const link = $(".playbackSoundBadge__titleLink");
      if (!link || !playingHere() || outDev()) return;
      const path = pathOf(link.getAttribute("href"));
      if (!path) return;
      const y = new Date().getFullYear();
      if (!log || logYear !== y) {
        save();
        log = wlogRead(y);
        logYear = y;
      }
      if (path !== curPath) {
        curPath = path;
        runS = 0;
        counted = false;
      }
      const artistEl = $(".playbackSoundBadge__lightLink");
      const e = log.tracks[path] || (log.tracks[path] = { s: 0, n: 0 });
      e.t = link.getAttribute("title") || link.textContent.trim() || e.t;
      e.a = artistEl && (artistEl.getAttribute("title") || artistEl.textContent.trim()) || e.a;
      e.s = Math.round((e.s + dt) * 10) / 10;
      runS += dt;
      // A play counts once 30 seconds of it have played.
      if (!counted && runS >= 30) {
        counted = true;
        e.n++;
      }
      const d = new Date();
      log.months[d.getMonth()] = Math.round(((log.months[d.getMonth()] || 0) + dt) * 10) / 10;
      log.hours[d.getHours()] = Math.round((log.hours[d.getHours()] + dt) * 10) / 10;
      if (++dirty >= 6) save();
    }, 5e3);
    addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", save);
  }

  // Everything the story needs, from SoundCloud and from Cloudtune's own count.
  async function wrapData(year, step) {
    const user = await me();
    if (!user) return null;
    const from = new Date(year, 0, 1).getTime(), to = new Date(year + 1, 0, 1).getTime();
    const when = v => typeof v === "number" ? v : Date.parse(v) || 0;

    // Listening history, newest first, back to the 1st of January.
    step("Reading your listening history");
    const hist = [];
    let next = null, pages = 0, reachedStart = false;
    do {
      const res = await (next ? api(next) : api("/me/play-history/tracks", { limit: 200, linked_partitioning: 1 })).catch(() => null);
      if (!res) break;
      const col = res.collection || [];
      for (const h of col) {
        const at = when(h.played_at), t = h.track;
        if (at >= to) continue;
        if (at < from) {
          reachedStart = true;
          continue;
        }
        if (t && t.kind === "track") hist.push({ at, t });
      }
      next = res.next_href || null;
      if (reachedStart || !col.length) break;
    } while (next && ++pages < 40);

    // Songs liked this year.
    step("Counting the songs you loved");
    const likes = [];
    next = null;
    pages = 0;
    let likesDone = false;
    do {
      const res = await (next ? api(next) : api(`/users/${user.id}/track_likes`, { limit: 200, linked_partitioning: 1 })).catch(() => null);
      if (!res) break;
      const col = res.collection || [];
      for (const l of col) {
        const at = when(l.created_at);
        if (at >= to) continue;
        if (at < from) {
          likesDone = true;
          continue;
        }
        if (l.track && l.track.kind === "track") likes.push({ at, t: l.track });
      }
      next = res.next_href || null;
      if (likesDone || !col.length) break;
    } while (next && ++pages < 25);

    // SoundCloud's own year playlist (its Playback), when it's in your library: its order is
    // SoundCloud's count of what you played most.
    step("Looking for SoundCloud's Playback");
    let scList = null;
    next = null;
    const isYearList = p => p && p.title && new RegExp(`\\b${year}\\b`).test(p.title) && /playback|soundtrack|wrapped|recap|top|most played/i.test(p.title);
    for (let i = 0; i < 4 && !scList; i++) {
      const res = await (next ? api(next) : api("/me/library/all", { limit: 50, offset: 0, linked_partitioning: 1 })).catch(() => null);
      if (!res) break;
      for (const it of res.collection || []) {
        const p = it.system_playlist || it.playlist;
        if (isYearList(p)) {
          scList = p;
          break;
        }
      }
      next = res.next_href || null;
      if (!next) break;
    }
    if (!scList) {
      const mixed = await api("/mixed-selections", { limit: 20 }).catch(() => null);
      for (const sec of mixed && mixed.collection || []) for (const p of sec.items && sec.items.collection || []) if (!scList && isYearList(p)) scList = p;
    }
    let scTracks = [];
    if (scList) {
      step("Opening your Playback playlist");
      const full = scList.permalink_url ? await api("/resolve", { url: scList.permalink_url }).catch(() => scList) : scList;
      scList = full || scList;
      scTracks = await fullTracks((scList.tracks || []).slice(0, 50)).catch(() => []);
    }

    step("Putting your year together");
    const local = wlogRead(year);
    const songs = new Map;
    const song = t => {
      const k = pathOf(t.permalink_url) || "id:" + t.id;
      let s = songs.get(k);
      if (!s) songs.set(k, s = { k, t, hist: 0, first: Infinity, liked: false, s: 0, n: 0 });
      else if (!s.t.id && t.id) s.t = t;
      return s;
    };
    for (const h of hist) {
      const s = song(h.t);
      s.hist++;
      s.first = Math.min(s.first, h.at);
    }
    for (const l of likes) song(l.t).liked = true;
    for (const [ path, e ] of Object.entries(local.tracks || {})) {
      const s = songs.get(path) || (songs.set(path, { k: path, t: { title: e.t || path, user: { username: e.a || "" }, permalink_url: "https://soundcloud.com" + path }, hist: 0, first: Infinity, liked: false, s: 0, n: 0 }), songs.get(path));
      s.s += e.s || 0;
      s.n += e.n || 0;
    }
    const weight = s => Math.max(s.n, s.hist ? 1 : 0) + (s.liked ? .5 : 0);
    const all = [ ...songs.values() ].filter(s => s.hist || s.n || s.s >= 30 || s.liked);
    const listened = all.filter(s => s.hist || s.n || s.s >= 30);
    if (!listened.length && !likes.length) {
      wlog(`nothing to wrap: ${hist.length} history plays, ${likes.length} likes, ${Object.keys(local.tracks || {}).length} songs counted by Cloudtune`);
      return { year, user, empty: true };
    }

    // Top songs: SoundCloud's own order when there is one, otherwise Cloudtune's count.
    let topSongs;
    if (scTracks.length) topSongs = scTracks.slice(0, 10).map(t => ({ t, n: (songs.get(pathOf(t.permalink_url)) || {}).n || 0 }));
    else topSongs = listened.slice().sort((a, b) => b.n - a.n || b.s - a.s || (b.liked - a.liked) || b.hist - a.hist).slice(0, 10).map(s => ({ t: s.t, n: s.n }));
    // Songs only Cloudtune's own count knows (no history entry yet): the rest of their details
    // (artwork, genre, the song itself for the soundtrack) from SoundCloud.
    await Promise.all(topSongs.map(async x => {
      if (typeof x.t.id === "number" || !x.t.permalink_url) return;
      const full = await api("/resolve", { url: x.t.permalink_url }).catch(() => null);
      if (full && full.kind === "track") x.t = full;
    }));

    // Top artists and genres, weighted by how much each song played.
    const artists = new Map, genres = new Map;
    for (const s of all) {
      const u = s.t.user || {};
      const ak = u.id || norm(u.username);
      if (ak) {
        const a = artists.get(ak) || { u, w: 0, songs: 0 };
        if (!a.u.avatar_url && u.avatar_url) a.u = u;
        a.w += weight(s);
        a.songs++;
        artists.set(ak, a);
      }
      const g = String(s.t.genre || "").trim();
      if (g && g.length < 40) {
        const gk = norm(g).replace(/[^a-z0-9&]+/g, " ").trim();
        const e = genres.get(gk) || { name: g, w: 0 };
        e.w += weight(s);
        genres.set(gk, e);
      }
    }
    if (scTracks.length) for (const [ i, t ] of scTracks.entries()) {
      const u = t.user || {}, ak = u.id || norm(u.username);
      const a = artists.get(ak) || { u, w: 0, songs: 0 };
      a.w += Math.max(1, 10 - i);
      artists.set(ak, a);
    }
    const topArtists = [ ...artists.values() ].filter(a => a.u && a.u.username).sort((a, b) => b.w - a.w).slice(0, 5);
    const gTotal = [ ...genres.values() ].reduce((n, g) => n + g.w, 0) || 1;
    const topGenres = [ ...genres.values() ].sort((a, b) => b.w - a.w).slice(0, 5).map(g => ({ name: g.name.replace(/(^|[\s&/-])([a-z])/g, (m, p, c) => p + c.toUpperCase()), pct: Math.round(g.w / gTotal * 100) }));

    // Minutes: Cloudtune's exact time where it has it, otherwise each song from the history once.
    let secs = 0;
    for (const s of listened) secs += Math.max(s.s, s.hist ? (s.t.full_duration || s.t.duration || 0) / 1e3 : 0);
    const exact = listened.every(s => s.s > 0);

    // Busiest month, from the history and Cloudtune's own time.
    const months = Array(12).fill(0);
    for (const h of hist) months[new Date(h.at).getMonth()] += ((h.t.full_duration || h.t.duration || 18e4) / 1e3);
    for (const [ m, s ] of Object.entries(local.months || {})) months[+m] = Math.max(months[+m], s);
    const busiest = months.some(Boolean) ? months.indexOf(Math.max(...months)) : -1;
    const hours = local.hours || [];
    const hourTotal = hours.reduce((a, b) => a + b, 0);
    const night = hourTotal > 1800 ? ([ 22, 23, 0, 1, 2, 3, 4 ].reduce((n, h) => n + (hours[h] || 0), 0) / hourTotal) : 0;

    const firstSong = hist.length && reachedStart ? hist.reduce((a, b) => a.at < b.at ? a : b) : null;
    const artistCount = artists.size;
    const topShare = topArtists[0] && all.length ? topArtists[0].songs / all.length : 0;

    // Your listening personality.
    let persona;
    if (night > .35) persona = { name: "The Night Owl", desc: "Your best listening happens after dark. While everyone sleeps, your queue keeps going." };
    else if (topShare > .2) persona = { name: "The Loyalist", desc: `When you find an artist you love, you stay. ${topArtists[0].u.username} owned your year.` };
    else if (artistCount > 150 || artistCount > listened.length * .7) persona = { name: "The Explorer", desc: `${artistCount} different artists. You're always digging for the next sound before anyone else.` };
    else if (likes.length >= 100) persona = { name: "The Curator", desc: `${likes.length} songs liked this year. Your library is a collection worth sharing.` };
    else if (topGenres.length >= 4 && topGenres[0].pct < 35) persona = { name: "The Shapeshifter", desc: "No single genre can hold you. Your year jumped between scenes without missing a beat." };
    else persona = { name: "The Devotee", desc: `${topGenres[0] ? topGenres[0].name : "Your sound"} runs through everything you play. You know exactly what you like.` };

    wlog(`from SoundCloud: ${hist.length} history plays${reachedStart ? " (back to 1 January)" : pages >= 0 && hist.length ? " (history doesn't reach 1 January)" : ""}, ${likes.length} likes, Playback playlist ${scList ? "“" + scList.title + "” with " + scTracks.length + " songs" : "not found"}; from Cloudtune: ${Object.keys(local.tracks || {}).length} songs counted; top songs ${topSongs.length}, playable ${topSongs.filter(x => typeof x.t.id === "number").length}`);
    return { year, user, songs: listened.length, likes: likes.length, artistCount, minutes: Math.round(secs / 60), exact, topSongs, topArtists, topGenres, busiest, months, firstSong, persona, scList, partial: !reachedStart && hist.length > 0 };
  }

  const MONTHS = [ "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December" ];
  const big = n => Number(n || 0).toLocaleString("en-US");

  function wrapSlides(w) {
    const S = [];
    const artUrl = t => art(trackArt(t), 500);
    // Artwork, or a drawn stand-in when a song has none.
    const pic = (url, cls) => url ? `<img class="${cls}" src="${esc(url)}" alt="">` : `<span class="${cls} w-ph">${ICON.music}</span>`;
    S.push({ cls: "intro", html: `<div class="w-logo">Cloudtune</div><h1 class="w-huge">Wrapped</h1><div class="w-year">${w.year}</div><p class="w-lead">${esc(w.user.username)}, here's how your year sounded.</p>` });
    if (w.empty) {
      S.push({ cls: "plain", html: `<h2 class="w-title">Not much to wrap yet</h2><p class="w-lead">Play music in Cloudtune and SoundCloud, and your year will fill up here. Cloudtune counts every song you play from now on.</p>` });
      return S;
    }
    if (w.minutes > 0) S.push({ cls: "minutes", html: `<p class="w-kicker">This year you listened to</p><div class="w-num" data-count="${w.minutes}">${big(w.minutes)}</div><p class="w-unit">minutes of music</p><p class="w-lead">${w.exact ? "" : "At least. "}That's ${big(Math.round(w.minutes / 60))} hours across ${big(w.songs)} different songs.</p>` });
    if (w.topGenres.length) S.push({ cls: "genres", html: `<p class="w-kicker">Your sound was</p><h2 class="w-title">${esc(w.topGenres[0].name)}</h2><div class="w-bars">${w.topGenres.map((g, i) => `<div class="w-bar" style="--p:${Math.max(8, Math.round(g.pct / w.topGenres[0].pct * 100))}%;--d:${i * 120}ms"><b>${esc(g.name)}</b><span>${g.pct}%</span></div>`).join("")}</div>` });
    if (w.topArtists.length) {
      const a = w.topArtists[0];
      S.push({ cls: "artist", bg: art(a.u.avatar_url, 500), html: `<p class="w-kicker">Your top artist</p>${pic(art(a.u.avatar_url, 500), "w-avatar")}<h2 class="w-title">${esc(a.u.username)}</h2><p class="w-lead">${esc(w.artistCount > 1 ? `Out of ${big(w.artistCount)} artists you played this year, nobody came close.` : "Nobody came close.")}</p>` });
      if (w.topArtists.length > 1) S.push({ cls: "list", html: `<p class="w-kicker">Your top artists</p><ol class="w-rank">${w.topArtists.map((x, i) => `<li style="--d:${i * 90}ms"><span class="w-n">${i + 1}</span>${pic(art(x.u.avatar_url, 200), "")}<b>${esc(x.u.username)}</b></li>`).join("")}</ol>` });
    }
    if (w.topSongs.length) {
      const t = w.topSongs[0].t, n = w.topSongs[0].n;
      S.push({ cls: "song", bg: artUrl(t), html: `<p class="w-kicker">Your song of the year</p>${pic(artUrl(t), "w-cover")}<h2 class="w-title sm">${esc(t.title)}</h2><p class="w-sub">${esc(t.user && t.user.username || "")}</p>${n > 1 ? `<p class="w-lead">You played it ${big(n)} times in Cloudtune.</p>` : ""}<button class="w-btn" data-w="play-top">${ICON.play}Play it</button>` });
      if (w.topSongs.length > 1) S.push({ cls: "list", html: `<p class="w-kicker">Your top songs</p><ol class="w-rank songs">${w.topSongs.slice(0, 5).map((x, i) => `<li style="--d:${i * 90}ms"><span class="w-n">${i + 1}</span>${pic(art(trackArt(x.t), 200), "")}<div><b>${esc(x.t.title)}</b><small>${esc(x.t.user && x.t.user.username || "")}</small></div></li>`).join("")}</ol>${w.scList ? '<p class="w-note">Ranked by SoundCloud\'s own Playback</p>' : ""}` });
    }
    if (w.busiest >= 0) {
      const max = Math.max(...w.months) || 1;
      S.push({ cls: "months", html: `<p class="w-kicker">You played the most in</p><h2 class="w-title">${MONTHS[w.busiest]}</h2><div class="w-cal">${w.months.map((m, i) => `<i class="${i === w.busiest ? "on" : ""}" style="--h:${Math.max(4, m / max * 100)}%;--d:${i * 50}ms"><em>${MONTHS[i][0]}</em></i>`).join("")}</div>${w.firstSong ? `<p class="w-lead">It all started on ${new Date(w.firstSong.at).toLocaleDateString("en-US", { month: "long", day: "numeric" })} with <b>${esc(w.firstSong.t.title)}</b>.</p>` : ""}` });
    }
    if (w.likes) S.push({ cls: "likes", html: `<p class="w-kicker">Songs you fell for</p><div class="w-num">${big(w.likes)}</div><p class="w-unit">new likes</p><p class="w-lead">${w.likes > 50 ? "Your heart button got a workout." : "Every one of them a keeper."}</p>` });
    S.push({ cls: "persona", html: `<p class="w-kicker">Your listening personality</p><h2 class="w-title">${esc(w.persona.name)}</h2><p class="w-lead">${esc(w.persona.desc)}</p>` });
    S.push({ cls: "summary", html: `<div class="w-card"><div class="w-card-head"><span>Cloudtune Wrapped</span><b>${w.year}</b></div>
      ${w.topArtists[0] ? `<img class="w-card-art" src="${esc(art(w.topArtists[0].u.avatar_url, 500))}" alt="">` : ""}
      <div class="w-card-cols"><div><small>Top artists</small><ol>${w.topArtists.slice(0, 5).map(a => `<li>${esc(a.u.username)}</li>`).join("")}</ol></div><div><small>Top songs</small><ol>${w.topSongs.slice(0, 5).map(s => `<li>${esc(s.t.title)}</li>`).join("")}</ol></div></div>
      <div class="w-card-cols"><div><small>Minutes</small><b>${big(w.minutes)}</b></div><div><small>Top genre</small><b>${esc(w.topGenres[0] ? w.topGenres[0].name : "—")}</b></div></div>
      <div class="w-card-foot">${esc(w.persona.name)}</div></div>
      <div class="w-actions"><button class="w-btn" data-w="share">${ICON.share}Share</button><button class="w-btn ghost" data-w="replay">Watch again</button></div>` });
    return S;
  }

  // Wrapped's soundtrack: your top songs play while the cards go by, switching every couple of cards
  // (the song card plays your song of the year). Your own music pauses meanwhile and carries on when
  // Wrapped closes.
  const wrapAudio = { el: null, urls: new Map, muted: false, resume: false, cur: null, seq: 0 };
  async function wrapStream(t) {
    if (wrapAudio.urls.has(t.id)) return wrapAudio.urls.get(t.id);
    const job = (async () => {
      let full = t;
      if (!(t.media && t.media.transcodings && t.media.transcodings.length)) full = (await api("/tracks", { ids: t.id }).catch(() => null) || [])[0] || t;
      const rank = x => {
        const f = x.format || {}, mime = f.mime_type || "";
        if (x.snipped || /encrypted/.test(f.protocol || "")) return 99;
        if (f.protocol === "progressive" && /mpeg/.test(mime)) return 0;
        if (f.protocol === "hls" && /mpeg/.test(mime)) return 1;
        if (f.protocol === "hls" && /mp4/.test(mime)) return 2;
        return 99;
      };
      const all = full.media && full.media.transcodings || [];
      const tc = all.filter(x => rank(x) < 99).sort((a, b) => rank(a) - rank(b))[0];
      if (!tc) {
        wlog(`song ${t.id}: no playable stream (${all.map(x => (x.format || {}).protocol + " " + (x.format || {}).mime_type + (x.snipped ? " preview" : "")).join(", ") || "none listed"})`);
        return null;
      }
      let err = null;
      const r = await api(tc.url, full.track_authorization ? { track_authorization: full.track_authorization } : {}, { fresh: true }).catch(e => (err = e, null));
      wlog(`song ${t.id}: ${tc.format.protocol} ${tc.format.mime_type} ${r && r.url ? "ready" : "lookup failed" + (err ? " (" + err.message + ")" : "")}`);
      return r && r.url || null;
    })();
    wrapAudio.urls.set(t.id, job);
    return job;
  }
  const wlog = text => bridge && bridge.postMessage({ t: "log", text: "Wrapped: " + text }).catch(() => {});
  const wrapList = w => w.topSongs.map(s => s.t).filter(t => t && typeof t.id === "number");
  function wrapSongFor(i) {
    if (!story) return null;
    const list = wrapList(story.w);
    if (!list.length) return null;
    const cls = story.cls[i];
    if (cls === "song" || cls === "summary" || list.length === 1) return list[0];
    return list[1 + Math.floor(i / 2) % (list.length - 1)];
  }
  async function wrapPlay(t) {
    if (!t || wrapAudio.cur === t.id || wrapAudio.viaPlayer) return;
    wrapAudio.cur = t.id;
    const seq = ++wrapAudio.seq;
    const url = await wrapStream(t);
    if (!url || seq !== wrapAudio.seq || !story) return;
    const old = wrapAudio.el, el = new Audio();
    el.preload = "auto";
    el.loop = true;
    el.muted = wrapAudio.muted;
    el.src = url;
    // From about a third in, where most songs have got going.
    el.addEventListener("loadedmetadata", () => {
      if (isFinite(el.duration) && el.duration > 60) el.currentTime = Math.round(el.duration * .33);
    }, { once: true });
    wrapAudio.el = el;
    if (old) wrapDrop(old);
    el.addEventListener("playing", () => {
      if (!wrapAudio.heard) wlog("soundtrack playing");
      wrapAudio.heard = true;
    }, { once: true });
    el.addEventListener("error", () => wlog(`soundtrack error ${el.error ? el.error.code + " " + (el.error.message || "") : "?"}`), { once: true });
    el.play().catch(e => wlog("soundtrack play refused: " + (e && e.name || e)));
  }
  // If the soundtrack can't play its own way, your song of the year plays through Cloudtune's player
  // (the way all your music plays), from about a third in, for the rest of Wrapped.
  async function wrapFallback() {
    if (!story || wrapAudio.heard || wrapAudio.viaPlayer) return;
    const t = wrapList(story.w)[0];
    if (!t) return;
    wlog("soundtrack didn't start: playing the song of the year through the player instead");
    wrapAudio.seq++;
    if (wrapAudio.el) wrapDrop(wrapAudio.el);
    wrapAudio.el = null;
    wrapAudio.viaPlayer = true;
    await play({ kind: "track", tracks: [ t ] }, 0, t, { here: true }).catch(() => {});
    const d = (t.full_duration || t.duration || 0) / 1e3;
    if (story && wrapAudio.viaPlayer) await seekWhenPlaying(d > 60 ? Math.round(d * .33) : 0);
    if (story && wrapAudio.muted && playingHere()) $(".playControls__play.playing").click();
  }
  function wrapDrop(el) {
    try {
      el.pause();
      el.removeAttribute("src");
      el.load();
    } catch {}
  }
  function wrapMusicStart() {
    wrapAudio.heard = false;
    wrapAudio.viaPlayer = false;
    // Your own music pauses while Wrapped plays its soundtrack (music from other apps stops by itself
    // as soon as the soundtrack starts; the app asks iOS for the sound right away).
    wrapAudio.resume = playingHere() && !outDev();
    if (wrapAudio.resume) {
      const b = $(".playControls__play.playing");
      if (b) b.click();
    }
    if (bridge) bridge.postMessage({ t: "take-audio" }).catch(() => {});
    clearTimeout(wrapAudio.fallbackTimer);
    wrapAudio.fallbackTimer = setTimeout(wrapFallback, 5500);
    for (const t of wrapList(story.w).slice(0, 5)) wrapStream(t).catch(() => {});
  }
  function wrapMusicStop(resume) {
    clearTimeout(wrapAudio.fallbackTimer);
    if (wrapAudio.viaPlayer) {
      // The song of the year was playing through the player: it stops with Wrapped (unless you
      // pressed "Play it").
      wrapAudio.viaPlayer = false;
      if (resume && playingHere()) $(".playControls__play.playing").click();
      wrapAudio.resume = false;
    }
    wrapAudio.seq++;
    wrapAudio.cur = null;
    if (wrapAudio.el) wrapDrop(wrapAudio.el);
    wrapAudio.el = null;
    if (resume && wrapAudio.resume && !playingHere()) {
      const b = $(".playControls__play");
      if (b) setTimeout(() => !playingHere() && b.click(), 150);
    }
    wrapAudio.resume = false;
  }
  const SPEAKER = '<svg class="w-ico" viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path class="w-waves" d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/><path class="w-slash" d="M16 9l6 6M22 9l-6 6"/></svg>';

  let wrapCache = null;
  async function openWrapped() {
    haptic("medium");
    const year = wrapYear();
    let el = $("#ctm-wrapped");
    if (!el) {
      el = document.createElement("div");
      el.id = "ctm-wrapped";
      document.body.appendChild(el);
    }
    el.className = "show loading";
    el.innerHTML = `<div class="w-load"><div class="w-logo">Cloudtune</div><h1 class="w-huge">Wrapped</h1><div class="w-spin"></div><p class="w-step">Getting your year ready</p></div><button class="w-close" data-w="close" aria-label="Close">${ICON.x}</button>`;
    d.classList.add("ctm-wrapped");
    if (window.__ctMarkTab) window.__ctMarkTab();
    el.onclick = onWrapTap;
    // Kept for a few minutes, for the same account only.
    const who = await me().catch(() => null);
    let w = who && wrapCache && wrapCache.year === year && wrapCache.uid === who.id && Date.now() - wrapCache.at < 10 * 6e4 ? wrapCache.w : null;
    if (!w) {
      w = await wrapData(year, txt => {
        const st = $(".w-step", el);
        if (st) st.textContent = txt + "…";
      }).catch(e => (console.error("wrapped", e), undefined));
      if (w && !w.empty) wrapCache = { year, uid: w.user.id, at: Date.now(), w };
    }
    if (!el.classList.contains("show")) return;
    if (w === null) {
      el.className = "show";
      el.innerHTML = `<div class="w-load"><div class="w-logo">Cloudtune</div><h1 class="w-huge">Wrapped</h1><p class="w-step">Sign in to SoundCloud to see your year.</p><button class="w-btn" data-w="signin">Sign in</button></div><button class="w-close" data-w="close" aria-label="Close">${ICON.x}</button>`;
      return;
    }
    if (!w) {
      el.className = "show";
      el.innerHTML = `<div class="w-load"><div class="w-logo">Cloudtune</div><h1 class="w-huge">Wrapped</h1><p class="w-step">SoundCloud didn't answer. Try again in a moment.</p><button class="w-btn" data-w="retry">Try again</button></div><button class="w-close" data-w="close" aria-label="Close">${ICON.x}</button>`;
      return;
    }
    showStory(el, w);
  }
  window.__ctmWrapped = openWrapped;

  const SLIDE_MS = 7000;
  let story = null;
  function showStory(el, w) {
    const slides = wrapSlides(w);
    el.className = "show";
    el.innerHTML = `<div class="w-bars-top">${slides.map(() => "<i><i></i></i>").join("")}</div><button class="w-close" data-w="close" aria-label="Close">${ICON.x}</button>
      <div class="w-stage">${slides.map((s, i) => `<section class="w-slide w-${s.cls}" data-i="${i}">${s.bg ? `<div class="w-bg" style="background-image:url('${esc(s.bg)}')"></div>` : ""}<div class="w-glow"></div><div class="w-in">${s.html}</div></section>`).join("")}</div>`;
    story = { el, w, n: slides.length, cls: slides.map(s => s.cls), i: -1, t0: 0, left: SLIDE_MS, timer: 0, held: false };
    if (wrapList(w).length) {
      el.insertAdjacentHTML("beforeend", `<button class="w-mute${wrapAudio.muted ? " off" : ""}" data-w="mute" aria-label="Sound">${SPEAKER}</button>`);
      wrapMusicStart();
    }
    goSlide(0);
    // Hold to pause, like stories everywhere.
    const stage = $(".w-stage", el);
    stage.addEventListener("touchstart", () => pauseStory(true), { passive: true });
    stage.addEventListener("touchend", () => pauseStory(false), { passive: true });
    stage.addEventListener("touchcancel", () => pauseStory(false), { passive: true });
  }
  function goSlide(i) {
    if (!story) return;
    const { el, n } = story;
    i = Math.max(0, Math.min(n - 1, i));
    story.i = i;
    $$(".w-slide", el).forEach((s, k) => s.classList.toggle("on", k === i));
    $$(".w-bars-top > i", el).forEach((b, k) => {
      b.classList.toggle("done", k < i);
      b.classList.toggle("run", k === i);
      const f = b.firstChild;
      f.style.animation = "none";
      void f.offsetWidth;
      f.style.animation = "";
    });
    wrapPlay(wrapSongFor(i));
    const num = $(`.w-slide[data-i="${i}"] .w-num[data-count]`, el);
    if (num) countUp(num, +num.dataset.count);
    clearTimeout(story.timer);
    story.left = SLIDE_MS;
    story.t0 = Date.now();
    el.classList.remove("paused");
    if (i < n - 1) story.timer = setTimeout(() => goSlide(story.i + 1), SLIDE_MS);
    else $$(".w-bars-top > i", el)[i].classList.add("done");
  }
  function pauseStory(on) {
    if (!story || story.i >= story.n - 1) return;
    if (on && !story.held) {
      story.held = true;
      clearTimeout(story.timer);
      story.left -= Date.now() - story.t0;
      story.el.classList.add("paused");
    } else if (!on && story.held) {
      story.held = false;
      story.t0 = Date.now();
      story.el.classList.remove("paused");
      story.timer = setTimeout(() => goSlide(story.i + 1), Math.max(300, story.left));
    }
  }
  function countUp(el, to) {
    const t0 = performance.now(), D = 1400;
    const f = now => {
      const p = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - p, 3);
      el.textContent = big(Math.round(to * e));
      if (p < 1 && el.isConnected) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }
  function closeWrapped(resume = true) {
    wrapMusicStop(resume);
    const el = $("#ctm-wrapped");
    if (story) clearTimeout(story.timer);
    story = null;
    if (el) {
      el.classList.add("closing");
      setTimeout(() => el.remove(), 320);
    }
    d.classList.remove("ctm-wrapped");
    if (window.__ctMarkTab) window.__ctMarkTab();
  }
  function shareText(w) {
    const lines = [ `My Cloudtune Wrapped ${w.year}` ];
    if (w.minutes) lines.push(`${big(w.minutes)} minutes of music`);
    if (w.topArtists.length) lines.push("Top artists: " + w.topArtists.slice(0, 3).map(a => a.u.username).join(", "));
    if (w.topSongs.length) lines.push("Song of the year: " + w.topSongs[0].t.title + (w.topSongs[0].t.user ? " by " + w.topSongs[0].t.user.username : ""));
    if (w.topGenres.length) lines.push("Top genre: " + w.topGenres[0].name);
    lines.push("Listening personality: " + w.persona.name);
    return lines.join("\n");
  }
  function onWrapTap(e) {
    const b = e.target.closest("[data-w]");
    if (b) {
      e.stopPropagation();
      const a = b.dataset.w;
      if (a === "close") return haptic("light"), closeWrapped();
      if (a === "retry") return openWrapped();
      if (a === "signin") return closeWrapped(false), signInSheet();
      if (a === "replay") return haptic("light"), goSlide(0);
      if (a === "mute") {
        wrapAudio.muted = !wrapAudio.muted;
        if (wrapAudio.el) wrapAudio.el.muted = wrapAudio.muted;
        if (wrapAudio.viaPlayer) {
          const pb = $(".playControls__play");
          if (pb && pb.classList.contains("playing") === wrapAudio.muted) pb.click();
        }
        b.classList.toggle("off", wrapAudio.muted);
        return haptic("light");
      }
      if (a === "play-top" && story) {
        const t = story.w.topSongs[0].t;
        haptic("medium");
        closeWrapped(false);
        return t && play({ kind: "track", path: pathOf(t.permalink_url), tracks: [ t ] }, 0, t);
      }
      if (a === "share" && story) {
        const text = shareText(story.w);
        haptic("light");
        if (navigator.share) return navigator.share({ title: `Cloudtune Wrapped ${story.w.year}`, text }).catch(() => {});
        return navigator.clipboard.writeText(text).then(() => toast("Copied", "Paste it anywhere to share your year")).catch(() => {});
      }
      return;
    }
    if (!story || !e.target.closest(".w-stage")) return;
    // Tap the left third to go back, anywhere else to go on.
    haptic("selection");
    if (e.clientX < innerWidth / 3) goSlide(story.i - 1);
    else if (story.i < story.n - 1) goSlide(story.i + 1);
  }
  const wrapRow = () => `<div class="ctm-row ctm-link" data-k="${keep({ type: "wrapped" })}"><span class="ctm-art icon wrapped">${ICON.music}</span><div class="ctm-row-text"><b>Cloudtune Wrapped ${wrapYear()}</b><small>Your year in music</small></div><i class="ctm-chev">${ICON.chevron}</i></div>`;
  const wrapBanner = () => wrapSeason() ? `<div class="ctm-wrapbanner" data-k="${keep({ type: "wrapped" })}"><small>Cloudtune</small><b>Your ${wrapYear()} Wrapped is here</b><span>Your top artists, songs and genres of the year</span></div>` : "";

  // ---------------------------------------------------------------- taps
  function onClick(e) {
    const t = e.target;
    const act = t.closest("[data-act]");
    const keyed = t.closest("[data-k]");
    if (act && (!keyed || keyed.contains(act))) {
      const a = act.dataset.act;
      if (a === "back") return haptic("light"), pop();
      if (a === "retry") {
        const s = topScreen();
        return s && render(s);
      }
      if (a === "signin") return signInSheet();
      if (a === "downloads") return clickHidden('#ct-tabs [data-tab="downloads"]');
      if (a === "offline-lib") return ipc && ipc.invoke("ct:open-offline");
      if (a === "clear") {
        const input = $("input", topScreen().body);
        input.value = "";
        input.dispatchEvent(new Event("input"));
        return input.focus();
      }
      if (a === "cancel") {
        const input = $("input", stacks.search[0].body);
        input.value = "";
        input.blur();
        return runSearch(stacks.search[0], "");
      }
      if (a === "clear-recent") {
        try {
          localStorage.removeItem("ctm:recent");
        } catch {}
        return runSearch(stacks.search[0], "");
      }
      if (a === "more" && keyed) {
        e.stopPropagation();
        return trackSheet(reg.get(keyed.dataset.k));
      }
    }
    const recent = t.closest(".ctm-recent");
    if (recent) {
      const input = $("input", stacks.search[0].body);
      input.value = recent.dataset.q;
      $(".ctm-clear", stacks.search[0].body).hidden = false;
      addRecent(recent.dataset.q);
      return runSearch(stacks.search[0], recent.dataset.q);
    }
    if (!keyed) return;
    const x = reg.get(keyed.dataset.k);
    if (!x) return;
    if (x.type === "track") {
      haptic("medium");
      keyed.classList.add("ctm-pressed");
      setTimeout(() => keyed.classList.remove("ctm-pressed"), 400);
      if (topScreen() && topScreen().route.screen === "search" && searchState.q) addRecent(searchState.q);
      if (x.t.dl && !navigator.onLine) return ipc && ipc.invoke("ct:open-offline");
      return play(x.ctx, x.i, x.t);
    }
    if (x.type === "resume") {
      haptic("medium");
      keyed.classList.add("loading");
      const rec = x.rec;
      if (window.__ctmPlayUrl) window.__ctmPlayUrl(rec.url, Math.max(0, rec.dur ? Math.min(rec.pos, rec.dur - 2) : rec.pos)).finally(() => paintResume());
      return;
    }
    if (x.type === "list") return go({ screen: "list", p: x.p });
    if (x.type === "user") return go({ screen: "user", u: x.u });
    if (x.type === "likes") return go({ screen: "tracks", title: "Liked Songs", kind: "likes" });
    if (x.type === "wrapped") return openWrapped();
    if (x.type === "history") return go({ screen: "tracks", title: "Recently Played", kind: "history" });
    if (x.type === "following") return go({ screen: "users", title: "Following" });
    if (x.type === "usertracks") return go({ screen: "tracks", title: x.u.username, kind: "user", uid: x.u.id, scPath: pathOf(x.u.permalink_url) + "/tracks" });
    if (x.type === "shelf") return go({ screen: "lists", title: x.title, items: x.items });
    if (x.type === "playall") return haptic("medium"), play(x.ctx, 0, x.ctx.tracks[0]);
    if (x.type === "shuffle") {
      haptic("medium");
      const n = x.ctx.tracks.length;
      return n && play(x.ctx, Math.floor(Math.random() * n), null, { shuffle: true });
    }
    if (x.type === "dl-list" && x.l) {
      if (!navigator.onLine) return ipc && ipc.invoke("ct:open-offline");
      if (x.l.kind === "likes") return go({ screen: "tracks", title: "Liked Songs", kind: "likes" });
      return go({ screen: "list", p: { permalink_url: "https://soundcloud.com" + x.l.path, title: x.l.title, artwork_url: x.l.art, kind: "playlist" } });
    }
    if (x.type === "dl-list") return downloadList(x.p);
    if (x.type === "listmore") return listSheet(x.p);
  }

  // ---------------------------------------------------------------- action sheets
  function sheet(title, sub, artUrl, actions) {
    closeSheet();
    const el = document.createElement("div");
    el.id = "ctm-sheet";
    el.innerHTML = `<div class="ctm-sheet-dim"></div><div class="ctm-sheet"><div class="ctm-sheet-head">${artUrl ? `<img src="${esc(artUrl)}" alt="">` : ""}<div><b>${esc(title)}</b><small>${esc(sub || "")}</small></div></div><div class="ctm-sheet-actions">${actions.map((a, i) => `<button data-i="${i}">${a.icon || ""}<span>${esc(a.label)}</span></button>`).join("")}</div><button class="ctm-sheet-cancel">Cancel</button></div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));
    el.addEventListener("click", e => {
      const b = e.target.closest("[data-i]");
      if (b) {
        haptic("light");
        closeSheet();
        actions[+b.dataset.i].run();
      } else if (e.target.closest(".ctm-sheet-cancel, .ctm-sheet-dim")) closeSheet();
    });
    haptic("light");
  }
  // A confirmation as an action sheet (mobile.js: before leaving for the Downloads page).
  window.__ctmConfirm = o => sheet(o.title, o.sub, "", [ { label: o.label, icon: ICON.download, run: o.run } ]);
  function closeSheet() {
    const el = $("#ctm-sheet");
    if (!el) return;
    el.classList.remove("show");
    setTimeout(() => el.remove(), 300);
  }
  async function trackSheet(x) {
    if (!x || !x.t) return;
    const t = x.t, user = await me();
    const actions = [];
    if (user) {
      if (x.ctx && x.ctx.kind === "likes") likedIds.add(t.id);
      await Promise.race([ loadLiked(), wait(1500) ]);
      const liked = likedIds.has(t.id);
      actions.push({ label: liked ? "Remove from Liked Songs" : "Add to Liked Songs", icon: liked ? ICON.heartFill : ICON.heart, run: () => like(t, !liked) });
    }
    if (t.user) actions.push({ label: "Go to Artist", icon: ICON.user, run: () => go({ screen: "user", u: t.user }) });
    if (t.dl) actions.push({ label: "Remove Download", icon: ICON.x, run: () => ipc && ipc.invoke("ct:dl-remove", String(t.dl)).then(() => {
      toast("Removed from Downloads", t.title);
      syncDownloaded();
      if (stacks.downloads[0]) render(stacks.downloads[0]);
    }) });
    else actions.push({ label: "Download", icon: ICON.download, run: () => downloadTrack(t) });
    actions.push({ label: "Share", icon: ICON.share, run: () => share(t.permalink_url, t.title) });
    actions.push({ label: "Open on SoundCloud", icon: ICON.globe, run: () => openSoundCloud(pathOf(t.permalink_url)) });
    sheet(t.title, t.user && t.user.username, art(trackArt(t), 120), actions);
  }
  function listSheet(p) {
    const actions = [
      { label: "Download", icon: ICON.download, run: () => downloadList(p) },
      { label: "Share", icon: ICON.share, run: () => share(p.permalink_url, p.title) },
      { label: "Open on SoundCloud", icon: ICON.globe, run: () => openSoundCloud(pathOf(p.permalink_url)) }
    ];
    if (p.user) actions.splice(1, 0, { label: "Go to " + (p.user.username || "Artist"), icon: ICON.user, run: () => go({ screen: "user", u: p.user }) });
    sheet(p.title, kindLabel(p) + (p.user ? " · " + p.user.username : ""), art(listArt(p), 120), actions);
  }

  const likedIds = new Set;
  let likedLoaded = 0;
  async function loadLiked() {
    if (Date.now() - likedLoaded < 3e5) return;
    likedLoaded = Date.now();
    const res = await api("/me/track_likes/ids", { limit: 5000 }).catch(() => null);
    for (const id of res && res.collection || []) likedIds.add(id);
  }
  async function like(t, on) {
    const user = await me();
    if (!user) return;
    try {
      await api(`/users/${user.id}/track_likes/${t.id}`, {}, { method: on ? "PUT" : "DELETE" });
      on ? likedIds.add(t.id) : likedIds.delete(t.id);
      haptic("success");
      toast(on ? "Added to Liked Songs" : "Removed from Liked Songs");
    } catch (e) {
      toast("SoundCloud didn't save that", "Try again in a moment.");
    }
  }
  function share(url, title) {
    if (navigator.share) navigator.share({ title, url }).catch(() => {});
    else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast("Link copied"));
  }
  function downloadTrack(t) {
    if (!ipc) return;
    toast("Downloading…", t.title);
    ipc.invoke("ct:dl-start", t.permalink_url).then(r => {
      r && r.ok ? toast("Downloaded", t.title + " is in Downloads and the Files app.") : toast("Couldn't download", r && r.error || "");
      syncDownloaded();
    });
  }
  function downloadList(p) {
    if (!ipc) return;
    toast("Downloading " + kindLabel(p).toLowerCase() + "…", p.title);
    ipc.invoke("ct:dl-list-start", p.permalink_url).then(r => {
      r && r.ok ? toast("Downloaded", `${r.done} songs from ${p.title}`) : toast("Couldn't download", r && r.error || "");
      syncDownloaded();
    });
  }
  function toast(title, sub) {
    let el = $("#ctm-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "ctm-toast";
      document.body.appendChild(el);
    }
    el.innerHTML = `<b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}`;
    el.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // ---------------------------------------------------------------- SoundCloud page (player and fallback)
  const clickHidden = sel => {
    const el = $(sel);
    if (el) el.click();
  };
  // Navigates SoundCloud's own app (under the interface), the way Cloudtune does on desktop.
  function scGo(path) {
    if (location.pathname + location.search === path) return false;
    history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    return true;
  }
  function signInSheet() {
    if (bridge) return bridge.postMessage({ t: "signin" }).catch(() => openSoundCloud("/signin"));
    openSoundCloud("/signin");
  }
  // After signing in, the app reloads; the interface comes back where it was, now with your music.

  // SoundCloud asks signed-out listeners to sign in before it plays anything (and before likes or
  // follows). Its sign-in box is made for desktops, so the app's own sign-in sheet opens instead.
  const wallSeen = new WeakSet;
  let wallAt = 0;
  const wall = () => {
    const w = $(".webAuthContainerWrapper");
    return w && w.querySelector("iframe");
  };
  function onWall() {
    if (Date.now() - wallAt < 3000) return;
    wallAt = Date.now();
    playSeq++;
    hidePending();
    // Signed in, yet SoundCloud's page started without the account (it loaded while the connection
    // was coming back): load it again once, which picks the account up, instead of asking to sign in.
    if (auth.token) {
      let tried = false;
      try {
        tried = sessionStorage.getItem("ctm:wall-reload") === "1";
        sessionStorage.setItem("ctm:wall-reload", "1");
      } catch {}
      if (!tried) {
        toast("Reconnecting to your account…");
        return setTimeout(() => location.reload(), 600);
      }
    }
    toast("Sign in to play", "SoundCloud asks you to sign in before it plays music.");
    signInSheet();
  }
  setInterval(() => {
    const f = root && wall();
    if (f && !wallSeen.has(f)) {
      wallSeen.add(f);
      onWall();
    }
  }, 400);

  // Shows SoundCloud's own page (for anything the interface doesn't cover), with a way back.
  function openSoundCloud(path) {
    if (path) scGo(path);
    d.classList.add("ctm-sc");
    let back = $("#ctm-scback");
    if (!back) {
      back = document.createElement("button");
      back.id = "ctm-scback";
      back.innerHTML = `${ICON.back}<span>Back</span>`;
      back.addEventListener("click", () => {
        haptic("light");
        showTab(current);
      });
      document.body.appendChild(back);
    }
    if (path === "/signin") setTimeout(() => clickHidden(".header__loginMenu .loginButton, .header__loginMenu button"), 1200);
  }

  // Plays song i of a list: opens the SoundCloud page the list comes from (out of sight) and presses
  // that song's play button there, so SoundCloud queues the rest of the list after it.
  const norm = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
  let playSeq = 0;
  async function play(ctx, i, t, opts = {}) {
    t = t || ctx.tracks && ctx.tracks[i];
    // Listening on the PC: it plays there (preload.js, "Listening on").
    if (!opts.here && outDev()) return playThere(ctx, i, t, opts);
    const seq = ++playSeq;
    // A song on its own plays from its station (the mix SoundCloud's autoplay would continue with),
    // so there's always a next song in the queue for crossfade and Automix.
    if ((ctx.kind === "track" || ctx.kind === "downloads") && t && typeof t.id === "number") ctx = { kind: "station", path: "/discover/sets/track-stations:" + t.id, tracks: [ t ] };
    showPending(t);
    try {
      if (opts.shuffle) setShuffle(true);
      else if (ctx.kind !== "track") setShuffle(false);
      let btn = null;
      if (ctx.path && ctx.kind !== "track") {
        scGo(ctx.path);
        btn = await findPlay(ctx, i, t, seq);
      }
      // A single song, or a list SoundCloud can't show the same way: play the song from its own page.
      if (!btn && t && seq === playSeq) {
        scGo(pathOf(t.permalink_url));
        btn = await waitFor(() => $(".fullHero__playerArea .sc-button-play, .listenEngagement .sc-button-play, .fullHero .sc-button-play"), 9000, seq);
      }
      if (!btn || seq !== playSeq) throw new Error("not found");
      if (!btn.classList.contains("sc-button-pause")) btn.click();
      await wait(600);
      if (wall() && !auth.token) return onWall();
      // Playing? If not after a few seconds, the song has no MP3 file: let it stream instead.
      // (Only when SoundCloud has switched to this song and still isn't playing it after 8 s.)
      const started = await waitFor(() => $(".playControls__play.playing"), 8000, seq);
      const link = $(".playbackSoundBadge__titleLink");
      const onSong = t && link && pathOf(link.getAttribute("href")) === pathOf(t.permalink_url);
      if (!started && onSong && seq === playSeq && bridge) {
        await bridge.postMessage({ t: "page", code: "window.__ctAudioMode === 'progressive' && window.__ctAllowMse ? (window.__ctAllowMse(), true) : false" }).then(lent => {
          if (lent) {
            const again = $(".playControls__play");
            if (again && !again.classList.contains("playing")) again.click();
          }
        }).catch(() => {});
      }
    } catch (e) {
      if (seq === playSeq && !wall()) toast("Couldn't play that", "SoundCloud didn't load the song. Try again.");
    } finally {
      if (seq === playSeq) hidePending();
    }
  }
  function findPlay(ctx, i, t, seq) {
    const title = t && norm(t.title).slice(0, 40);
    let seen = -1, stableAt = Date.now(), gaveUp = false;
    const PLAY = ".sc-button-play, .playButton";
    return waitFor(() => {
      if (gaveUp) return null;
      const items = $$(".trackList__item, .systemPlaylistTrackList__item, .soundList__item, .searchList__item, .badgeList__item, .lazyLoadingList__list > li.sc-list-item", $(".l-content") || document).filter(el => el.querySelector(PLAY));
      const titleOf = el => norm((el.querySelector(".trackItem__trackTitle, .soundTitle__title, .playableTile__mainHeading, .playableTile__heading, a.sc-link-primary") || {}).textContent);
      if (title) {
        // The song by its title: first near the expected position, then anywhere loaded so far.
        for (const k of [ i, i - 1, i + 1, i - 2, i + 2, i - 3, i + 3 ]) {
          const el = items[k];
          if (el && titleOf(el).includes(title)) return el.querySelector(PLAY);
        }
        const any = items.find(el => titleOf(el).includes(title));
        if (any) return any.querySelector(PLAY);
      } else if (items[i]) return items[i].querySelector(PLAY);
      // Not loaded yet: scroll SoundCloud's list so it loads more. Once the list stops growing
      // without the song in it, give up so the song plays from its own page instead.
      if (items.length !== seen) {
        seen = items.length;
        stableAt = Date.now();
      } else if (items.length && Date.now() - stableAt > 2500) {
        gaveUp = true;
        return "none";
      }
      const sc = $(".l-content");
      if (sc && items.length && items.length <= i + 3) {
        sc.scrollTop = sc.scrollHeight;
        window.dispatchEvent(new Event("scroll"));
      }
      return null;
    }, 9000, seq).then(r => r === "none" ? null : r);
  }
  async function waitFor(fn, ms, seq) {
    const end = Date.now() + ms;
    while (Date.now() < end && seq === playSeq) {
      const r = fn();
      if (r) return r;
      await wait(150);
    }
    return null;
  }
  function setShuffle(on) {
    const b = $(".playControls__shuffle .shuffleControl, .shuffleControl");
    if (b && b.classList.contains("m-shuffling") !== on) b.click();
  }
  function showPending(t) {
    d.classList.add("ctm-pending");
    $$(".ctm-row.loading").forEach(el => el.classList.remove("loading"));
    if (t) for (const el of $$(".ctm-track")) {
      const x = reg.get(el.dataset.k);
      if (x && x.t && x.t.id === t.id) el.classList.add("loading");
    }
  }
  function hidePending() {
    d.classList.remove("ctm-pending");
    $$(".ctm-row.loading").forEach(el => el.classList.remove("loading"));
  }

  // The song that's playing is marked in every list.
  setInterval(() => {
    if (!root) return;
    const o = outDev(), link = $(".playbackSoundBadge__titleLink");
    const path = o ? o.state.url ? pathOf(o.state.url) : "" : link ? pathOf(link.getAttribute("href")) : "";
    const playing = playingHere() || !!o;
    if (playing !== markPlaying.playing) {
      markPlaying.playing = playing;
      paintResume();
    }
    if (path === markPlaying.path) return;
    markPlaying.path = path;
    markPlaying();
  }, 1000);
  function markPlaying() {
    for (const el of $$(".ctm-track")) {
      const x = reg.get(el.dataset.k);
      el.classList.toggle("playing", !!(x && x.t && pathOf(x.t.permalink_url) === markPlaying.path));
    }
  }

  // ---------------------------------------------------------------- other devices (Cloudtune on your computer)
  // The music plays on one device ("Listening on", preload.js): with the PC chosen (or followed, when a
  // song starts there), the mini player below is the PC's, Now Playing and lyrics show its song, and
  // every play button in the app plays on the PC. The Devices sheet picks the device and changes the
  // PC's sound: equalizer, Dynamic volume and transitions.
  let devices = [];
  const outDev = () => window.__ctOut ? window.__ctOut.dev() : null;
  const devSend = (id, cmd) => ipc ? ipc.invoke("ct:remote-send", id, cmd).catch(() => false) : Promise.resolve(false);
  const MODES = [ [ "off", "Off" ], [ "fade", "Fade" ], [ "crossfade", "Crossfade" ], [ "automix", "Automix" ] ];
  const PRESETS = [ [ "flat", "Flat", [ 0, 0, 0, 0, 0 ] ], [ "bass", "Bass boost", [ 6, 3, 0, 0, 0 ] ], [ "lessbass", "Less bass", [ -6, -3, 0, 0, 0 ] ], [ "vocal", "Vocal", [ -2, -1, 3, 3, 1 ] ], [ "treble", "Treble", [ 0, 0, 0, 3, 6 ] ], [ "loud", "Loudness", [ 5, 1, -1, 1, 4 ] ] ];
  const BANDS = [ "60", "250", "1k", "4k", "12k" ];
  const playingHere = () => !!$(".playControls__play.playing");
  // A song or a list sent here from the PC (it plays here now), from a position.
  // t: seconds, or a function giving them (a song taken over from the PC: where the PC has got to by
  // the time it plays here). Muted for the jump; true when it plays.
  const seekWhenPlaying = async t => {
    const started = !!await waitFor(() => $(".playControls__play.playing"), 9000, playSeq);
    if (started && (typeof t === "function" || t > 2)) {
      if (bridge) bridge.postMessage({ t: "page", code: "window.__ctVol && window.__ctVol.seekMute ? window.__ctVol.seekMute() : false" }).catch(() => {});
      await wait(250);
      const s = typeof t === "function" ? t() : t;
      if (s > 2 && window.__ctmSeekSec) window.__ctmSeekSec(s);
    }
    return started;
  };
  window.__ctmPlayUrl = async (url, t) => {
    const x = await api("/resolve", { url }).catch(() => null);
    if (!x) return;
    if (x.kind === "track") await play({ kind: "track", tracks: [ x ] }, 0, x, { here: true });
    else if (x.tracks) {
      const tracks = await fullTracks(x.tracks);
      if (tracks.length) await play({ kind: "list", path: pathOf(x.permalink_url), tracks }, 0, tracks[0], { here: true });
    }
    return seekWhenPlaying(t);
  };
  window.__ctmPlayCtx = async c => {
    const tr = c.track && c.track.url ? { id: c.track.id, title: c.track.title, permalink_url: c.track.url } : null;
    if (c.path) await play({ kind: "list", path: c.path, tracks: tr ? [ tr ] : [] }, c.i || 0, tr, { shuffle: c.shuffle, here: true });
    else if (tr) await play({ kind: "track", tracks: [ tr ] }, 0, tr, { here: true });
    return seekWhenPlaying(c.t);
  };
  // Playing on the PC: the list's page there and the song in it, the same way it plays here.
  function playThere(ctx, i, t, opts) {
    let path = ctx.path || "", idx = i;
    if ((!path || ctx.kind === "track" || ctx.kind === "downloads") && t && typeof t.id === "number") {
      path = "/discover/sets/track-stations:" + t.id;
      idx = 0;
    }
    window.__ctOut.cmd({ c: "playCtx", path, i: idx, track: t && { id: t.id, title: t.title, url: t.permalink_url }, shuffle: !!opts.shuffle });
    showPending(t);
    setTimeout(hidePending, 1800);
    renderMini();
  }

  // The PC's mini player, in the place of this iPhone's.
  function renderMini() {
    let el = $("#ctm-rmini");
    const n = outDev() ? window.__ctOut.now() : null;
    if (!n || !n.has) {
      if (el) el.classList.remove("show");
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.id = "ctm-rmini";
      el.innerHTML = `<div class="ctm-rm-art"></div><div class="ctm-rm-txt"><b></b><small></small></div><button data-rm="prev" aria-label="Previous">${ICON.prev}</button><button data-rm="toggle" class="pp" aria-label="Play or pause"></button><button data-rm="next" aria-label="Next">${ICON.next}</button><i class="ctm-rm-line"><i></i></i>`;
      document.body.appendChild(el);
      el.addEventListener("click", e => {
        const b = e.target.closest("[data-rm]");
        if (b) {
          haptic("light");
          window.__ctOut.cmd({ c: b.dataset.rm });
          return renderMini();
        }
        haptic("light");
        if (window.__ctOpenNp) window.__ctOpenNp();
      });
    }
    const artEl = $(".ctm-rm-art", el);
    if (artEl.dataset.src !== n.art) {
      artEl.dataset.src = n.art;
      artEl.style.backgroundImage = n.art ? `url("${n.art}")` : "";
    }
    const b = $(".ctm-rm-txt b", el), sub = $(".ctm-rm-txt small", el), key = n.remote.name + "|" + n.artist;
    if (b.textContent !== n.title) b.textContent = n.title;
    if (sub.dataset.k !== key) {
      sub.dataset.k = key;
      sub.innerHTML = `${ICON.desktop}<span>${esc(n.remote.name)}</span>${n.artist ? `<em>· ${esc(n.artist)}</em>` : ""}`;
    }
    const pp = $(".pp", el), state = n.playing ? "pause" : "play";
    if (pp.dataset.s !== state) {
      pp.dataset.s = state;
      pp.innerHTML = ICON[state];
    }
    $(".ctm-rm-line i", el).style.width = (n.progress * 100).toFixed(2) + "%";
    el.classList.add("show");
  }
  setInterval(renderMini, 500);
  addEventListener("ct-out", () => {
    renderMini();
    if ($("#ctm-devices.show")) renderDevPanel();
  });

  // ---- The Devices sheet: where the music plays, and the PC's sound ----
  const pend = new Map; // settings just changed on the PC, shown until it confirms them: "id:key" -> { v, until }
  const pendSet = (id, key, v) => pend.set(id + ":" + key, { v, until: Date.now() + 5e3 });
  const pendGet = (id, key, v) => {
    const p = pend.get(id + ":" + key);
    return p && Date.now() < p.until ? p.v : v;
  };
  function openDevices() {
    let el = $("#ctm-devices");
    if (!el) {
      el = document.createElement("div");
      el.id = "ctm-devices";
      el.innerHTML = '<div class="ctm-sheet-dim"></div><div class="ctm-dev-panel"><div class="ctm-dev-grab"></div><div class="ctm-dev-body"></div></div>';
      document.body.appendChild(el);
      el.addEventListener("click", onDevClick);
      el.addEventListener("change", onDevChange);
      el.addEventListener("touchmove", e => {
        const panel = $(".ctm-dev-panel", el);
        if (!panel.contains(e.target) || panel.scrollHeight <= panel.clientHeight + 1 || e.target.closest(".ct-veq-band")) e.preventDefault();
      }, { passive: false });
      if (window.__ctVeq) window.__ctVeq.bind(el, (band, i, v) => {
        const id = band.dataset.id, d = devices.find(x => x.id === id), s = d && d.state && d.state.settings || {};
        const eq = pendGet(id, "eq", s.eq || [ 0, 0, 0, 0, 0 ]).slice();
        eq[i] = v;
        const pr = PRESETS.find(p => p[2].every((x, k) => x === eq[k]));
        pendSet(id, "eq", eq);
        pendSet(id, "eqPreset", pr ? pr[0] : "custom");
        haptic("light");
        devSend(id, { c: "set", key: "eq", value: eq });
      });
      setInterval(() => el.classList.contains("show") && renderDevPanel(), 1e3);
    }
    if (ipc) ipc.invoke("ct:remote-list").then(l => {
      devices = l || devices;
      renderDevPanel();
    }).catch(() => {});
    el.classList.add("show");
    document.documentElement.classList.add("ctm-devsheet");
    if (window.__ctMarkTab) window.__ctMarkTab();
    renderDevPanel();
    haptic("light");
  }
  window.__ctmDevices = openDevices;
  const closeDevices = () => {
    const el = $("#ctm-devices");
    if (el) el.classList.remove("show");
    document.documentElement.classList.remove("ctm-devsheet");
    if (window.__ctMarkTab) window.__ctMarkTab();
  };
  function renderDevPanel() {
    const el = $("#ctm-devices");
    if (!el || !el.classList.contains("show") || el.querySelector(".ct-veq-band.drag")) return;
    const o = outDev(), oid = o ? o.id : "";
    const link = $(".playbackSoundBadge__titleLink"), here = link ? (link.getAttribute("title") || link.textContent || "").trim() : "";
    const bars = '<span class="ctm-dv-bars"><i></i><i></i><i></i></span>';
    const row = (id, icon, name, sub, on, can, plays) => `<button class="ctm-dv-row${on ? " on" : ""}" ${can ? `data-pick="${esc(id)}"` : "disabled"}>
      <span class="ctm-dv-ico">${icon}</span><span class="ctm-dv-txt"><b>${esc(name)}${plays ? bars : ""}</b><small>${sub}</small></span><span class="ctm-dv-chk">${on ? ICON.check : ""}</span></button>`;
    const pcRow = d => {
      if (d.pending) return row(d.id, ICON.desktop, d.name, `Allow this iPhone in Cloudtune on ${esc(d.name)}`, false, false);
      if (d.denied) return row(d.id, ICON.desktop, d.name, "Not allowed. It asks again in a few minutes.", false, false);
      if (!d.online) return row(d.id, ICON.desktop, d.name, "Connecting…", false, false);
      const st = d.state;
      const sub = st && st.title ? `${st.playing ? "Playing" : "Paused"} · ${esc(st.title)}` : "Ready to play";
      return row(d.id, ICON.desktop, d.name, sub, oid === d.id, true, !!(st && st.playing));
    };
    const snd = o || devices.find(d => d.online && d.state && d.state.settings);
    let sound = "";
    if (snd && snd.state && snd.state.settings) {
      const s = snd.state.settings, id = esc(snd.id);
      const volNorm = pendGet(snd.id, "volNorm", s.volNorm), tr = pendGet(snd.id, "transition", s.transition), preset = pendGet(snd.id, "eqPreset", s.eqPreset), eq = pendGet(snd.id, "eq", s.eq);
      sound = `<div class="ctm-dv-lbl">Sound on ${esc(snd.name)}</div>
        <div class="ctm-dv-card">
          <label class="ctm-dev-tog"><span><b>Dynamic volume</b><small>Every song at the same loudness</small></span><input type="checkbox" data-dvset="volNorm" data-id="${id}" ${volNorm ? "checked" : ""}><i></i></label>
          <div class="ctm-dv-sep"></div>
          <div class="ctm-dv-sub">Transitions</div>
          <div class="ctm-dev-seg">${MODES.map(([v, n]) => `<button data-dvmode="${v}" data-id="${id}" class="${tr === v ? "on" : ""}">${n}</button>`).join("")}</div>
          <div class="ctm-dv-sep"></div>
          <div class="ctm-dv-sub">Equalizer</div>
          <div class="ctm-dev-chips">${PRESETS.map(([v, n]) => `<button data-dveq="${v}" data-id="${id}" class="${preset === v ? "on" : ""}">${n}</button>`).join("")}</div>
          ${window.__ctVeq ? window.__ctVeq.html(eq, BANDS, `data-id="${id}"`) : ""}
        </div>`;
    }
    $(".ctm-dev-body", el).innerHTML = `<div class="ctm-dev-head"><b>Devices</b><button data-dv="close">Done</button></div>
      <div class="ctm-dv-lbl">Listening on</div>
      <div class="ctm-dv-card list">
        ${row("", ICON.phone, "This iPhone", here ? `${playingHere() ? "Playing" : "Paused"} · ${esc(here)}` : "Nothing playing", !oid, true, !oid && playingHere())}
        ${devices.filter(d => d.online || d.pending || !devices.some(x => x !== d && x.online && x.name === d.name)).map(pcRow).join("")}
      </div>
      ${devices.length ? "" : '<p class="ctm-dv-note">Looking for Cloudtune on your computer… Open it on a PC on the same Wi-Fi and it shows up here.</p>'}
      ${sound}`;
  }
  function onDevClick(e) {
    if (e.target.classList.contains("ctm-sheet-dim")) return closeDevices();
    const b = e.target.closest("[data-dv], [data-dvmode], [data-dveq], [data-pick]");
    if (!b) return;
    haptic("light");
    const id = b.dataset.id;
    if (b.dataset.dv === "close") return closeDevices();
    if (b.dataset.pick !== undefined) {
      const was = outDev();
      window.__ctOut.set(b.dataset.pick);
      const now = outDev();
      if (now && now !== was) toast("Listening on " + now.name, "Everything you play now plays there.");
    } else if (b.dataset.dvmode) {
      pendSet(id, "transition", b.dataset.dvmode);
      devSend(id, { c: "set", key: "transition", value: b.dataset.dvmode });
    } else if (b.dataset.dveq) {
      const pr = PRESETS.find(x => x[0] === b.dataset.dveq);
      if (pr) {
        pendSet(id, "eq", pr[2]);
        pendSet(id, "eqPreset", pr[0]);
        devSend(id, { c: "set", key: "eq", value: pr[2] });
      }
    }
    renderDevPanel();
  }
  function onDevChange(e) {
    const t = e.target, id = t.dataset.id;
    if (t.dataset.dvset === "volNorm") {
      pendSet(id, "volNorm", t.checked);
      devSend(id, { c: "set", key: "volNorm", value: t.checked });
    }
  }
  if (ipc) {
    ipc.on("ct:remote", (_e, l) => {
      devices = Array.isArray(l) ? l : [];
      renderMini();
      if ($("#ctm-devices.show")) renderDevPanel();
    });
    ipc.invoke("ct:remote-list").then(l => {
      devices = l || [];
      renderMini();
    }).catch(() => {});
    // The PC played something since: Home shows that song instead.
    ipc.on("ct:last-played", (_e, r) => {
      if (r && (!lastRec || r.at >= lastRec.at)) lastRec = r;
      paintResume();
    });
  }

  // ---------------------------------------------------------------- start
  // Back online: screens that asked to sign in (or couldn't load) try again.
  addEventListener("online", () => setTimeout(() => {
    if (!root) return;
    auth.me = null;
    for (const t of TABS) if (stacks[t][0] && stacks[t][0].body.querySelector(".ctm-banner, .ctm-empty")) render(stacks[t][0]);
  }, 1500));
  const start = () => {
    if (!phone()) return;
    const first = !root;
    buildShell();
    if (!first || !root) return;
    syncDownloaded();
    setInterval(() => syncDownloaded(), 6e4);
    loadLast();
    // Back in the app: the PC may have played something while this was away.
    document.addEventListener("visibilitychange", () => document.hidden || loadLast());
    const resume = /#ct-resume=([^:&]+):(\d+)/.exec(location.hash);
    if (resume) {
      history.replaceState(history.state, "", location.pathname + location.search);
      setTimeout(() => resumeLocal(resume[1], +resume[2]), 1500);
    }
  };
  const watchPhone = new MutationObserver(() => {
    if (phone() && !root && document.body) start();
  });
  watchPhone.observe(d, { attributes: true, attributeFilter: [ "class" ] });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
  refreshAuth(true);
  };
  if (document.documentElement) boot();
  else {
    const t = setInterval(() => {
      if (!document.documentElement) return;
      clearInterval(t);
      boot();
    }, 5);
  }
})();
