/* Трасса «Северный тракт»: замкнутая петля с рельефом, топями и придорожными зонами. */
(function () {
  'use strict';
  const LP = window.LP;
  const { TAU, clamp, clamp01, lerp, smoothstep, mod, fbm, noise2 } = LP.util;

  const HALF_WIDTH = 4.55;
  const ROAD_OFFSET = 0.045;
  const SHOULDER = 1.45;
  const BLEND_WIDTH = 27;
  const SAMPLE_COUNT = 1800;

  // Высотный профиль: круговая кубическая интерполяция Эрмита.
  const ELEVATION_KEYS = [
    [0.0, 8.0], [0.04, 9.2], [0.09, 15.0], [0.14, 23.0], [0.18, 26.0],
    [0.22, 19.0], [0.26, 8.0], [0.30, 4.5], [0.35, 4.6], [0.40, 10.0],
    [0.45, 18.0], [0.50, 25.0], [0.54, 27.5], [0.58, 24.0], [0.63, 15.0],
    [0.67, 7.5], [0.71, 3.0], [0.75, 2.0], [0.79, 3.5], [0.83, 3.2],
    [0.87, 8.0], [0.91, 15.0], [0.95, 19.0], [0.98, 14.0], [1.0, 8.0],
  ];
  const ELEV_SLOPES = [];
  for (let i = 0; i < ELEVATION_KEYS.length - 1; i++) {
    ELEV_SLOPES.push(
      (ELEVATION_KEYS[i + 1][1] - ELEVATION_KEYS[i][1]) /
        (ELEVATION_KEYS[i + 1][0] - ELEVATION_KEYS[i][0])
    );
  }
  function elevTangent(i) {
    const n = ELEVATION_KEYS.length;
    if (i === 0 || i === n - 1) {
      return (ELEV_SLOPES[0] + ELEV_SLOPES[n - 3]) * 0.5;
    }
    return (ELEV_SLOPES[i - 1] + ELEV_SLOPES[i]) * 0.5;
  }
  function elevationAt(f) {
    f = mod(f, 1);
    const keys = ELEVATION_KEYS;
    for (let i = 0; i < keys.length - 1; i++) {
      if (f >= keys[i][0] && f <= keys[i + 1][0]) {
        const h = keys[i + 1][0] - keys[i][0];
        const u = (f - keys[i][0]) / h;
        const u2 = u * u;
        const u3 = u2 * u;
        return (
          (2 * u3 - 3 * u2 + 1) * keys[i][1] +
          (u3 - 2 * u2 + u) * h * elevTangent(i) +
          (-2 * u3 + 3 * u2) * keys[i + 1][1] +
          (u3 - u2) * h * elevTangent(i + 1)
        );
      }
    }
    return keys[0][1];
  }

  // Полярная петля: плавные скоростные дуги, низины и один крутой разворот.
  function loopRadius(theta) {
    return (
      250 +
      55 * Math.sin(2 * theta + 0.55) +
      40 * Math.cos(3 * theta - 0.45) +
      25 * Math.sin(5 * theta + 1.1) +
      12 * Math.cos(7 * theta)
    );
  }

  const MUD_ZONES = [
    {
      id: 'moss', start: 0.252, end: 0.294, strength: 0.86, bog: true,
      name: 'МШИСТАЯ ТОПЬ', tag: 'ТОПЬ 01', hint: 'Короткая топь — влетай с ходу и поддай газу',
    },
    {
      id: 'black', start: 0.700, end: 0.744, strength: 1.0, bog: true,
      name: 'ЧЁРНАЯ ХЛЯБЬ', tag: 'ТОПЬ 02', hint: 'Короткая хлябь — держи обороты и выбирайся',
    },
    {
      id: 'climb', start: 0.854, end: 0.878, strength: 0.64, bog: false,
      name: 'ГРЯЗЕВОЙ ВЗВОЗ', tag: 'ПОДЪЁМ', hint: 'Скользкий подъём — газ в пол',
    },
  ];

  const REGIONS = [
    { start: 0.0, end: 0.045, label: 'СТАРТОВАЯ ПОЛЯНА', kind: 'clearing', hint: 'Проверь связь и жми газ' },
    { start: 0.045, end: 0.24, label: 'СОСНОВЫЙ ВЗЛЁТ', kind: 'climb', hint: 'Подъём по песчаному гребню' },
    { start: 0.24, end: 0.305, label: 'МШИСТАЯ ТОПЬ', kind: 'bog', hint: 'Короткая топь — влетай с ходу и поддай газу', mud: 'moss' },
    { start: 0.305, end: 0.445, label: 'ХРЕБЕТ ВЕТРОВ', kind: 'climb', hint: 'Открытый склон и резкие связки' },
    { start: 0.445, end: 0.625, label: 'ВЕРШИНА', kind: 'ridge', hint: 'Высшая точка трассы · 418 м' },
    { start: 0.625, end: 0.690, label: 'СПУСК К НИЗИНЕ', kind: 'descent', hint: 'Тормози до входа в топь' },
    { start: 0.690, end: 0.752, label: 'ЧЁРНАЯ ХЛЯБЬ', kind: 'bog', hint: 'Короткая хлябь — держи обороты и выбирайся', mud: 'black' },
    { start: 0.752, end: 0.854, label: 'ЕЛЬНИК', kind: 'forest', hint: 'Узкая колея между стволами' },
    { start: 0.854, end: 0.882, label: 'ГРЯЗЕВОЙ ВЗВОЗ', kind: 'climb', hint: 'Скользкий подъём — газ в пол', mud: 'climb' },
    { start: 0.882, end: 1.0, label: 'ОБРАТНЫЙ ХОД', kind: 'finish', hint: 'Разворот и финишная прямая' },
  ];

  function baseHeight(x, z) {
    return (
      9.2 +
      10.5 * fbm(x * 0.0062 + 1.7, z * 0.0062 - 0.4, 4, 101) +
      3.1 * noise2(x * 0.019 - 3.1, z * 0.019 + 8.4, 209) +
      1.05 * noise2(x * 0.051 + 4.2, z * 0.051 - 1.8, 317)
    );
  }

  class Track {
    constructor() {
      this.halfWidth = HALF_WIDTH;
      this.roadOffset = ROAD_OFFSET;
      this.shoulder = SHOULDER;
      this.blendWidth = BLEND_WIDTH;
      this.count = SAMPLE_COUNT;
      this.mudZones = MUD_ZONES;
      this.regions = REGIONS;
      this.startU = 0.0062;

      const controls = [];
      const controlCount = 36;
      for (let i = 0; i < controlCount; i++) {
        const f = i / controlCount;
        const theta = f * TAU;
        const r = loopRadius(theta);
        controls.push(new THREE.Vector3(r * Math.cos(theta), elevationAt(f), r * Math.sin(theta)));
      }
      this.controlPoints = controls;
      this.curve = new THREE.CatmullRomCurve3(controls, true, 'centripetal', 0.5);
      this.curve.arcLengthDivisions = 2600;
      this.length = this.curve.getLength();
      this.lenSeg = this.length / this.count;

      this.samples = [];
      const points = [];
      for (let i = 0; i < this.count; i++) points.push(this.curve.getPointAt(i / this.count));
      for (let i = 0; i < this.count; i++) {
        const p = points[i];
        const prev = points[mod(i - 1, this.count)];
        const next = points[mod(i + 1, this.count)];
        let tx = next.x - prev.x;
        let tz = next.z - prev.z;
        const l = Math.hypot(tx, tz) || 1;
        tx /= l;
        tz /= l;
        this.samples.push({
          x: p.x, y: p.y, z: p.z, tx, tz,
          rx: tz, rz: -tx,
          s: i * this.lenSeg,
          u: i / this.count,
        });
      }
      this._tmpInfo = null;
    }

    // Ближайшая точка осевой линии. hint резко ускоряет поиск во время движения.
    nearest(x, z, hint = -1) {
      const N = this.count;
      const S = this.samples;
      let best = 0;
      let bd = Infinity;
      if (hint >= 0 && hint < N) {
        const h = hint | 0;
        for (let k = -34; k <= 34; k++) {
          const i = mod(h + k, N);
          const s = S[i];
          const dx = x - s.x;
          const dz = z - s.z;
          const d = dx * dx + dz * dz;
          if (d < bd) { bd = d; best = i; }
        }
      } else {
        for (let i = 0; i < N; i += 6) {
          const s = S[i];
          const dx = x - s.x;
          const dz = z - s.z;
          const d = dx * dx + dz * dz;
          if (d < bd) { bd = d; best = i; }
        }
        const center = best;
        for (let k = -7; k <= 7; k++) {
          const i = mod(center + k, N);
          const s = S[i];
          const dx = x - s.x;
          const dz = z - s.z;
          const d = dx * dx + dz * dz;
          if (d < bd) { bd = d; best = i; }
        }
      }

      let foundA = best;
      let foundT = 0;
      let bestProj = Infinity;
      let cx = S[best].x;
      let cz = S[best].z;
      for (let k = -1; k <= 0; k++) {
        const a = mod(best + k, N);
        const A = S[a];
        const B = S[(a + 1) % N];
        const abx = B.x - A.x;
        const abz = B.z - A.z;
        const len2 = abx * abx + abz * abz || 1;
        const t = clamp(((x - A.x) * abx + (z - A.z) * abz) / len2, 0, 1);
        const px = A.x + abx * t;
        const pz = A.z + abz * t;
        const dx = x - px;
        const dz = z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestProj) {
          bestProj = d2;
          foundA = a;
          foundT = t;
          cx = px;
          cz = pz;
        }
      }
      const A = S[foundA];
      const B = S[(foundA + 1) % N];
      const t = foundT;
      const rx = lerp(A.rx, B.rx, t);
      const rz = lerp(A.rz, B.rz, t);
      const rl = Math.hypot(rx, rz) || 1;
      const nrx = rx / rl;
      const nrz = rz / rl;
      const lat = (x - cx) * nrx + (z - cz) * nrz;
      let tx = lerp(A.tx, B.tx, t);
      let tz = lerp(A.tz, B.tz, t);
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const u = mod((foundA + t) / N, 1);
      return {
        index: foundA, t, u,
        x: cx, z: cz, y: lerp(A.y, B.y, t),
        tx, tz, rx: nrx, rz: nrz,
        lat, dist: Math.sqrt(bestProj),
        along: (foundA + t) * this.lenSeg,
      };
    }

    mudAt(u) {
      let amount = 0;
      for (const z of MUD_ZONES) {
        if (u < z.start || u > z.end) continue;
        const fadeIn = Math.min(0.012, (z.end - z.start) * 0.2);
        const fadeOut = Math.min(0.015, (z.end - z.start) * 0.22);
        const k = smoothstep(z.start, z.start + fadeIn, u) *
          (1 - smoothstep(z.end - fadeOut, z.end, u));
        amount = Math.max(amount, z.strength * k);
      }
      return amount;
    }

    zoneAtU(u) {
      for (const z of MUD_ZONES) if (u >= z.start && u <= z.end) return z;
      return null;
    }

    regionAt(u) {
      for (const r of REGIONS) if (u >= r.start && u < r.end) return r;
      return REGIONS[0];
    }

    // Высота земли под колёсами. Вне коридора трассы плавно переходит в природный рельеф.
    heightAt(x, z, hint = -1) {
      const info = this.nearest(x, z, hint);
      const d = Math.abs(info.lat);
      const roadY = info.y + ROAD_OFFSET;
      const edge = HALF_WIDTH + 0.55;
      if (d <= edge) return roadY + 0.018 * (d / HALF_WIDTH) * (d / HALF_WIDTH);
      const t = smoothstep(0, 1, (d - edge) / BLEND_WIDTH);
      const base = baseHeight(x, z);
      const rough =
        fbm(x * 0.075, z * 0.075, 3, 53) * 0.46 * t +
        noise2(x * 0.27, z * 0.27, 67) * 0.075 * t;
      return roadY + (base - roadY) * t + rough + 0.025 * t;
    }

    // Высота для треугольников рельефа: чуть ниже, чтобы полотно дороги не мерцало.
    meshHeightAt(x, z) {
      const info = this.nearest(x, z);
      const d = Math.abs(info.lat);
      const edge = HALF_WIDTH + 0.55;
      const under = info.y + ROAD_OFFSET - 0.13;
      if (d <= edge) return under;
      const t = smoothstep(0, 1, (d - edge) / BLEND_WIDTH);
      const base = baseHeight(x, z);
      const rough =
        fbm(x * 0.075, z * 0.075, 3, 53) * 0.46 * t +
        noise2(x * 0.27, z * 0.27, 67) * 0.075 * t;
      return under + (base - under) * t + rough + 0.025 * t - 0.035 * (1 - t);
    }

    surfaceAt(x, z, hint = -1) {
      const info = this.nearest(x, z, hint);
      const d = Math.abs(info.lat);
      let mud = 0;
      if (d <= HALF_WIDTH + SHOULDER) {
        mud = this.mudAt(info.u);
        if (d > HALF_WIDTH + 0.15) mud *= 1 - smoothstep(HALF_WIDTH + 0.15, HALF_WIDTH + SHOULDER, d);
      }
      let type = 'forest';
      if (d <= HALF_WIDTH + 0.15) type = mud > 0.22 ? 'mud' : 'dirt';
      else if (d <= HALF_WIDTH + 2.6) type = mud > 0.16 ? 'mud' : 'shoulder';
      return { info, mud, type, onRoad: d <= HALF_WIDTH + 0.15 };
    }

    frameAtProgress(u) {
      const f = mod(u, 1) * this.count;
      const i = Math.floor(f) % this.count;
      const t = f - Math.floor(f);
      const A = this.samples[i];
      const B = this.samples[(i + 1) % this.count];
      let tx = lerp(A.tx, B.tx, t);
      let tz = lerp(A.tz, B.tz, t);
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      return {
        x: lerp(A.x, B.x, t),
        y: lerp(A.y, B.y, t),
        z: lerp(A.z, B.z, t),
        tx, tz, rx: tz, rz: -tx,
        index: i, u: mod(u, 1),
      };
    }

    // Знаковая кривизна (рад/м): > 0 — поворот направо.
    curvatureAtProgress(u) {
      const N = this.count;
      const i = Math.round(mod(u, 1) * N) % N;
      const a = this.samples[mod(i - 7, N)];
      const b = this.samples[mod(i + 7, N)];
      const ds = 14 * this.lenSeg;
      return (a.tz * b.tx - a.tx * b.tz) / ds;
    }
  }

  LP.Track = Track;
  LP.TRACK_CONST = { HALF_WIDTH, ROAD_OFFSET, SHOULDER, BLEND_WIDTH, SAMPLE_COUNT, MUD_ZONES, REGIONS };
})();
