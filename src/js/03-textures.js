/* Процедурные текстуры: ни одного внешнего изображения — всё рисуется в браузере. */
(function () {
  'use strict';
  const LP = window.LP;
  const { clamp, clamp01, lerp, smoothstep, tileNoise, hash2, makeCanvasTexture, rng } = LP.util;

  function pixelTexture(width, height, pixel, options = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(width, height);
    const data = img.data;
    const out = [0, 0, 0, 255];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        pixel(x / width, y / height, out, x, y);
        const i = (y * width + x) * 4;
        data[i] = out[0];
        data[i + 1] = out[1];
        data[i + 2] = out[2];
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return makeCanvasTexture(canvas, options);
  }

  function earthTexture() {
    const tex = pixelTexture(384, 768, (u, v, out) => {
      const a = tileNoise(u * 5, v * 5, 5, 5, 11);
      const b = tileNoise(u * 15, v * 15, 15, 15, 23);
      const c = tileNoise(u * 47, v * 47, 47, 47, 41);
      const d = tileNoise(u * 128, v * 128, 128, 128, 71);
      let f = 1 + a * 0.2 + b * 0.12 + c * 0.1 + d * 0.09;
      const rutL = Math.exp(-Math.pow((u - 0.268) / 0.063, 2));
      const rutR = Math.exp(-Math.pow((u - 0.732) / 0.063, 2));
      const rut = Math.max(rutL, rutR);
      const crown = Math.exp(-Math.pow((u - 0.5) / 0.045, 2));
      const edge = Math.pow(Math.abs(u - 0.5) * 2, 7);
      f *= 1 - rut * 0.29 - crown * 0.07 - edge * 0.21;
      // Пыльная колея: редкие светлые крупинки щебня и тёмные прожилки.
      const grit = Math.max(0, d * 0.9 + c * 0.35 - 0.5);
      const pebble = smoothstep(0.45, 0.72, d) * (0.55 + c * 0.5);
      const r = 124 * f + grit * 45 + pebble * 22;
      const g = 103 * f + grit * 39 + pebble * 19;
      const bl = 78 * f + grit * 31 + pebble * 15;
      // В колее больше влажной охры, на гребне — сухой песок.
      out[0] = clamp(r + (rutL + rutR) * 7, 0, 255);
      out[1] = clamp(g + crown * 3, 0, 255);
      out[2] = clamp(bl - rut * 3, 0, 255);
    }, { repeat: true, aniso: 12 });
    return tex;
  }

  function mudTexture() {
    return pixelTexture(384, 768, (u, v, out) => {
      const a = tileNoise(u * 4, v * 4, 4, 4, 7);
      const b = tileNoise(u * 13, v * 13, 13, 13, 19);
      const c = tileNoise(u * 37, v * 37, 37, 37, 31);
      const d = tileNoise(u * 97, v * 97, 97, 97, 43);
      const rutL = Math.exp(-Math.pow((u - 0.27) / 0.079, 2));
      const rutR = Math.exp(-Math.pow((u - 0.73) / 0.079, 2));
      const rut = Math.max(rutL, rutR);
      const ridge = Math.exp(-Math.pow((u - 0.5) / 0.07, 2));
      let f = 1 + a * 0.3 + b * 0.18 + c * 0.1 + d * 0.08;
      f *= 1 - rut * 0.36 - ridge * 0.11;
      const algae = smoothstep(0.06, 0.32, a * 0.75 + b * 0.25) * (1 - rut * 0.45);
      const glint = Math.max(0, d * 1.1 + c * 0.4 - 0.56);
      out[0] = clamp(56 * f + algae * 12 + glint * 45, 0, 255);
      out[1] = clamp(41 * f + algae * 19 + glint * 49, 0, 255);
      out[2] = clamp(29 * f + algae * 3 + glint * 33, 0, 255);
    }, { repeat: true, aniso: 12 });
  }

  function groundTexture() {
    return pixelTexture(384, 384, (u, v, out) => {
      const a = tileNoise(u * 3, v * 3, 3, 3, 13);
      const b = tileNoise(u * 11, v * 11, 11, 11, 29);
      const c = tileNoise(u * 37, v * 37, 37, 37, 47);
      const d = tileNoise(u * 101, v * 101, 101, 101, 61);
      const moss = smoothstep(0.05, 0.45, a + b * 0.35);
      const needles = Math.max(0, d * 1.2 + c * 0.6 - 0.58);
      let f = 0.86 + a * 0.12 + b * 0.11 + c * 0.11 + d * 0.1;
      let r = 198 * f + needles * 32;
      let g = 207 * f + needles * 10 - moss * 4;
      let bl = 162 * f - needles * 8 - moss * 8;
      // редкие сухие листья и хвоя
      if (hash2(Math.floor(u * 140), Math.floor(v * 140), 991) > 0.985) {
        r += 40; g += 12; bl -= 14;
      }
      out[0] = clamp(r, 0, 255);
      out[1] = clamp(g, 0, 255);
      out[2] = clamp(bl, 0, 255);
    }, { repeat: true, aniso: 8 });
  }

  function barkTexture(tint = 'pine') {
    const isBirch = tint === 'birch';
    return pixelTexture(192, 384, (u, v, out) => {
      const ridges = tileNoise(u * 18, v * 4, 18, 4, isBirch ? 81 : 27);
      const fine = tileNoise(u * 42, v * 16, 42, 16, isBirch ? 89 : 33);
      const crack = tileNoise(u * 9, v * 3, 9, 3, isBirch ? 87 : 31);
      if (isBirch) {
        let f = 1 + ridges * 0.08 + fine * 0.06;
        const lent = smoothstep(0.24, 0.45, crack) * (0.6 + 0.4 * fine);
        let r = 202 * f - lent * 116;
        let g = 195 * f - lent * 120;
        let b = 174 * f - lent * 118;
        const black = Math.max(0, ridges * fine - 0.13) * 2.5;
        r -= black * 80; g -= black * 78; b -= black * 65;
        out[0] = clamp(r, 28, 245); out[1] = clamp(g, 28, 240); out[2] = clamp(b, 25, 225);
      } else {
        const groove = smoothstep(0.1, -0.38, ridges + fine * 0.38);
        const warm = fbmTiny(u, v, ridges, fine);
        const f = 0.62 + groove * 0.42 + warm * 0.1;
        out[0] = clamp(112 * f, 22, 180);
        out[1] = clamp(85 * f, 19, 145);
        out[2] = clamp(59 * f, 15, 110);
      }
    }, { repeat: true, aniso: 4 });
  }
  function fbmTiny(u, v, a, b) { return a * 0.55 + b * 0.45; }

  function softDiscTexture() {
    const tex = pixelTexture(96, 96, (u, v, out) => {
      const dx = u - 0.5;
      const dy = v - 0.5;
      const d = Math.sqrt(dx * dx + dy * dy) * 2;
      const a = Math.pow(clamp01(1 - d), 1.8);
      out[0] = 255; out[1] = 255; out[2] = 255;
      out[3] = a * 255;
    }, { repeat: false, srgb: false });
    // pixelTexture всегда пишет альфу 255 — для спрайта собираем отдельно.
    const canvas = document.createElement('canvas');
    canvas.width = 96; canvas.height = 96;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(48, 48, 2, 48, 48, 47);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.32, 'rgba(255,255,255,0.52)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 96, 96);
    return makeCanvasTexture(canvas, { repeat: false, srgb: false });
  }

  // Пыльцевая дымка для болот — большая мягкая клякса.
  function mistTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const r = rng(745);
    ctx.clearRect(0, 0, 256, 128);
    for (let i = 0; i < 18; i++) {
      const x = 42 + r() * 172;
      const y = 48 + r() * 36;
      const rad = 22 + r() * 36;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, rad);
      grad.addColorStop(0, 'rgba(224,226,209,0.16)');
      grad.addColorStop(0.5, 'rgba(214,220,205,0.07)');
      grad.addColorStop(1, 'rgba(205,215,203,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    return makeCanvasTexture(canvas, { repeat: false });
  }

  LP.Textures = { pixelTexture, earthTexture, mudTexture, groundTexture, barkTexture, softDiscTexture, mistTexture };
})();
