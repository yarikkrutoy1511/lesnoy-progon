/* Трасса «Северный тракт»: замкнутая петля с рельефом, топями и придорожными зонами. */
(function () {
  'use strict';
  const LP = window.LP;
  const { TAU, clamp, clamp01, lerp, smoothstep, mod, fbm, noise2 } = LP.util;

  const HALF_WIDTH = 4.55;
  const ROAD_OFFSET = 0.045;
  const SHOULDER = 1.45;
  const BLEND_WIDTH = 27;
  const SAMPLE_COUNT = 3200;

  // Высотный профиль: круговая кубическая интерполяция Эрмита.
  const ELEVATION_KEYS = [
    [0.000, 8.0], [0.028, 8.8], [0.060, 12.5], [0.095, 18.2], [0.125, 23.0],
    [0.148, 25.2], [0.180, 22.2], [0.215, 16.5], [0.245, 10.2], [0.268, 5.6],
    [0.282, 4.2], [0.300, 4.6], [0.320, 7.8], [0.345, 14.2], [0.370, 19.8],
    [0.395, 24.6], [0.415, 23.5], [0.445, 18.2], [0.475, 16.5], [0.510, 23.2],
    [0.545, 29.4], [0.565, 32.2], [0.590, 29.5], [0.620, 23.5], [0.650, 16.8],
    [0.680, 10.3], [0.700, 5.8], [0.716, 3.5], [0.732, 3.2], [0.752, 5.9],
    [0.774, 11.5], [0.790, 15.8], [0.806, 20.0], [0.830, 23.8], [0.852, 21.0],
    [0.878, 17.2], [0.903, 13.0], [0.930, 10.5], [0.951, 12.2], [0.975, 10.4],
    [1.000, 8.0],
  ];

  // Два земляных трамплина на прямых: при достаточной скорости багги отрывается от земли.
  const JUMP_FEATURES = [
    { u: 0.096, height: 0.42, sigma: 3.5 },
    { u: 0.500, height: 0.50, sigma: 3.8 },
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

  // Увеличенная петля «Северного тракта»: три выраженных языка-выступа, внутренние
  // вырезы и волнистые прямые дают 12+ разнообразных поворотов на ~2,93 км.
  const LOOP_SCALE = 1.12;
  const LOOP_CENTER_X = 18.14;
  const LOOP_CENTER_Z = 54.08;
  const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const lobe = (d, sigma) => Math.exp(-Math.pow(wrapAngle(d) / sigma, 2));
  function loopRadius(theta) {
    return LOOP_SCALE * (
      325 +
      58 * Math.sin(2 * theta + 0.45) +
      38 * Math.sin(3 * theta - 0.20) +
      22 * Math.sin(5 * theta + 0.90) +
      8 * Math.sin(7 * theta + 0.30) +
      125 * lobe(theta - 1.12, 0.28) -
      54 * lobe(theta - 2.38, 0.27) +
      108 * lobe(theta - 3.88, 0.26) -
      38 * lobe(theta - 4.72, 0.25) +
      106 * lobe(theta - 5.48, 0.25)
    );
  }

  const MUD_ZONES = [
    {
      id: 'moss', start: 0.268, end: 0.294, strength: 0.86, bog: true,
      name: 'МШИСТАЯ ТОПЬ', tag: 'ТОПЬ 01', hint: 'Короткая топь — влетай с ходу и поддай газу',
    },
    {
      id: 'black', start: 0.706, end: 0.732, strength: 1.0, bog: true,
      name: 'ЧЁРНАЯ ХЛЯБЬ', tag: 'ТОПЬ 02', hint: 'Короткая хлябь — держи обороты и выбирайся',
    },
    {
      id: 'climb', start: 0.787, end: 0.804, strength: 0.70, bog: false,
      name: 'ГРЯЗЕВОЙ ВЗВОЗ', tag: 'ПОДЪЁМ', hint: 'Скользкий подъём — газ в пол',
    },
  ];

  const REGIONS = [
    { start: 0.000, end: 0.045, label: 'СТАРТОВАЯ ПОЛЯНА', kind: 'clearing', tag: 'СТАРТ · СЕВЕРНЫЙ ТРАКТ', hint: 'Проверь связь и жми газ' },
    { start: 0.045, end: 0.155, label: 'СОСНОВЫЙ ВЗЛЁТ', kind: 'climb', tag: 'ПОДЪЁМ · ТРАМПЛИН ВПЕРЕДИ', hint: 'Первый тягун к солнечному гребню' },
    { start: 0.155, end: 0.218, label: 'ВЕРХНЯЯ ГРЯДА', kind: 'ridge', tag: 'ВОЛНИСТЫЙ ГРЕБЕНЬ', hint: 'Скоростной спуск по сосновому хребту' },
    { start: 0.218, end: 0.252, label: 'СПУСК К ТОПИ', kind: 'descent', tag: 'КРУТОЙ СПУСК', hint: 'Сбрось скорость перед жижей' },
    { start: 0.252, end: 0.314, label: 'МШИСТАЯ ТОПЬ', kind: 'bog', tag: 'БОЛОТО · ОПАСНЫЙ УЧАСТОК', hint: 'Короткая топь — влетай с ходу и поддай газу', mud: 'moss' },
    { start: 0.314, end: 0.404, label: 'СОПКИ ВЕТРОВ', kind: 'climb', tag: 'КАСКАД ПОДЪЁМОВ', hint: 'Резкие связки и слепые вершины среди елей' },
    { start: 0.404, end: 0.468, label: 'РУЧЕЙНЫЙ СПУСК', kind: 'descent', tag: 'БЫСТРЫЙ СПУСК', hint: 'Тормози до входа в связку поворотов' },
    { start: 0.468, end: 0.563, label: 'ПОДЪЁМ К ВЕРШИНЕ', kind: 'climb', tag: 'ГЛАВНЫЙ ТЯГУН', hint: 'Самый длинный подъём — не сбрасывай газ' },
    { start: 0.563, end: 0.602, label: 'ВЕРШИНА', kind: 'ridge', tag: 'ВЫСШАЯ ТОЧКА МАРШРУТА · 32 М', hint: 'Открывается весь Северный тракт' },
    { start: 0.602, end: 0.690, label: 'ДЛИННЫЙ СПУСК', kind: 'descent', tag: 'ДЛИННЫЙ СПУСК', hint: 'Держи траекторию перед второй топью' },
    { start: 0.690, end: 0.756, label: 'ЧЁРНАЯ ХЛЯБЬ', kind: 'bog', tag: 'БОЛОТО · ОПАСНЫЙ УЧАСТОК', hint: 'Короткая хлябь — держи обороты и выбирайся', mud: 'black' },
    { start: 0.756, end: 0.787, label: 'ЕЛЬНИК', kind: 'forest', tag: 'ТЁМНАЯ ЧАЩА', hint: 'Узкая колея между стволами' },
    { start: 0.787, end: 0.812, label: 'ГРЯЗЕВОЙ ВЗВОЗ', kind: 'climb', tag: 'МОКРЫЙ ПОДЪЁМ', hint: 'Скользкий подъём — турбоподдув и газ в пол', mud: 'climb' },
    { start: 0.812, end: 0.870, label: 'ТИХАЯ ГРЯДА', kind: 'ridge', tag: 'БЕРЁЗОВЫЙ ГРЕБЕНЬ', hint: 'Волнистый спуск среди золотых берёз' },
    { start: 0.870, end: 0.930, label: 'ТЁМНЫЙ ЕЛЬНИК', kind: 'forest', tag: 'ЛЕСНЫЕ ШПИЛЬКИ', hint: 'Крутой спуск и тесные повороты в чаще' },
    { start: 0.930, end: 1.000, label: 'ОБРАТНЫЙ ХОД', kind: 'finish', tag: 'ФИНИШНЫЙ ОТРЕЗОК', hint: 'Разворот и финишная прямая' },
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
      this.jumpFeatures = JUMP_FEATURES;
      this.startU = 0.0062;

      const controls = [];
      const controlCount = 60;
      for (let i = 0; i < controlCount; i++) {
        const f = i / controlCount;
        const theta = f * TAU;
        const r = loopRadius(theta);
        controls.push(new THREE.Vector3(
          r * Math.cos(theta) - LOOP_CENTER_X,
          elevationAt(f),
          r * Math.sin(theta) - LOOP_CENTER_Z
        ));
      }
      this.controlPoints = controls;
      this.curve = new THREE.CatmullRomCurve3(controls, true, 'centripetal', 0.5);
      this.curve.arcLengthDivisions = 5200;
      this.length = this.curve.getLength();
      this.lenSeg = this.length / this.count;

      this.samples = [];
      const points = [];
      for (let i = 0; i < this.count; i++) points.push(this.curve.getPointAt(i / this.count));
      for (let i = 0; i < this.count; i++) points[i].y += this.bumpHeightAt(i / this.count);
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

    // Высота земляных трамплинов поверх плавного профиля высот.
    bumpHeightAt(u) {
      let h = 0;
      for (const jump of JUMP_FEATURES) {
        let d = mod(u - jump.u + 0.5, 1) - 0.5;
        const meters = d * this.length;
        h += jump.height * Math.exp(-0.5 * (meters / jump.sigma) * (meters / jump.sigma));
      }
      return h;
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
