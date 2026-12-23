// Cloudtune for iPhone: the phone layout. Runs after preload.js (same script world) and only
// works through the DOM Cloudtune builds, so the desktop code stays untouched:
// - a bottom tab bar (Home, Search, Library, Downloads, Settings) replaces the sidebar,
// - the player bar becomes a mini player; tapping it opens Now Playing,
// - Now Playing gets the equalizer, dynamic volume and download buttons from the player bar.
(() => {
  if (window.__ctMobile || window !== top) return;
  window.__ctMobile = true;
  // At document start there may be no <html> element yet.
  const start = () => {
  const d = document.documentElement;
  const $ = (s, r = document) => r.querySelector(s);
  // The screen's size, not the page's: at the very start the page can still be desktop-wide.
  const phone = () => window.__ctForceMobile || (matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600);
  const isOffline = () => location.protocol === "ctoffline:" || d.classList.contains("ct-offline");

  function syncClass() {
    const on = phone();
    d.classList.toggle("ct-mobile", on);
    // The sidebar is a full-screen sheet on phones, so it never uses its collapsed (icons only) form.
    if (on && d.classList.contains("ct-collapsed")) d.classList.remove("ct-collapsed");
  }
  new MutationObserver(() => {
    if (d.classList.contains("ct-mobile") && d.classList.contains("ct-collapsed")) d.classList.remove("ct-collapsed");
    if (!d.classList.contains("ct-mobile") && phone()) d.classList.add("ct-mobile");
    if (window.__ctMarkTab) window.__ctMarkTab();
  }).observe(d, { attributes: true, attributeFilter: [ "class" ] });
  addEventListener("resize", syncClass);
  syncClass();

  // Tab icons are taken from Cloudtune's own sidebar, so they match the theme's icon set.
  const icon = sel => {
    const s = $(sel);
    return s ? s.outerHTML : "";
  };
  const TABS = [
    { id: "home", label: "Home", href: "/discover", icon: () => icon('#ct-sidebar [data-ct-href="/discover"] svg') },
    { id: "search", label: "Search", icon: () => icon('#ct-sidebar [data-ct-href="/search"] svg') },
    { id: "library", label: "Library", icon: () => icon("#ct-sidebar .ct-lib-title svg") },
    { id: "downloads", label: "Downloads", icon: () => icon('#ct-sidebar [data-ct-act="offline"] svg') },
    { id: "settings", label: "Settings", icon: () => icon('#ct-sidebar [data-ct-act="settings"] svg') }
  ];

  function buildTabs() {
    if ($("#ct-tabs") || !$("#ct-sidebar")) return;
    const nav = document.createElement("nav");
    nav.id = "ct-tabs";
    nav.innerHTML = TABS.map(t => `<button type="button" data-tab="${t.id}">${t.icon()}<span>${t.label}</span></button>`).join("");
    nav.addEventListener("click", e => {
      const b = e.target.closest("[data-tab]");
      if (!b) return;
      const tab = b.dataset.tab;
      // Settings again while in a section: back to the list, as in iOS.
      if (tab === "settings" && d.classList.contains("ct-settings-open")) {
        setRoot(true);
        markTab();
        return;
      }
      // Switching tabs closes whatever covers the screen (Settings, Now Playing, the equalizer),
      // as in any iOS app.
      const covered = d.classList.contains("ct-settings-open") || d.classList.contains("ct-np-open");
      if (tab !== "settings" && d.classList.contains("ct-settings-open")) clickHidden("#ct-settings .ct-close");
      if (d.classList.contains("ct-np-open")) clickHidden('#ct-np [data-np="close"]');
      const eq = $("#ct-eq.show");
      if (eq) eq.classList.remove("show");
      // The phone interface (app.js) has its own Home, Search and Library.
      if (window.__ctmTab && window.__ctmTab(tab, covered)) {
        closeLibrary();
        markTab();
        return;
      }
      if (tab !== "library") closeLibrary();
      // On the offline library, Home and Search go back to SoundCloud whenever there's internet.
      if ((tab === "home" || tab === "search") && isOffline()) {
        e.preventDefault();
        e.stopPropagation();
        if (navigator.onLine && goOnline()) return;
        if (tab === "home") location.hash = "dl=all";
        else openSearch();
        return;
      }
      if (tab === "home") return clickHidden('#ct-sidebar [data-ct-href="/discover"]');
      if (tab === "search") return openSearch();
      if (tab === "library") return d.classList.contains("ct-lib-open") ? closeLibrary() : openLibrary();
      if (tab === "downloads") {
        if (isOffline()) location.hash = "dl=all";
        else clickHidden('#ct-sidebar [data-ct-act="offline"]');
        return;
      }
      if (tab === "settings") clickHidden('#ct-sidebar [data-ct-act="settings"]');
    });
    document.body.appendChild(nav);
    markTab();
  }

  const goOnline = () => {
    if (typeof ipcRenderer === "undefined") return false;
    ipcRenderer.invoke("ct:open-online").catch(() => {});
    return true;
  };
  const clickHidden = sel => {
    const el = $(sel);
    if (el) el.click();
  };

  function openSearch() {
    const input = $(".headerSearch__input");
    if (!input) return;
    d.classList.add("ct-search-open");
    input.focus();
    input.select();
    markTab();
  }
  document.addEventListener("focusout", e => {
    if (e.target.matches && e.target.matches(".headerSearch__input")) setTimeout(() => {
      d.classList.remove("ct-search-open");
      markTab();
    }, 150);
  });

  function openLibrary() {
    d.classList.add("ct-lib-open");
    const list = $("#ct-sidebar .ct-lib-list");
    if (list) list.scrollTop = 0;
    markTab();
  }
  function closeLibrary() {
    if (!d.classList.contains("ct-lib-open")) return;
    d.classList.remove("ct-lib-open");
    markTab();
  }
  // Picking something in the library sheet goes there and closes the sheet.
  document.addEventListener("click", e => {
    if (e.target.closest && e.target.closest("#ct-sidebar [data-ct-href], #ct-sidebar [data-ct-act]:not([data-ct-act=collapse])")) setTimeout(closeLibrary, 0);
  }, true);

  window.__ctMarkTab = () => markTab();
  function markTab() {
    const nav = $("#ct-tabs");
    if (!nav) return;
    const p = location.pathname;
    const shellTab = window.__ctmCurrentTab ? window.__ctmCurrentTab() : "";
    let cur = d.classList.contains("ct-settings-open") ? "settings" : shellTab ? shellTab : d.classList.contains("ct-lib-open") ? "library" : d.classList.contains("ct-search-open") || /^\/search/.test(p) ? "search" : isOffline() ? "downloads" : /^\/discover\/?$|^\/$/.test(p) ? "home" : "";
    for (const b of nav.querySelectorAll("[data-tab]")) b.classList.toggle("on", b.dataset.tab === cur);
    syncNativeTabs(cur);
  }
  addEventListener("popstate", () => setTimeout(markTab, 50));
  addEventListener("hashchange", markTab);
  for (const k of [ "pushState", "replaceState" ]) {
    const orig = history[k];
    history[k] = function () {
      const r = orig.apply(this, arguments);
      setTimeout(markTab, 50);
      return r;
    };
  }

  // Mini player: tapping anywhere but its buttons opens Now Playing.
  document.addEventListener("click", e => {
    // Only real taps: Cloudtune seeks by dispatching synthetic clicks on the timeline inside this bar.
    if (!e.isTrusted || !d.classList.contains("ct-mobile")) return;
    const bar = e.target.closest && e.target.closest(".playControls");
    if (!bar || e.target.closest("button, [role=button], .playControls__play, .playControls__next, .playControls__prev")) return;
    e.preventDefault();
    e.stopPropagation();
    clickHidden(".playControls .ct-np-btn");
  }, true);

  // Now Playing: the player bar's extra buttons, as a row under the controls.
  const EXTRAS = [
    { sel: ".ct-eq-btn", label: "Equalizer" },
    { sel: ".ct-vol-btn", label: "Dynamic volume" },
    { sel: ".ct-dl-btn", label: "Download" }
  ];
  function buildNpExtras() {
    const np = $("#ct-np");
    if (!np || $(".ct-np-more", np)) return;
    // Devices (Cloudtune on your computer), left of the lyrics button.
    const top = $(".ct-np-top", np), lyr = $(".ct-np-lyrbtn", np);
    if (top && lyr && !$(".ct-np-devbtn", top)) {
      const dv = document.createElement("button");
      dv.type = "button";
      dv.className = "ct-icon-btn ct-np-devbtn";
      dv.setAttribute("aria-label", "Devices");
      dv.innerHTML = '<svg viewBox="0 0 256 256" fill="currentColor"><path d="M224,72H208V64a24,24,0,0,0-24-24H40A24,24,0,0,0,16,64v96a24,24,0,0,0,24,24H152v8a24,24,0,0,0,24,24h48a24,24,0,0,0,24-24V96A24,24,0,0,0,224,72ZM40,168a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H184a8,8,0,0,1,8,8v8H176a24,24,0,0,0-24,24v72Zm192,24a8,8,0,0,1-8,8H176a8,8,0,0,1-8-8V96a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8Zm-96,16a8,8,0,0,1-8,8H88a8,8,0,0,1,0-16h40A8,8,0,0,1,136,208Zm80-96a8,8,0,0,1-8,8H192a8,8,0,0,1,0-16h16A8,8,0,0,1,216,112Z"/></svg>';
      dv.addEventListener("click", e => {
        e.stopPropagation();
        if (window.__ctmDevices) window.__ctmDevices();
      });
      top.insertBefore(dv, lyr);
    }
    const left = $(".ct-np-left", np);
    if (!left) return;
    const row = document.createElement("div");
    row.className = "ct-np-more";
    for (const x of EXTRAS) {
      const src = $(".playControls " + x.sel);
      if (!src) continue;
      const b = document.createElement("button");
      b.type = "button";
      // Same classes as the original, so Cloudtune's styles and "click outside" logic apply.
      b.className = src.className + " ct-np-x";
      b.innerHTML = src.innerHTML + `<span>${x.label}</span>`;
      b.addEventListener("click", e => {
        e.stopPropagation();
        src.click();
        setTimeout(syncExtras, 60);
      });
      b.dataset.src = x.sel;
      row.appendChild(b);
    }
    left.appendChild(row);
    syncExtras();
  }
  // Mirror on/progress state from the player bar buttons.
  function syncExtras() {
    for (const b of document.querySelectorAll("#ct-np .ct-np-x")) {
      const src = $(".playControls " + b.dataset.src);
      if (!src) continue;
      const keep = [ ...b.classList ].filter(c => c === "ct-np-x");
      b.className = src.className + " " + keep.join(" ");
      const ring = src.querySelector(".d-ring"), mine = b.querySelector(".d-ring");
      if (ring && mine) mine.setAttribute("style", ring.getAttribute("style") || "");
    }
  }
  setInterval(() => {
    if (d.classList.contains("ct-np-open")) syncExtras();
  }, 500);

  // Now Playing's seek bar is the system slider (UISlider, Liquid Glass on iOS 26), laid by the app
  // exactly over Cloudtune's bar. The page reports where the bar is and the progress; the app
  // reports scrubbing and the final position back through window.__ctNativeSlider.
  const bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ct;
  const toSec = t => String(t || "").split(":").reduce((a, v) => a * 60 + (+v || 0), 0);
  const fmt = s => {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  };
  let sliderSent = "", scrubbing = false;
  function syncSlider() {
    if (!bridge) return;
    const np = $("#ct-np"), bar = np && $(".ct-np-bar", np);
    const show = !!bar && d.classList.contains("ct-mobile") && d.classList.contains("ct-np-open") && !document.hidden &&
      !$("#ct-eq.show") && !$("#ctm-devices.show, #ctm-sheet.show") && !d.classList.contains("ct-settings-open") && !d.classList.contains("ct-np-dragging") && getComputedStyle(np).visibility === "visible";
    d.classList.toggle("ct-native-slider", show);
    let msg;
    if (show) {
      const r = bar.getBoundingClientRect();
      const fill = parseFloat(($(".ct-np-fill", np) || {}).style?.width) || 0;
      const dur = toSec(($(".ct-np-dur", np) || {}).textContent);
      // The accent may be a color-mix(); let the browser resolve it to rgb() for the app.
      let probe = $("#ct-accent-probe");
      if (!probe) {
        probe = document.createElement("i");
        probe.id = "ct-accent-probe";
        probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;color:var(--ct-accent)";
        document.body.appendChild(probe);
      }
      const accent = getComputedStyle(probe).color;
      msg = { t: "slider", show: true, rect: { x: r.left, y: r.top, w: r.width, h: r.height }, value: Math.max(0, Math.min(1, fill / 100)), color: accent, enabled: dur > 0 };
    } else msg = { t: "slider", show: false };
    const key = JSON.stringify(msg);
    if (key === sliderSent) return;
    sliderSent = key;
    bridge.postMessage(msg).catch(() => {});
  }
  // The same seek Cloudtune does: a click on SoundCloud's timeline at that fraction.
  function seekTo(frac) {
    const w = $(".playbackTimeline__progressWrapper");
    if (!w) return;
    const r = w.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, clientX: r.left + r.width * Math.max(0, Math.min(1, frac)), clientY: r.top + r.height / 2, button: 0, view: window };
    w.dispatchEvent(new MouseEvent("mousedown", opts));
    document.dispatchEvent(new MouseEvent("mousemove", opts));
    document.dispatchEvent(new MouseEvent("mouseup", opts));
    w.dispatchEvent(new MouseEvent("click", opts));
  }
  // Seeking to a time (seconds), for a song moved here from another device.
  window.__ctmSeekSec = secs => {
    const m = /(\d+:)?\d+:\d\d(?!.*\d:\d)/.exec(($(".playbackTimeline__duration") || {}).textContent || "");
    const dur = m ? toSec(m[0]) : 0;
    if (dur && secs > 0) seekTo(Math.min(.99, secs / dur));
  };
  window.__ctNativeSlider = (kind, value) => {
    const np = $("#ct-np");
    if (!np) return;
    const dur = toSec(($(".ct-np-dur", np) || {}).textContent);
    const fill = $(".ct-np-fill", np), passed = $(".ct-np-passed", np);
    if (kind === "scrub") {
      scrubbing = true;
      np.classList.add("ct-seeking", "ct-scrubbing");
      if (fill) fill.style.width = value * 100 + "%";
      if (passed) passed.dataset.scrub = fmt(value * dur);
    } else if (kind === "seek") {
      if (fill) fill.style.width = value * 100 + "%";
      // Playing on the PC: the PC seeks.
      if (!(window.__ctOut && window.__ctOut.seekFrac(value))) {
        bridge.postMessage({ t: "page", code: "window.__ctVol && window.__ctVol.seekMute ? window.__ctVol.seekMute() : false" }).catch(() => {});
        seekTo(value);
      }
      setTimeout(() => {
        scrubbing = false;
        np.classList.remove("ct-seeking", "ct-scrubbing");
      }, 400);
    }
  };
  setInterval(() => scrubbing || syncSlider(), 120);
  document.addEventListener("visibilitychange", syncSlider);

  // The system tab bar (iPhone app): taps run the same actions as Cloudtune's own tabs, which stay
  // in the page hidden; the page tells the app which tab is current and when Now Playing hides it.
  window.__ctNativeInset = (tabs, bottom, top) => {
    if (top > 0) d.style.setProperty("--ct-status", Math.round(top) + "px");
    if (!(tabs > 0)) return;
    d.classList.add("ct-native-tabs");
    d.style.setProperty("--ct-tabs", Math.round(tabs) + "px");
    d.style.setProperty("--ct-safe-bottom", Math.round(bottom || 0) + "px");
  };
  window.__ctNativeTab = id => clickHidden(`#ct-tabs [data-tab="${id}"]`);
  if (bridge) bridge.postMessage({ t: "tabs-inset" }).then(r => r && window.__ctNativeInset(r.tabs, r.bottom, r.top)).catch(() => {});
  let nativeTab = "", pageTab = "home", barHidden = null;
  function syncNativeTabs(cur) {
    if (!bridge || !d.classList.contains("ct-native-tabs")) return;
    if (/^(home|search|downloads)$/.test(cur) && !d.classList.contains("ct-search-open")) pageTab = cur;
    const tab = cur || pageTab;
    if (tab !== nativeTab) {
      nativeTab = tab;
      bridge.postMessage({ t: "tab", id: tab }).catch(() => {});
    }
    const hide = d.classList.contains("ct-np-open") || d.classList.contains("ctm-devsheet") || d.classList.contains("ctm-wrapped");
    if (hide !== barHidden) {
      barHidden = hide;
      bridge.postMessage({ t: "tabbar", hidden: hide }).catch(() => {});
    }
  }

  // ---- Feel: haptics and gestures, like a native player ----
  let lastHaptic = 0;
  const haptic = style => {
    const now = Date.now();
    if (!bridge || style === "selection" && now - lastHaptic < 45) return;
    lastHaptic = now;
    bridge.postMessage({ t: "haptic", style }).catch(() => {});
  };
  const HAPTIC_TAP = ".playControls__play, .playControls__next, .playControls__prev, [data-np], .ct-np-x, .sc-button-like, .sc-button-play, .playButton, #ct-eq button, .ct-toggle, .ct-chips button, [data-ct-filter], .ct-rail button, .ct-m-sethead button, #ct-tabs [data-tab]";
  document.addEventListener("click", e => {
    if (!e.isTrusted || !d.classList.contains("ct-mobile") || !e.target.closest) return;
    const t = e.target.closest(HAPTIC_TAP);
    if (t) haptic(t.matches('[data-np="toggle"], .playControls__play, .sc-button-play, .playButton') ? "medium" : "light");
  }, true);
  document.addEventListener("input", e => {
    if (e.isTrusted && e.target.type === "range") haptic("selection");
  }, true);

  // Now Playing: drag down to dismiss (from anywhere but the controls and the lyrics while scrolled).
  // The mini player: swipe up to open it.
  {
    let np = null, sy = 0, dy = 0, t0 = 0, mode = "";
    document.addEventListener("touchstart", e => {
      mode = "";
      if (e.touches.length !== 1 || !d.classList.contains("ct-mobile")) return;
      const t = e.target;
      sy = e.touches[0].clientY;
      dy = 0;
      t0 = Date.now();
      np = $("#ct-np");
      if (np && d.classList.contains("ct-np-open")) {
        const main = $(".ct-np-main", np);
        if (t.closest("button, a, input, .ct-np-bar, #ct-eq") || main && main.scrollTop > 0 || t.closest(".ct-lyr") && $(".ct-lyr", np).scrollTop > 0) return;
        mode = "np";
      } else if (t.closest(".playControls") && !t.closest("button")) mode = "mini";
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (!mode) return;
      dy = e.touches[0].clientY - sy;
      if (mode === "np" && dy > 6) {
        if (!np.classList.contains("ct-np-drag")) {
          np.classList.add("ct-np-drag");
          d.classList.add("ct-np-dragging");
          syncSlider();
        }
        np.style.transform = `translateY(${dy}px)`;
      }
    }, { passive: true });
    const end = () => {
      if (!mode) return;
      const m = mode, quick = Date.now() - t0 < 300;
      mode = "";
      if (m === "mini") {
        if (dy < -40) {
          haptic("light");
          clickHidden(".playControls .ct-np-btn");
        }
        return;
      }
      const dismiss = dy > 150 || quick && dy > 60;
      np.classList.remove("ct-np-drag");
      np.style.transform = "";
      d.classList.remove("ct-np-dragging");
      if (dismiss) {
        haptic("light");
        clickHidden('#ct-np [data-np="close"]');
      }
    };
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });
  }

  // Settings › Account: signing in opens the app's sign-in sheet.
  document.addEventListener("click", e => {
    if (e.target.closest && e.target.closest("#ct-settings [data-ct-signin]") && bridge) bridge.postMessage({ t: "signin" }).catch(() => {});
  }, true);

  // Tell the app Cloudtune has started (it hides its launch screen), with how long the page took.
  let readySent = false;
  function sendReady() {
    if (readySent || !bridge) return;
    readySent = true;
    const t = performance.timing || {}, at = k => t[k] && t.navigationStart ? ((t[k] - t.navigationStart) / 1000).toFixed(1) + "s" : "?";
    const info = `Cloudtune started in the page (${location.protocol === "ctoffline:" ? "offline library" : location.pathname}): server answered ${at("responseStart")}, page parsed ${at("domContentLoadedEventEnd")}, ready ${(performance.now() / 1000).toFixed(1)}s`;
    bridge.postMessage({ t: "ready", info }).catch(() => {});
    // What's on screen a moment later (for the log, if the screen ever stays black).
    setTimeout(() => {
      const el = document.elementFromPoint(innerWidth / 2, innerHeight / 3);
      const what = el ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + "." + String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).split(" ").slice(0, 2).join(".") : "nothing";
      bridge.postMessage({ t: "log", text: `on screen after start: ${what}; page ${innerWidth}x${innerHeight}; ${[ ...d.classList ].filter(c => /^(ct-mobile|ctm-|ct-native|ct-np-open|ct-settings-open|ct-lib-open|ct-search-open)/.test(c)).join(" ")}` }).catch(() => {});
    }, 3000);
  }

  // Settings gets a fixed header with Done; Cloudtune's own close button floats inside the
  // scrolling pane, where it can end up clipped on a phone.
  // Settings on a phone, like iOS Settings: a list of sections; each opens as its own page with a
  // back arrow and its name.
  function buildSetHead() {
    const modal = $("#ct-settings .ct-modal");
    if (!modal || $(".ct-m-sethead", modal)) return;
    const head = document.createElement("div");
    head.className = "ct-m-sethead";
    head.innerHTML = '<button type="button" class="ct-m-back" aria-label="Back"><svg viewBox="0 0 256 256"><path d="M165.66,202.34a8,8,0,0,1-11.32,11.32l-80-80a8,8,0,0,1,0-11.32l80-80a8,8,0,0,1,11.32,11.32L91.31,128Z"/></svg></button><b></b><span></span>';
    head.querySelector(".ct-m-back").addEventListener("click", () => setRoot(true));
    modal.prepend(head);
    modal.addEventListener("click", e => {
      const b = e.target.closest(".ct-rail button[data-tab]");
      if (!b) return;
      setTimeout(() => {
        head.querySelector("b").textContent = b.textContent.trim();
        setRoot(false);
        const p = $("#ct-settings .ct-pane");
        if (p) p.scrollTop = 0;
      }, 0);
    });
    if (d.classList.contains("ct-settings-open")) setRoot(true);
  }
  const setRoot = on => {
    const s = $("#ct-settings");
    if (s) s.classList.toggle("ct-m-root", on);
  };
  // Opening Settings always starts at the list.
  let setWasOpen = false;
  new MutationObserver(() => {
    const open = d.classList.contains("ct-settings-open");
    if (open && !setWasOpen) setRoot(true);
    setWasOpen = open;
  }).observe(d, { attributes: true, attributeFilter: [ "class" ] });

  // Hardware back-swipe or a tap on the dimmed area closes sheets.
  document.addEventListener("click", e => {
    if (d.classList.contains("ct-lib-open") && !e.target.closest("#ct-sidebar, #ct-tabs")) closeLibrary();
  }, true);

  const tick = () => {
    syncClass();
    buildTabs();
    buildNpExtras();
    buildSetHead();
    markTab();
    if ($("#ct-sidebar")) sendReady();
  };
  // Cloudtune adds its sidebar and Now Playing view straight to <body>.
  const watch = () => {
    tick();
    new MutationObserver(() => {
      if (!$("#ct-tabs") && $("#ct-sidebar")) buildTabs();
      if ($("#ct-np") && !$("#ct-np .ct-np-more")) buildNpExtras();
      if ($("#ct-settings") && !$("#ct-settings .ct-m-sethead")) buildSetHead();
      if ($("#ct-sidebar")) sendReady();
    }).observe(document.body, { childList: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(watch, 0));
  else watch();
  setInterval(markTab, 1500);
  };
  if (document.documentElement) start();
  else {
    const t = setInterval(() => {
      if (!document.documentElement) return;
      clearInterval(t);
      start();
    }, 5);
  }
})();
