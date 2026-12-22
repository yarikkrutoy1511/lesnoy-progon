/* Лесной прогон — общие математические и графические утилиты. */
(function () {
  'use strict';
  const LP = (window.LP = window.LP || {});
  const TAU = Math.PI * 2;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const clamp01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => clamp01((v - a) / (b - a));
  const smoothstep = (a, b, x) => {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const damp = (current, target, lambda, dt) =>
    current + (target - current) * (1 - Math.exp(-lambda * dt));
  const fract = (x) => x - Math.floor(x);
  const mod = (x, n) => ((x % n) + n) % n;
  const deg = (rad) => (rad * 180) / Math.PI;

  function hash2(ix, iz, seed = 0) {
    let h =
      Math.imul(ix | 0, 374761393) +
      Math.imul(iz | 0, 668265263) +
      Math.imul(seed | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 2147483647.5 - 1;
  }

  function noise2(x, z, seed = 0) {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;
    const u = fx * fx * (3 - 2 * fx);
    const v = fz * fz * (3 - 2 * fz);
    const a = hash2(ix, iz, seed);
    const b = hash2(ix + 1, iz, seed);
    const c = hash2(ix, iz + 1, seed);
    const d = hash2(ix + 1, iz + 1, seed);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }

  function fbm(x, z, octaves = 4, seed = 0, lacunarity = 2.03, gain = 0.5) {
    let amp = 0.5;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += noise2(x * freq, z * freq, seed + i * 17) * amp;
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  // Периодический шум для бесшовных процедурных текстур.
  function tileNoise(x, z, periodX, periodZ = periodX, seed = 0) {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;
    const u = fx * fx * (3 - 2 * fx);
    const v = fz * fz * (3 - 2 * fz);
    const a = hash2(mod(ix, periodX), mod(iz, periodZ), seed);
    const b = hash2(mod(ix + 1, periodX), mod(iz, periodZ), seed);
    const c = hash2(mod(ix, periodX), mod(iz + 1, periodZ), seed);
    const d = hash2(mod(ix + 1, periodX), mod(iz + 1, periodZ), seed);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function canvasTexture(width, height, draw, options = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    draw(ctx, width, height);
    const tex = new THREE.CanvasTexture(canvas);
    if (options.repeat !== false) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
    }
    if (options.srgb !== false) tex.colorSpace = THREE.SRGBColorSpace;
    if (options.repeat && options.repeat.isArray !== true) {
      if (typeof options.repeat === 'number') tex.repeat.set(options.repeat, options.repeat);
      else if (Array.isArray(options.repeat)) tex.repeat.set(options.repeat[0], options.repeat[1]);
    }
    tex.anisotropy = options.aniso || 8;
    tex.needsUpdate = true;
    return tex;
  }

  function makeCanvasTexture(canvas, options = {}) {
    const tex = new THREE.CanvasTexture(canvas);
    if (options.repeat) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      if (Array.isArray(options.repeat)) tex.repeat.set(options.repeat[0], options.repeat[1]);
      else tex.repeat.set(options.repeat, options.repeat);
    }
    if (options.srgb !== false) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = options.aniso || 8;
    tex.needsUpdate = true;
    return tex;
  }

  function colorHexToRgb(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // Объединяет геометрии, преобразованные в общую систему координат.
  // Нужно, чтобы десятки деталей кузова рисовались одним вызовом.
  function mergeGeometries(geometries) {
    const list = geometries.filter(Boolean);
    if (!list.length) return new THREE.BufferGeometry();
    let vertexCount = 0;
    let indexCount = 0;
    let hasColor = false;
    let hasUV = true;
    for (const g of list) {
      const pos = g.getAttribute('position');
      vertexCount += pos.count;
      indexCount += g.index ? g.index.count : pos.count;
      if (g.getAttribute('color')) hasColor = true;
      if (!g.getAttribute('uv')) hasUV = false;
    }
    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const uvs = hasUV ? new Float32Array(vertexCount * 2) : null;
    const colors = hasColor ? new Float32Array(vertexCount * 3) : null;
    const indices = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    let vo = 0;
    let io = 0;
    for (const g of list) {
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      const pos = g.getAttribute('position');
      const nor = g.getAttribute('normal');
      const uv = g.getAttribute('uv');
      const col = g.getAttribute('color');
      positions.set(pos.array, vo * 3);
      normals.set(nor.array, vo * 3);
      if (uvs) uvs.set(uv.array, vo * 2);
      if (colors) {
        if (col) colors.set(col.array, vo * 3);
        else colors.fill(1, vo * 3, (vo + pos.count) * 3);
      }
      if (g.index) {
        for (let i = 0; i < g.index.count; i++) indices[io + i] = g.index.array[i] + vo;
        io += g.index.count;
      } else {
        for (let i = 0; i < pos.count; i++) indices[io + i] = vo + i;
        io += pos.count;
      }
      vo += pos.count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, vo * 3), 3));
    out.setAttribute('normal', new THREE.BufferAttribute(normals.subarray(0, vo * 3), 3));
    if (uvs) out.setAttribute('uv', new THREE.BufferAttribute(uvs.subarray(0, vo * 2), 2));
    if (colors) out.setAttribute('color', new THREE.BufferAttribute(colors.subarray(0, vo * 3), 3));
    out.setIndex(new THREE.BufferAttribute(indices.subarray(0, io), 1));
    out.computeBoundingSphere();
    out.computeBoundingBox();
    return out;
  }

  function paintGeometry(geometry, color, variation = 0.03) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    const r = rng(count * 31 + Math.floor((color.r + color.g + color.b) * 1e5));
    for (let i = 0; i < count; i += 3) {
      const k = 1 + (r() - 0.5) * 2 * variation;
      for (let j = 0; j < 3; j++) {
        colors[(i + j) * 3] = color.r * k;
        colors[(i + j) * 3 + 1] = color.g * k;
        colors[(i + j) * 3 + 2] = color.b * k;
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return g;
  }

  function formatTime(seconds, withSign = false) {
    if (!isFinite(seconds) || seconds < 0) seconds = 0;
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    const ms = Math.floor((seconds - Math.floor(seconds)) * 1000);
    return `${withSign ? '+' : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  }

  LP.util = {
    TAU, clamp, clamp01, lerp, invLerp, smoothstep, damp, fract, mod, deg,
    hash2, noise2, fbm, tileNoise, rng, canvasTexture, makeCanvasTexture,
    colorHexToRgb, mergeGeometries, paintGeometry, formatTime,
  };
  LP.THREE = THREE;
})();
