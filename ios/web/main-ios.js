// Cloudtune for iOS: the "main process". This is src/main.js and src/offline.js ported to a
// JavaScriptCore context the app keeps for its whole life, so downloads carry on while the page
// navigates or switches to the offline library. The native side (CTMain.m) provides `native`:
// HTTP without CORS, files in the app's data folder, SoundCloud cookies, image work and the window.
"use strict";

// ---- Runtime: async calls, timers and console on top of the native bridge ----
let seq = 0;
const pending = new Map;
const call = (op, ...args) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, [ resolve, reject ]);
  native.async(op, args, id);
});
globalThis.__resolve = (id, ok, value) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  ok ? p[0](value) : p[1](new Error(String(value)));
};

const timers = new Map;
const addTimer = (repeat, fn, ms, args) => {
  const id = ++seq;
  timers.set(id, { repeat, fn: () => fn(...args) });
  native.timer(id, Math.max(0, +ms || 0), repeat);
  return id;
};
globalThis.setTimeout = (fn, ms, ...args) => addTimer(false, fn, ms, args);
globalThis.setInterval = (fn, ms, ...args) => addTimer(true, fn, ms, args);
globalThis.clearTimeout = globalThis.clearInterval = id => {
  if (timers.delete(id)) native.cancelTimer(id);
};
globalThis.__fire = id => {
  const t = timers.get(id);
  if (!t) return;
  if (!t.repeat) timers.delete(id);
  try {
    t.fn();
  } catch (e) {
    log("timer: " + (e && e.stack || e));
  }
};
const log = (...a) => native.log(a.map(x => typeof x === "string" ? x : x && x.stack || JSON.stringify(x)).join(" "));
globalThis.console = { log, warn: log, error: log, info: log };

// ---- Small stand-ins for Node/WHATWG helpers JavaScriptCore doesn't have ----
const qs = o => Object.entries(o).filter(([ , v ]) => v !== undefined && v !== null).map(([ k, v ]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
const pathOf = u => {
  const m = String(u || "").match(/^(?:[a-z]+:\/\/[^/?#]*)?([^?#]*)/i);
  return (m && m[1] || "").replace(/\/$/, "");
};
function withParam(u, k, v) {
  const [ head, hash = "" ] = String(u).split("#");
  const [ base, query = "" ] = head.split("?");
  const rest = query.split("&").filter(p => p && p.split("=")[0] !== k);
  rest.push(encodeURIComponent(k) + "=" + encodeURIComponent(v));
  return base + "?" + rest.join("&") + (hash ? "#" + hash : "");
}
function resolveUrl(rel, base) {
  if (/^[a-z]+:\/\//i.test(rel)) return rel;
  const origin = base.match(/^[a-z]+:\/\/[^/]+/i)[0];
  if (rel.startsWith("//")) return base.split(":")[0] + ":" + rel;
  if (rel.startsWith("/")) return origin + rel;
  return base.split(/[?#]/)[0].replace(/[^/]*$/, "") + rel;
}

async function fetchText(url, opts = {}) {
  const r = await call("fetch", url, { ...opts, as: "text" });
  return { ok: r.ok, status: r.status, text: r.text || "", json: () => JSON.parse(r.text || "null") };
}
const saveUrl = (url, dest, timeout = 60) => call("fetch", url, { saveTo: dest, timeout });

const readJSON = (f, fallback) => {
  try {
    const t = native.read(f);
    return t ? JSON.parse(t) : fallback;
  } catch {
    return fallback;
  }
};

const VERSION = native.version;
let clientId = null;
const send = (ch, data) => native.send(ch, data === undefined ? null : data);
const oauthToken = () => call("cookie", "oauth_token");

function remember(map, key, value, max = 300) {
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
  return value;
}

// ---- Artwork colour and blurred backdrop (done natively with Core Graphics) ----
const colorCache = new Map, blurCache = new Map;
async function artworkColor(url) {
  if (colorCache.has(url)) return colorCache.get(url);
  const out = await call("color", url);
  return out ? remember(colorCache, url, out) : null;
}
async function blurredArt(url, radius) {
  const key = url + "|" + radius;
  if (blurCache.has(key)) return blurCache.get(key);
  const out = await call("blur", url, Math.max(1, Math.min(8, Math.round(radius))));
  return out ? remember(blurCache, key, out, 60) : null;
}

// ---- Library (sidebar) ----
async function library() {
  const tok = await oauthToken();
  if (!tok) return { loggedIn: false, items: [] };
  if (!clientId) return { loggedIn: true, items: [], pending: true };
  const headers = { Authorization: `OAuth ${tok}`, Accept: "application/json" };
  let next = `https://api-v2.soundcloud.com/me/library/all?limit=50&offset=0&linked_partitioning=1&client_id=${clientId}`;
  const collection = [];
  for (let page = 0; next && page < 4; page++) {
    const res = await fetchText(next, { headers, timeout: 10 });
    if (!res.ok) {
      if (!collection.length) return { loggedIn: true, items: [], error: res.status };
      break;
    }
    const data = res.json();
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
      href: pathOf(p.permalink_url),
      art: art ? art.replace(/-(large|t\d+x\d+)\./, "-t200x200.") : ""
    };
  }).filter(Boolean);
  return { loggedIn: true, items };
}

// ---- Lyrics (LRCLIB) ----
const LRCLIB = "https://lrclib.net/api";
const lyricsCache = new Map;
async function lrclib(pathAndQuery) {
  const res = await fetchText(LRCLIB + pathAndQuery, { headers: { "User-Agent": `Cloudtune/${VERSION} (SoundCloud iOS client)` }, timeout: 8 });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("lrclib " + res.status);
  return res.json();
}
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
async function findLyrics({ artist, title, altTitle, duration }) {
  const key = `${artist}|${title}|${duration}`;
  if (lyricsCache.has(key)) return lyricsCache.get(key);
  let hit = null;
  if (artist && title) {
    hit = await lrclib("/get?" + qs({ artist_name: artist, track_name: title, duration: duration ? String(Math.round(duration)) : null })).catch(() => null);
    if (hit && duration && hit.duration && Math.abs(hit.duration - duration) > 12) hit = null;
    if (hit && masked(hit)) {
      const more = await lrclib("/search?" + qs({ track_name: title, artist_name: artist })).catch(() => null);
      hit = bestMatch([ hit, ...Array.isArray(more) ? more : [] ], duration) || hit;
    }
  }
  if (!hit && artist && title) hit = bestMatch(await lrclib("/search?" + qs({ track_name: title, artist_name: artist })).catch(() => null), duration);
  for (const t of [ title, altTitle ].filter(Boolean)) {
    if (hit) break;
    hit = bestMatch(await lrclib("/search?" + qs({ q: `${artist} ${t}`.trim() })).catch(() => null), duration);
  }
  const out = hit ? { synced: hit.syncedLyrics || "", plain: hit.plainLyrics || "", instrumental: !!hit.instrumental, source: `${hit.artistName} - ${hit.trackName}` } : null;
  return remember(lyricsCache, key, out);
}
function lyricsQueryFor(track) {
  let artist = track.user && track.user.username || "", title = track.title || "";
  const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) {
    artist = dash[1];
    title = dash[2];
  }
  const junk = /\s*[([][^)\]]*(official|video|audio|lyrics?|visuali[sz]er|free\s*(dl|download)|prod\.?|remaster|hq|hd|out now|premiere|explicit|clean|4k)[^)\]]*[)\]]/gi;
  title = title.replace(junk, "").replace(/\s*\|.*$/, "").replace(/\s*\*+.*$/, "").trim();
  const bare = title.replace(/\s*[([]?(feat|ft)\.?\s[^)\]]*[)\]]?/i, "").trim();
  artist = artist.replace(/\s*(-\s*topic|official|music|vevo)$/i, "").replace(/(\s*,|\s+&|\s+x)\s.*$/i, "").trim();
  return { artist, title: bare || title, altTitle: bare !== title ? title : "", duration: Math.round((track.duration || 0) / 1e3) };
}

// ---- Offline downloads ----
// On iOS each downloaded song is a normal audio file ("Artist - Title.mp3" or ".m4a") in the app's
// Documents folder, which the Files app shows under On My iPhone > Cloudtune. Paths starting with
// "docs:" are resolved there by the native side; everything else (the index, artwork, lyrics) stays
// in the app's private data folder. A song deleted in the Files app drops out of the library.
const offline = (() => {
  const DIR = "offline";
  const INDEX = DIR + "/index.json";
  const activeSongs = new Map, jobs = new Map;
  let db = null;
  native.mkdir(DIR);
  const file = (kind, id) => `${DIR}/${kind}-${String(id).replace(/[^\w-]/g, "")}.bin`;
  // The song's visible file name, unique among the downloads.
  function audioName(track, mime) {
    const clean = s => String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
    const artist = clean(track.user && track.user.username), title = clean(track.title) || "Untitled";
    const base = (title.includes(" - ") || !artist ? title : `${artist} - ${title}`).slice(0, 150).replace(/^\.+/, "");
    const ext = /mp4/.test(mime) ? ".m4a" : ".mp3";
    const taken = f => native.exists(f) || Object.values(load().songs).some(e => e.file === f && e.id !== String(track.id));
    let f = `docs:${base}${ext}`;
    if (taken(f)) f = `docs:${base} (${track.id})${ext}`;
    return f;
  }
  const audioFile = id => {
    const e = load().songs[String(id)];
    return e && e.file || file("audio", id);
  };

  function load() {
    if (db) return db;
    db = readJSON(INDEX, {}) || {};
    db.songs = db.songs || {};
    db.lists = db.lists || {};
    return prune();
  }
  // Songs whose file was deleted (for example in the Files app) are forgotten. Checked whenever
  // the library is read, not while a song is still being saved.
  function prune() {
    let gone = false;
    for (const e of Object.values(db.songs)) if (!activeSongs.has(e.id) && !native.exists(e.file || file("audio", e.id))) {
      native.remove(file("art", e.id));
      native.remove(file("lyrics", e.id));
      delete db.songs[e.id];
      gone = true;
    }
    if (gone) native.write(INDEX, JSON.stringify(db));
    return db;
  }
  const save = () => native.write(INDEX, JSON.stringify(db));

  async function api(u) {
    if (!clientId) throw new Error("SoundCloud isn't ready yet, try again in a moment");
    const url = withParam(/^https?:/.test(u) ? u : "https://api-v2.soundcloud.com" + u, "client_id", clientId);
    const tok = await oauthToken();
    const res = await fetchText(url, { headers: { Accept: "application/json", ...tok ? { Authorization: `OAuth ${tok}` } : {} }, timeout: 20 });
    if (!res.ok) throw new Error(`SoundCloud answered ${res.status}`);
    return res.json();
  }
  async function saveTo(u, dest) {
    const r = await saveUrl(u, dest);
    if (!r.ok) throw new Error(`download failed (${r.status})`);
    return r.size || 0;
  }

  function pick(track) {
    const rank = t => {
      const f = t.format || {}, mime = f.mime_type || "";
      if (t.snipped || /encrypted/.test(f.protocol || "") || /mpegurl/.test(mime)) return 99;
      if (f.protocol === "progressive" && /mpeg/.test(mime)) return 0;
      if (f.protocol === "hls" && /mpeg/.test(mime)) return 1;
      if (f.protocol === "hls" && /mp4/.test(mime)) return /160/.test(t.preset || "") ? 2 : 3;
      return 99;
    };
    return (track.media && track.media.transcodings || []).filter(t => rank(t) < 99).sort((a, b) => rank(a) - rank(b))[0] || null;
  }

  // Segments are saved to temporary files, then joined natively into the song file.
  async function fetchHls(url, dest, onPart) {
    const res = await fetchText(url, { timeout: 60 });
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    const text = res.text;
    const map = (text.match(/#EXT-X-MAP:URI="([^"]+)"/) || [])[1];
    const segs = text.split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#")).map(l => resolveUrl(l, url));
    const segFiles = segs.map((_, i) => `${dest}.part${i}`);
    const parts = map ? [ `${dest}.map`, ...segFiles ] : segFiles;
    let done = 0, next = 0;
    try {
      const worker = async () => {
        while (next < segs.length) {
          const i = next++;
          await saveTo(segs[i], segFiles[i]);
          onPart(++done / segs.length);
        }
      };
      const all = [ worker(), worker(), worker(), worker() ];
      if (map) all.push(saveTo(resolveUrl(map, url), parts[0]));
      await Promise.all(all);
      return native.concat(parts, dest);
    } finally {
      for (const p of parts) native.remove(p);
    }
  }

  async function saveTrack(track, owner, onPct) {
    const id = String(track.id), d = load(), have = d.songs[id];
    if (have && native.exists(audioFile(id))) {
      if (!have.owners.includes(owner)) have.owners.push(owner);
      save();
      return have;
    }
    if (activeSongs.has(id)) {
      await activeSongs.get(id).catch(() => {});
      return saveTrack(track, owner, onPct);
    }
    const job = (async () => {
      if (/SNIP|BLOCK/.test(track.policy || "") || track.full_duration && track.duration && track.full_duration - track.duration > 2e3) throw new Error("Only a preview of this track is available");
      if (!track.media) track = (await api(`/tracks?ids=${id}`))[0] || track;
      const tc = pick(track);
      if (!tc) throw new Error("This track is copy-protected by SoundCloud, so it can't be saved");
      const sep = tc.url.includes("?") ? "&" : "?";
      const stream = await api(`${tc.url}${sep}track_authorization=${encodeURIComponent(track.track_authorization || "")}`);
      const f = tc.format, mime = /mp4/.test(f.mime_type) ? "audio/mp4" : "audio/mpeg";
      const dest = audioName(track, mime), tmp = file("audio", id) + ".tmp";
      let audioSize;
      try {
        audioSize = f.protocol === "progressive" ? await saveTo(stream.url, tmp) : await fetchHls(stream.url, tmp, p => onPct && onPct(p));
        if (!audioSize) throw new Error("download failed");
        native.rename(tmp, dest);
      } catch (e) {
        native.remove(tmp);
        throw e;
      }
      const artUrl = (track.artwork_url || track.user && track.user.avatar_url || "").replace(/-(large|t\d+x\d+)\./, "-t500x500.");
      let artSize = 0, artMime = "";
      try {
        if (artUrl) {
          artSize = await saveTo(artUrl, file("art", id));
          artMime = /\.png/.test(artUrl) ? "image/png" : "image/jpeg";
        }
      } catch {
        artSize = 0;
      }
      const entry = {
        id,
        path: pathOf(track.permalink_url),
        title: track.title || "Untitled",
        artist: track.user && track.user.username || "",
        duration: Math.round((track.duration || 0) / 1e3),
        mime,
        file: dest,
        art: !!artSize,
        artMime,
        size: audioSize + artSize,
        added: Date.now(),
        owners: [ owner ]
      };
      const cur = load().songs[id];
      if (cur) entry.owners = [ ...new Set([ ...cur.owners, owner ]) ];
      load().songs[id] = entry;
      save();
      findLyrics(lyricsQueryFor(track)).then(l => l && saveLyrics(id, l)).catch(() => {});
      return entry;
    })();
    activeSongs.set(id, job);
    try {
      return await job;
    } finally {
      activeSongs.delete(id);
    }
  }

  async function download(permalink) {
    const p = pathOf(permalink);
    if (!/^\/[^/]+\/[^/]+/.test(p)) return { ok: false, error: "That isn't a track" };
    const notify = (state, extra = {}) => send("ct:dl", { path: p, state, ...extra });
    try {
      notify("working", { pct: 0 });
      const track = await api(`/resolve?url=${encodeURIComponent("https://soundcloud.com" + p)}`);
      if (!track || track.kind !== "track") throw new Error("That isn't a track");
      const e = await saveTrack(track, "single", pct => notify("working", { pct: Math.round(pct * 95) }));
      notify("done", { id: e.id });
      return { ok: true, id: e.id };
    } catch (e) {
      notify("error", { error: e && e.message || String(e) });
      return { ok: false, error: e && e.message || String(e) };
    }
  }

  async function fullTracks(list) {
    const out = [], stubs = [];
    for (const t of list) (t.media ? out : stubs).push(t);
    for (let i = 0; i < stubs.length; i += 50) out.push(...await api(`/tracks?ids=${stubs.slice(i, i + 50).map(t => t.id).join(",")}`));
    const order = new Map(list.map((t, i) => [ String(t.id), i ]));
    return out.sort((a, b) => order.get(String(a.id)) - order.get(String(b.id)));
  }

  async function likedTracks() {
    const me = await api("/me");
    const out = [];
    let next = `/users/${me.id}/track_likes?limit=200&linked_partitioning=1`;
    for (let page = 0; next && page < 50; page++) {
      const data = await api(next);
      for (const it of data.collection || []) if (it.track) out.push(it.track);
      next = data.next_href || null;
    }
    return out;
  }

  function downloadList(what) {
    const likes = what === "likes", p = likes ? "" : pathOf(what), lkey = likes ? "likes" : "list:" + p;
    if (!likes && !/^\/[^/]+\/sets\/[^/]+/.test(p)) return Promise.resolve({ ok: false, error: "That isn't a playlist" });
    if (jobs.has(lkey)) return jobs.get(lkey).promise;
    const job = { cancel: false };
    job.promise = (async () => {
      const notify = extra => send("ct:dl", { list: lkey, ...extra });
      try {
        notify({ state: "working", done: 0, total: 0 });
        let meta, tracks;
        if (likes) {
          tracks = await likedTracks();
          meta = { title: "Liked songs", kind: "likes", path: "/you/likes", art: "" };
        } else {
          const pl = await api(`/resolve?url=${encodeURIComponent("https://soundcloud.com" + p)}`);
          if (!pl || pl.kind !== "playlist") throw new Error("That isn't a playlist");
          tracks = await fullTracks(pl.tracks || []);
          meta = { title: pl.title || "Playlist", kind: pl.is_album ? "album" : "playlist", path: p, art: pl.artwork_url || "" };
        }
        const d = load();
        d.lists[lkey] = { key: lkey, ...meta, trackIds: tracks.map(t => String(t.id)), updated: Date.now(), failed: 0 };
        save();
        let done = 0, failed = 0, next = 0;
        const worker = async () => {
          while (next < tracks.length && !job.cancel) {
            const t = tracks[next++];
            try {
              await saveTrack(t, lkey);
            } catch {
              failed++;
            }
            notify({ state: "working", done: ++done, total: tracks.length, failed });
          }
        };
        await Promise.all([ worker(), worker() ]);
        if (load().lists[lkey]) load().lists[lkey].failed = failed;
        save();
        notify({ state: job.cancel ? "cancelled" : "done", done, total: tracks.length, failed, title: meta.title });
        return { ok: true, done, failed };
      } catch (e) {
        notify({ state: "error", error: e && e.message || String(e) });
        return { ok: false, error: e && e.message || String(e) };
      } finally {
        jobs.delete(lkey);
      }
    })();
    jobs.set(lkey, job);
    return job.promise;
  }

  function cancelList(lkey) {
    const j = jobs.get(lkey);
    if (j) j.cancel = true;
    return !!j;
  }

  function saveLyrics(id, l) {
    if (!load().songs[id] || !l) return;
    native.write(file("lyrics", id), JSON.stringify(l));
  }
  const getLyrics = id => readJSON(file("lyrics", id), null);
  function idFor(link) {
    const m = String(link || "").match(/#song=(\d+)/);
    if (m) return load().songs[m[1]] ? m[1] : null;
    const p = pathOf(link), e = Object.values(load().songs).find(x => x.path === p);
    return e ? e.id : null;
  }

  function deleteFiles(id) {
    native.remove(audioFile(id));
    for (const kind of [ "audio", "art", "lyrics" ]) native.remove(file(kind, id));
    delete load().songs[id];
  }
  function remove(id) {
    if (!load().songs[id]) return false;
    deleteFiles(id);
    save();
    return true;
  }
  function removeList(lkey) {
    const d = load();
    cancelList(lkey);
    if (!d.lists[lkey]) return false;
    delete d.lists[lkey];
    for (const s of Object.values(d.songs)) {
      s.owners = s.owners.filter(o => o !== lkey);
      if (!s.owners.length) deleteFiles(s.id);
    }
    save();
    return true;
  }
  function removeAll() {
    for (const k of jobs.keys()) cancelList(k);
    const d = load();
    for (const id of Object.keys(d.songs)) deleteFiles(id);
    d.lists = {};
    save();
    return true;
  }
  function list() {
    if (db) prune();
    const d = load();
    return {
      songs: Object.values(d.songs).sort((a, b) => b.added - a.added),
      lists: Object.values(d.lists).map(l => ({ ...l, saved: l.trackIds.filter(id => d.songs[id]).length, size: l.trackIds.reduce((n, id) => n + (d.songs[id] ? d.songs[id].size : 0), 0), working: jobs.has(l.key) })).sort((a, b) => a.kind === "likes" ? -1 : b.kind === "likes" ? 1 : b.updated - a.updated)
    };
  }
  function status(paths) {
    if (db) prune();
    const d = load(), byPath = {};
    for (const e of Object.values(d.songs)) byPath[e.path] = true;
    const out = {};
    for (const u of paths || []) {
      const k = pathOf(u), lk = /^\/you\/likes/.test(k) ? "likes" : "list:" + k;
      out[u] = jobs.has(lk) ? "working" : d.lists[lk] ? "done" : byPath[k] ? "done" : "none";
    }
    return out;
  }
  // For the native ctoffline:// scheme handler.
  function entry(id) {
    const e = load().songs[String(id)];
    if (!e) return null;
    return { audio: audioFile(e.id), mime: e.mime, art: e.art ? file("art", e.id) : "", artMime: e.artMime || "image/jpeg" };
  }

  return { download, downloadList, cancelList, list, status, remove, removeList, removeAll, saveLyrics, getLyrics, idFor, entry };
})();

globalThis.__offlineEntry = id => offline.entry(id);
globalThis.__setClientId = id => {
  clientId = String(id);
};

// ---- Discord can't run on iOS (it needs the desktop app's local socket) ----
const DISCORD_STATUS = { enabled: false, connected: false, user: null, error: "Discord Rich Presence needs the Discord desktop app, so it isn't available on iPhone." };

// ---- Background image and video ----
const BG = "custom-background.dat", YT_THUMB = "youtube-background.jpg";
const VIDEO_EXTS = [ ".mp4", ".m4v", ".webm", ".mov" ];

// ---- Last played: the song and the exact second it reached, on whichever device played last ----
// This iPhone writes it while music plays here, and swaps it with the PC app on every sync (the
// newer record wins), so opening Cloudtune in the morning shows the song the evening ended on,
// wherever that was. The interface reads it with ct:last-played (ios/web/app.js).
const lastPlayed = (() => {
  const FILE = "lastplayed.json";
  // Records from the PC are checked before they're kept, and a clock that runs ahead can't pin its
  // song there for good.
  const clean = r => {
    if (!r || typeof r !== "object") return null;
    const url = String(r.url || ""), art = String(r.art || "");
    if (!/^https:\/\/soundcloud\.com\/\S+$/.test(url) || !(+r.at > 0)) return null;
    return {
      url: url.slice(0, 400),
      title: String(r.title || "").slice(0, 200),
      artist: String(r.artist || "").slice(0, 200),
      art: /^https:\/\//.test(art) ? art.slice(0, 400) : "",
      pos: Math.max(0, Math.min(864e2, +r.pos || 0)),
      dur: Math.max(0, Math.min(864e2, +r.dur || 0)),
      at: Math.min(Date.now() + 3e4, +r.at),
      device: String(r.device || "").slice(0, 40)
    };
  };
  let rec = clean(readJSON(FILE, null));
  const keep = r => {
    const c = clean(r);
    if (!c || c.at <= (rec ? rec.at : 0)) return false;
    // A different song (or a different device): the interface is told, so what it shows is never
    // yesterday's song. The second itself is written every time, so it survives the app being closed.
    const moved = !rec || rec.url !== c.url || rec.device !== c.device;
    rec = c;
    native.write(FILE, JSON.stringify(c));
    if (moved) send("ct:last-played", c);
    return true;
  };
  return {
    get: () => rec,
    keep,
    // What's playing here, as of now (ct:presence only reports changes).
    mine(st) {
      if (!st || !st.url || !st.title) return;
      keep({ url: st.url, title: st.title, artist: st.artist, art: st.art, pos: st.pos, dur: st.dur, at: Date.now(), device: "iPhone" });
    }
  };
})();

// ---- IPC: what the page can ask for (ipcRenderer.invoke) ----
// ---- Cloudtune on other devices: the PC app on the same Wi-Fi (src/remote.js) ----
// The app finds it by itself (native Bonjour -> __remoteFound), asks once to connect (allowed on the
// PC), then syncs about every 1.5 s: this iPhone's song and settings go up, the PC's come back, along
// with commands from the PC (run by the page: pause, play a song, change the equalizer...).
const remote = (() => {
  const FILE = "remote.json";
  const cfg = readJSON(FILE, null) || {};
  const rand = n => Array.from({ length: n }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
  if (!cfg.id) cfg.id = "iphone-" + rand(16);
  cfg.keys = cfg.keys || {};
  cfg.last = cfg.last || {}; // service name -> { host, port, pcId }: reconnects straight away next time
  const save = () => native.write(FILE, JSON.stringify(cfg));
  save();
  const pcs = new Map; // service name -> { name, host, port, pcId, key, status, state, fails, busy, at }
  let mine = null, mySettings = null, lastList = "";
  const base = pc => `http://${pc.host}:${pc.port}`;
  const myState = () => {
    if (!mine && !mySettings) return null;
    const st = mine ? { ...mine, pos: mine.playing ? mine.pos + (Date.now() - mine.at) / 1e3 : mine.pos } : { title: "", playing: false, pos: 0, dur: 0 };
    delete st.at;
    return { ...st, settings: mySettings };
  };
  const list = () => [ ...pcs.values() ].map(pc => ({
    id: pc.pcId || pc.name,
    name: pc.pcName || pc.name.replace(/^Cloudtune on /, ""),
    online: pc.status === "connected",
    pending: pc.status === "pending",
    denied: pc.status === "denied",
    state: pc.state && { ...pc.state, pos: pc.state.playing ? pc.state.pos + (Date.now() - pc.at) / 1e3 : pc.state.pos }
  }));
  const publish = () => {
    const l = list(), key = JSON.stringify(l.map(d => [ d.id, d.online, d.pending, d.denied, d.state && [ d.state.title, d.state.playing, d.state.liked, d.state.shuffle, d.state.repeat, Math.round(d.state.pos / 5), JSON.stringify(d.state.settings) ] ]));
    if (key === lastList) return;
    lastList = key;
    send("ct:remote", l);
  };
  const post = (pc, path, body) => fetchText(base(pc) + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-ct-id": cfg.id, "x-ct-key": pc.key || "" },
    body: JSON.stringify(body),
    timeout: 5
  }).then(r => {
    if (r.status === 401) throw Object.assign(new Error("not paired"), { unpaired: true });
    if (!r.ok) throw new Error("status " + r.status);
    return r.json();
  });
  async function step(pc) {
    if (pc.busy) return;
    pc.busy = true;
    try {
      if (!pc.key) {
        if (Date.now() - (pc.pairAt || 0) < 3e3) return;
        pc.pairAt = Date.now();
        const r = await post(pc, "/pair", { id: cfg.id, name: "iPhone" });
        if (r.pc) pc.pcName = r.pc;
        if (r.key) {
          pc.key = r.key;
          cfg.keys[pc.pcId || pc.name] = r.key;
          save();
          pc.status = "connected";
          log("connected to " + pc.name);
        } else pc.status = r.denied ? "denied" : "pending";
      } else {
        const r = await post(pc, "/sync", { state: myState(), last: lastPlayed.get() });
        pc.status = "connected";
        pc.fails = 0;
        if (r.pc) {
          pc.pcName = r.pc.name || pc.pcName;
          pc.state = r.pc.state || null;
          pc.at = Date.now();
        }
        // The PC's record of what played last, if it's newer than ours.
        if (r.last) lastPlayed.keep(r.last);
        for (const c of r.cmds || []) send("ct:remote-cmd", c);
      }
    } catch (e) {
      if (e.unpaired) {
        pc.key = null;
        delete cfg.keys[pc.pcId || pc.name];
        save();
        pc.status = "pending";
      } else if (++pc.fails > 12) pc.status = "offline";
    } finally {
      pc.busy = false;
      publish();
    }
  }
  setInterval(() => {
    for (const pc of pcs.values()) step(pc);
  }, 1000);
  // Only music that is really playing here (and the moment it stops) counts as "last played": an
  // iPhone left on a paused song must not keep overwriting what the PC played afterwards.
  let wasPlaying = false;
  const noteMine = () => {
    const st = myState();
    const playing = !!(st && st.playing && st.url);
    if (st && st.url && (playing || wasPlaying)) lastPlayed.mine(st);
    wasPlaying = playing;
  };
  setInterval(noteMine, 8e3);
  globalThis.__remoteFound = (name, host, port, pcId) => {
    const pc = pcs.get(name) || { name, fails: 0, status: "searching", state: null };
    const moved = pc.host !== host || pc.port !== port;
    Object.assign(pc, { host, port, pcId: pcId || pc.pcId || "" });
    pc.key = pc.key || cfg.keys[pc.pcId || name] || null;
    pcs.set(name, pc);
    if (moved) {
      log(`found ${name} at ${host}:${port}`);
      cfg.last[name] = { host, port, pcId: pc.pcId };
      save();
    }
    step(pc);
  };
  // The network briefly losing sight of the PC doesn't drop it: it stays while it still answers.
  globalThis.__remoteLost = name => {
    const pc = pcs.get(name);
    if (pc && pc.status !== "connected") pc.status = "searching";
    publish();
  };
  // PCs from before: connect straight away (the network search confirms or updates them).
  for (const [ name, l ] of Object.entries(cfg.last)) if (l && l.host && l.port) globalThis.__remoteFound(name, l.host, l.port, l.pcId);
  return {
    list,
    noteMine,
    setMine(t) {
      mine = t ? { title: t.title || "", artist: t.artist || "", artistUrl: /^\//.test(t.artistHref || "") ? "https://soundcloud.com" + t.artistHref : "", url: /^\//.test(t.titleHref || "") ? "https://soundcloud.com" + t.titleHref : /^https:\/\//.test(t.titleHref || "") ? t.titleHref : "", art: t.art || "", playing: !!t.playing, liked: !!t.liked, shuffle: !!t.shuffle, repeat: /^(one|all)$/.test(t.repeat) ? t.repeat : "none", pos: +t.pos || 0, dur: +t.dur || 0, at: Date.now() } : null;
    },
    setSettings(st) {
      mySettings = st;
    },
    async command(id, cmd) {
      const pc = [ ...pcs.values() ].find(p => (p.pcId || p.name) === id);
      if (!pc || !pc.key) return false;
      await post(pc, "/cmd", { cmd });
      setTimeout(() => step(pc), 400);
      return true;
    }
  };
})();

const handlers = {
  "ct:remote-list": () => remote.list(),
  "ct:last-played": () => lastPlayed.get(),
  "ct:remote-send": (id, cmd) => cmd && typeof cmd === "object" ? remote.command(String(id), cmd).catch(() => false) : false,
  "ct:color": url => artworkColor(String(url)).catch(() => null),
  "ct:art-blur": (url, radius) => typeof url === "string" && /^https:\/\/[^/]*sndcdn\.com\//.test(url) ? blurredArt(url, +radius || 3).catch(() => null) : null,
  "ct:lyrics": async q => {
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
  },
  // Background photos are kept at screen size: a full-resolution photo behind the blurred, layered
  // interface is the biggest memory user, and iOS stops the page when it runs out.
  "ct:bg-save": async dataUrl => {
    if (typeof dataUrl !== "string" || !/^data:image\/(png|jpe?g|webp|gif);base64,/.test(dataUrl) || dataUrl.length > 25e6) return false;
    if (dataUrl.length > 1.2e6 && !/^data:image\/gif/.test(dataUrl)) dataUrl = await call("shrink", dataUrl, 1600).catch(() => dataUrl);
    return native.write(BG, dataUrl);
  },
  "ct:bg-load": async () => {
    if (native.safeMode()) return null;
    let bg = native.read(BG) || null;
    if (bg && bg.length > 1.2e6 && !/^data:image\/gif/.test(bg)) {
      const small = await call("shrink", bg, 1600).catch(() => null);
      if (small) {
        native.write(BG, small);
        native.event(`background image shrunk from ${Math.round(bg.length / 1024)} KB to ${Math.round(small.length / 1024)} KB`);
        bg = small;
      }
    }
    return bg;
  },
  "ct:bg-clear": () => {
    native.remove(BG);
    return true;
  },
  "ct:yt-thumb": async id => {
    if (!/^[\w-]{11}$/.test(String(id || ""))) return false;
    for (const name of [ "maxresdefault", "hqdefault" ]) {
      const r = await saveUrl(`https://i.ytimg.com/vi/${id}/${name}.jpg`, YT_THUMB + ".tmp", 10).catch(() => null);
      if (r && r.ok) {
        native.rename(YT_THUMB + ".tmp", YT_THUMB);
        return true;
      }
    }
    native.remove(YT_THUMB + ".tmp");
    return false;
  },
  "ct:video-clear": () => {
    for (const e of VIDEO_EXTS) native.remove("custom-background-video" + e);
    return true;
  },
  "ct:account": async () => ({ loggedIn: !!await oauthToken() }),
  // For the phone interface (web/app.js), which reads SoundCloud's API itself.
  "ct:auth": async () => ({ clientId, token: await oauthToken() }),
  "ct:set-token": async tok => {
    if (typeof tok !== "string" || !/^[\w.-]{10,}$/.test(tok)) return false;
    if (clientId) {
      const res = await fetchText(`https://api-v2.soundcloud.com/me?client_id=${clientId}`, { headers: { Authorization: `OAuth ${tok}`, Accept: "application/json" }, timeout: 15 }).catch(() => null);
      if (!res || !res.ok) return false;
    }
    await call("setCookie", "oauth_token", tok, 365 * 24 * 3600);
    native.navigate("reload");
    return true;
  },
  "ct:sign-out": async () => {
    await call("removeCookie", "oauth_token");
    native.navigate("reload");
    return true;
  },
  "ct:library": () => library().catch(e => ({ loggedIn: false, items: [], error: String(e) })),
  "ct:discord-config": () => DISCORD_STATUS,
  "ct:discord-status": () => DISCORD_STATUS,
  "ct:discord-portal": () => native.openExternal("https://discord.com/developers/applications"),
  "ct:dl-start": p => typeof p === "string" ? offline.download(p) : null,
  "ct:dl-status": paths => Array.isArray(paths) ? offline.status(paths.slice(0, 200)) : {},
  "ct:dl-list": () => {
    try {
      return offline.list();
    } catch {
      return { songs: [], lists: [] };
    }
  },
  "ct:dl-remove": id => offline.remove(String(id)),
  "ct:dl-list-start": what => typeof what === "string" ? offline.downloadList(what) : null,
  "ct:dl-list-cancel": key => offline.cancelList(String(key)),
  "ct:dl-list-remove": key => offline.removeList(String(key)),
  "ct:dl-remove-all": () => offline.removeAll(),
  "ct:open-offline": () => native.navigate("offline"),
  "ct:open-online": () => native.navigate("online"),
  "ct:theme-vars": () => frameVars || native.read("theme-vars.txt") || "",
  "ct:open-external": url => {
    const m = String(url || "").match(/^(?:https?:\/\/([^/?#]+))?(\/[^]*)?$/i);
    if (!m) return;
    const host = m[1] || "soundcloud.com";
    if (/(^|\.)soundcloud\.com$/i.test(host)) native.openExternal("https://" + host + (m[2] || "/"));
  }
};

// ---- IPC: one-way messages (ipcRenderer.send) ----
let frameVars = "", varsSaveTimer = 0, settingsTimer = 0;
const events = {
  "ct:frame-vars": v => {
    frameVars = String(v && v.vars || "").slice(0, 6e3);
    native.frameVars(frameVars, !!(v && v.still));
    clearTimeout(varsSaveTimer);
    varsSaveTimer = setTimeout(() => native.write("theme-vars.txt", frameVars), 2e3);
  },
  // The one copy of the settings both pages start from (SoundCloud's page and the offline library
  // are different origins). The page scripts are refreshed so a reload starts with the latest.
  "ct:settings-save": json => {
    if (typeof json !== "string" || json.length > 2e6) return;
    native.write("settings.json", json);
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => native.navigate("settings"), 300);
  },
  "ct:titlebar": c => c && native.titlebar(String(c.color || "")),
  "ct:diag": info => {
    if (typeof info !== "string" || info.length > 2e4) return;
    let parsed;
    try {
      parsed = JSON.parse(info);
    } catch {
      return;
    }
    const text = `Cloudtune ${VERSION} diagnostics, ${new Date().toISOString()}\nclient id known: ${!!clientId}\n\n${JSON.stringify(parsed, null, 2)}\n`;
    native.mkdir("docs:Support");
    native.write("docs:Support/Cloudtune diagnostics.txt", text);
  },
  "ct:presence": t => {
    remote.setMine(t);
    // A pause, a seek or another song: the exact second is kept right away.
    remote.noteMine();
  },
  "ct:remote-local": st => st && typeof st === "object" && remote.setSettings(st),
  "ct:state": () => {},
  "ct:layout-report": text => native.write("layout-report.txt", `${new Date().toISOString()}\n${String(text).slice(0, 2e5)}`)
};

globalThis.__invoke = (id, ch, args) => {
  Promise.resolve().then(() => {
    const h = handlers[ch];
    return h ? h(...args || []) : null;
  }).then(v => native.reply(id, true, v === undefined ? null : v), e => native.reply(id, false, String(e && e.message || e)));
};
globalThis.__send = (ch, args) => {
  const h = events[ch];
  if (!h) return;
  try {
    h(...args || []);
  } catch (e) {
    log(ch + ": " + (e && e.stack || e));
  }
};

frameVars = native.read("theme-vars.txt") || "";
if (frameVars) native.frameVars(frameVars, false);
