/* MOKE kit v1 (Dec 2026). Intro plays in full, no skip. Then the app settles in under it.
   Use: MokeKit.intro({ready: promise|fn})  (auto-runs on load unless data-mk-intro="manual" on <html>)
        MokeKit.reveal(selectorOrNodes, kind)   MokeKit.count(el)   MokeKit.shrink(el)
        MokeKit.busy(btn) / MokeKit.done(btn) / MokeKit.shake(el) / MokeKit.pop(el) / MokeKit.toast(text)
        MokeKit.menu(anchor, {title, sub, items:[{icon,label,on,checked,danger,sep}]})
        MokeKit.music(fn)  starts an app's music by itself after the intro (and again on the first touch if the browser held the sound back)
        window.mkMuted = () => true  tells the kit this person turned sound off, so the star stays quiet
        MokeKit.loading(title, sub) -> {done()}   MokeKit.hold(el, ms, cb)   MokeKit.slide(el, cb) */
(function(){
  if (window.MokeKit) return;
  var d = document, RM = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var STAR = "M0 -9 L2.4 -2.6 L9 -2.2 L3.8 2 L5.6 8.6 L0 4.8 L-5.6 8.6 L-3.8 2 L-9 -2.2 L-2.4 -2.6Z";
  var ARC = "M40 96 C 110 10, 250 4, 318 34";
  var INTRO_MS = 3100, FADE_MS = 750, MAX_WAIT = 7000;

  function el(tag, attrs, html){ var n = d.createElement(tag); for (var k in attrs||{}) n.setAttribute(k, attrs[k]); if (html != null) n.innerHTML = html; return n; }

  /* ---------- Sound (22 Dec 2026): the star's shing, and music that starts by itself ---------- */
  var RAC = window.AudioContext || window.webkitAudioContext, ctxs = [], kc = null, woke = false, waiting = [];
  // every sound engine the app opens is remembered, so the very first touch anywhere can wake it (phones hold sound back until then)
  if (RAC && !RAC.mkWrapped) try {
    var WAC = function(o){ var c = o ? new RAC(o) : new RAC(); ctxs.push(c); return c; };
    WAC.prototype = RAC.prototype; WAC.mkWrapped = true; window.AudioContext = window.webkitAudioContext = WAC;
  } catch(e){}
  function wake(){
    ctxs.forEach(function(c){ if (c.state === "suspended" && !c.mkRan) try { var p = c.resume(); p && p.catch && p.catch(function(){}); } catch(e){} if (c.state === "running") c.mkRan = true; });
    if (woke) return; woke = true;
    var w = waiting; waiting = []; w.forEach(function(f){ try { f(); } catch(e){} });
    setTimeout(function(){ if (!ctxs.length || ctxs.every(function(c){ return c.state !== "suspended"; })) GEST.forEach(function(t){ window.removeEventListener(t, wake, true); }); else woke = false; }, 600);
  }
  var GEST = ["touchend", "pointerup", "click", "keydown"];
  GEST.forEach(function(t){ window.addEventListener(t, wake, true); });
  function music(fn){
    var go = function(){ try { fn(); } catch(e){} };
    if (d.getElementById("mk-intro") || (introState && !introState.over)) window.addEventListener("mk-intro-done", go, {once:true}); else setTimeout(go, 0);
    waiting.push(function(){ if (!d.getElementById("mk-intro")) go(); });
  }
  // an original little bell: a breath of air, then glassy notes that ring and shimmer away
  function shingOn(c, out, t){
    var hp = c.createBiquadFilter(), m = c.createGain(), dl = c.createDelay(.5), fb = c.createGain(); hp.type = "highpass"; hp.frequency.value = 1100; m.gain.value = .3;
    dl.delayTime.value = .13; fb.gain.value = .3; hp.connect(m); m.connect(out); m.connect(dl); dl.connect(fb); fb.connect(dl); fb.connect(out);
    var n = c.createBufferSource(), len = Math.floor(c.sampleRate * .3), b = c.createBuffer(1, len, c.sampleRate), a = b.getChannelData(0); for (var i = 0; i < len; i++) a[i] = Math.random() * 2 - 1;
    var bp = c.createBiquadFilter(), ng = c.createGain(); bp.type = "bandpass"; bp.Q.value = 1.4; bp.frequency.setValueAtTime(3200, t); bp.frequency.exponentialRampToValueAtTime(11000, t + .16);
    ng.gain.setValueAtTime(.0001, t); ng.gain.exponentialRampToValueAtTime(.5, t + .11); ng.gain.exponentialRampToValueAtTime(.0001, t + .28); n.buffer = b; n.connect(bp); bp.connect(ng); ng.connect(hp); n.start(t);
    [[2349,.5,1.5,0],[2355,.32,1.4,0],[3523,.34,1.2,0],[4722,.26,.95,0],[6437,.16,.6,0],[8830,.09,.4,0],[4699,.16,.9,.09],[7040,.1,.7,.17]].forEach(function(q){
      var o = c.createOscillator(), g = c.createGain(), s = t + .1 + q[3]; o.type = "sine"; o.frequency.value = q[0];
      g.gain.setValueAtTime(.0001, s); g.gain.exponentialRampToValueAtTime(q[1], s + .006); g.gain.exponentialRampToValueAtTime(.0001, s + q[2]); o.connect(g); g.connect(hp); o.start(s); o.stop(s + q[2] + .05); });
  }
  function shing(){
    if (!RAC || (window.mkMuted && window.mkMuted())) return;
    try { kc = kc || new (window.AudioContext || RAC)(); var play = function(){ shingOn(kc, kc.destination, kc.currentTime + .01); };
      if (kc.state === "running") play();
      else { var late = Date.now(), p = kc.resume(); if (p && p.then) p.then(function(){ if (Date.now() - late < 500) play(); }).catch(function(){}); } } catch(e){}
  }

  /* ---------- Intro ---------- */
  var introState = null;
  function intro(opts){
    opts = opts || {};
    if (introState) return introState.promise;
    var root = el("div", {id:"mk-intro", role:"img", "aria-label":"MOKE Apps"},
      '<div class="mk-bloom"></div><div class="mk-word">MOKE<i>Apps</i></div>' +
      '<svg viewBox="0 0 360 120" aria-hidden="true"><defs>' +
        '<linearGradient id="mkTrailG" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff6d6" stop-opacity=".9"/></linearGradient>' +
        '<radialGradient id="mkHaloG"><stop offset="0" stop-color="#fff6d6" stop-opacity=".95"/><stop offset=".35" stop-color="#ffd76a" stop-opacity=".45"/><stop offset="1" stop-color="#ffd76a" stop-opacity="0"/></radialGradient></defs>' +
        '<path class="mk-trail" pathLength="1" d="' + ARC + '"/>' +
        '<circle class="mk-halo" cx="318" cy="34" r="34" fill="url(#mkHaloG)"/>' +
        // one star only: it rides the arc to the end of the wordmark, then lights up there
        '<g class="mk-sg"' + (RM ? ' transform="translate(318 34)"' : '') + '>' + (RM ? '' : '<animateMotion class="mk-move" dur="1.1s" begin="indefinite" fill="freeze" calcMode="spline" keyPoints="0;1" keyTimes="0;1" keySplines=".2 .8 .2 1" path="' + ARC + '"/>') +
        '<path class="mk-s" d="' + STAR + '" fill="#fff6d6"/></g>' +
      '</svg>');
    // block every tap for the whole intro: it always plays in full
    ["click","pointerdown","touchstart","keydown"].forEach(function(t){ root.addEventListener(t, function(e){ e.stopPropagation(); if (t !== "touchstart") e.preventDefault(); }, {passive: t === "touchstart"}); });
    if (opts.into){ root.style.position = "absolute"; root.style.borderRadius = "inherit"; var cs = getComputedStyle(opts.into); if (cs.position === "static") opts.into.style.position = "relative"; opts.into.appendChild(root); }
    else (d.body || d.documentElement).appendChild(root);
    function keyBlock(e){ if (d.getElementById("mk-intro")){ e.stopPropagation(); e.preventDefault(); } else window.removeEventListener("keydown", keyBlock, true); }
    window.addEventListener("keydown", keyBlock, true);
    var t0 = Date.now(), resolveFn, p = new Promise(function(r){ resolveFn = r; });
    introState = {promise: p, root: root};
    requestAnimationFrame(function(){ requestAnimationFrame(function(){ root.classList.add("go");
      var mv = root.querySelector(".mk-move"), sg = root.querySelector(".mk-sg");
      if (mv && mv.beginElement) setTimeout(function(){ try { mv.beginElement(); } catch(e){ sg.setAttribute("transform", "translate(318 34)"); } }, 1400);
      else if (sg) sg.setAttribute("transform", "translate(318 34)");
      if (!opts.quiet) setTimeout(shing, 2400); }); });

    var ready = opts.ready;
    var readyP = typeof ready === "function" ? new Promise(ready) : (ready && ready.then ? ready : new Promise(function(r){ if (d.readyState === "complete") r(); else window.addEventListener("load", r); }));
    var capped = Promise.race([readyP.catch(function(){}), new Promise(function(r){ setTimeout(r, MAX_WAIT); })]);
    capped.then(function(){
      var wait = Math.max(0, INTRO_MS - (Date.now() - t0));
      setTimeout(function(){
        root.classList.add("out");
        // the app behind settles in as the intro fades, so it reads as one move (Web Animations: leaves the app's own CSS animations alone)
        if (!RM && d.body && d.body.animate) Array.prototype.forEach.call((opts.into || d.body).children, function(c){ if (c !== root && c.tagName !== "SCRIPT" && c.tagName !== "STYLE") try { var cs2 = getComputedStyle(c); if (cs2.display === "none" || cs2.visibility === "hidden" || +cs2.opacity < 1 || c.hasAttribute("inert")) return; /* closed sheets stay closed: no flash as the intro fades */ c.animate([{opacity:0, transform:"scale(.985)"},{opacity:1, transform: cs2.transform === "none" ? "none" : cs2.transform}], {duration:FADE_MS + 50, easing:"cubic-bezier(.2,.8,.2,1)"}); } catch(e){} });
        setTimeout(function(){ root.remove(); introState && (introState.over = true); resolveFn(); try { window.dispatchEvent(new Event("mk-intro-done")); } catch(e){} }, FADE_MS + 60);
      }, wait);
    });
    return p;
  }

  /* ---------- Scroll motion ---------- */
  var io = "IntersectionObserver" in window ? new IntersectionObserver(function(es){
    es.forEach(function(e){ if (e.isIntersecting){ e.target.classList.add("mk-in"); io.unobserve(e.target); if (e.target.hasAttribute("data-mk-count")) count(e.target); Array.prototype.forEach.call(e.target.querySelectorAll("[data-mk-count]"), count); } });
  }, {rootMargin: "0px 0px -8% 0px", threshold: .08}) : null;
  function nodes(x){ return typeof x === "string" ? d.querySelectorAll(x) : (x && x.length != null ? x : [x]); }
  function reveal(sel, kind, stagger){
    var list = nodes(sel), i = 0;
    Array.prototype.forEach.call(list, function(n){
      if (!n || n.hasAttribute("data-mk")) return;
      n.setAttribute("data-mk", kind || "rise");
      if (stagger !== false) n.style.setProperty("--mk-d", Math.min(i++ * 0.05, .3) + "s");
      if (io && !RM) io.observe(n); else n.classList.add("mk-in");
    });
  }
  function count(n){
    var target = parseFloat(n.getAttribute("data-mk-count") || n.textContent.replace(/[^0-9.\-]/g, ""));
    if (!isFinite(target)) return;
    var dec = (String(target).split(".")[1] || "").length, pre = n.getAttribute("data-mk-pre") || "", suf = n.getAttribute("data-mk-suf") || "";
    if (RM){ n.textContent = pre + target.toFixed(dec) + suf; return; }
    var t0 = performance.now(), dur = 900;
    (function step(t){ var k = Math.min(1, (t - t0) / dur), v = target * (1 - Math.pow(1 - k, 3)); n.textContent = pre + v.toFixed(dec) + suf; if (k < 1) requestAnimationFrame(step); })(t0);
  }
  function shrink(elm){
    if (elm) nodes(elm)[0] && nodes(elm)[0].classList.add("mk-shrink");
    var on = false;
    function f(){ var s = (window.scrollY || d.documentElement.scrollTop) > 24; if (s !== on){ on = s; d.documentElement.classList.toggle("mk-scrolled", s); } }
    window.addEventListener("scroll", f, {passive:true}); f();
  }

  /* ---------- Buttons ---------- */
  function busy(b){ b.classList.remove("mk-ok"); b.classList.add("mk-busy"); b.setAttribute("aria-busy","true"); }
  function done(b, ms){ b.classList.remove("mk-busy"); b.removeAttribute("aria-busy"); b.classList.add("mk-ok"); setTimeout(function(){ b.classList.remove("mk-ok"); }, ms || 1200); }
  function replay(n, c){ n.classList.remove(c); void n.offsetWidth; n.classList.add(c); setTimeout(function(){ n.classList.remove(c); }, 600); }
  function shake(n){ replay(n, "mk-shake"); if (navigator.vibrate) try { navigator.vibrate(30); } catch(e){} }
  function pop(n){ replay(n, "mk-pop"); }
  function toast(text){ var t = el("div", {"class":"mk-toast", role:"status"}); t.textContent = text; d.body.appendChild(t); setTimeout(function(){ t.remove(); }, 1900); }
  function hold(n, ms, cb){
    ms = ms || 900; var raf, t0;
    function stop(){ cancelAnimationFrame(raf); n.style.setProperty("--mk-fill", 0); }
    n.addEventListener("pointerdown", function(){ t0 = performance.now(); (function f(t){ var k = Math.min(1, ((t||t0) - t0) / ms); n.style.setProperty("--mk-fill", k); if (k >= 1){ stop(); pop(n); cb && cb(); } else raf = requestAnimationFrame(f); })(); });
    ["pointerup","pointerleave","pointercancel"].forEach(function(e){ n.addEventListener(e, stop); });
  }
  function slide(n, cb){
    var knob = n.querySelector("b"), x0 = null, max = 0;
    n.addEventListener("pointerdown", function(e){ x0 = e.clientX; max = n.clientWidth - knob.offsetWidth - 8; knob.style.transition = "none"; n.setPointerCapture(e.pointerId); });
    n.addEventListener("pointermove", function(e){ if (x0 == null) return; var x = Math.max(0, Math.min(max, e.clientX - x0)); knob.style.transform = "translateX(" + x + "px)"; });
    n.addEventListener("pointerup", function(e){ if (x0 == null) return; var x = e.clientX - x0; x0 = null; knob.style.transition = ""; if (x >= max * .9){ knob.style.transform = "translateX(" + max + "px)"; cb && cb(); setTimeout(function(){ knob.style.transform = ""; }, 900); } else knob.style.transform = ""; });
  }

  /* ---------- Menu ---------- */
  var openMenu = null;
  function closeMenu(){ if (!openMenu) return; var m = openMenu; openMenu = null; m.classList.add("mk-closing"); setTimeout(function(){ m.remove(); }, 170); }
  function menu(anchor, cfg){
    if (openMenu){ closeMenu(); return; }
    var m = el("div", {"class":"mk-menu", role:"menu"}), r = anchor.getBoundingClientRect();
    if (cfg.title){ var h = el("div", {"class":"mk-mh"}); h.innerHTML = (cfg.avatar || "") + "<div><b></b><small></small></div>"; h.querySelector("b").textContent = cfg.title; h.querySelector("small").textContent = cfg.sub || ""; m.appendChild(h); }
    (cfg.items || []).forEach(function(it){
      if (it.sep){ m.appendChild(el("hr")); return; }
      var b = el("button", {role: it.checked != null ? "menuitemradio" : "menuitem"}); if (it.checked != null) b.setAttribute("aria-checked", it.checked ? "true" : "false");
      if (it.danger) b.className = "mk-danger";
      b.innerHTML = it.icon || ""; b.appendChild(d.createTextNode(it.label));
      b.addEventListener("click", function(){ closeMenu(); it.on && it.on(); });
      m.appendChild(b);
    });
    d.body.appendChild(m);
    var w = m.offsetWidth, left = Math.min(window.innerWidth - w - 12, Math.max(12, r.right - w)), top = r.bottom + 8;
    if (top + m.offsetHeight > window.innerHeight - 12){ top = Math.max(12, r.top - m.offsetHeight - 8); m.style.setProperty("--mk-o", "bottom right"); }
    m.style.left = left + "px"; m.style.top = top + "px"; openMenu = m;
    var first = m.querySelector("button"); first && first.focus({preventScroll:true});
    setTimeout(function(){ d.addEventListener("pointerdown", function out(e){ if (openMenu && !openMenu.contains(e.target) && !anchor.contains(e.target)){ closeMenu(); } if (!openMenu) d.removeEventListener("pointerdown", out); }); }, 0);
    m.addEventListener("keydown", function(e){
      var bs = [].slice.call(m.querySelectorAll("button")), i = bs.indexOf(d.activeElement);
      if (e.key === "Escape"){ closeMenu(); anchor.focus(); } else if (e.key === "ArrowDown"){ e.preventDefault(); bs[(i + 1) % bs.length].focus(); } else if (e.key === "ArrowUp"){ e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
    });
    return m;
  }

  /* ---------- Loading ---------- */
  function loading(title, sub, icon){
    var o = el("div", {"class":"mk-loading", role:"status", "aria-live":"polite"},
      '<div class="mk-lw"><svg viewBox="0 0 120 60" aria-hidden="true"><path class="mk-dots" d="M10 50 Q60 -10 110 50"/>' +
      '<g class="mk-ico">' + (icon || '<path d="' + STAR + '" fill="currentColor" transform="scale(.8)"/>') + '</g></svg><b></b><small></small></div>');
    o.querySelector("b").textContent = title || "Loading"; o.querySelector("small").textContent = sub || "";
    d.body.appendChild(o);
    return { done: function(){ o.classList.add("mk-gone"); setTimeout(function(){ o.remove(); }, 360); } };
  }

  function replayIntro(opts){ if (introState && d.getElementById("mk-intro")) return introState.promise; introState = null; return intro(opts); }

  window.MokeKit = { intro:intro, replayIntro:replayIntro, reveal:reveal, count:count, shrink:shrink, busy:busy, done:done, shake:shake, pop:pop, toast:toast, hold:hold, slide:slide, menu:menu, closeMenu:closeMenu, loading:loading, music:music, shing:shing, shingOn:shingOn };
  d.documentElement.classList.add("mk-polish");
  if (d.documentElement.getAttribute("data-mk-intro") !== "manual" && d.documentElement.getAttribute("data-mk-intro") !== "off"){
    if (d.body) intro(); else d.addEventListener("DOMContentLoaded", function(){ intro(); });
  }
})();
