// Cloudtune for iOS: themes SoundCloud's own iframes (soundcloud.com/n/...), as main.js
// themeFrames() does on desktop. Runs in Cloudtune's script world in every subframe.
(() => {
  if (window === top || window.__ctFrame) return;
  if (location.hostname !== "soundcloud.com" || !location.pathname.startsWith("/n/") || location.pathname.startsWith("/n/embeds")) return;
  window.__ctFrame = true;
  const H = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ct;
  if (!H) return;
  const FONT_CSS = __CT_FONT_CSS__, FRAME_CSS = __CT_FRAME_CSS__;
  const frameScript = __CT_FRAME_SCRIPT__;
  let last = "";
  const sync = async () => {
    const v = await H.postMessage({ t: "frame" }).catch(() => null);
    if (!v) return;
    const key = v.vars + "|" + v.still;
    if (key === last) return;
    last = key;
    frameScript(FONT_CSS + `:root{${v.vars}}` + FRAME_CSS, !!v.still, key);
  };
  sync();
  setInterval(sync, 2500);
})();
