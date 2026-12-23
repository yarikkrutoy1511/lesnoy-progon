/* Игровой цикл, камера, интерфейс, частицы и связка физики с рендером. */
(function () {
  'use strict';
  const LP = window.LP;
  const { clamp, clamp01, lerp, damp, mod, formatTime, rng } = LP.util;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const DEBUG = params.has('debug');
  const AUTO = params.get('autopilot') === '1' || params.get('demo') === '1';
  const FIXED = 1 / 120;
  const QUALITY_PROFILES = {
    high: { antialias: true, dprCap: 1.6, minScale: 0.72, shadows: true, shadowEvery: 3 },
    medium: { antialias: true, dprCap: 1.25, minScale: 0.68, shadows: true, shadowEvery: 3 },
    low: { antialias: false, dprCap: 1.0, minScale: 0.62, shadows: false, shadowEvery: 0 },
  };
  const BEST_KEY = 'lesnoy-progon-best-v1';
  const SOUND_KEY = 'lesnoy-progon-sound-v1';
  const pad2 = (n) => String(n).padStart(2, '0');
  const fmtInt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const rgb = (hex) => { const c = new THREE.Color(hex); return { r: c.r, g: c.g, b: c.b }; };

  const dom = {};
  [
    'loader', 'loaderStatus', 'loaderBar', 'intro', 'hud', 'topbar', 'startBtn', 'soundToggle', 'soundLabel',
    'fullscreenToggle', 'modeLabel', 'timer', 'progressFill', 'lapLabel', 'distanceLabel', 'mapRegion', 'minimap',
    'minimapShadow', 'minimapRoad', 'minimapMud', 'mapStart', 'mapPlayer', 'surfaceName', 'surfaceChip',
    'gripValue', 'gripFill', 'slipValue', 'slipFill', 'surfaceHint', 'telemetry', 'gauge', 'speedValue',
    'gearValue', 'boostFill', 'zoneBanner', 'zoneTag', 'zoneName', 'zoneHint', 'toast', 'boostOverlay',
    'mudOverlay', 'debugPanel', 'pause', 'results', 'resumeX', 'resumeBtn', 'restartBtn', 'menuBtn',
    'pauseTime', 'pauseDistance', 'pauseSpeed', 'muteInPause', 'volumeRange', 'engineRange', 'tyresRange',
    'ambientRange', 'volumeOut', 'engineOut', 'tyresOut', 'ambientOut', 'recordBadge', 'resultTime', 'bestTime',
    'resultSpeed', 'resultMud', 'resultDistance', 'finishQuote', 'againBtn', 'freeFromResultsBtn',
    'resultsMenuBtn', 'fatal', 'fatalText', 'touchControls', 'cluster', 'coinCounter', 'coinCount', 'coinTotal', 'resultCoins',
  ].forEach((id) => { dom[id] = $(id); });

  let renderer, scene, camera, track, world, buggy, effects, audio, physics, coins;
  let gaugeCtx = null, gaugeBackground = null, gaugeBackgroundTouch = null, mapTransform = null;
  let lastTime = 0, accumulator = 0, fpsSmooth = 60, debugLast = 0, isCoarseDevice = false;
  const keys = new Set();
  const touch = { left: false, right: false, throttle: false, brake: false, handbrake: false, boost: false };

  const app = {
    state: 'loading', mode: 'timed', auto: AUTO, elapsed: 0, finalTime: 0, finishDelay: 0,
    cameraMode: 0, camPos: null, camLook: null, camFov: 52,
    currentRegion: null, zoneHideAt: 0, toastHideAt: 0,
    dustAcc: 0, mudAcc: 0, exhaustAcc: 0, leafAcc: 0, mistAcc: 0, dustSide: 0, exhaustSide: 0,
    best: null, lastLapAt: 0, newRecord: false, coinCombo: 0, lastCoinAt: -10,
    hudDrawAt: -1, boostingClass: false, mudOverlayOpacity: '',
    prefs: { muted: false, volume: 0.8, engine: 0.8, tyres: 0.8, ambient: 0.65 },
    domCache: {},
    quality: 'high',
    perf: { tier: 'high', forced: false, lockTier: false, renderScale: 1, cap: 1, shadowEvery: 2, shadowTick: 0, frames: 0, time: 0, fps: 60, good: 0, warmup: 0 },
  };
  LP.game = { app };

  // ───────────────────────────── Утилиты интерфейса ─────────────────────────────
  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }
  function setStyle(el, prop, value) {
    if (el && el.style[prop] !== value) el.style[prop] = value;
  }
  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
  function setLoader(progress, label) {
    if (dom.loaderBar) dom.loaderBar.style.width = progress + '%';
    if (dom.loaderStatus) dom.loaderStatus.textContent = label;
  }
  function showFatal(error) {
    console.error(error);
    if (dom.loader) dom.loader.classList.add('is-done');
    if (dom.fatal) {
      dom.fatal.hidden = false;
      if (error && error.message) dom.fatalText.textContent = 'Не удалось запустить трёхмерную графику: ' + error.message + '. Попробуй открыть игру в свежем Chrome, Edge или Firefox с включённым WebGL.';
    }
  }
  function loadSaved() {
    try {
      const best = parseFloat(localStorage.getItem(BEST_KEY));
      if (isFinite(best) && best > 15) app.best = best;
      const raw = localStorage.getItem(SOUND_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        for (const k of ['muted', 'volume', 'engine', 'tyres', 'ambient']) {
          if (typeof p[k] === typeof app.prefs[k]) app.prefs[k] = p[k];
        }
      }
    } catch (e) { /* локальное хранилище может быть недоступно в приватном окне */ }
  }
  function saveSound() {
    try { localStorage.setItem(SOUND_KEY, JSON.stringify(app.prefs)); } catch (e) {}
  }

  // ───────────────────────────── Окружение для PBR-материалов ─────────────────────────────
  function createEnvTexture() {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
    const x = c.getContext('2d');
    const sky = x.createLinearGradient(0, 0, 0, 280);
    sky.addColorStop(0, '#37556b'); sky.addColorStop(0.45, '#88a2a6'); sky.addColorStop(0.82, '#e8c9a0'); sky.addColorStop(1, '#f2d3a5');
    x.fillStyle = sky; x.fillRect(0, 0, 1024, 280);
    const ground = x.createLinearGradient(0, 256, 0, 512);
    ground.addColorStop(0, '#66644a'); ground.addColorStop(0.3, '#384635'); ground.addColorStop(1, '#101812');
    x.fillStyle = ground; x.fillRect(0, 268, 1024, 244);
    // Солнечное пятно и тёплая дымка у горизонта.
    const sg = x.createRadialGradient(330, 205, 4, 330, 205, 180);
    sg.addColorStop(0, 'rgba(255,246,213,1)'); sg.addColorStop(0.14, 'rgba(255,221,159,0.9)'); sg.addColorStop(0.45, 'rgba(255,184,112,0.28)'); sg.addColorStop(1, 'rgba(255,170,100,0)');
    x.fillStyle = sg; x.fillRect(0, 0, 700, 350);
    // Размытые силуэты хвойного леса по горизонту.
    const r = rng(33);
    for (let pass = 0; pass < 2; pass++) {
      x.fillStyle = pass === 0 ? 'rgba(41,62,51,0.5)' : 'rgba(19,36,28,0.68)';
      for (let i = 0; i < 65; i++) {
        const px = r() * 1024, h = 26 + r() * (pass === 0 ? 52 : 38) + (pass === 1 ? 8 : 0);
        const w = 7 + r() * 13;
        x.beginPath(); x.moveTo(px, 268 - h); x.lineTo(px + w, 280); x.lineTo(px - w, 280); x.closePath(); x.fill();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  // ───────────────────────────── Карта трассы ─────────────────────────────
  function setupMinimap() {
    const samples = track.samples;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of samples) { minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x); minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z); }
    const left = 17, right = 213, top = 12, bottom = 151;
    const scale = Math.min((right - left) / (maxX - minX), (bottom - top) / (maxZ - minZ));
    const ox = left + ((right - left) - (maxX - minX) * scale) / 2 - minX * scale;
    const oz = top + ((bottom - top) - (maxZ - minZ) * scale) / 2 - minZ * scale;
    mapTransform = { scale, ox, oz, minZ, maxZ };
    const mapPoint = (x, z) => [x * scale + ox, z * scale + oz];
    let d = '';
    for (let i = 0; i < track.count; i += 12) {
      const s = samples[i];
      const [px, py] = mapPoint(s.x, s.z);
      d += (i === 0 ? 'M' : 'L') + px.toFixed(1) + ' ' + py.toFixed(1);
    }
    d += 'Z';
    dom.minimapShadow.setAttribute('d', d);
    dom.minimapRoad.setAttribute('d', d);
    let mudD = '';
    for (const zone of track.mudZones) {
      const i0 = Math.floor(zone.start * track.count);
      const i1 = Math.ceil(zone.end * track.count);
      let first = true;
      for (let i = i0; i <= i1; i += 6) {
        const s = samples[mod(i, track.count)];
        const [px, py] = mapPoint(s.x, s.z);
        mudD += (first ? 'M' : 'L') + px.toFixed(1) + ' ' + py.toFixed(1);
        first = false;
      }
    }
    dom.minimapMud.setAttribute('d', mudD);
    const st = samples[0];
    const [sx, sy] = mapPoint(st.x, st.z);
    dom.mapStart.setAttribute('transform', `translate(${sx.toFixed(1)} ${sy.toFixed(1)})`);
    dom.mapStart.parentNode.appendChild(dom.mapStart);
  }

  function updateMinimap() {
    if (!mapTransform) return;
    const px = physics.x * mapTransform.scale + mapTransform.ox;
    const py = physics.z * mapTransform.scale + mapTransform.oz;
    dom.mapPlayer.setAttribute('transform', `translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${(-physics.yaw * 180 / Math.PI).toFixed(1)})`);
  }

  // ───────────────────────────── Спидометр ─────────────────────────────
  // Неподвижная часть спидометра (диск, шкала, деления) рисуется один раз в
  // отдельный canvas 700×700. В каждом кадре остаётся только дуга оборотов и точка.
  function buildGaugeBackground(touchMode) {
    const bg = document.createElement('canvas');
    bg.width = 700; bg.height = 700;
    const ctx = bg.getContext('2d');
    const cx = 350, cy = 350, TAU = Math.PI * 2;
    ctx.save();
    const disc = ctx.createRadialGradient(cx - 40, cy - 90, 30, cx, cy, 336);
    disc.addColorStop(0, 'rgba(27, 43, 33, 0.86)');
    disc.addColorStop(0.62, 'rgba(14, 27, 20, 0.81)');
    disc.addColorStop(0.94, 'rgba(9, 18, 13, 0.72)');
    disc.addColorStop(1, 'rgba(8, 16, 12, 0.4)');
    ctx.fillStyle = disc;
    ctx.beginPath(); ctx.arc(cx, cy, 334, 0, TAU); ctx.fill();
    ctx.lineWidth = 2.2; ctx.strokeStyle = 'rgba(246,236,213,0.17)'; ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(246,236,213,0.07)';
    ctx.beginPath(); ctx.arc(cx, cy, 205, 0, TAU); ctx.stroke();
    const start = Math.PI * 0.75, sweep = Math.PI * 1.5, maxRpm = 8000, arcR = 288;
    ctx.lineCap = 'round'; ctx.lineWidth = 18;
    ctx.strokeStyle = 'rgba(246,236,213,0.105)';
    ctx.beginPath(); ctx.arc(cx, cy, arcR, start, start + sweep); ctx.stroke();
    const redStart = start + sweep * (6500 / maxRpm);
    ctx.strokeStyle = 'rgba(255,86,48,0.28)'; ctx.beginPath(); ctx.arc(cx, cy, arcR, redStart, start + sweep); ctx.stroke();
    for (let i = 0; i <= 16; i++) {
      const a = start + sweep * (i / 16);
      const major = i % 2 === 0;
      const r1 = 322, r2 = major ? 303 : 313;
      const red = i >= 13;
      ctx.strokeStyle = red ? 'rgba(255,114,76,0.9)' : (major ? 'rgba(246,236,213,0.8)' : 'rgba(246,236,213,0.35)');
      ctx.lineWidth = major ? 5.5 : 3;
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); ctx.stroke();
      if (major && !touchMode) {
        ctx.save();
        ctx.fillStyle = red ? '#ff805f' : 'rgba(246,236,213,0.72)';
        ctx.font = '400 27px "Russo One", Impact, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(i / 2), cx + Math.cos(a) * 250, cy + Math.sin(a) * 250 + 1);
        ctx.restore();
      }
    }
    ctx.save();
    ctx.font = '500 15px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(246,236,213,0.39)';
    ctx.fillText('×1000  ОБ/МИН', cx, 510);
    ctx.restore();
    ctx.restore();
    return bg;
  }

  function drawGauge() {
    if (!gaugeCtx) return;
    const touchMode = document.body.classList.contains('is-touch');
    if (!gaugeBackground || gaugeBackgroundTouch !== touchMode) {
      gaugeBackground = buildGaugeBackground(touchMode);
      gaugeBackgroundTouch = touchMode;
    }
    const ctx = gaugeCtx, W = 700, cx = 350, cy = 350, TAU = Math.PI * 2;
    const rpm = physics.rpm;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(gaugeBackground, 0, 0);
    const start = Math.PI * 0.75, sweep = Math.PI * 1.5, maxRpm = 8000, arcR = 288;
    const frac = clamp(rpm / maxRpm, 0.012, 1);
    const endAngle = start + sweep * frac;
    const arcGrad = ctx.createLinearGradient(cx - 290, cy + 160, cx + 210, cy - 220);
    arcGrad.addColorStop(0, '#ffd894'); arcGrad.addColorStop(0.36, '#ffb15a'); arcGrad.addColorStop(0.7, '#ff8438'); arcGrad.addColorStop(1, '#ff5531');
    ctx.save();
    ctx.shadowColor = 'rgba(255,125,50,0.62)'; ctx.shadowBlur = 22;
    ctx.strokeStyle = arcGrad; ctx.lineWidth = 18; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy, arcR, start, endAngle); ctx.stroke();
    ctx.restore();
    const dx = cx + Math.cos(endAngle) * arcR, dy = cy + Math.sin(endAngle) * arcR;
    ctx.save();
    ctx.shadowColor = 'rgba(255,168,86,0.95)'; ctx.shadowBlur = 18;
    ctx.fillStyle = '#fff4d8'; ctx.beginPath(); ctx.arc(dx, dy, 12, 0, TAU); ctx.fill();
    ctx.restore();
  }

  // ───────────────────────────── Настройка интерфейса ─────────────────────────────
  function setMode(mode) {
    app.mode = mode === 'free' ? 'free' : 'timed';
    document.querySelectorAll('.mode-card').forEach((btn) => {
      const active = btn.dataset.mode === app.mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function applyPrefsUI() {
    const p = app.prefs;
    document.body.classList.toggle('is-muted', p.muted);
    setText(dom.soundLabel, p.muted ? 'Звук выкл.' : 'Звук вкл.');
    dom.soundToggle.setAttribute('aria-pressed', p.muted ? 'false' : 'true');
    dom.volumeRange.value = Math.round(p.volume * 100); setText(dom.volumeOut, String(Math.round(p.volume * 100)));
    dom.engineRange.value = Math.round(p.engine * 100); setText(dom.engineOut, String(Math.round(p.engine * 100)));
    dom.tyresRange.value = Math.round(p.tyres * 100); setText(dom.tyresOut, String(Math.round(p.tyres * 100)));
    dom.ambientRange.value = Math.round(p.ambient * 100); setText(dom.ambientOut, String(Math.round(p.ambient * 100)));
    setText(dom.muteInPause, p.muted ? 'включить звук' : 'выключить звук');
    if (audio) {
      audio.muted = p.muted; audio.volume = p.volume;
      audio.settings.engine = p.engine; audio.settings.tyres = p.tyres; audio.settings.ambient = p.ambient;
      if (audio.master) audio.setMuted(p.muted);
    }
  }

  function toggleSound() {
    app.prefs.muted = !app.prefs.muted;
    if (audio) {
      audio.setMuted(app.prefs.muted);
      if (!audio.ready && !app.prefs.muted) audio.start().catch(() => {});
    }
    applyPrefsUI();
    saveSound();
  }

  function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        const root = document.documentElement;
        const req = root.requestFullscreen || root.webkitRequestFullscreen;
        if (req) Promise.resolve(req.call(root)).catch(() => {});
      } else {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) Promise.resolve(exit.call(document)).catch(() => {});
      }
    } catch (e) {}
  }

  function bindSlider(input, output, key) {
    input.addEventListener('input', () => {
      const v = Number(input.value);
      app.prefs[key] = v / 100;
      setText(output, String(v));
      if (audio) {
        if (key === 'volume') audio.setVolume(v / 100);
        else audio.settings[key] = v / 100;
        if (key === 'volume' && app.prefs.muted && v > 0) {
          // Двигаем ползунок громкости — явное намерение услышать звук.
          app.prefs.muted = false; audio.setMuted(false); applyPrefsUI();
        }
      }
      saveSound();
    });
  }

  function setupUI() {
    gaugeCtx = dom.gauge.getContext('2d');
    document.querySelectorAll('.mode-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (app.state !== 'intro') return;
        setMode(btn.dataset.mode);
        if (audio) audio.start().then(() => audio.triggerUiClick(btn.dataset.mode === 'timed' ? 1.1 : 0.86)).catch(() => {});
      });
    });
    dom.startBtn.addEventListener('click', () => startGame({ mode: app.mode }));
    dom.soundToggle.addEventListener('click', toggleSound);
    dom.fullscreenToggle.addEventListener('click', toggleFullscreen);
    dom.resumeX.addEventListener('click', resumeGame);
    dom.resumeBtn.addEventListener('click', resumeGame);
    dom.restartBtn.addEventListener('click', () => { hideModals(); if (audio) audio.setPaused(false).catch(() => {}); startGame({ mode: app.mode }); });
    dom.menuBtn.addEventListener('click', goMenu);
    dom.againBtn.addEventListener('click', () => startGame({ mode: 'timed' }));
    dom.freeFromResultsBtn.addEventListener('click', () => startGame({ mode: 'free' }));
    dom.resultsMenuBtn.addEventListener('click', goMenu);
    dom.muteInPause.addEventListener('click', toggleSound);
    bindSlider(dom.volumeRange, dom.volumeOut, 'volume');
    bindSlider(dom.engineRange, dom.engineOut, 'engine');
    bindSlider(dom.tyresRange, dom.tyresOut, 'tyres');
    bindSlider(dom.ambientRange, dom.ambientOut, 'ambient');
    dom.pause.querySelector('.modal__scrim').addEventListener('click', resumeGame);
    if (DEBUG) dom.debugPanel.hidden = false;
    window.addEventListener('resize', onResize);
  }

  function onResize() {
    if (!renderer || !camera) return;
    const w = window.innerWidth, h = window.innerHeight;
    applyResolution();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function detectQuality() {
    const requested = (params.get('quality') || '').toLowerCase();
    if (QUALITY_PROFILES[requested]) return { tier: requested, forced: true };
    const uaMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') || !!(navigator.userAgentData && navigator.userAgentData.mobile);
    const mobile = isCoarseDevice || uaMobile || params.get('touch') === '1';
    // Сенсорные устройства больше не отправляются в «эконом» скопом: современные
    // iPhone/Android стартуют с полной графикой (AA, тени, весь лес, все источники света).
    // Если конкретный GPU не тянет 60 FPS, адаптация сама спустится на medium/low.
    if (mobile) {
      // Мобильная графика неприкосновенна: никаких автоматических понижений
      // разрешения, теней или плотности леса во время игры — независимо от модели
      // телефона, числа ядер и того, как браузер сообщает о железе.
      return { tier: 'high', forced: false, lockTier: true, mobile: true };
    }
    // На настольных ПК стартуем со среднего профиля: он уже лёгкий и с тенями,
    // а если конкретному GPU всё равно не хватает 60 FPS — автоматически перейдём на low.
    return { tier: 'medium', forced: false, lockTier: false };
  }

  function applyResolution() {
    if (!renderer || !app.perf) return;
    const p = app.perf;
    const dpr = window.devicePixelRatio || 1;
    const pixelRatio = clamp(Math.min(dpr, p.cap) * p.renderScale, 0.58, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    document.documentElement.dataset.renderScale = pixelRatio.toFixed(2);
  }

  function setQualityTier(tier, initial = false) {
    tier = QUALITY_PROFILES[tier] ? tier : 'high';
    const profile = QUALITY_PROFILES[tier];
    const p = app.perf;
    // После стартовой настройки мобильный профиль заблокирован на аппаратном уровне
    // самой логики: никакой путь в коде не имеет права его понизить.
    if (p.mobile && !initial && !p.forced) return;
    const previousTier = p.tier;
    p.tier = tier; app.quality = tier;
    p.cap = profile.dprCap; p.minScale = profile.minScale; p.shadowEvery = profile.shadowEvery;
    p.renderScale = Math.max(p.minScale, Math.min(1, p.renderScale));
    // Переход на лёгкий профиль отключает тени и лишние источники света — это даёт
    // запас, который можно сразу вложить в чёткость картинки, а не копить его секундами.
    if (!initial && tier === 'low' && previousTier !== 'low') p.renderScale = Math.max(p.renderScale, 0.9);
    document.body.classList.toggle('quality-high', tier === 'high');
    document.body.classList.toggle('quality-medium', tier === 'medium');
    document.body.classList.toggle('quality-low', tier === 'low');
    if (world) world.setQuality(tier);
    // На телефоне оставляем оба полноценных головных прожектора и яркую LED-оптику,
    // но не тратим пиксельный шейдер на дополнительный верхний прожектор и нижнюю подсветку.
    if (buggy) buggy.setQuality(p.mobile && tier === 'high' ? 'medium' : tier);
    if (effects) effects.setQuality(tier);
    if (renderer) {
      if (profile.shadows) {
        renderer.shadowMap.enabled = true;
        if (world && world.sun) world.sun.castShadow = true;
      } else {
        const wasEnabled = renderer.shadowMap.enabled;
        renderer.shadowMap.enabled = false;
        if (world && world.sun) world.sun.castShadow = false;
        if (!initial && wasEnabled) {
          scene.traverse((o) => {
            if (!o.material) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) m.needsUpdate = true;
          });
        }
      }
      renderer.shadowMap.needsUpdate = true;
      applyResolution();
    }
  }

  // Автоматическая подстройка под устройство. Только вниз, без обратного повышения:
  // так исключены колебания разрешения и моргание canvas. Любое изменение применяется
  // ДО renderer.render() в текущем кадре, когда буфер уже будет сразу заполнен сценой.
  function updateAdaptiveQuality(realDt) {
    const p = app.perf;
    if (!p || app.state === 'paused') return;
    // После смены профиля шейдеры компилируются заново: один такой кадр длинный.
    // Даём ему прогреться и не считаем этот технический всплеск просадкой FPS.
    if (p.warmup > 0) {
      p.warmup -= Math.min(realDt, 0.25);
      p.frames = 0; p.time = 0;
      return;
    }
    p.frames++;
    p.time += Math.min(realDt, 0.25);
    if (p.time < 1.5) return;
    const fps = p.frames / p.time;
    p.fps = fps;
    p.frames = 0; p.time = 0;
    if (p.forced || p.lockTier) return;
    if (fps < 57) {
      if (p.renderScale > p.minScale + 0.025) {
        p.renderScale = Math.max(p.minScale, p.renderScale - 0.12);
        applyResolution();
      } else if (p.tier !== 'low') {
        const oldTier = p.tier;
        setQualityTier(p.tier === 'high' ? 'medium' : 'low');
        if (p.tier !== oldTier) p.warmup = 1.4;
      }
    }
  }

  // ───────────────────────────── Ввод ─────────────────────────────
  function clearHeldInputs() {
    keys.clear();
    for (const k of Object.keys(touch)) touch[k] = false;
    document.querySelectorAll('.touch-btn.is-down').forEach((b) => b.classList.remove('is-down'));
  }

  function setupInput() {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) e.preventDefault();
      if (e.repeat) return;
      keys.add(code);
      if (code === 'Enter') {
        if (app.state === 'intro') startGame({ mode: app.mode });
        else if (app.state === 'results') startGame({ mode: 'timed' });
        else if (app.state === 'paused') resumeGame();
      } else if (code === 'Escape' || code === 'KeyP') {
        if (app.state === 'driving' || app.state === 'finishing') pauseGame();
        else if (app.state === 'paused') resumeGame();
      } else if (code === 'KeyM') {
        if (audio) audio.start().catch(() => {});
        toggleSound();
      } else if (code === 'KeyF') {
        toggleFullscreen();
      } else if (code === 'KeyC' && (app.state === 'driving' || app.state === 'finishing')) {
        app.cameraMode = (app.cameraMode + 1) % 3;
        showToast('КАМЕРА · ' + ['ЗА БАГГИ', 'КАПОТ', 'ВЫСОКАЯ'][app.cameraMode]);
      } else if (code === 'KeyR' && app.state === 'driving') {
        resetToTrack();
      }
    });
    window.addEventListener('keyup', (e) => { keys.delete(e.code); });
    window.addEventListener('blur', clearHeldInputs);
    document.addEventListener('visibilitychange', () => { if (document.hidden && app.state === 'driving') pauseGame(); });
    // Сенсорные кнопки.
    document.querySelectorAll('[data-touch]').forEach((btn) => {
      const action = btn.dataset.touch;
      const down = (e) => {
        e.preventDefault();
        if (app.state !== 'driving') return;
        touch[action] = true;
        btn.classList.add('is-down');
        try { btn.setPointerCapture(e.pointerId); } catch (err) {}
        if (audio) audio.start().catch(() => {});
      };
      const up = (e) => { touch[action] = false; btn.classList.remove('is-down'); };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
    dom.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function getInput() {
    let throttle = touch.throttle || keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
    let brake = touch.brake || keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
    let steer = 0;
    // Положительный steer увеличивает yaw и уводит багги влево по ходу движения
    // (камера смотрит вперёд, поэтому мир +X для неё — левая сторона кадра).
    if (keys.has('KeyA') || keys.has('ArrowLeft') || touch.left) steer += 1;
    if (keys.has('KeyD') || keys.has('ArrowRight') || touch.right) steer -= 1;
    return {
      throttle, brake, steer,
      handbrake: !!touch.handbrake || keys.has('Space'),
      boost: !!touch.boost || keys.has('ShiftLeft') || keys.has('ShiftRight'),
    };
  }

  // ───────────────────────────── Управление заездом ─────────────────────────────
  function startGame(opts = {}) {
    if (!app.ready && !physics) return;
    const mode = opts.mode === 'free' ? 'free' : 'timed';
    setMode(mode);
    hideModals();
    const startU = typeof opts.startProgress === 'number' && isFinite(opts.startProgress) ? clamp(opts.startProgress, 0, 0.999) : physics.startU;
    physics.reset(startU, true);
    effects.clear();
    if (coins) coins.reset();
    if (dom.coinCounter) dom.coinCounter.classList.remove('is-bumped', 'is-complete');
    setText(dom.coinCount, '0');
    if (coins) setText(dom.coinTotal, String(coins.total));
    app.coinCombo = 0; app.lastCoinAt = -10;
    app.elapsed = 0; app.finalTime = 0; app.finishDelay = 0; app.lastLapAt = 0;
    app.dustAcc = app.mudAcc = app.exhaustAcc = app.leafAcc = app.mistAcc = 0;
    app.currentRegion = null; app.zoneHideAt = 0; app.toastHideAt = 0;
    app.newRecord = false; app.cameraMode = 0; app.auto = AUTO;
    dom.zoneBanner.classList.remove('is-visible');
    dom.toast.classList.remove('is-visible');
    dom.intro.classList.add('is-leaving');
    dom.hud.hidden = false;
    dom.results.hidden = true;
    dom.pause.hidden = true;
    document.body.classList.add('is-driving');
    document.body.classList.remove('is-boosting');
    setText(dom.modeLabel, mode === 'timed' ? 'ЗАЕЗД НА ВРЕМЯ' : 'СВОБОДНЫЙ ВЫЕЗД');
    app.state = 'driving';
    accumulator = 0;
    if (audio) {
      audio.start().then(() => audio.setPaused(false)).catch(() => {});
      audio.triggerUiClick(1.25);
    }
    showZone(physics.region, true);
    updateHUDStatic();
    updateHUD(performance.now() / 1000);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  function hideModals() {
    dom.pause.hidden = true;
    dom.results.hidden = true;
  }

  function pauseGame() {
    if (app.state !== 'driving') return;
    app.state = 'paused';
    clearHeldInputs();
    document.body.classList.remove('is-boosting');
    setText(dom.pauseTime, formatTime(app.elapsed));
    setText(dom.pauseDistance, fmtInt(Math.min(physics.distance, track.length)) + ' м');
    setText(dom.pauseSpeed, Math.round(physics.maxSpeed) + ' км/ч');
    dom.pause.hidden = false;
    if (audio) audio.setPaused(true).catch(() => {});
  }

  function resumeGame() {
    if (app.state !== 'paused') return;
    dom.pause.hidden = true;
    app.state = 'driving';
    clearHeldInputs();
    lastTime = performance.now();
    if (audio) audio.setPaused(false).then(() => audio.start()).catch(() => {});
  }

  function goMenu() {
    hideModals();
    clearHeldInputs();
    physics.reset();
    effects.clear();
    if (coins) coins.reset();
    if (dom.coinCounter) dom.coinCounter.classList.remove('is-bumped', 'is-complete');
    setText(dom.coinCount, '0');
    dom.hud.hidden = true;
    dom.intro.classList.remove('is-leaving');
    document.body.classList.remove('is-driving', 'is-boosting');
    dom.boostOverlay.style.opacity = '0';
    dom.mudOverlay.style.opacity = '0';
    dom.zoneBanner.classList.remove('is-visible');
    dom.toast.classList.remove('is-visible');
    app.state = 'intro';
    app.currentRegion = null;
    lastTime = performance.now();
    if (audio) audio.setPaused(false).then(() => audio.start()).catch(() => {});
  }

  function resetToTrack() {
    if (app.state !== 'driving') return;
    const info = track.nearest(physics.x, physics.z, physics.hint);
    physics.placeAt(info.u);
    physics.rpm = physics.idleRpm;
    physics.jolt = 0;
    showToast('БАГГИ ВОЗВРАЩЁН НА КОЛЕЮ');
    if (audio) audio.triggerUiClick(0.82);
  }

  function handleEvents() {
    if (!physics.events.length) return;
    for (const ev of physics.events) {
      if (ev.type === 'shift') {
        if (audio) audio.triggerShift(ev.up);
      } else if (ev.type === 'impact') {
        if (audio) audio.triggerThud(ev.strength);
        emitImpactBurst(ev.strength);
        if (ev.strength > 0.42) showToast('ОСТОРОЖНО СО СТВОЛАМИ');
      } else if (ev.type === 'splash') {
        if (audio) audio.triggerSplash(ev.strength);
        emitSplash(ev.strength);
      } else if (ev.type === 'landing') {
        if (audio) audio.triggerThud(ev.strength * 0.75);
        emitLandingBurst(ev.strength, ev.surface);
        if (ev.airTime > 0.24) showToast(`ПОЛЁТ · ${ev.airTime.toFixed(2)} С`);
      }
    }
    physics.events.length = 0;
  }

  function triggerFinish() {
    app.finalTime = app.elapsed;
    app.state = 'finishing';
    app.finishDelay = 1.35;
    app.zoneHideAt = 0;
    dom.zoneBanner.classList.remove('is-visible');
    document.body.classList.remove('is-boosting');
    if (audio) audio.triggerUiClick(1.55);
  }

  function showResults() {
    app.state = 'results';
    const t = app.finalTime;
    app.newRecord = !app.best || t < app.best;
    if (app.newRecord && !DEBUG && !AUTO) {
      app.best = t;
      try { localStorage.setItem(BEST_KEY, String(t)); } catch (e) {}
    } else if (app.newRecord) {
      app.newRecord = true;
    }
    setText(dom.resultTime, formatTime(t));
    setText(dom.bestTime, app.best ? formatTime(app.best) : formatTime(t));
    dom.recordBadge.hidden = !app.newRecord;
    setText(dom.resultSpeed, String(Math.round(physics.maxSpeed)));
    setText(dom.resultMud, (physics.timeInMud).toFixed(1).replace('.', ','));
    setText(dom.resultCoins, `${coins ? coins.collected : 0} / ${coins ? coins.total : 97}`);
    setText(dom.resultDistance, fmtInt(Math.min(physics.distance, track.length)));
    const quotes = app.newRecord
      ? ['Лес аплодирует ветвями. Новый рекорд тракта!', 'Чистое время! Багги в грязи, а секундомер в восторге.', 'Вот это заезд. Топь ещё долго будет отплёвываться торфом.']
      : ['Багги в грязи, лес доволен. Есть куда прибавить!', 'Топь запомнила твой номер. Попробуй пройти её чище.', 'Хороший круг. Теперь попробуй отыграть пару секунд.'];
    setText(dom.finishQuote, coins && coins.collected === coins.total
      ? 'Все золотые монеты в кармане, полный бак и грязные брызги до неба. Идеальный заезд!'
      : quotes[Math.floor(Math.random() * quotes.length)]);
    dom.results.hidden = false;
    clearHeldInputs();
    document.body.classList.remove('is-boosting');
    physics.wheelOmega = [0, 0, 0, 0];
    physics.speed = 0; physics.vf = 0; physics.vl = 0; physics.braking = 0.6;
    if (audio) audio.triggerSplash(0.8);
  }

  // ───────────────────────────── Фиксированный шаг и логика круга ─────────────────────────────
  function fixedUpdate(dt) {
    let input;
    if (app.state === 'finishing') input = { throttle: 0, brake: 0.52, steer: 0, handbrake: false, boost: false };
    else if (app.auto) input = physics.autopilot();
    else input = getInput();
    physics.inputDebug = input;
    physics.step(dt, input);
    handleEvents();
    if (app.state === 'driving' && coins) {
      const picked = coins.detect(physics.x, physics.z);
      if (picked.length) collectCoins(picked);
    }
    if (app.state === 'driving') {
      app.elapsed += dt;
      if (app.mode === 'timed' && physics.totalProgress >= physics.targetProgress) {
        triggerFinish();
      } else if (app.mode === 'free') {
        const completed = physics.totalProgress >= physics.targetProgress
          ? Math.floor(physics.totalProgress - physics.targetProgress + 1e-7) + 1 : 0;
        if (completed > physics.lapsDone) {
          physics.lapsDone = completed;
          const lapTime = app.elapsed - app.lastLapAt;
          app.lastLapAt = app.elapsed;
          showToast(`КРУГ ${pad2(completed)} · ${formatTime(lapTime)}`);
          if (audio) audio.triggerUiClick(1.35);
        }
      }
    }
  }

  function updateHUDStatic() {
    setText(dom.modeLabel, app.mode === 'timed' ? 'ЗАЕЗД НА ВРЕМЯ' : 'СВОБОДНЫЙ ВЫЕЗД');
  }

  function updateHUD(time) {
    // Приборы и текст обновляются 30 раз в секунду даже на 60/120 Гц дисплее.
    // Экономия CPU особенно заметна на телефоне; таймер и физика идут с полной частотой.
    if (time - app.hudDrawAt < 1 / 34) return;
    app.hudDrawAt = time;
    const p = physics;
    const timeText = formatTime(app.state === 'finishing' || app.state === 'results' ? app.finalTime : app.elapsed);
    setText(dom.timer, timeText);
    setText(dom.speedValue, String(Math.round(p.speed * 3.6)));
    setText(dom.gearValue, String(p.gear));
    drawGauge();
    updateMinimap();
    setStyle(dom.boostFill, 'width', Math.round(clamp01(p.boostActive ? p.boost : p.boost) * 100) + '%');

    // Дистанция и прогресс текущего круга.
    let frac, distanceNow, lapNumber;
    if (app.mode === 'timed') {
      frac = clamp01(p.totalProgress / p.targetProgress);
      distanceNow = frac * track.length;
      lapNumber = 1;
      setText(dom.lapLabel, 'КРУГ 01 / 01');
    } else {
      const completed = p.totalProgress >= p.targetProgress ? Math.floor(p.totalProgress - p.targetProgress + 1e-7) + 1 : 0;
      frac = clamp01((p.totalProgress - completed) / p.targetProgress);
      distanceNow = frac * track.length;
      lapNumber = completed + 1;
      setText(dom.lapLabel, 'КРУГ ' + pad2(lapNumber));
    }
    setStyle(dom.progressFill, 'width', (frac * 100).toFixed(1) + '%');
    setText(dom.distanceLabel, `${fmtInt(distanceNow)} / ${fmtInt(track.length)} М`);
    setText(dom.mapRegion, p.region ? p.region.label.split(' ')[0] : '');

    // Телеметрия покрытия.
    const names = { dirt: 'ГРУНТОВКА', mud: 'БОЛОТО', shoulder: 'ОБОЧИНА', forest: 'ЛЕСНАЯ ПОДСТИЛКА' };
    let grip = p.surface === 'mud' ? 24 + (1 - p.mud) * 20 : p.surface === 'forest' ? 55 : p.surface === 'shoulder' ? 70 : 86;
    if (p.surface === 'mud') grip -= p.slip * 8;
    if (p.airborne) grip = 0;
    setText(dom.surfaceName, p.airborne ? 'В ПОЛЁТЕ' : (names[p.surface] || 'ГРУНТОВКА'));
    setText(dom.surfaceChip, p.airborne ? 'ВОЗДУХ' : p.surface === 'mud' ? 'ЖИЖА' : p.surface === 'forest' ? 'ЛЕС' : p.surface === 'shoulder' ? 'ОБОЧИНА' : '4×4');
    setText(dom.gripValue, Math.round(clamp(grip, 8, 96)) + '%');
    setText(dom.slipValue, Math.round(clamp01(p.slip) * 100) + '%');
    setStyle(dom.gripFill, 'width', clamp(grip, 8, 96).toFixed(0) + '%');
    setStyle(dom.slipFill, 'width', (clamp01(p.slip) * 100).toFixed(0) + '%');
    dom.telemetry.classList.toggle('is-mud', p.mud > 0.16 && !p.airborne);
    dom.telemetry.classList.toggle('is-slipping', p.slip > 0.33);
    let hint;
    if (p.airborne) {
      hint = 'Колёса вывешены — встречай приземление рулём!';
    } else if (p.surface === 'mud') {
      if (p.region && p.region.label === 'ГРЯЗЕВОЙ ВЗВОЗ') hint = 'Скользкий подъём: турбоподдув и побольше оборотов!';
      else if (p.mud > 0.82) hint = 'Топь буксует под колёсами — держи газ и обороты!';
      else hint = 'Вязкая жижа: не бросай газ, работай рулём.';
    } else if (p.surface === 'forest') {
      hint = 'Лесная подстилка: сцепление ниже, следи за стволами.';
    } else if (p.surface === 'shoulder') {
      hint = 'Обочина рыхлая — возвращайся на колею.';
    } else if (p.slip > 0.32 && p.throttle > 0.2) {
      hint = 'Колёса буксуют — приотпусти газ, чтобы поймать зацеп.';
    } else {
      hint = p.region ? p.region.hint : 'Держи колею — лес не терпит суеты.';
    }
    setText(dom.surfaceHint, hint);
  }

  function showZone(region, initial = false) {
    if (!region) return;
    app.currentRegion = region.label;
    const tags = {
      clearing: 'СТАРТ · СЕВЕРНЫЙ ТРАКТ', climb: 'ПОДЪЁМ', bog: 'БОЛОТО · ОПАСНЫЙ УЧАСТОК',
      ridge: 'ВОЛНИСТЫЙ ГРЕБЕНЬ', descent: 'КРУТОЙ СПУСК', forest: 'ЛЕСНОЙ УЧАСТОК', finish: 'ФИНИШНЫЙ ОТРЕЗОК',
    };
    const tag = region.tag || tags[region.kind] || 'УЧАСТОК ТРАССЫ';
    setText(dom.zoneTag, tag);
    setText(dom.zoneName, region.label);
    setText(dom.zoneHint, region.hint);
    dom.zoneBanner.classList.toggle('is-bog', region.kind === 'bog' || !!region.mud);
    dom.zoneBanner.classList.add('is-visible');
    app.zoneHideAt = performance.now() + (initial ? 2300 : 3100);
  }

  function showToast(text, duration = 2100) {
    setText(dom.toast, text);
    dom.toast.classList.add('is-visible');
    app.toastHideAt = performance.now() + duration;
  }

  // ───────────────────────────── Частицы: пыль, торф, выхлоп ─────────────────────────────
  const COL = {
    dustRoad: rgb('#c9b18d'), dustDry: rgb('#d6bd97'), dustForest: rgb('#aa9878'), dustShade: rgb('#8f8066'),
    leafGold: rgb('#e0ad52'), leafOrange: rgb('#c97432'), leafOlive: rgb('#a8a04f'),
    mudDark: rgb('#3e2c1e'), mudMid: rgb('#5b432d'), mudLight: rgb('#80694a'), mudWet: rgb('#6f624b'),
    smokeIdle: rgb('#9b9a90'), smokeLoad: rgb('#77766e'), smokeBoost: rgb('#b7a18e'),
    coinWhite: rgb('#fff5c2'), coinGold: rgb('#ffd45a'), coinHot: rgb('#ff9f1f'), coinAmber: rgb('#ffb938'),
  };
  const leafColors = [COL.leafGold, COL.leafOrange, COL.leafOlive];
  const coinColors = [COL.coinWhite, COL.coinGold, COL.coinHot, COL.coinAmber];

  function emitCoinBurst(x, y, z) {
    if (!effects) return;
    const r = Math.random;
    // Central soft flash and a fan of bright golden sparks.
    effects.spawn({
      x, y, z, vx: 0, vy: 0.35, vz: 0, gravity: 0.2, drag: 2.4, life: 0.28,
      size0: 0.28, size1: 1.05, alpha: 0.46, ...COL.coinWhite, fadeIn: 0.04,
    });
    for (let i = 0; i < 18; i++) {
      const a = r() * Math.PI * 2;
      const radial = 0.7 + r() * 3.1;
      const col = coinColors[Math.floor(r() * coinColors.length)];
      effects.spawn({
        x: x + (r() - 0.5) * 0.28, y: y + (r() - 0.5) * 0.24, z: z + (r() - 0.5) * 0.28,
        vx: Math.cos(a) * radial + physics.vx * 0.22, vy: 0.85 + r() * 3.3, vz: Math.sin(a) * radial + physics.vz * 0.22,
        gravity: -5.8, drag: 1.15, life: 0.34 + r() * 0.46,
        size0: 0.1 + r() * 0.095, size1: 0.022 + r() * 0.028, alpha: 0.9, ...col, fadeIn: 0.025,
      });
    }
  }

  function emitLandingBurst(strength, surface) {
    if (!effects) return;
    if (surface === 'mud') { emitSplash(Math.min(1.15, strength + 0.2)); return; }
    const r = Math.random;
    const c1 = surface === 'forest' ? COL.dustForest : COL.dustRoad;
    const c2 = surface === 'forest' ? COL.leafOrange : COL.dustDry;
    for (const side of [-1, 1]) {
      for (const front of [false, true]) {
        const w = wheelWorld(side, front);
        for (let i = 0; i < 3; i++) {
          effects.spawn({
            x: w.x + (r() - 0.5) * 0.32, y: w.y + 0.05 + r() * 0.08, z: w.z + (r() - 0.5) * 0.32,
            vx: physics.vx * 0.2 + (r() - 0.5) * 1.7, vy: 0.3 + r() * 1.3 * strength,
            vz: physics.vz * 0.2 + (r() - 0.5) * 1.7,
            gravity: 0.12, drag: 2.0, life: 0.48 + r() * 0.55,
            size0: 0.2 + r() * 0.14, size1: 0.85 + r() * 0.85 * strength,
            alpha: 0.19 + r() * 0.11, ...(r() < 0.72 ? c1 : c2),
          });
        }
      }
    }
  }

  function collectCoins(indices) {
    const gap = app.elapsed - app.lastCoinAt;
    app.coinCombo = gap > 1.4 ? 0 : app.coinCombo + 1;
    app.lastCoinAt = app.elapsed;
    let pitch = app.coinCombo;
    for (const idx of indices) {
      const c = coins.defs[idx];
      emitCoinBurst(c.x, c.y, c.z);
      if (audio) audio.triggerCoin(pitch++);
    }
    setText(dom.coinCount, String(coins.collected));
    dom.coinCounter.classList.remove('is-bumped');
    // Принудительный reflow перезапускает короткую анимацию подпрыгивания счётчика.
    void dom.coinCounter.offsetWidth;
    dom.coinCounter.classList.add('is-bumped');
    if (coins.collected === coins.total) {
      dom.coinCounter.classList.add('is-complete');
      showToast(`ВСЕ МОНЕТЫ СОБРАНЫ · ${coins.total}`, 3200);
    }
  }

  function wheelWorld(side, front) {
    const fx = Math.sin(physics.yaw), fz = Math.cos(physics.yaw);
    const rx = Math.cos(physics.yaw), rz = -Math.sin(physics.yaw);
    const lx = side * physics.trackHalf;
    const lz = front ? 1.305 : -1.345;
    const wx = physics.x + rx * lx + fx * lz;
    const wz = physics.z + rz * lx + fz * lz;
    return { x: wx, z: wz, y: track.heightAt(wx, wz, physics.hint) + 0.07 };
  }

  function emitSplash(strength) {
    if (!effects) return;
    const r = Math.random;
    const fx = Math.sin(physics.yaw), fz = Math.cos(physics.yaw);
    const rx = Math.cos(physics.yaw), rz = -Math.sin(physics.yaw);
    for (let side = -1; side <= 1; side += 2) {
      const w = wheelWorld(side, true);
      for (let i = 0; i < 11; i++) {
        const c = i % 3 === 0 ? COL.mudWet : (i % 2 === 0 ? COL.mudMid : COL.mudDark);
        effects.spawn({
          x: w.x + (r() - 0.5) * 0.3, y: w.y + 0.04, z: w.z + (r() - 0.5) * 0.3,
          vx: physics.vx * 0.4 + fx * (r() * 4 + 1) + rx * side * (1 + r() * 3.2),
          vy: 1.4 + r() * 3.4 * strength,
          vz: physics.vz * 0.4 + fz * (r() * 4 + 1) + rz * side * (1 + r() * 3.2),
          gravity: -12.5, drag: 0.4, life: 0.38 + r() * 0.55,
          size0: 0.085 + r() * 0.15, size1: 0.035 + r() * 0.05, alpha: 0.74 + r() * 0.2, ...c,
        });
      }
    }
  }

  function emitImpactBurst(strength) {
    if (!effects) return;
    const r = Math.random;
    for (let i = 0; i < 14; i++) {
      const a = r() * Math.PI * 2, sp = 1 + r() * 4 * strength;
      const c = i % 3 === 0 ? COL.leafOrange : (i % 3 === 1 ? COL.dustRoad : COL.dustShade);
      effects.spawn({
        x: physics.x + Math.sin(physics.yaw) * 1.1 + Math.cos(a) * 0.3,
        y: physics.y + 0.75 + r() * 0.8, z: physics.z + Math.cos(physics.yaw) * 1.1 + Math.sin(a) * 0.3,
        vx: physics.vx * 0.4 + Math.cos(a) * sp, vy: 1 + r() * 2.5, vz: physics.vz * 0.4 + Math.sin(a) * sp,
        gravity: i % 3 === 0 ? -3.5 : -0.6, drag: 1.5, life: 0.5 + r() * 0.7,
        size0: i % 3 === 0 ? 0.12 : 0.16 + r() * 0.15, size1: i % 3 === 0 ? 0.09 : 0.65 + r() * 0.5,
        alpha: i % 3 === 0 ? 0.86 : 0.24 + r() * 0.14, ...c,
      });
    }
  }

  function emitEffects(dt, time) {
    if (!effects) return;
    const p = physics, r = Math.random;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    const speed = Math.abs(p.speed);
    const spd = clamp01(speed / 28);
    const type = p.surface;

    // Дорожная пыль и лесной опад из-под колёс.
    if (speed > 1.2 && type !== 'mud') {
      let rate, c1, c2;
      if (type === 'dirt') { rate = (2.2 + 10.8 * spd) * (0.32 + 0.68 * p.throttle) + Math.abs(p.vl) * 0.9 + p.slip * 11; c1 = COL.dustRoad; c2 = COL.dustDry; }
      else if (type === 'shoulder') { rate = (4 + 13 * spd) * (0.35 + 0.65 * p.throttle) + Math.abs(p.vl) * 1.2; c1 = COL.dustDry; c2 = COL.dustRoad; }
      else { rate = (5 + 17 * spd) * (0.3 + 0.7 * p.throttle) + p.slip * 14; c1 = COL.dustForest; c2 = COL.dustShade; }
      app.dustAcc += rate * dt;
      while (app.dustAcc >= 1) {
        app.dustAcc -= 1;
        const side = (app.dustSide++ & 1) ? 1 : -1;
        const front = type === 'forest' && r() < 0.3;
        const w = wheelWorld(side, front);
        const col = r() < 0.55 ? c1 : c2;
        effects.spawn({
          x: w.x + (r() - 0.5) * 0.28, y: w.y + r() * 0.12, z: w.z + (r() - 0.5) * 0.28,
          vx: p.vx * 0.24 + rx * side * (0.3 + r() * 0.8) - fx * (0.3 + r() * 0.6) + (r() - 0.5) * 0.5,
          vy: 0.22 + r() * 0.75 + p.slip * (0.7 + r() * 1.3),
          vz: p.vz * 0.24 + rz * side * (0.3 + r() * 0.8) - fz * (0.3 + r() * 0.6) + (r() - 0.5) * 0.5,
          gravity: 0.13, drag: 1.75, life: 0.72 + r() * 0.95,
          size0: 0.24 + r() * 0.25, size1: 1.25 + r() * 1.55 + spd * 0.65,
          alpha: (type === 'dirt' ? 0.18 : 0.21) + r() * 0.12 + spd * 0.04, ...col,
        });
        // Золотые листья, вылетающие из-под колёс в лесу.
        if (type === 'forest' && r() < 0.38) {
          const leafCol = leafColors[Math.floor(r() * leafColors.length)];
          effects.spawn({
            x: w.x + (r() - 0.5) * 0.35, y: w.y + 0.05, z: w.z + (r() - 0.5) * 0.35,
            vx: p.vx * 0.32 + rx * side * (0.6 + r() * 1.2) + (r() - 0.5) * 1.4,
            vy: 1.1 + r() * 2.1, vz: p.vz * 0.32 + rz * side * (0.6 + r() * 1.2) + (r() - 0.5) * 1.4,
            gravity: -2.4, drag: 1.5, life: 0.8 + r() * 0.8, wobble: 1.6, phase: r() * 6.28,
            size0: 0.1 + r() * 0.08, size1: 0.07 + r() * 0.05, alpha: 0.78 + r() * 0.18, ...leafCol,
            fadeIn: 0.04,
          });
        }
      }
    }

    // Торфяная жижа: чем сильнее пробуксовка, тем мощнее веер из-под колёс.
    if (p.mud > 0.08) {
      const energy = clamp(0.28 + p.slip * 1.38 + speed / 16, 0.22, 1.7) * (0.42 + 0.58 * clamp01(p.throttle + speed / 12));
      let rate = p.mud * energy * (13 + 82 * p.slip);
      if (p.throttle < 0.05 && speed < 1) rate = 0;
      app.mudAcc += rate * dt;
      while (app.mudAcc >= 1) {
        app.mudAcc -= 1;
        const pick = r();
        const side = pick < 0.5 ? -1 : 1;
        const front = pick > 0.82 && p.slip > 0.25;
        const w = wheelWorld(side, front);
        const mix = r();
        const col = mix < 0.36 ? COL.mudDark : mix < 0.7 ? COL.mudMid : mix < 0.92 ? COL.mudLight : COL.mudWet;
        const roost = (2.0 + 7.2 * p.slip * clamp01(p.throttle + 0.2) + r() * 2.2) * (front ? 0.52 : 1);
        const small = r() < 0.28;
        effects.spawn({
          x: w.x + (r() - 0.5) * 0.25, y: w.y + 0.03 + r() * 0.09, z: w.z + (r() - 0.5) * 0.25,
          vx: p.vx * 0.46 - fx * roost + rx * side * (0.5 + r() * (1.7 + p.slip * 2.8)) + (r() - 0.5) * 1.2,
          vy: (small ? 1.4 : 1.9) + r() * (2.2 + p.slip * 4.6),
          vz: p.vz * 0.46 - fz * roost + rz * side * (0.5 + r() * (1.7 + p.slip * 2.8)) + (r() - 0.5) * 1.2,
          gravity: -12.8, drag: 0.38, life: small ? 0.28 + r() * 0.35 : 0.38 + r() * 0.6,
          size0: small ? 0.05 + r() * 0.055 : 0.085 + r() * 0.155,
          size1: small ? 0.025 + r() * 0.02 : 0.035 + r() * 0.065,
          alpha: small ? 0.64 + r() * 0.18 : 0.80 + r() * 0.17, ...col, fadeIn: 0.025,
        });
      }
      // Водянистая взвесь над колеёй — маленькие светлые капли.
      if (p.slip > 0.32 && p.throttle > 0.3) {
        app.mistAcc += dt * (p.slip * 15 * p.mud);
        while (app.mistAcc >= 1) {
          app.mistAcc -= 1;
          const side = r() < 0.5 ? -1 : 1;
          const w = wheelWorld(side, false);
          effects.spawn({
            x: w.x, y: w.y + 0.1, z: w.z,
            vx: p.vx * 0.3 - fx * (1 + r() * 2.4) + rx * side * (0.4 + r() * 1.5),
            vy: 1.4 + r() * 2.6, vz: p.vz * 0.3 - fz * (1 + r() * 2.4) + rz * side * (0.4 + r() * 1.5),
            gravity: -8.5, drag: 0.8, life: 0.32 + r() * 0.42,
            size0: 0.045 + r() * 0.05, size1: 0.04 + r() * 0.06, alpha: 0.34 + r() * 0.22, ...COL.mudWet,
          });
        }
      }
    }

    // Дымок из сдвоенного выпуска.
    const idlePuff = 3.4 + (p.rpm / 7000) * 2.5;
    const loadPuff = p.throttle > 0.12 ? 14 + p.throttle * 20 + p.boost * 19 : idlePuff;
    app.exhaustAcc += dt * loadPuff;
    while (app.exhaustAcc >= 1) {
      app.exhaustAcc -= 1;
      const side = (app.exhaustSide++ & 1) ? 1 : -1;
      const lx = side * 0.455, ly = 0.89, lz = -2.04;
      const wx = p.x + rx * lx + fx * lz, wz = p.z + rz * lx + fz * lz;
      const load = clamp01(p.throttle * 0.8 + p.boost * 0.4);
      const col = p.boostActive ? COL.smokeBoost : (p.throttle > 0.25 ? COL.smokeLoad : COL.smokeIdle);
      effects.spawn({
        x: wx + (r() - 0.5) * 0.08, y: p.y + ly + (r() - 0.5) * 0.04, z: wz + (r() - 0.5) * 0.08,
        vx: p.vx * 0.3 - fx * (0.7 + r() * 1.2 + p.boost * 0.8) + rx * side * (0.1 + r() * 0.28),
        vy: 0.3 + r() * 0.55 + p.boost * 0.3,
        vz: p.vz * 0.3 - fz * (0.7 + r() * 1.2 + p.boost * 0.8) + rz * side * (0.1 + r() * 0.28),
        gravity: 0.22, drag: 1.9, life: 0.42 + r() * 0.46 + load * 0.2,
        size0: 0.055 + r() * 0.045, size1: 0.46 + r() * 0.36 + load * 0.18,
        alpha: 0.075 + load * 0.105 + p.boost * 0.045, ...col, fadeIn: 0.18,
      });
    }

    // Редкие листья, планирующие рядом с камерой.
    app.leafAcc += dt * (0.45 + (p.surface === 'forest' ? 0.9 : 0));
    if (app.leafAcc >= 6) {
      app.leafAcc = 0;
      const c = leafColors[Math.floor(r() * leafColors.length)];
      effects.spawn({
        x: camera.position.x + (r() - 0.5) * 20, y: camera.position.y + 5 + r() * 4, z: camera.position.z + (r() - 0.5) * 20,
        vx: 0.35 + r() * 0.6 - p.vx * 0.08, vy: -0.3 - r() * 0.45, vz: -0.25 + r() * 0.5 - p.vz * 0.08,
        gravity: 0.02, drag: 0.3, life: 6 + r() * 4, wobble: 1.6, phase: r() * 6.28,
        size0: 0.11 + r() * 0.06, size1: 0.09 + r() * 0.06, alpha: 0.75, ...c, fadeIn: 0.08,
      });
    }
  }

  function updateGameplay(dt, time) {
    const p = physics;
    emitEffects(dt, time);
    if (p.region && p.region.label !== app.currentRegion && app.state === 'driving') showZone(p.region);
    const now = performance.now();
    if (app.zoneHideAt && now > app.zoneHideAt) { dom.zoneBanner.classList.remove('is-visible'); app.zoneHideAt = 0; }
    if (app.toastHideAt && now > app.toastHideAt) { dom.toast.classList.remove('is-visible'); app.toastHideAt = 0; }
    const boosting = app.state === 'driving' && p.boostActive && p.boost > 0.12;
    if (app.boostingClass !== boosting) {
      app.boostingClass = boosting;
      document.body.classList.toggle('is-boosting', boosting);
    }
    const mudOpacity = clamp01(p.mud * 0.7 + p.mudCoating * 0.12).toFixed(2);
    if (app.mudOverlayOpacity !== mudOpacity) {
      app.mudOverlayOpacity = mudOpacity;
      dom.mudOverlay.style.opacity = mudOpacity;
    }
  }

  // ───────────────────────────── Камера ─────────────────────────────
  const desiredPos = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
  const desiredLook = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
  function dampObj(cur, target, lambda, dt) {
    const k = 1 - Math.exp(-lambda * dt);
    cur.x += (target.x - cur.x) * k;
    cur.y += (target.y - cur.y) * k;
    cur.z += (target.z - cur.z) * k;
  }

  function updateCamera(dt, time, snap = false, state = physics) {
    if (!camera || !physics) return;
    if (app.state === 'paused') return;
    const p = state || physics;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    let posX, posY, posZ, lookX, lookY, lookZ, fov, lambdaPos, lambdaLook, shake = 0;
    if (app.state === 'intro' || app.state === 'results') {
      // Кинематографичный портрет багги: камера медленно дышит на солнечной стороне.
      const sway = Math.sin(time * 0.24);
      const breath = Math.cos(time * 0.19);
      const lx = -3.78 + sway * 0.3;
      const lz = 5.18 + breath * 0.22;
      const ly = 1.64 + Math.sin(time * 0.31) * 0.07;
      posX = p.x + rx * lx + fx * lz;
      posZ = p.z + rz * lx + fz * lz;
      posY = p.y + ly;
      const focusX = p.x + fx * 0.18, focusY = p.y + 0.96, focusZ = p.z + fz * 0.18;
      let dx = focusX - posX, dy = focusY - posY, dz = focusZ - posZ;
      const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      let camRX = -dz, camRZ = dx;
      const rl = Math.hypot(camRX, camRZ) || 1; camRX /= rl; camRZ /= rl;
      // Сдвигаем точку взгляда влево, чтобы багги занял правую часть кадра.
      const portraitShift = window.innerWidth < 900 ? 0.15 : 1.34;
      lookX = focusX - camRX * portraitShift;
      lookY = focusY + (window.innerWidth < 900 ? 0.22 : 0.06);
      lookZ = focusZ - camRZ * portraitShift;
      fov = 51; lambdaPos = 2.3; lambdaLook = 2.8;
    } else if (app.cameraMode === 1) {
      // Вид с капота.
      posX = p.x + rx * 0.02 + fx * 0.69;
      posZ = p.z + rz * 0.02 + fz * 0.69;
      posY = p.y + 1.52 + p.pitchSlope * 0.69;
      lookX = p.x + fx * 18 + rx * 0.02;
      lookZ = p.z + fz * 18 + rz * 0.02;
      lookY = p.y + 1.25 + p.pitchSlope * 18;
      const sp = clamp01(Math.abs(p.vf) / 44);
      fov = 69 + sp * 10 + p.boost * 4; lambdaPos = 19; lambdaLook = 16;
      shake = p.jolt * 0.2 + clamp01(Math.abs(p.vf) / 20) * (p.surface === 'forest' ? 0.045 : p.surface === 'mud' ? 0.032 : 0.014);
    } else if (app.cameraMode === 2) {
      const sp = clamp01(Math.abs(p.vf) / 44);
      posX = p.x + rx * 0.55 + fx * (-10.9);
      posZ = p.z + rz * 0.55 + fz * (-10.9);
      posY = p.y + 5.15;
      lookX = p.x + fx * 3.5; lookY = p.y + 0.92; lookZ = p.z + fz * 3.5;
      fov = 55 + sp * 6; lambdaPos = 4.6; lambdaLook = 6.1;
      shake = p.jolt * 0.18;
    } else {
      // Классическая погоня: багги внизу кадра, дорога уходит к солнцу.
      const sp = clamp01(Math.abs(p.vf) / 44);
      const drift = clamp(-p.yawRate * 0.28 + p.vl * 0.075, -0.58, 0.58);
      const lx = drift;
      const lz = -(7.05 + sp * 0.55);
      const ly = 3.0 + sp * 0.34;
      posX = p.x + rx * lx + fx * lz;
      posZ = p.z + rz * lx + fz * lz;
      posY = p.y + ly;
      const ahead = 2.3 + sp * 3.6;
      lookX = p.x + fx * ahead + rx * drift * 0.45;
      lookY = p.y + 1.14 + sp * 0.07;
      lookZ = p.z + fz * ahead + rz * drift * 0.45;
      fov = 60.5 + sp * 8.5 + p.boost * 4.5;
      lambdaPos = 5.9; lambdaLook = 8.2;
      shake = p.jolt * 0.23 + sp * (p.surface === 'forest' ? 0.038 : p.surface === 'mud' ? 0.025 : p.surface === 'shoulder' ? 0.018 : 0.009);
    }
    if (snap) {
      app.camPos.x = posX; app.camPos.y = posY; app.camPos.z = posZ;
      app.camLook.x = lookX; app.camLook.y = lookY; app.camLook.z = lookZ;
      app.camFov = fov;
    } else {
      desiredPos.set(posX, posY, posZ);
      desiredLook.set(lookX, lookY, lookZ);
      dampObj(app.camPos, desiredPos, lambdaPos, dt);
      dampObj(app.camLook, desiredLook, lambdaLook, dt);
      app.camFov = damp(app.camFov, fov, 4.2, dt);
    }
    // Камера не проваливается под землю на уклонах.
    if (app.state === 'driving' || app.state === 'finishing') {
      const groundHere = track.heightAt(app.camPos.x, app.camPos.z, -1) + 0.38;
      if (app.camPos.y < groundHere) app.camPos.y += (groundHere - app.camPos.y) * Math.min(1, dt * 18);
    }
    camera.position.copy(app.camPos);
    if (shake > 0.0001) {
      camera.position.x += Math.sin(time * 53.3) * shake;
      camera.position.y += Math.sin(time * 61.7 + 0.8) * shake * 0.82;
      camera.position.z += Math.cos(time * 47.9 + 0.3) * shake * 0.7;
    }
    camera.lookAt(app.camLook.x, app.camLook.y, app.camLook.z);
    camera.fov = app.camFov;
    camera.updateProjectionMatrix();
  }

  // ───────────────────────────── Звук и отладка ─────────────────────────────
  function updateAudio(dt, time) {
    if (!audio || !audio.ready || audio.paused) return;
    if (app.state === 'driving' || app.state === 'finishing') {
      audio.update(physics, dt);
    } else if (app.state === 'intro' || app.state === 'results') {
      audio.update({
        rpm: physics.idleRpm + Math.sin(time * 4.7) * 24 + Math.sin(time * 8.3) * 11,
        throttle: 0, speed: 0, mud: 0, slip: 0, boost: 0, surface: 'dirt', handbrake: false,
      }, dt);
    }
  }

  function updateDebug(now) {
    if (!DEBUG || now - debugLast < 110) return;
    debugLast = now;
    const p = physics;
    dom.debugPanel.textContent = [
      `state ${app.state}   mode ${app.mode}${app.auto ? '  AUTOPILOT' : ''}`,
      `fps ${fpsSmooth.toFixed(0)}   speed ${(p.speed * 3.6).toFixed(1)} km/h   rpm ${p.rpm.toFixed(0)} g${p.gear}`,
      `surface ${p.surface}   mud ${p.mud.toFixed(2)}   slip ${p.slip.toFixed(2)}   coating ${p.mudCoating.toFixed(2)}`,
      `air ${p.airborne ? 1 : 0}   vy ${p.vy.toFixed(2)}   airTime ${p.airTime.toFixed(2)}   airMax ${p.airTimeMax.toFixed(2)}   landings ${p.landings}   lastHit ${p.lastLanding.toFixed(2)}`,
      `u ${p.u.toFixed(4)}   progress ${p.totalProgress.toFixed(4)} / ${p.targetProgress.toFixed(4)}   laps ${p.lapsDone}`,
      `time ${app.elapsed.toFixed(2)}   best ${app.best ? app.best.toFixed(2) : '—'}   boost ${p.boost.toFixed(2)}`,
      `input thr ${(p.inputDebug && p.inputDebug.throttle || 0).toFixed(2)} brk ${(p.inputDebug && p.inputDebug.brake || 0).toFixed(2)} str ${(p.inputDebug && p.inputDebug.steer || 0).toFixed(2)} ang ${(p.inputDebug && p.inputDebug._angle || 0).toFixed(2)} lat ${(p.inputDebug && p.inputDebug._lateral || 0).toFixed(1)} off ${(p.inputDebug && p.inputDebug._offset || 0).toFixed(1)}`,
      `vf ${p.vf.toFixed(2)}   longAccel ${p.longAccel.toFixed(2)}   reverse ${p.reverseEngaged ? 'ON' : 'idle'}   reverseTimer ${p.reverseTimer.toFixed(2)}   jolt ${p.jolt.toFixed(2)}`,
      `xyz ${p.x.toFixed(1)} ${p.y.toFixed(2)} ${p.z.toFixed(1)}   yaw ${(p.yaw * 180 / Math.PI).toFixed(0)}`,
      `particles ${effects ? effects.parts.length : 0}   camera ${app.cameraMode} fov ${app.camFov.toFixed(1)}   coins ${coins ? coins.collected : 0}/${coins ? coins.total : 0}`,
      `audio ${audio && audio.ready ? audio.ctx.state : 'off'}   draw ${renderer.info.render.calls} tris ${(renderer.info.render.triangles / 1000).toFixed(0)}k`,
      `quality ${app.perf.tier}${app.perf.forced ? '*' : app.perf.lockTier ? '+locked' : ''}   fpsAvg ${app.perf.fps.toFixed(1)}   scale ${app.perf.renderScale.toFixed(2)}   pixelRatio ${renderer.getPixelRatio().toFixed(2)}   shadows ${renderer.shadowMap.enabled ? app.perf.shadowEvery + 'f' : 'off'}`,
    ].join('\n');
  }

  // ───────────────────────────── Главный кадр ─────────────────────────────
  function frame(now) {
    requestAnimationFrame(frame);
    if (!app.ready) return;
    let dt = (now - lastTime) / 1000;
    lastTime = now;
    if (!(dt > 0)) dt = 1 / 60;
    const realDt = dt;
    dt = Math.min(dt, 0.05);
    const time = now / 1000;
    fpsSmooth = fpsSmooth * 0.92 + (1 / Math.max(realDt, 0.001)) * 0.08;
    const active = app.state === 'driving' || app.state === 'finishing';
    let renderState = physics;
    if (active) {
      accumulator += dt;
      let steps = 0;
      while (accumulator >= FIXED && steps < 7 && (app.state === 'driving' || app.state === 'finishing')) {
        fixedUpdate(FIXED);
        accumulator -= FIXED;
        steps++;
      }
      if (accumulator > FIXED * 8) accumulator = 0;
      if (app.state === 'finishing') {
        app.finishDelay -= dt;
        if (app.finishDelay <= 0) showResults();
      }
      if (app.state === 'driving' || app.state === 'finishing') {
        renderState = physics.renderState(accumulator / FIXED);
        updateGameplay(dt, time);
      }
    }
    if (app.state !== 'paused') {
      updateCamera(dt, time, false, renderState);
      if (app.state === 'intro' || app.state === 'results') {
        physics.rpm = physics.idleRpm + Math.sin(time * 4.7) * 24 + Math.sin(time * 8.3) * 11;
        physics.boost = damp(physics.boost, 0, 3, dt);
        physics.braking = 0;
        physics.speed = 0;
      }
      buggy.update(dt, renderState, time);
      world.update(dt, time, camera, buggy.root.position);
      effects.update(dt, camera, renderer, time);
      if (coins) coins.update(time);
    }
    if (app.state === 'driving' || app.state === 'finishing') updateHUD(time);
    updateAudio(dt, time);
    // Сначала (возможно) корректируем размер буфера/профиль, и только потом рисуем кадр:
    // очищенный при resize canvas никогда не попадает на экран пустым.
    updateAdaptiveQuality(realDt);
    if (renderer.shadowMap.enabled) {
      app.perf.shadowTick++;
      if (app.perf.shadowTick >= app.perf.shadowEvery) {
        renderer.shadowMap.needsUpdate = true;
        app.perf.shadowTick = 0;
      }
    }
    renderer.render(scene, camera);
    updateDebug(now);
  }

  // ───────────────────────────── Запуск ─────────────────────────────
  async function boot() {
    try {
      // На опубликованном сайте сразу подхватываем свежую сборку, не дожидаясь
      // десятиминутного HTTP-кэша GitHub Pages. Локальный предпросмотр не кэшируем.
      try {
        if ('serviceWorker' in navigator && location.protocol === 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
          navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
        }
      } catch (e) {}
      loadSaved();
      setLoader(8, 'Раскладываем шрифты и краски…');
      try {
        await Promise.allSettled([
          document.fonts.load('400 80px "Russo One"', 'ЛЕСНОЙ ПРОГОН 07'),
          document.fonts.load('700 24px "Manrope"', 'Северный тракт'),
          document.fonts.load('500 20px "JetBrains Mono"', '0123456789'),
        ]);
        await document.fonts.ready;
      } catch (e) {}
      await nextFrame();
      dom.loaderStatus.textContent = 'Настраиваем свет и туман…';
      dom.loaderBar.style.width = '20%';
      await nextFrame();

      const canvas = dom.canvas || $('world');
      dom.canvas = canvas;
      isCoarseDevice = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || ((navigator.maxTouchPoints || 0) > 0 && window.matchMedia && window.matchMedia('(hover: none)').matches);
      if (isCoarseDevice || params.get('touch') === '1') document.body.classList.add('is-touch');
      const detected = detectQuality();
      const initialProfile = QUALITY_PROFILES[detected.tier];
      app.perf.forced = detected.forced;
      app.perf.lockTier = !!detected.lockTier;
      app.perf.mobile = !!detected.mobile;
      app.perf.tier = detected.tier;
      app.perf.cap = initialProfile.dprCap;
      app.perf.minScale = initialProfile.minScale;
      app.perf.shadowEvery = initialProfile.shadowEvery;
      app.perf.renderScale = 1;
      renderer = new THREE.WebGLRenderer({ canvas, antialias: initialProfile.antialias, alpha: false, powerPreference: 'high-performance', stencil: false });
      applyResolution();
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.04;
      renderer.shadowMap.enabled = initialProfile.shadows;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.08, 1750);
      app.camPos = new THREE.Vector3(); app.camLook = new THREE.Vector3();
      scene.environment = createEnvTexture();

      setLoader(37, 'Прокладываем лесную колею…');
      await nextFrame();
      track = new LP.Track();
      dom.loaderStatus.textContent = 'Выращиваем три тысячи стволов…';
      dom.loaderBar.style.width = '49%';
      await nextFrame();
      world = new LP.World(scene, track, renderer);
      dom.loaderStatus.textContent = 'Собираем багги «Тайга-07»…';
      dom.loaderBar.style.width = '76%';
      await nextFrame();
      buggy = new LP.Buggy(scene);
      effects = new LP.Effects(scene);
      coins = new LP.Coins(scene, track);
      audio = new LP.AudioEngine();
      audio.muted = app.prefs.muted; audio.volume = app.prefs.volume;
      audio.settings.engine = app.prefs.engine; audio.settings.tyres = app.prefs.tyres; audio.settings.ambient = app.prefs.ambient;
      physics = new LP.VehiclePhysics(track, world);
      setQualityTier(detected.tier, true);
      dom.loaderStatus.textContent = 'Прогреваем турбину…';
      dom.loaderBar.style.width = '92%';
      await nextFrame();
      setupUI();
      setupMinimap();
      setupInput();
      applyPrefsUI();
      setText(dom.coinTotal, String(coins.total));
      const camParam = Number(params.get('cam'));
      if (Number.isFinite(camParam) && camParam >= 0 && camParam <= 2 && params.has('cam')) app.cameraMode = camParam | 0;
      app.state = 'intro';
      updateCamera(1 / 60, 0, true);
      updateMinimap();
      world.update(0, 0, camera, buggy.root.position);
      renderer.render(scene, camera);
      await nextFrame();
      dom.loaderBar.style.width = '100%';
      dom.loaderStatus.textContent = 'Готово к выезду';
      await new Promise((resolve) => setTimeout(resolve, 260));
      dom.loader.classList.add('is-done');
      app.ready = true;
      lastTime = performance.now();
      requestAnimationFrame(frame);
      Object.assign(LP.game, {
        app, physics, track, world, buggy, effects, coins, audio, renderer, scene, camera,
        startGame, pauseGame, resumeGame, goMenu, resetToTrack,
      });

      if (AUTO || params.has('start')) {
        const startOverride = params.has('start') ? parseFloat(params.get('start')) : undefined;
        const autoMode = params.get('mode') === 'free' ? 'free' : (params.get('mode') === 'timed' ? 'timed' : 'timed');
        setTimeout(() => {
          // В автоматическом режиме не учитываем время в таблице рекордов.
          startGame({ mode: autoMode, startProgress: Number.isFinite(startOverride) ? startOverride : undefined });
        }, 280);
      }
    } catch (err) {
      showFatal(err);
    }
  }

  boot();
})();
