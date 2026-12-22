/* Полностью синтезированный звук: рядный турбомотор, покрышки, жижа, ветер и лес. */
(function () {
  'use strict';
  const LP = window.LP;
  const { clamp, lerp, damp } = LP.util;

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.ready = false;
      this.muted = false;
      this.volume = 0.8;
      this.settings = { engine: 0.8, tyres: 0.8, ambient: 0.65 };
      this.paused = false;
      this.birdTimer = 2.4;
      this.noiseBuffer = null;
      this.lastRpm = 950;
      this.slipSmooth = 0;
    }

    async start() {
      if (this.ready) {
        if (this.ctx.state === 'suspended' && !this.paused) await this.ctx.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC({ latencyHint: 'interactive' });
      const ctx = this.ctx;
      // Белый шум для покрышек, ветра, выпуска и ударов.
      const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = nb.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = nb;

      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.compressor = ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -18;
      this.compressor.knee.value = 22;
      this.compressor.ratio.value = 5;
      this.compressor.attack.value = 0.006;
      this.compressor.release.value = 0.24;
      this.master.connect(this.compressor).connect(ctx.destination);

      // ── Мотор ────────────────────────────────────────────────
      this.engineBus = ctx.createGain();
      this.engineBus.gain.value = 1.0;
      this.engineDrive = ctx.createWaveShaper();
      const curve = new Float32Array(2048);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1)) * 2 - 1;
        curve[i] = (1 + 3.2) * x / (1 + 3.2 * Math.abs(x));
      }
      this.engineDrive.curve = curve;
      this.engineDrive.oversample = '2x';
      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 480;
      this.engineFilter.Q.value = 1.25;
      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0.0001;
      this.engineDrive.connect(this.engineFilter).connect(this.engineGain).connect(this.master);
      const addOsc = (type, ratio, gain, detune = 0) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = 32;
        o.detune.value = detune;
        const g = ctx.createGain();
        g.gain.value = gain;
        o.connect(g).connect(this.engineBus);
        o.start();
        return o;
      };
      this.oscFire = addOsc('sawtooth', 1, 0.54, 0);
      this.oscHalf = addOsc('square', 0.5, 0.2, -6);
      this.oscDouble = addOsc('sawtooth', 2.01, 0.145, 7);
      this.oscSub = addOsc('triangle', 0.5, 0.4, 0);
      this.engineBus.connect(this.engineDrive);
      // Рокочущий выхлоп — шум, пропущенный через полосовой фильтр.
      this.exhaustFilter = ctx.createBiquadFilter();
      this.exhaustFilter.type = 'bandpass';
      this.exhaustFilter.frequency.value = 150;
      this.exhaustFilter.Q.value = 0.85;
      this.exhaustGain = ctx.createGain();
      this.exhaustGain.gain.value = 0.0001;
      this.noiseSource('exhaust', this.exhaustFilter, this.exhaustGain, 0.7);
      // Впуск — шумовой «вдох» на высоких оборотах.
      this.intakeFilter = ctx.createBiquadFilter();
      this.intakeFilter.type = 'bandpass';
      this.intakeFilter.frequency.value = 850;
      this.intakeFilter.Q.value = 0.8;
      this.intakeGain = ctx.createGain();
      this.intakeGain.gain.value = 0.0001;
      this.noiseSource('intake', this.intakeFilter, this.intakeGain, 0.6);
      // Турбина — тонкий свист, поднимающийся с оборотами.
      this.turboOsc = ctx.createOscillator();
      this.turboOsc.type = 'sine';
      this.turboOsc.frequency.value = 1700;
      this.turboGain = ctx.createGain();
      this.turboGain.gain.value = 0.0001;
      this.turboOsc.connect(this.turboGain).connect(this.master);
      this.turboOsc.start();

      // ── Покрышки и покрытие ───────────────────────────────────
      this.gravelFilter = ctx.createBiquadFilter();
      this.gravelFilter.type = 'bandpass';
      this.gravelFilter.frequency.value = 1450;
      this.gravelFilter.Q.value = 0.55;
      this.gravelGain = ctx.createGain();
      this.gravelGain.gain.value = 0.0001;
      this.noiseSource('gravel', this.gravelFilter, this.gravelGain, 0.56);
      this.gravelLow = ctx.createBiquadFilter();
      this.gravelLow.type = 'lowpass';
      this.gravelLow.frequency.value = 350;
      this.gravelLowGain = ctx.createGain();
      this.gravelLowGain.gain.value = 0.0001;
      this.noiseSource('rumble', this.gravelLow, this.gravelLowGain, 0.65);

      // Жижа: низкий чавкающий шум и влажный «шлёпок».
      this.mudFilter = ctx.createBiquadFilter();
      this.mudFilter.type = 'lowpass';
      this.mudFilter.frequency.value = 420;
      this.mudFilter.Q.value = 1.5;
      this.mudGain = ctx.createGain();
      this.mudGain.gain.value = 0.0001;
      this.noiseSource('mud', this.mudFilter, this.mudGain, 0.85);
      this.squelchFilter = ctx.createBiquadFilter();
      this.squelchFilter.type = 'bandpass';
      this.squelchFilter.frequency.value = 210;
      this.squelchFilter.Q.value = 1.9;
      this.squelchGain = ctx.createGain();
      this.squelchGain.gain.value = 0.0001;
      this.noiseSource('squelch', this.squelchFilter, this.squelchGain, 0.7);
      this.squelchOsc = ctx.createOscillator();
      this.squelchOsc.type = 'sine';
      this.squelchOsc.frequency.value = 74;
      this.squelchOscGain = ctx.createGain();
      this.squelchOscGain.gain.value = 0.0001;
      this.squelchOsc.connect(this.squelchOscGain).connect(this.master);
      this.squelchOsc.start();

      // ── Ветер и лес ──────────────────────────────────────────
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'lowpass';
      this.windFilter.frequency.value = 520;
      this.windFilter.Q.value = 0.4;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0.0001;
      this.noiseSource('wind', this.windFilter, this.windGain, 0.36);
      this.forestFilter = ctx.createBiquadFilter();
      this.forestFilter.type = 'bandpass';
      this.forestFilter.frequency.value = 2900;
      this.forestFilter.Q.value = 0.3;
      this.forestGain = ctx.createGain();
      this.forestGain.gain.value = 0.004;
      this.noiseSource('forest', this.forestFilter, this.forestGain, 0.12);
      this.ready = true;
      if (ctx.state === 'suspended' && !this.paused) await ctx.resume();
    }

    noiseSource(name, filter, gain, volume) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      // Разные стартовые фазы, чтобы шумовые слои не звучали синхронно.
      const offset = (name.length * 0.137) % 1.8;
      const pre = ctx.createGain();
      pre.gain.value = volume;
      src.connect(pre).connect(filter).connect(gain).connect(this.master);
      src.start(0, offset);
      return src;
    }

    setTarget(param, value, tau = 0.045) {
      param.setTargetAtTime(value, this.ctx.currentTime, tau);
    }

    async setPaused(paused) {
      this.paused = paused;
      if (!this.ctx) return;
      if (paused) await this.ctx.suspend();
      else await this.ctx.resume();
    }

    setMuted(muted) {
      this.muted = muted;
      if (this.master) this.setTarget(this.master.gain, muted ? 0 : this.volume, 0.03);
    }

    setVolume(v) {
      this.volume = clamp(v, 0, 1);
      if (this.master && !this.muted) this.setTarget(this.master.gain, this.volume, 0.04);
    }

    // state: rpm, throttle, speed (m/s), mud, slip, boost, surface, gear, handbrake
    update(state, dt) {
      if (!this.ready || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const rpm = clamp(state.rpm || 950, 750, 7600);
      const thr = clamp(state.throttle || 0, 0, 1);
      const speed = Math.abs(state.speed || 0);
      const mud = clamp(state.mud || 0, 0, 1);
      const slip = clamp(state.slip || 0, 0, 1);
      const boost = clamp(state.boost || 0, 0, 1);
      const fire = rpm / 30;
      const tau = 0.028;
      this.setTarget(this.oscFire.frequency, fire, tau);
      this.setTarget(this.oscHalf.frequency, fire * 0.5, tau);
      this.setTarget(this.oscDouble.frequency, fire * 2.01, tau);
      this.setTarget(this.oscSub.frequency, fire * 0.5, tau);
      const cutoff = 230 + rpm * 0.185 + thr * 780 + boost * 850 + slip * 160;
      this.setTarget(this.engineFilter.frequency, cutoff, 0.04);
      this.setTarget(this.engineFilter.Q, 1.0 + thr * 0.75, 0.05);
      const engineAmp = (0.053 + thr * 0.1 + Math.max(0, rpm - 4000) / 6000 * 0.044) * (0.35 + this.settings.engine * 0.72);
      this.setTarget(this.engineGain.gain, engineAmp, tau);
      this.setTarget(this.exhaustFilter.frequency, 115 + rpm * 0.038 + thr * 130 + slip * 40, 0.045);
      this.setTarget(this.exhaustGain.gain, (0.012 + thr * 0.11 + slip * 0.055) * this.settings.engine, 0.04);
      this.setTarget(this.intakeFilter.frequency, 620 + rpm * 0.24 + thr * 480, 0.05);
      this.setTarget(this.intakeGain.gain, (thr * (0.018 + rpm / 9000 * 0.07) + boost * 0.03) * this.settings.engine, 0.045);
      this.setTarget(this.turboOsc.frequency, 1350 + rpm * 0.29 + boost * 1250 + throttlePulse(thr) * 100, 0.055);
      this.setTarget(this.turboGain.gain, (0.0015 + boost * 0.027 * this.settings.engine + thr * rpm / 7000 * 0.007), 0.06);

      // Скорость колеса и покрытие определяют шум протектора.
      const speedNorm = clamp(speed / 38, 0, 1);
      const dirt = state.surface === 'dirt' ? 1 : state.surface === 'shoulder' ? 0.86 : state.surface === 'forest' ? 0.68 : 0;
      const roll = Math.pow(speedNorm, 0.72) * (1 - mud * 0.86);
      this.setTarget(this.gravelFilter.frequency, 650 + speedNorm * 1450 + slip * 500 + (state.surface === 'forest' ? -250 : 0), 0.08);
      this.setTarget(this.gravelGain.gain, roll * (0.06 + 0.13 * Math.abs(thr - 0.3) + slip * 0.08) * this.settings.tyres * (state.handbrake ? 1.45 : 1) * (dirt || 0.55), 0.06);
      this.setTarget(this.gravelLowGain.gain, roll * (0.06 + (state.surface === 'forest' ? 0.06 : 0.0)) * this.settings.tyres, 0.06);
      this.setTarget(this.gravelLow.frequency, 190 + speedNorm * 170, 0.08);

      // Болото чавкает тем громче, чем сильнее буксуют колёса.
      this.slipSmooth = damp(this.slipSmooth, slip, 6, dt);
      const squelchWobble = 0.55 + 0.45 * Math.sin(now * (6 + speed * 1.7)) * Math.sin(now * 2.31 + 1.3);
      const mudEnergy = mud * (0.2 + Math.abs(thr) * 0.7 + this.slipSmooth * 0.9);
      this.setTarget(this.mudGain.gain, mudEnergy * 0.25 * this.settings.tyres * (0.8 + squelchWobble * 0.25), 0.04);
      this.setTarget(this.mudFilter.frequency, 300 + rpm * 0.027 + thr * 230 + this.slipSmooth * 130, 0.05);
      this.setTarget(this.squelchFilter.frequency, 150 + speed * 18 + this.slipSmooth * 190 + Math.sin(now * 4.7) * 60, 0.04);
      this.setTarget(this.squelchGain.gain, mudEnergy * 0.085 * this.settings.tyres * (0.5 + 0.5 * Math.abs(Math.sin(now * 7.4 + Math.sin(now * 1.3)))), 0.035);
      this.setTarget(this.squelchOsc.frequency, 62 + speed * 4.2 + Math.sin(now * 5.8) * 15, 0.06);
      this.setTarget(this.squelchOscGain.gain, mudEnergy * 0.035 * this.settings.tyres, 0.06);

      this.setTarget(this.windGain.gain, (0.004 + Math.pow(speedNorm, 1.5) * 0.13) * this.settings.ambient, 0.13);
      this.setTarget(this.windFilter.frequency, 360 + speedNorm * 680, 0.12);
      // Птицы и ветер в кронах слышны на малой скорости.
      const forestLevel = (0.004 + (1 - speedNorm) * 0.004) * this.settings.ambient;
      this.setTarget(this.forestGain.gain, forestLevel, 0.2);
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = 2.4 + Math.random() * 6.5;
        if (speed < 5 && !this.muted) this.chirp();
      }
      this.lastRpm = rpm;
    }

    chirp() {
      try {
        const ctx = this.ctx, now = ctx.currentTime;
        const base = 2050 + Math.random() * 1100;
        const notes = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < notes; i++) {
          const o = ctx.createOscillator(); o.type = 'sine';
          const g = ctx.createGain();
          const t = now + i * 0.115;
          o.frequency.setValueAtTime(base * (1 + i * 0.08), t);
          o.frequency.exponentialRampToValueAtTime(base * (1.22 + Math.random() * 0.18), t + 0.06);
          o.frequency.exponentialRampToValueAtTime(base * 0.92, t + 0.11);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.034 * this.settings.ambient, t + 0.018);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
          o.connect(g).connect(this.master);
          o.start(t); o.stop(t + 0.15);
        }
      } catch (e) { /* звук не критичен для игры */ }
    }

    triggerThud(strength = 1) {
      if (!this.ready || this.ctx.state !== 'running') return;
      const ctx = this.ctx, now = ctx.currentTime;
      const s = clamp(strength, 0.15, 1.3);
      const osc = ctx.createOscillator(); osc.type = 'sine';
      osc.frequency.setValueAtTime(112, now);
      osc.frequency.exponentialRampToValueAtTime(39, now + 0.23);
      const g = ctx.createGain();
      g.gain.setValueAtTime(Math.max(0.0001, 0.44 * s), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      osc.connect(g).connect(this.master); osc.start(now); osc.stop(now + 0.38);
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520;
      const ng = ctx.createGain(); ng.gain.setValueAtTime(0.26 * s, now); ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      src.connect(f).connect(ng).connect(this.master); src.start(now, Math.random()); src.stop(now + 0.22);
    }

    triggerShift(up = true) {
      if (!this.ready || this.ctx.state !== 'running') return;
      const ctx = this.ctx, now = ctx.currentTime;
      // Короткий выхлоп-«пых» при переключении.
      const osc = ctx.createOscillator(); osc.type = 'square';
      osc.frequency.setValueAtTime(up ? 118 : 92, now);
      osc.frequency.exponentialRampToValueAtTime(up ? 62 : 55, now + 0.085);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.075, now); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
      osc.connect(g).connect(this.master); osc.start(now); osc.stop(now + 0.12);
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2350; f.Q.value = 1.2;
      const ng = ctx.createGain(); ng.gain.setValueAtTime(0.035, now); ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      src.connect(f).connect(ng).connect(this.master); src.start(now, Math.random()); src.stop(now + 0.26);
    }

    triggerSplash(strength = 1) {
      if (!this.ready || this.ctx.state !== 'running') return;
      const ctx = this.ctx, now = ctx.currentTime;
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(900, now);
      f.frequency.exponentialRampToValueAtTime(240, now + 0.45); f.Q.value = 0.7;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(0.22 * clamp(strength, 0.2, 1.4), now + 0.025); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
      src.connect(f).connect(g).connect(this.master); src.start(now, Math.random()); src.stop(now + 0.56);
    }

    // Звонкое трёхчастное «дзынь» за монету; серия подряд повышается по полутонам.
    triggerCoin(step = 0) {
      if (!this.ready || this.ctx.state !== 'running') return;
      const ctx = this.ctx, now = ctx.currentTime;
      const base = 1046.5 * Math.pow(2, (step % 8) / 12);
      const partials = [[1, 0.078, 0.26], [2.01, 0.032, 0.2], [2.76, 0.018, 0.14], [4.08, 0.009, 0.1]];
      for (const [ratio, amp, decay] of partials) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(base * ratio, now);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(amp, now + 0.007);
        g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
        o.connect(g).connect(this.master);
        o.start(now);
        o.stop(now + decay + 0.02);
      }
    }

    triggerUiClick(pitch = 1) {
      if (!this.ready || this.ctx.state !== 'running') return;
      const ctx = this.ctx, now = ctx.currentTime;
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(420 * pitch, now); o.frequency.exponentialRampToValueAtTime(260 * pitch, now + 0.07);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.05, now); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
      o.connect(g).connect(this.master); o.start(now); o.stop(now + 0.1);
    }
  }
  function throttlePulse(x) { return Math.max(0, x - 0.82) * 5.5; }

  LP.AudioEngine = AudioEngine;
})();
