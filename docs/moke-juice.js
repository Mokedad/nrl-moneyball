/* MOKE juice v1 (15 Dec 2026). Game feel for every MOKE app: the small touches game designers use.
   One file, no libraries. Works with or without moke-kit.js / moke-icons.js.

   MokeJuice.init({
     app:"chess",                 // key for saved progress (streak, daily ring, collection)
     gentle:false,                // kids mode: no streak counting down, softer sounds, no "lost" wording
     pill:{top:"12px", right:"12px"} | {into:el, top, left} | {slot:elBefore} | false,   // the compact streak + daily ring pill
     goal:4, goalWord:"moves",    // daily ring: goal 4, first step already filled for showing up (head start)
     teaser:"Tomorrow: a new puzzle", // shown on the pill sheet and high-note card
     items:[["crown","Gold crown"],...],  // surprise collection (MOKE icon names)
     sound:()=>true,              // return false while the app is muted
     tick:false,                  // soft click on every tap (off by default: haptic and bounce only)
     flat:false,                  // flat gold icons (BadgeFit / PCT look) instead of glossy MOKE icons
     tapSel:"",                   // extra selectors that should bounce on tap
     tapSkip:"",                  // selectors that must never bounce (game boards, canvases)
     cardZone:"bottom", toastZone:"top", giftZone:"bottom", topGap:12, bottomGap:16, giftAt:()=>[x,y], edgeX:()=>x
                                  // where rewards sit: always an edge strip (or a spot the app gives), never the middle
   })
   MokeJuice.done(k, x, y)        // one step of the daily goal (fills the ring, celebrates at the goal)
   MokeJuice.riser(n)             // rising pop pitch toward a level change: r.hit(x,y), r.level(x,y), r.reset(), r.to(i)
   MokeJuice.pop(i) / sfx(name)   // sounds: pop (step i rises), coin, win, whoosh, thud, sparkle, chirp, tick, ooh, level
   MokeJuice.burst(x, y, opts)    // particles: {n, colors, kind:"dot"|"star"|"confetti", power}
   MokeJuice.confetti()           // confetti from the top
   MokeJuice.float(x, y, text, color)   // "+10" floating text
   MokeJuice.combo(x, y)          // quick wins in a row: "x3" with rising pitch. Returns the count.
   MokeJuice.nearMiss(x, y, text) // "So close!" in amber with a soft sound
   MokeJuice.shake(el, px, ms)    // small screen shake
   MokeJuice.hitstop(ms)          // freeze frame on big moments: canvas games check MokeJuice.frozen()
   MokeJuice.surprise(x, y)       // maybe (fairly rarely) a gift with a rare collectable inside
   MokeJuice.high({title, line, next, icon})  // end the session on a high: a small card with confetti
   MokeJuice.hint(el, text, key)  // first-run hint: a pulsing ring and a short bubble, shown once
   MokeJuice.icon(name, size)     // MOKE icon markup (or flat fallback)
*/
(function(){
  if (window.MokeJuice) return;
  var d = document, W = window;
  var RM = W.matchMedia && W.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var cfg = {app:"moke", gentle:false, pill:{top:"12px", right:"12px"}, goal:4, goalWord:"steps", teaser:"", items:null,
    sound:function(){ return true; }, tick:false, flat:false, tapSel:"", tapSkip:"", accent:"#ffb020", pillTheme:"light"};
  var DEF_ITEMS = [["star","Shooting star"],["diamond","Blue diamond"],["crown","Gold crown"],["medal","Champion medal"],["clover","Lucky clover"],["rocket","Rocket"],["trophy","Golden trophy"],["unicorn","Rare unicorn"]];

  /* ---------- small helpers ---------- */
  function el(tag, cls, html){ var n = d.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function now(){ return Date.now(); }
  function today(off){ var t = new Date(now() - (off||0)*864e5); return t.getFullYear() + "-" + (t.getMonth()+1) + "-" + t.getDate(); }
  function load(){ try { return JSON.parse(localStorage.getItem("mj:" + cfg.app)) || {}; } catch(e){ return {}; } }
  function save(){ try { localStorage.setItem("mj:" + cfg.app, JSON.stringify(S)); } catch(e){} }
  function buzz(ms){ if (navigator.vibrate) try { navigator.vibrate(ms); } catch(e){} }
  function center(n){ var r = n.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; }

  /* ---------- icons ---------- */
  var FLAT = {
    flame:'<path d="M12 2c1 3.5 5 5.5 5 10.5a5 5 0 0 1-10 0c0-2.2 1-3.6 2.2-4.6-.1 1.8.6 3 1.8 3.4C10.6 8 11.2 5 12 2z" fill="#ff8a1f" stroke="#7a3300" stroke-width="1.2" stroke-linejoin="round"/><path d="M12 13c1.3 1 2 2 2 3.2a2 2 0 0 1-4 0c0-1.2.8-2.2 2-3.2z" fill="#ffd34a"/>',
    star:'<path d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17l-5.9 3.3 1.3-6.5L2.5 9.3l6.6-.8z" fill="#ffc629" stroke="#7a5600" stroke-width="1.2" stroke-linejoin="round"/>',
    gift:'<rect x="3" y="9" width="18" height="12" rx="2" fill="#ff5d7a" stroke="#6b1023" stroke-width="1.2"/><rect x="2" y="6.5" width="20" height="4" rx="1.5" fill="#ff7d94" stroke="#6b1023" stroke-width="1.2"/><path d="M12 6.5V21" stroke="#ffd34a" stroke-width="3"/><path d="M12 6.5c-2-4-6-3.5-5-1 .7 1.5 5 1 5 1zm0 0c2-4 6-3.5 5-1-.7 1.5-5 1-5 1z" fill="#ffd34a" stroke="#7a5600" stroke-width="1"/>',
    trophy:'<path d="M7 3h10v5a5 5 0 0 1-10 0z" fill="#ffc629" stroke="#7a5600" stroke-width="1.2"/><path d="M7 5H4a3 3 0 0 0 3 4M17 5h3a3 3 0 0 1-3 4" fill="none" stroke="#7a5600" stroke-width="1.4"/><path d="M10 13h4v3h-4zM8 19h8v2H8z" fill="#e0a800" stroke="#7a5600" stroke-width="1"/>',
    shield:'<path d="M12 2.5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z" fill="#1f3a68" stroke="#0d1b33" stroke-width="1.2" stroke-linejoin="round"/><path d="M12 7l1.4 2.9 3.1.4-2.3 2.1.6 3.1L12 14l-2.8 1.5.6-3.1-2.3-2.1 3.1-.4z" fill="#ffc629"/>',
    bolt:'<path d="M13.5 2L5 13.5h6L9.5 22 19 9.5h-6.2z" fill="#ffc629" stroke="#7a5600" stroke-width="1.2" stroke-linejoin="round"/>',
    rocket:'<path d="M12 2.5c3.5 2.3 5 6 4.4 10.5l-2 2.5h-4.8l-2-2.5C7 8.5 8.5 4.8 12 2.5z" fill="#e8edf5" stroke="#1f3a68" stroke-width="1.2"/><circle cx="12" cy="9" r="2" fill="#3fa9ff" stroke="#1f3a68"/><path d="M9.6 15.5l-1 4 3.4-2 3.4 2-1-4" fill="#ff8a1f"/>',
    medal:'<path d="M8 2h3l1 5-3 1zM16 2h-3l-1 5 3 1z" fill="#3b6fd8"/><circle cx="12" cy="15" r="6" fill="#ffc629" stroke="#7a5600" stroke-width="1.2"/><path d="M12 11.8l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3z" fill="#fff4c2"/>'
  };
  function icon(name, size){
    size = size || 22;
    if (cfg.sprite && cfg.sprite.indexOf('id="mjx-' + name + '"') >= 0) return '<svg class="mj-ic" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#mjx-' + name + '"/></svg>';
    if (!cfg.flat && W.MokeIcons && W.MokeIcons.svg) { try { var s = W.MokeIcons.svg(name); if (s) return '<span class="mj-ic" style="width:' + size + 'px;height:' + size + 'px">' + s + '</span>'; } catch(e){} }
    var f = FLAT[name] || FLAT.star;
    return '<svg class="mj-ic" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" aria-hidden="true">' + f + '</svg>';
  }

  /* ---------- CSS ---------- */
  var CSS = [
    ".mj-bounce{animation:mjBounce .34s cubic-bezier(.34,1.56,.64,1)}",
    "@keyframes mjBounce{0%{scale:.92 .95}45%{scale:1.05 1.03}100%{scale:1}}",
    ".mj-ic{display:inline-block;vertical-align:middle;flex:none;line-height:0}.mj-ic svg,.mj-ic img{width:100%;height:100%;display:block}",
    "#mj-fx{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147481500}",
    ".mj-float{position:fixed;z-index:2147481600;pointer-events:none;font:800 18px/1 ui-rounded,system-ui,-apple-system,sans-serif;color:#fff;white-space:nowrap;",
    "  text-shadow:0 2px 0 rgba(0,0,0,.28),0 0 14px rgba(0,0,0,.25);translate:-50% -50%;animation:mjFloat .95s cubic-bezier(.2,.8,.2,1) forwards}",
    "@keyframes mjFloat{0%{opacity:0;transform:translateY(8px) scale(.5)}22%{opacity:1;transform:translateY(-6px) scale(1.18)}100%{opacity:0;transform:translateY(-52px) scale(1)}}",
    ".mj-pill{position:fixed;z-index:2147480000;display:flex;align-items:center;gap:6px;height:36px;padding:0 11px 0 4px;border-radius:999px;border:1px solid rgba(20,24,40,.1);",
    "  background:rgba(255,255,255,.84);-webkit-backdrop-filter:blur(12px) saturate(1.4);backdrop-filter:blur(12px) saturate(1.4);box-shadow:0 8px 22px -10px rgba(16,24,64,.5);",
    "  font:800 14px/1 ui-rounded,system-ui,-apple-system,sans-serif;color:#18203a;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:opacity .4s,translate .4s cubic-bezier(.34,1.56,.64,1)}",
    ".mj-pill.mj-dark{background:rgba(16,22,42,.62);color:#fff;border-color:rgba(255,255,255,.14)}",
    ".mj-pill.mj-hide{opacity:0;translate:0 -8px;pointer-events:none}",
    ".mj-pill.mj-in{position:absolute}.mj-pill.mj-slot{position:relative;z-index:1;margin:0 6px;box-shadow:0 4px 14px -8px rgba(16,24,64,.45)}",
    ".mj-ring{position:relative;width:28px;height:28px;flex:none}.mj-ring>svg{width:28px;height:28px;rotate:-90deg}",
    ".mj-ring circle{fill:none;stroke-width:3.4}.mj-ring .bg{stroke:rgba(120,130,160,.25)}.mj-ring .fg{stroke:var(--mj-acc,#ffb020);stroke-linecap:round;transition:stroke-dashoffset .6s cubic-bezier(.34,1.56,.64,1)}",
    ".mj-ring b{position:absolute;inset:0;display:grid;place-items:center;font:800 10.5px/1 system-ui,sans-serif}",
    ".mj-pill .mj-st{display:flex;align-items:center;gap:2px}",
    ".mj-glow{animation:mjGlow 1.1s ease-out}",
    "@keyframes mjGlow{0%{box-shadow:0 0 0 0 rgba(255,190,40,.85)}100%{box-shadow:0 0 0 18px rgba(255,190,40,0)}}",
    ".mj-sheet{position:fixed;z-index:2147481200;width:min(280px,calc(100vw - 24px));padding:14px;border-radius:20px;background:#fff;color:#18203a;",
    "  box-shadow:0 24px 60px -16px rgba(16,24,64,.55);border:1px solid rgba(20,24,40,.08);font:600 14px/1.35 ui-rounded,system-ui,-apple-system,sans-serif;",
    "  transform-origin:top right;animation:mjPop .28s cubic-bezier(.34,1.56,.64,1)}",
    ".mj-sheet h4{margin:0 0 2px;font-size:17px;font-weight:800;display:flex;align-items:center;gap:6px}.mj-sheet p{margin:4px 0;opacity:.75;font-size:13.5px}",
    ".mj-shelf{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0 4px}",
    ".mj-shelf span{aspect-ratio:1;border-radius:14px;background:#f2f4f9;display:grid;place-items:center}.mj-shelf .no{filter:grayscale(1) brightness(.2);opacity:.18}",
    "@keyframes mjPop{0%{opacity:0;scale:.6}100%{opacity:1;scale:1}}",
    ".mj-gift{position:fixed;left:50%;top:42%;z-index:2147481700;translate:-50% -50%;display:grid;justify-items:center;gap:8px;pointer-events:none;text-align:center}",
    ".mj-gift.mj-row{translate:-50% 0;grid-auto-flow:column;align-items:center;gap:10px;max-width:calc(100vw - 24px)}.mj-gift.mj-row .lbl{font-size:13px;text-align:left}",
    ".mj-gift .box{animation:mjWobble .75s ease-in-out}.mj-gift .box.open{animation:mjOpen .35s cubic-bezier(.34,1.56,.64,1) forwards}",
    "@keyframes mjWobble{0%{scale:0;rotate:0}25%{scale:1.1;rotate:-12deg}45%{rotate:12deg}65%{rotate:-9deg}85%{rotate:6deg}100%{scale:1;rotate:0}}",
    "@keyframes mjOpen{0%{scale:1}100%{scale:1.6;opacity:0}}",
    ".mj-gift .item{animation:mjPop .45s cubic-bezier(.34,1.56,.64,1);filter:drop-shadow(0 10px 24px rgba(255,190,40,.7))}",
    ".mj-gift .lbl{padding:8px 14px;border-radius:999px;background:rgba(16,22,42,.82);color:#fff;font:800 14px/1.2 ui-rounded,system-ui,sans-serif;animation:mjPop .35s .1s both cubic-bezier(.34,1.56,.64,1)}",
    ".mj-gift .lbl small{display:block;font-weight:600;opacity:.75;font-size:12px;margin-top:2px}",
    ".mj-card{position:fixed;left:50%;z-index:2147481800;translate:-50% 0;width:min(340px,calc(100vw - 24px));display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:10px;",
    "  padding:10px 10px 10px 10px;border-radius:20px;background:#fff;color:#18203a;text-align:left;box-shadow:0 18px 44px -16px rgba(16,24,64,.55);border:1px solid rgba(20,24,40,.08);",
    "  font:600 14px/1.3 ui-rounded,system-ui,-apple-system,sans-serif;animation:mjUp .4s cubic-bezier(.34,1.56,.64,1)}",
    ".mj-card.mj-top{animation-name:mjDown}",
    "@keyframes mjUp{0%{opacity:0;transform:translateY(30px) scale(.95)}100%{opacity:1;transform:none}}@keyframes mjDown{0%{opacity:0;transform:translateY(-30px) scale(.95)}100%{opacity:1;transform:none}}",
    ".mj-card .big{display:grid;place-items:center;width:44px;height:44px;border-radius:14px;background:#fff6dc}",
    ".mj-card h3{margin:0;font-size:15px;font-weight:800}.mj-card p{margin:1px 0 0;opacity:.7;font-size:12.5px}",
    ".mj-card .nx{grid-column:1/-1;display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;background:#f2f4f9;font-weight:700;font-size:12.5px}",
    ".mj-card .x{width:28px;height:28px;border-radius:50%;border:0;background:#f2f4f9;color:#18203a;font:700 15px/1 system-ui;cursor:pointer;align-self:start}",
    ".mj-hint{position:fixed;z-index:2147480500;pointer-events:none;border-radius:18px;box-shadow:0 0 0 3px var(--mj-acc,#ffb020);animation:mjHint 1.2s ease-in-out infinite}",
    "@keyframes mjHint{0%,100%{box-shadow:0 0 0 3px var(--mj-acc,#ffb020),0 0 0 0 rgba(255,176,32,.5)}50%{box-shadow:0 0 0 3px var(--mj-acc,#ffb020),0 0 0 12px rgba(255,176,32,0)}}",
    ".mj-bub{position:fixed;z-index:2147480600;pointer-events:none;max-width:220px;padding:8px 12px;border-radius:14px;background:#18203a;color:#fff;font:700 13px/1.3 ui-rounded,system-ui,sans-serif;translate:-50% 0;animation:mjPop .3s cubic-bezier(.34,1.56,.64,1)}",
    ".mj-toast{position:fixed;left:50%;top:calc(14px + env(safe-area-inset-top));z-index:2147481900;translate:-50% 0;display:flex;align-items:center;gap:8px;max-width:calc(100vw - 32px);",
    "  padding:7px 14px 7px 8px;border-radius:999px;background:rgba(16,22,42,.86);color:#fff;font:700 14px/1.2 ui-rounded,system-ui,sans-serif;box-shadow:0 12px 30px -12px rgba(0,0,0,.6);",
    "  animation:mjToast 2.6s cubic-bezier(.34,1.56,.64,1) forwards;pointer-events:none}",
    "@keyframes mjToast{0%{opacity:0;transform:translateY(-20px) scale(.8)}12%{opacity:1;transform:none}85%{opacity:1;transform:none}100%{opacity:0;transform:translateY(-12px)}}",
    "@media (prefers-reduced-motion: reduce){.mj-bounce,.mj-float,.mj-gift *,.mj-card,.mj-sheet,.mj-toast{animation-duration:.01s!important}.mj-hint{animation:none}}"
  ].join("\n");

  /* ---------- sound ---------- */
  var AC = null, master = null;
  function ac(){
    if (AC) return AC;
    var C = W.AudioContext || W.webkitAudioContext; if (!C) return null;
    try { AC = new C(); master = AC.createGain(); master.gain.value = cfg.gentle ? .4 : .5; master.connect(AC.destination); } catch(e){ AC = null; }
    return AC;
  }
  function canSound(){ try { return cfg.sound() !== false; } catch(e){ return true; } }
  function unlock(){ var c = ac(); if (c && c.state === "suspended") try { c.resume(); } catch(e){} }
  function tone(f, t0, dur, type, vol, f2){
    var c = ac(); if (!c || !canSound()) return;
    var o = c.createOscillator(), g = c.createGain(), t = c.currentTime + (t0||0);
    o.type = type || "sine"; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || .2, t + .008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + .03);
  }
  function noise(t0, dur, vol, hp){
    var c = ac(); if (!c || !canSound()) return;
    var n = Math.floor(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), ch = b.getChannelData(0);
    for (var i = 0; i < n; i++) ch[i] = (Math.random()*2 - 1) * (1 - i/n);
    var s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime + (t0||0);
    s.buffer = b; f.type = "highpass"; f.frequency.value = hp || 1800; g.gain.value = vol || .08;
    s.connect(f); f.connect(g); g.connect(master); s.start(t);
  }
  // major scale over two octaves from C5: each step up feels like getting closer
  var SCALE = [0,2,4,5,7,9,11,12,14,16,17,19,21,23,24];
  function note(i){ i = Math.max(0, Math.min(SCALE.length - 1, i|0)); return 523.25 * Math.pow(2, SCALE[i]/12); }
  function pop(i){ var f = note(i); tone(f*1.7, 0, .09, "sine", cfg.gentle ? .16 : .22, f); tone(f*2, .005, .05, "triangle", .05); noise(0, .02, .03, 3000); }
  var SFX = {
    tick: function(){ tone(1800, 0, .025, "triangle", .04); },
    coin: function(){ tone(988, 0, .07, "square", .07); tone(1319, .07, .16, "square", .07); },
    sparkle: function(){ for (var k = 0; k < 5; k++) tone(1568 + Math.random()*1400, k*.045, .12, "sine", .06); },
    chirp: function(){ tone(500, 0, .5, "triangle", .12, 1100); },
    whoosh: function(){ noise(0, .28, .07, 900); },
    thud: function(){ tone(140, 0, .22, "sine", .3, 55); noise(0, .05, .05, 400); },
    ooh: function(){ tone(440, 0, .18, "sine", .1, 360); tone(360, .17, .22, "sine", .1, 470); },
    level: function(){ [0,4,7,12].forEach(function(s, k){ tone(523.25*Math.pow(2,(s+12)/12), k*.075, .32, "triangle", .14); }); setTimeout(SFX.sparkle, 300); },
    win: function(){ [0,4,7,12,16].forEach(function(s, k){ tone(392*Math.pow(2,s/12), k*.09, .35, "triangle", .14); tone(392*Math.pow(2,s/12)*2, k*.09, .2, "sine", .05); }); setTimeout(SFX.sparkle, 480); }
  };
  function sfx(n){ try { (SFX[n] || SFX.tick)(); } catch(e){} }

  /* rising pop pitch toward the next level: each hit is a step higher, the last one plays the level-change sound */
  function riser(n){
    var r = {i:0, n:n || 8};
    r.to = function(i){ r.i = i; return r; };
    r.reset = function(){ r.i = 0; return r; };
    r.hit = function(x, y){ var step = Math.round(r.i * (SCALE.length - 2) / Math.max(1, r.n - 1)); pop(step); r.i++; if (x != null) burst(x, y, {n: 6 + Math.min(10, r.i), kind:"dot", power: .7 + r.i/(r.n*1.5)}); if (r.i >= r.n) { r.level(x, y); return true; } return false; };
    r.frac = function(f, x, y){ pop(Math.round(Math.max(0, Math.min(1, f)) * (SCALE.length - 2))); if (x != null) burst(x, y, {n: 8, kind:"dot"}); };
    r.level = function(x, y){ r.i = 0; sfx("level"); buzz([10, 40, 18]); if (x != null) burst(x, y, {n: 34, kind:"star", power: 1.4}); };
    return r;
  }

  /* ---------- particles ---------- */
  var cv = null, cx = null, parts = [], running = false, DPR = 1;
  var COLS = ["#ff5d7a","#ffc629","#3fd18a","#3fa9ff","#b06bff","#ff8a1f"];
  function canvas(){
    if (cv) return;
    cv = el("canvas"); cv.id = "mj-fx"; d.body.appendChild(cv); cx = cv.getContext && cv.getContext("2d");
    function size(){ DPR = Math.min(2, W.devicePixelRatio || 1); cv.width = innerWidth*DPR; cv.height = innerHeight*DPR; }
    size(); W.addEventListener("resize", size);
  }
  function burst(x, y, o){
    if (RM) return; o = o || {}; canvas(); if (!cx) return;
    var n = o.n || 14, cols = o.colors || COLS, pw = o.power || 1;
    for (var i = 0; i < n; i++) {
      var a = Math.random()*Math.PI*2, v = (2 + Math.random()*4.5) * pw;
      parts.push({x:x, y:y, vx:Math.cos(a)*v, vy:Math.sin(a)*v - 2*pw, g:o.gravity == null ? .18 : o.gravity, life:1, dec:.016 + Math.random()*.018,
        s:(o.kind === "confetti" ? 6 : 3) + Math.random()*4, c:cols[i % cols.length], k:o.kind || "dot", r:Math.random()*6, vr:(Math.random() - .5)*.4});
    }
    if (!running) { running = true; requestAnimationFrame(loop); }
  }
  function star(c, s){ c.beginPath(); for (var i = 0; i < 10; i++) { var rr = i % 2 ? s*.45 : s, a = i*Math.PI/5 - Math.PI/2; c[i ? "lineTo" : "moveTo"](Math.cos(a)*rr, Math.sin(a)*rr); } c.closePath(); c.fill(); }
  function loop(){
    cx.setTransform(DPR, 0, 0, DPR, 0, 0); cx.clearRect(0, 0, cv.width, cv.height);
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i]; p.vy += p.g; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life -= p.dec;
      if (p.life <= 0 || p.y > innerHeight + 40) { parts.splice(i, 1); continue; }
      cx.save(); cx.globalAlpha = Math.min(1, p.life*1.6); cx.translate(p.x, p.y); cx.rotate(p.r); cx.fillStyle = p.c;
      if (p.k === "star") star(cx, p.s); else if (p.k === "confetti") cx.fillRect(-p.s/2, -p.s/4, p.s, p.s/2); else { cx.beginPath(); cx.arc(0, 0, p.s/2, 0, 6.3); cx.fill(); }
      cx.restore();
    }
    if (parts.length) requestAnimationFrame(loop); else { running = false; cx.clearRect(0, 0, cv.width, cv.height); }
  }
  function confetti(){
    if (RM) return; canvas(); if (!cx) return;
    for (var i = 0; i < 70; i++) parts.push({x:Math.random()*innerWidth, y:-20 - Math.random()*120, vx:(Math.random() - .5)*2, vy:2 + Math.random()*3, g:.05, life:1, dec:.006 + Math.random()*.004,
      s:6 + Math.random()*5, c:COLS[i % COLS.length], k:"confetti", r:Math.random()*6, vr:(Math.random() - .5)*.3});
    if (!running) { running = true; requestAnimationFrame(loop); }
  }
  function float(x, y, text, color){ var f = el("div", "mj-float"); f.textContent = text; f.style.left = x + "px"; f.style.top = y + "px"; if (color) f.style.color = color; d.body.appendChild(f); setTimeout(function(){ f.remove(); }, 1000); }
  function edgeX(){ try { return cfg.edgeX ? cfg.edgeX() : null; } catch(e){ return null; } }
  function toast(html){ d.querySelectorAll(".mj-toast").forEach(function(t){ t.remove(); }); var t = el("div", "mj-toast", html); t.setAttribute("role", "status");
    var tx = edgeX(); if (tx != null) t.style.left = tx + "px";
    if (cfg.toastZone === "bottom") { t.style.top = "auto"; t.style.bottom = "calc(env(safe-area-inset-bottom) + " + (cfg.bottomGap || 16) + "px)"; }
    else if (cfg.topGap) t.style.top = "calc(env(safe-area-inset-top) + " + cfg.topGap + "px)";
    d.body.appendChild(t); setTimeout(function(){ t.remove(); }, 2700); }

  /* ---------- screen shake and hit-stop ---------- */
  function shake(n, px, ms){
    n = n || d.body; px = px || 6; if (RM || !n.animate) return;
    n.animate([{translate:"0 0"},{translate:px + "px " + (-px/2) + "px"},{translate:(-px) + "px " + (px/3) + "px"},{translate:(px/2) + "px " + (px/2) + "px"},{translate:"0 0"}], {duration: ms || 260, easing:"ease-out"});
  }
  var frozenUntil = 0;
  function hitstop(ms){ frozenUntil = now() + (ms || 70); }
  function frozen(){ return now() < frozenUntil; }

  /* ---------- combos and near misses ---------- */
  var combo = {n:0, t:0};
  function doCombo(x, y){
    var t = now(); combo.n = (t - combo.t < 2400) ? combo.n + 1 : 1; combo.t = t;
    if (combo.n >= 2) { pop(Math.min(12, combo.n + 2)); if (x != null) float(x, y - 26, "x" + combo.n + (combo.n >= 5 ? " combo!" : ""), combo.n >= 5 ? "#ffd34a" : "#fff"); buzz(8); }
    return combo.n;
  }
  function comboBreak(){ combo.n = 0; }
  function nearMiss(x, y, text){ sfx("ooh"); if (x != null) float(x, y, text || "So close!", "#ffcf4a"); }

  /* ---------- saved progress: streak, daily ring with head start, collection ---------- */
  var S = {};
  function visit(){
    S = load(); var t = today(), y = today(1);
    if (S.last !== t) {
      if (cfg.gentle) { S.played = (S.played || 0) + 1; }
      else { S.streak = (S.last === y) ? (S.streak || 0) + 1 : 1; S.best = Math.max(S.best || 0, S.streak); }
      S.first = !S.last; S.last = t; S.day = {n:1, done:false};   // head start: showing up already fills the first step
      S.greeted = false; save();
    }
    if (!S.day) S.day = {n:1, done:false};
    if (!S.items) S.items = [];
  }
  var pill = null, ringFg = null, ringTxt = null, stTxt = null;
  function ringHtml(){
    return '<span class="mj-ring"><svg viewBox="0 0 28 28"><circle class="bg" cx="14" cy="14" r="11"/><circle class="fg" cx="14" cy="14" r="11" stroke-dasharray="69.1" stroke-dashoffset="69.1"/></svg><b></b></span>';
  }
  function paint(){
    if (!pill) return;
    var f = Math.min(1, S.day.n / cfg.goal); ringFg.style.strokeDashoffset = (69.1 * (1 - f)).toFixed(1);
    ringTxt.innerHTML = S.day.done ? '<svg width="12" height="12" viewBox="0 0 12 12"><path d="M2 6.4l2.6 2.5L10 3.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' : (S.day.n + "");
    stTxt.textContent = cfg.gentle ? (S.played || 1) : (S.streak || 1);
    pill.setAttribute("aria-label", cfg.gentle ? ("Days played " + (S.played || 1) + ". Today " + S.day.n + " of " + cfg.goal) : ("Streak " + (S.streak || 1) + " days. Today " + S.day.n + " of " + cfg.goal + " " + cfg.goalWord));
  }
  function makePill(){
    var p = cfg.pill; if (!p) return;
    pill = el("button", "mj-pill" + (cfg.pillTheme === "dark" ? " mj-dark" : "") + (p.into ? " mj-in" : ""));
    pill.type = "button"; pill.setAttribute("data-mj-skip", "");
    pill.style.setProperty("--mj-acc", cfg.accent);
    pill.innerHTML = ringHtml() + '<span class="mj-st">' + icon(cfg.gentle ? "star" : "flame", 18) + '<span></span></span>';
    ["top","left","right","bottom"].forEach(function(k){ if (p[k] != null) pill.style[k] = p[k]; });
    ringFg = pill.querySelector(".fg"); ringTxt = pill.querySelector(".mj-ring b"); stTxt = pill.querySelector(".mj-st span:last-child");
    pill.addEventListener("click", function(e){ e.stopPropagation(); sheet(); });
    // slot: sit in the app's own header, just before a given element (or a function that finds it after each re-render)
    var slotEl = function(){ try { return typeof p.slot === "function" ? p.slot() : p.slot; } catch(e){ return null; } };
    var place = function(){ var t = slotEl(); if (t && t.parentNode && pill.nextSibling !== t) t.parentNode.insertBefore(pill, t); };
    if (p.slot) { pill.classList.add("mj-slot"); place(); if (typeof p.slot === "function") { setInterval(place, 300); try { new MutationObserver(place).observe(d.body, {childList:true, subtree:true}); } catch(e){} } }
    else (p.into || d.body).appendChild(pill);
    if (p.hideWhen) setInterval(function(){ var h = false; try { h = !!p.hideWhen(); } catch(e){} pill.classList.toggle("mj-hide", h); }, 400);
    paint();
  }
  function closeSheet(){ var s = d.querySelector(".mj-sheet"); if (s) s.remove(); d.removeEventListener("pointerdown", outside, true); }
  function outside(e){ var s = d.querySelector(".mj-sheet"); if (s && !s.contains(e.target) && e.target !== pill && !(pill && pill.contains(e.target))) closeSheet(); }
  function sheet(){
    if (d.querySelector(".mj-sheet")) return closeSheet();
    var items = cfg.items || DEF_ITEMS, got = S.items || [];
    var head = cfg.gentle ? (icon("star", 22) + " " + (S.played || 1) + (S.played === 1 ? " day" : " days") + " of " + (cfg.dayNoun || "play"))
                          : (icon("flame", 22) + " " + (S.streak || 1) + "-day streak");
    var s = el("div", "mj-sheet",
      "<h4>" + head + "</h4>" +
      (cfg.gentle ? "<p>Every day you " + (cfg.dayVerb || "play") + " adds a star.</p>" : "<p>Best " + Math.max(S.best || 1, S.streak || 1) + " days. Come back tomorrow to keep it going.</p>") +
      '<p style="display:flex;align-items:center;gap:8px;opacity:1;margin-top:10px">' + ringHtml() + "<span>" + (S.day.done ? "Today's goal done" : ("Today " + Math.min(S.day.n, cfg.goal) + " of " + cfg.goal + " " + cfg.goalWord)) + "</span></p>" +
      '<p style="margin-top:10px;opacity:1;font-weight:800">Rare finds ' + got.length + " of " + items.length + "</p>" +
      '<div class="mj-shelf">' + items.map(function(it){ return '<span class="' + (got.indexOf(it[0]) < 0 ? "no" : "") + '" title="' + (got.indexOf(it[0]) < 0 ? "Not found yet" : it[1]) + '">' + icon(it[0], 30) + "</span>"; }).join("") + "</div>" +
      (cfg.teaser ? "<p>" + cfg.teaser + "</p>" : ""));
    var r = pill.getBoundingClientRect();
    s.style.top = (r.bottom + 8) + "px";
    if (r.left > innerWidth/2) s.style.right = Math.max(8, innerWidth - r.right) + "px"; else { s.style.left = Math.max(8, r.left) + "px"; s.style.transformOrigin = "top left"; }
    d.body.appendChild(s);
    var f = Math.min(1, S.day.n / cfg.goal); s.querySelector(".fg").style.strokeDashoffset = (69.1*(1 - f)).toFixed(1); s.querySelector(".fg").style.setProperty("--mj-acc", cfg.accent);
    setTimeout(function(){ d.addEventListener("pointerdown", outside, true); }, 0);
  }
  function step(k, x, y){
    if (!S.day) return;
    var was = S.day.done; S.day.n += (k || 1); save(); paint();
    if (pill) { pill.classList.remove("mj-glow"); void pill.offsetWidth; pill.classList.add("mj-glow"); }
    if (!was && S.day.n >= cfg.goal) {
      S.day.done = true; save(); paint();
      var c = pill ? center(pill) : [innerWidth/2, 60];
      setTimeout(function(){ sfx("level"); burst(c[0], c[1], {n: 30, kind:"star", power: 1.1}); toast(icon(cfg.gentle ? "star" : "flame", 22) + "<span>" + (cfg.gentle ? "Today's stars are all yours!" : "Daily goal done. Streak safe.") + "</span>"); }, 350);
    }
  }
  function greet(){
    if (S.greeted || cfg.greet === false) return; S.greeted = true; save();
    var msg;
    if (cfg.gentle) msg = S.first ? "Hello! Every day you " + (cfg.dayVerb || "play") + " adds a star" : "Welcome back! Day " + (S.played || 1) + " of " + (cfg.dayNoun || "play");
    else if ((S.streak || 1) > 1) msg = "Day " + S.streak + " in a row. Nice!";
    else if (S.first) return; /* 22 Dec 2026: nothing to nag about on day one */
    else msg = "Good to see you again";
    toast(icon(cfg.gentle ? "star" : "flame", 22) + "<span>" + msg + "</span>");
    if (pill) { var c = center(pill); setTimeout(function(){ burst(c[0], c[1], {n: 12, kind:"star", power: .8}); }, 200); }
  }

  /* ---------- surprise rewards: rare and fair, with a moment of anticipation ---------- */
  var events = 0, lastGift = -99;
  function surprise(x, y, force){
    events++;
    var items = cfg.items || DEF_ITEMS; S.giftDay = S.giftDay || {};
    var gifts = S.giftDay[today()] || 0;
    if (!force) { if (events < 4 || events - lastGift < 7 || gifts >= 2 || Math.random() > .14) return false; }
    if (d.querySelector(".mj-gift")) return false;
    lastGift = events; S.giftDay = {}; S.giftDay[today()] = gifts + 1;
    var left = items.filter(function(it){ return (S.items || []).indexOf(it[0]) < 0; });
    var it = left.length ? left[Math.floor(Math.random()*left.length)] : items[Math.floor(Math.random()*items.length)];
    var isNew = left.length > 0; if (isNew) S.items.push(it[0]); save();
    // giftAt: an app can show the surprise somewhere quieter, e.g. under a game board, as a compact row
    var at = null; try { at = cfg.giftAt ? cfg.giftAt() : null; } catch(e){}
    if (!at) { var gx = edgeX(); if (gx == null) gx = innerWidth/2; at = cfg.giftZone === "top" ? [gx, (cfg.topGap || 12) + 8] : [gx, innerHeight - (cfg.bottomGap || 16) - 64]; }
    var big = at ? 48 : 84, small = at ? 40 : 76;
    var g = el("div", "mj-gift" + (at ? " mj-row" : ""), '<div class="box">' + icon("gift", big) + "</div>");
    if (at) { g.style.left = at[0] + "px"; g.style.top = at[1] + "px"; }
    d.body.appendChild(g); sfx("chirp"); buzz(12);
    setTimeout(function(){
      var b = g.querySelector(".box"); b.classList.add("open"); sfx("sparkle"); sfx("coin"); buzz([10, 30, 20]);
      var c = center(g); burst(c[0], c[1], {n: 36, kind:"star", power: 1.3});
      setTimeout(function(){
        b.remove();
        g.insertAdjacentHTML("beforeend", '<div class="item">' + icon(it[0], small) + '</div><div class="lbl">' + (isNew ? "Rare find: " : "Another ") + it[1] +
          "<small>" + (isNew ? "Added to your collection (" + S.items.length + " of " + items.length + ")" : "You've found them all!") + "</small></div>");
      }, 200);
    }, 780);
    setTimeout(function(){ g.style.transition = "opacity .4s"; g.style.opacity = "0"; setTimeout(function(){ g.remove(); }, 450); }, 3000);
    return true;
  }

  /* ---------- end on a high ---------- */
  function high(o){
    o = o || {}; var old = d.querySelector(".mj-card"); if (old) old.remove();
    // a compact strip at the top or bottom edge (cardZone), never in the middle of the play area
    var top = cfg.cardZone === "top";
    var c = el("div", "mj-card" + (top ? " mj-top" : ""),
      '<div class="big">' + icon(o.icon || "trophy", 32) + "</div><div><h3>" + (o.title || "Great session!") + "</h3>" + (o.line ? "<p>" + o.line + "</p>" : "") + "</div>" +
      '<button class="x" type="button" aria-label="Close" data-mj-skip>×</button>' +
      ((o.next || cfg.teaser) ? '<div class="nx">' + icon("rocket", 16) + "<span>" + (o.next || cfg.teaser) + "</span></div>" : ""));
    var cxp = edgeX(); if (cxp != null) c.style.left = cxp + "px";
    if (top) c.style.top = "calc(env(safe-area-inset-top) + " + (cfg.topGap || 12) + "px)";
    else c.style.bottom = "calc(env(safe-area-inset-bottom) + " + (cfg.bottomGap || 16) + "px)";
    c.setAttribute("role", "status"); d.body.appendChild(c);
    if (!o.quiet) { sfx("win"); confetti(); buzz([12, 40, 24]); }
    var close = function(){ c.style.transition = "opacity .25s, transform .25s"; c.style.opacity = "0"; c.style.transform = top ? "translateY(-16px)" : "translateY(16px)"; setTimeout(function(){ c.remove(); }, 260); };
    c.querySelector(".x").onclick = close; setTimeout(close, o.ms || 6500);
    return c;
  }

  /* ---------- first-run hint ---------- */
  function hint(target, text, key){
    key = "mj:hint:" + cfg.app + ":" + (key || text);
    try { if (localStorage.getItem(key)) return; } catch(e){}
    if (!target || !target.getBoundingClientRect) return;
    var r = target.getBoundingClientRect(); if (!r.width) return;
    var ring = el("div", "mj-hint"), bub = el("div", "mj-bub"); bub.textContent = text;
    ring.style.cssText = "left:" + (r.left - 6) + "px;top:" + (r.top - 6) + "px;width:" + (r.width + 12) + "px;height:" + (r.height + 12) + "px";
    var below = r.bottom + 60 < innerHeight;
    bub.style.left = Math.min(innerWidth - 120, Math.max(120, r.left + r.width/2)) + "px"; bub.style.top = (below ? r.bottom + 12 : r.top - 52) + "px";
    d.body.appendChild(ring); d.body.appendChild(bub);
    var gone = function(){ ring.remove(); bub.remove(); try { localStorage.setItem(key, "1"); } catch(e){} d.removeEventListener("pointerdown", gone, true); };
    d.addEventListener("pointerdown", gone, true); setTimeout(gone, 7000);
  }

  /* ---------- tap feedback: squash and bounce, tiny haptic, optional tick ---------- */
  var TAP = "button,[role=button],.btn,a[href],[data-act],[onclick],.mk-pill,.mk-round,summary,label,input[type=checkbox],input[type=radio],select";
  function onTap(e){
    unlock();
    var t = e.target && e.target.closest && e.target.closest(TAP + (cfg.tapSel ? "," + cfg.tapSel : ""));
    if (!t || t.closest("[data-mj-skip]") || t.disabled) return;
    if (cfg.tapSkip && t.closest(cfg.tapSkip)) return;
    if (t.tagName === "CANVAS") return;
    var r = t.getBoundingClientRect();
    if (r.width > innerWidth*.8 && r.height > innerHeight*.4) return;   // big tap zones (whole screens) don't bounce
    t.classList.remove("mj-bounce"); void t.offsetWidth; t.classList.add("mj-bounce");
    setTimeout(function(){ t.classList.remove("mj-bounce"); }, 380);
    buzz(6); if (cfg.tick && !t.closest("[data-mj-quiet]")) sfx("tick");
  }

  /* ---------- start ---------- */
  var started = false;
  function init(o){
    if (started) return API; started = true;
    for (var k in o || {}) cfg[k] = o[k];
    var st = el("style"); st.id = "mj-css"; st.textContent = CSS; d.head.appendChild(st);
    // apps without moke-icons.js carry just the few drawn icons they need
    if (cfg.sprite) { var sp = d.createElementNS("http://www.w3.org/2000/svg", "svg"); sp.setAttribute("width", "0"); sp.setAttribute("height", "0"); sp.setAttribute("aria-hidden", "true"); sp.style.position = "absolute"; sp.innerHTML = cfg.sprite; (d.body || d.documentElement).appendChild(sp); }
    visit();
    d.addEventListener("pointerup", onTap, true);
    d.addEventListener("pointerdown", unlock, {capture:true, passive:true});
    var go = function(){
      makePill();
      // greet once the MOKE intro has finished
      var tries = 0, wait = function(){ if (d.getElementById("mk-intro") && tries++ < 40) return setTimeout(wait, 250); setTimeout(greet, cfg.greetDelay || 500); };
      wait();
    };
    if (d.body) go(); else d.addEventListener("DOMContentLoaded", go);
    return API;
  }

  var API = {init:init, done:step, riser:riser, pop:pop, sfx:sfx, burst:burst, confetti:confetti, float:float, toast:toast, combo:doCombo, comboBreak:comboBreak,
    nearMiss:nearMiss, shake:shake, hitstop:hitstop, frozen:frozen, surprise:surprise, high:high, hint:hint, icon:icon, center:center, buzz:buzz,
    state:function(){ return S; }, config:cfg};
  W.MokeJuice = API;
})();
