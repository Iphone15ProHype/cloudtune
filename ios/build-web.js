// Builds the iOS app's web resources from the desktop sources in ../src, so both stay one codebase:
//   Resources/web/boot.js   preload.js (+ theme CSS) wrapped in the Electron stand-in (web/shim.js)
//   Resources/web/frame.js  the iframe themer, using frameScript() from main.js
//   Resources/web/page.js   page-world helpers
//   Resources/web/main.js   the main-process port (web/main-ios.js)
//   Resources/web/offline.html
// and writes Resources/Info.plist with the version from package.json.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");
const WEB = path.join(__dirname, "web");
const OUT = path.join(__dirname, "Resources", "web");
const read = f => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
fs.mkdirSync(OUT, { recursive: true });

// Same font CSS as main.js.
const fontFace = (file, range) => `@font-face{font-family:"Figtree";font-style:normal;font-weight:300 900;font-display:swap;` + `src:url(data:font/woff2;base64,${fs.readFileSync(path.join(SRC, "assets", file)).toString("base64")}) format("woff2");unicode-range:${range}}`;
const FONT_CSS = fontFace("figtree.woff2", "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD") + fontFace("figtree-ext.woff2", "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF") + fontFace("outfit.woff2", "U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122").replace('"Figtree"', '"Outfit"') + fontFace("space-grotesk.woff2", "U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122").replace('"Figtree"', '"Space Grotesk"');

// preload.js, with the few spots that are Electron/desktop specific adjusted for iOS.
let preload = read(path.join(SRC, "preload.js")).replace(/\r\n/g, "\n");
const patch = (from, to) => {
  if (!preload.includes(from)) throw new Error("preload.js patch target not found: " + from.slice(0, 80));
  preload = preload.split(from).join(to);
};
// The offline library is served from ctoffline://app/ instead of a file:// URL.
patch('location.protocol === "file:" && /offline\\.html$/.test(location.pathname)', '(location.protocol === "file:" || location.protocol === "ctoffline:") && /offline\\.html$/.test(location.pathname)');
// What's playing is always reported: on iOS it drives the lock screen on the offline page.
// Settings start from the app's copy (saved by whichever page changed them last), so a change made
// on the offline library isn't lost when SoundCloud's page loads, and the other way round.
patch('const stored = JSON.parse((OFFLINE_PAGE ? ipcRenderer.sendSync("ct:settings-load") : localStorage.getItem(STORE)) || "{}");', 'const stored = JSON.parse(ipcRenderer.sendSync("ct:settings-load") || localStorage.getItem(STORE) || "{}");');
// iPhone wording, and Settings > Account signs in with the app's sign-in sheet (the desktop's
// "copy your browser's cookie with F12" fallback can't be done on a phone).
patch('name: "Segoe UI",\n  desc: "Native Windows look"', 'name: "San Francisco",\n  desc: "The iPhone\'s own font"');
patch("Any picture from your PC", "Any photo from your iPhone");
patch("MP4 or WebM from your PC. It plays muted and loops behind everything.", "An MP4 or MOV video from your iPhone. It plays muted and loops behind everything.");
patch("SoundCloud's volume slider still works on top.", "Your iPhone's volume still works on top.");
patch("Save a single song with the download button in the player bar, or a whole playlist", "Save a single song from its ⋯ menu or Now Playing, or a whole playlist");
patch("All saved songs and playlists will be removed from this PC.", "All saved songs and playlists will be removed from this iPhone.");
patch(" on this PC` : \"Nothing saved yet\"", " on this iPhone` : \"Nothing saved yet\"");
{
  const start = '<p class="ct-acc-lead"><b>Sign-in blocked inside the app?</b>', end = '<div class="ct-acc-msg" role="status"></div>';
  const a = preload.indexOf(start), b = preload.indexOf(end, a);
  if (a < 0 || b < 0) throw new Error("preload.js account patch target not found");
  preload = preload.slice(0, a) + '<div class="ct-acc-row"><span class="ct-acc-dot"></span><span><b>Not signed in</b><small>Sign in to see your likes, playlists and history.</small></span><button class="ct-btn" data-ct-signin="1">Sign in</button></div>' + end + preload.slice(b + end.length);
}
// (and without the token field there's nothing to listen to: that line threw and stopped Settings drawing)
patch('role="status"></div>`;\n  $("input", box).addEventListener("keydown", e => {\n    if (e.key === "Enter") accountAction("save");\n  });', 'role="status"></div>`;');
patch('sub: "Pick a video saved on this PC."', 'sub: "Pick a video saved on this iPhone."');
// The engine also switches on for the equalizer alone. On desktop SoundCloud always plays through
// its own Web Audio graph (which the engine joins); on iPhone it may not, and then the EQ needs the
// engine's own chain.
// Automix/crossfade recording: on desktop SoundCloud plays through its own Web Audio graph, which
// the engine joins as a "bus"; on iPhone it doesn't, and the engine connects to the song itself.
// Automix was written for the bus only, so on iPhone it never started. The song's own source node
// gives it the same input.
patch("    const c = build(ctx, src, el);", "    const c = build(ctx, src, el);\n    c.input = src;");
patch("    if (!cur || !cur.isBus || AM.failed) return false;", "    if (!cur || !cur.input || AM.failed) return false;");
patch("    if (!pq || el.paused || !cur || !cur.isBus) return false;", "    if (!pq || el.paused || !cur || !cur.input) return false;");
// Automix records what's playing to line SoundCloud's copy of the next song up with its own. On
// desktop everything plays through one bus; on iPhone each song has its own source, so the recorder
// is fed by every song's source (otherwise it kept hearing the previous song, measured nonsense and
// made the new song's position jump around).
patch("    if (AM.node && AM.node.context === cur.ctx) return true;", `    if (AM.node && AM.node.context === cur.ctx) {
      AM.fed = AM.fed || new WeakSet;
      if (!AM.fed.has(cur.input)) {
        AM.fed.add(cur.input);
        try {
          cur.input.connect(AM.node);
        } catch {}
      }
      return true;
    }`);
patch("      cur.input.connect(node);\n      node.connect(sink);", "      cur.input.connect(node);\n      (AM.fed = AM.fed || new WeakSet).add(cur.input);\n      node.connect(sink);");
patch('    if (ctx.state === "suspended") ctx.resume();\n    if (am.phase === "mix") {', '    if (ctx.state === "suspended") ctx.resume();\n    tapOn();\n    if (am.phase === "mix") {');
// Automix must never outlive what you do: pausing during the handover, jumping in the song or
// skipping to the end stops the mix at once (otherwise its copy of the next song kept playing over
// SoundCloud's, which couldn't be paused). A mix is only planned with time left to do it properly.
patch("        am = planAutomix(el, a, E, nx);", "        am = planAutomix(el, a, E, nx);\n        am.made = now;");
patch("pre.id === nid && leftE <= 22 && AM.node && !AM.failed) {", "pre.id === nid && leftE <= 22 && leftE >= 10 && !el.seeking && AM.node && !AM.failed) {");
patch("    tapOn();\n    if (am.phase === \"mix\") {", `    tapOn();
    if (now - (am.made || now) > 9e4) {
      amCleanup("fallback: took too long", true);
      return true;
    }
    if (am.phase === "mix" && !el.paused && !el.ended) {
      const ct = el.currentTime;
      if (el.seeking || am.lastCt != null && Math.abs(ct - am.lastCt - (g - am.lastG) * (el.playbackRate || 1)) > 1.5) {
        amCleanup("fallback: seeked", true);
        return true;
      }
      am.lastCt = ct;
      am.lastG = g;
    }
    if (am.phase === "mix") {`);
patch("    const e = cur.el;\n    if (!e || e.paused || e.seeking || e.readyState < 3) return true;\n    if (!am.rateSet) {", `    const e = cur.el;
    if (e && e.paused && !e.ended && now - am.at > 1500) {
      amCleanup("fallback: paused", true);
      return true;
    }
    if (e && e.seeking && now - am.at > 3e3 && now - (am.jumpAt || 0) > 1500) {
      amCleanup("fallback: seeked", true);
      return true;
    }
    if (!e || e.paused || e.seeking || e.readyState < 3) return true;
    if (!am.rateSet) {`);
patch("      e.currentTime = Math.max(0, e.currentTime - d);", "      am.jumpAt = now;\n      e.currentTime = Math.max(0, e.currentTime - d);");
// The handover: SoundCloud starts its own copy of the next song while Automix's copy is playing.
// On iPhone that copy may be a new <audio> (its own chain, at full volume), so it was heard twice
// until the next check. Now SoundCloud's copy is silent from its first sample until it's lined up:
// the moment the handover is asked for, and any song that starts during a mix.
patch("          try {\n            playQueue().playNext({ seek: Math.round(seek * 1e3) });", "          hold(cur.fade.gain, 0, g);\n          am.muted = true;\n          try {\n            playQueue().playNext({ seek: Math.round(seek * 1e3) });");
patch("    if (cur !== c) {\n      if (cur) cur.gain.gain.value = 1;\n      cur = c;\n    }", `    if (cur !== c) {
      if (cur) cur.gain.gain.value = 1;
      cur = c;
      if (am && c.fade) {
        c.fade.gain.cancelScheduledValues(0);
        c.fade.gain.value = 0;
        am.muted = true;
      }
    }`);
// After a mix every other song's chain is back at full volume (they were silenced for the handover).
patch("    if (cur.el) cur.el.playbackRate = 1;\n    am = null;", `    if (cur.el) cur.el.playbackRate = 1;
    for (const c of allChains) if (c !== cur && c.fade) {
      c.fade.gain.cancelScheduledValues(0);
      c.fade.gain.value = 1;
    }
    am = null;`);
// SoundCloud seeks (and switches songs) by starting a new <audio> at the new place and dropping the
// old one once the new one plays. On desktop its own audio graph fades the old one out; on iPhone
// each element has its own chain, so both were heard for a few seconds. The moment one starts
// playing, every other song element is silenced.
patch("  document.addEventListener(\"play\", e => adopt(e.target), true);", `  document.addEventListener("play", e => adopt(e.target), true);
  document.addEventListener("playing", e => {
    const el = e.target, own = chains.get(el);
    if (!own) return;
    for (const c of allChains) {
      if (!c.el || c.el === el || c.el.paused || !c.fade) continue;
      c.fade.gain.cancelScheduledValues(0);
      c.fade.gain.value = 0;
      c.silenced = true;
    }
    if (own.silenced && !am) {
      own.silenced = false;
      own.fade.gain.cancelScheduledValues(0);
      own.fade.gain.value = 1;
    }
  }, true);`);
// Seeking from the phone's slider: the old place goes quiet at once (instead of playing on until
// SoundCloud's audio at the new place is ready); sound comes back when the new place plays.
patch("  V.outNode = () => cur && cur.pre;", `  V.outNode = () => cur && cur.pre;
  V.seekMute = () => {
    const c = cur;
    if (!c || !c.fade || am) return false;
    const t = c.ctx.currentTime;
    c.fade.gain.cancelScheduledValues(t);
    c.fade.gain.setValueAtTime(c.fade.gain.value, t);
    c.fade.gain.linearRampToValueAtTime(0, t + .04);
    c.silenced = true;
    const el = c.el;
    const back = () => {
      if (el) el.removeEventListener("seeked", onSeeked);
      if (!c.silenced || cur !== c || am) return;
      c.silenced = false;
      const t2 = c.ctx.currentTime;
      c.fade.gain.cancelScheduledValues(t2);
      c.fade.gain.setValueAtTime(0, t2);
      c.fade.gain.linearRampToValueAtTime(1, t2 + .12);
    };
    const onSeeked = () => setTimeout(back, 60);
    if (el) el.addEventListener("seeked", onSeeked);
    setTimeout(back, 6e3);
    return true;
  };`);
// The mixer's own look-up of the next song's stream marks itself, so a downloaded song's link isn't
// answered with its file (web/page.js), which the mixer can't fetch.
patch("${tc.url}${tc.url.includes(\"?\") ? \"&\" : \"?\"}client_id=${cid}&track_authorization=${a.track_authorization}", "${tc.url}${tc.url.includes(\"?\") ? \"&\" : \"?\"}client_id=${cid}&track_authorization=${a.track_authorization}&ct_mix=1");
// The handover on iPhone: no fine sync by comparing the audio (it measured nonsense here, e.g. "32.88 s
// off", and jumped around). SoundCloud's copy is put at the mix's place once by its clock, then a short
// crossfade hands over.
patch("    if (!e || e.paused || e.seeking || e.readyState < 3) return true;\n    if (!am.rateSet) {", `    if (!e || e.paused || e.seeking || e.readyState < 3) return true;
    if (!am.placed) {
      am.placed = true;
      const ours = am.songPos(g);
      if (Math.abs(e.currentTime - ours) > .25) {
        am.jumpAt = now;
        xlog(\`automix: placing SoundCloud's copy at \${ours.toFixed(2)}s (was \${e.currentTime.toFixed(2)}s)\`);
        e.currentTime = ours + .1;
        return true;
      }
    }
    amCleanup("Automix: done", true);
    return true;
    if (!am.rateSet) {`);
// The offline library has no SoundCloud app key; its stand-in is "offline" (the page announces it with a
// request the engine can miss when it starts a moment later on iPhone).
patch("const getClientId = () => clientId ||", "const getClientId = () => (location.protocol === \"ctoffline:\" ? \"offline\" : \"\") || clientId ||");
// Never keep jumping: after two corrections the mix finishes where it is.
patch("    if (Math.abs(d) > 1.2) {\n      xlog(", "    if (Math.abs(d) > 1.2 && (am.jumps = (am.jumps || 0) + 1) > 2) {\n      amCleanup(\"Automix: done (couldn't line up exactly)\", false);\n      return true;\n    }\n    if (Math.abs(d) > 1.2) {\n      xlog(");
// On iPhone, MediaSource audio reaches Web Audio as silence (WebKit), so the engine leaves blob:
// streams alone, except the songs web/page.js turned into plain files (window.__ctFileBlobs).
patch(`    if (!src || /^(blob|data):/.test(src) || el.crossOrigin) return false;`, `    if (/^blob:/.test(src) && !(window.__ctFileBlobs && window.__ctFileBlobs.has(src))) return true;
    if (!src || /^data:/.test(src) || el.crossOrigin) return false;`);
// On iPhone the engine joins every song as it starts (a pass-through when no effect is on). Joining
// a song that's already playing makes WebKit re-route its audio, which stalls it for a moment.
patch("const active = () => V.on || V.fade > 0;", "const active = () => true;");
// Automix/crossfade: read just the start of the next song by streaming it, instead of a Range
// request (which Safari may send as a CORS preflight that the CDN doesn't answer).
patch("await (await get(url, { headers: { Range: `bytes=0-${Math.round(need * 2e4 + 6e4)}` } })).arrayBuffer()", "await headBytes(url, Math.round(need * 2e4 + 6e4))");
patch("  async function hlsHead(url, secs) {", `  async function headBytes(url, n) {
    const res = await get(url);
    // The start of an HLS song, already made into its own small file by web/page.js: all of it.
    if (/^blob:/.test(url)) return res.arrayBuffer();
    if (!res.body || !res.body.getReader) return (await res.arrayBuffer()).slice(0, n);
    const reader = res.body.getReader(), parts = [];
    let got = 0;
    while (got < n) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
    }
    reader.cancel().catch(() => {});
    const out = new Uint8Array(Math.min(got, n));
    let o = 0;
    for (const p of parts) {
      const take = Math.min(p.length, out.length - o);
      out.set(p.subarray(0, take), o);
      o += take;
      if (o >= out.length) break;
    }
    return out.buffer;
  }
  async function hlsHead(url, secs) {`);
// Apple's decoder handles MP3 everywhere but not always fragmented MP4 (HLS AAC): prefer MP3 streams.
patch(`      if (f.protocol === "hls" && /mp4/.test(mime)) return /160/.test(t.preset || "") ? 1 : 3;
      if (f.protocol === "hls" && /mpeg/.test(mime)) return 2;`, `      if (f.protocol === "hls" && /mp4/.test(mime)) return /160/.test(t.preset || "") ? 2 : 3;
      if (f.protocol === "hls" && /mpeg/.test(mime)) return 1;`);
// Crossfade/Automix only mix into a song SoundCloud plays as a file (an MP3, or an HLS song web/page.js
// joins into one); a song on MediaSource (protected streams) can't be heard or lined up with, so before
// one of those the current song just fades out.
patch("    if (nx && nx.sound) return nx.sound;", "    if (nx && nx.sound) return (attrs(nx.sound).media && attrs(nx.sound).media.transcodings || []).some(t => t && t.format && t.format.protocol === \"progressive\" && !t.snipped) ? nx.sound : null;");
patch("Downloads are encrypted (AES-256) with a key locked to your Windows account, so they only play inside Cloudtune on this PC.", "Downloads are saved as audio files in the Files app (On My iPhone › Cloudtune), so you can play, share or delete them there too.");

const shim = read(path.join(WEB, "shim.js"));
const css = FONT_CSS + read(path.join(SRC, "theme.css")) + "\n" + read(path.join(WEB, "ios.css")) + "\n" + read(path.join(WEB, "mobile.css")) + "\n" + read(path.join(WEB, "app.css"));
const boot = shim.replace("__CT_CSS__", () => JSON.stringify(css)).replace("/*__CT_PRELOAD__*/", () => preload).replace("/*__CT_MOBILE__*/", () => read(path.join(WEB, "mobile.js"))).replace("/*__CT_APP__*/", () => read(path.join(WEB, "app.js")));
fs.writeFileSync(path.join(OUT, "boot.js"), boot);

// frameScript() straight from main.js.
const main = read(path.join(SRC, "main.js"));
const fsStart = main.indexOf("function frameScript(");
const fsEnd = main.indexOf("\n}\n", fsStart);
if (fsStart < 0 || fsEnd < 0) throw new Error("frameScript not found in main.js");
const frameScript = main.slice(fsStart, fsEnd + 2);
const frame = read(path.join(WEB, "frame.js"))
  .replace("__CT_FONT_CSS__", () => JSON.stringify(FONT_CSS))
  .replace("__CT_FRAME_CSS__", () => JSON.stringify(read(path.join(SRC, "frame.css"))))
  .replace("__CT_FRAME_SCRIPT__", () => "(" + frameScript + ")");
fs.writeFileSync(path.join(OUT, "frame.js"), frame);

// An always-increasing build number (UTC date and time): Info.plist, and page.js remembers which
// audio modes failed per build, so every update retries the best one.
const BUILD = new Date().toISOString().replace(/\D/g, "").slice(0, 12);
fs.writeFileSync(path.join(OUT, "page.js"), read(path.join(WEB, "page.js")).replace("__CT_BUILD__", () => JSON.stringify(BUILD)));
fs.copyFileSync(path.join(WEB, "main-ios.js"), path.join(OUT, "main.js"));
// The offline library's songs, artwork and stream links come from its own origin (ctoffline://app/…),
// so their sound reaches Cloudtune's audio engine (Dynamic volume, Automix) on iPhone.
{
  let html = read(path.join(SRC, "offline.html"));
  for (const k of [ "audio", "art", "stream" ]) {
    if (!html.includes(`ctoffline://${k}/`)) throw new Error("offline.html: no ctoffline://" + k + "/");
    html = html.split(`ctoffline://${k}/`).join(`ctoffline://app/${k}/`);
  }
  // The app installs Cloudtune's audio engine (equalizer, Dynamic volume, Automix) and reads
  // diagnostics by running code in the page; the page's security policy has to allow that (Electron's
  // executeJavaScript isn't bound by it, WebKit's page eval is).
  if (!html.includes("script-src 'self' 'unsafe-inline' blob:;")) throw new Error("offline.html: CSP changed");
  html = html.replace("script-src 'self' 'unsafe-inline' blob:;", "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:;");
  fs.writeFileSync(path.join(OUT, "offline.html"), html);
}

const pkg = JSON.parse(read(path.join(ROOT, "package.json")));
const plist = read(path.join(__dirname, "Info.plist.in")).split("@VERSION@").join(pkg.version)
  .split("@BUILD@").join(BUILD);
fs.writeFileSync(path.join(__dirname, "Resources", "Info.plist"), plist);

// Syntax-check what was generated.
const vm = require("vm");
for (const f of [ "boot.js", "frame.js", "page.js", "main.js" ]) new vm.Script(read(path.join(OUT, f)), { filename: f });
console.log("web resources built, version " + pkg.version);
