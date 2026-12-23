/* Мир «Северного тракта»: небо, рельеф, дорога, лес, болотные огни и придорожные знаки. */
(function () {
  'use strict';
  const LP = window.LP;
  const {
    TAU, clamp, clamp01, lerp, smoothstep, damp, mod, fbm, noise2, rng,
    makeCanvasTexture, mergeGeometries, paintGeometry,
  } = LP.util;
  const C = (hex) => new THREE.Color(hex);
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

  const WORLD_SIZE = 1500;
  const FOREST_RADIUS = 682;
  const DRIVE_BOUND = 712;
  const START_CLEARING_RADIUS = 34;

  function shadow(mesh, cast = true, receive = true) {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    return mesh;
  }

  class World {
    constructor(scene, track, renderer) {
      this.scene = scene;
      this.track = track;
      this.renderer = renderer;
      this.sunDir = V3(-0.46, 0.33, 0.82).normalize();
      this.fogColor = C('#b7bba9');
      this.driveBound = DRIVE_BOUND;
      this.forestRadius = FOREST_RADIUS;
      this.colliders = [];
      this.colliderGrid = new Map();
      this._colliderStamp = 0;
      this.wisps = [];
      this.flags = [];
      this.motes = null;
      this.time = 0;
      this.tex = {
        earth: LP.Textures.earthTexture(),
        mud: LP.Textures.mudTexture(),
        ground: LP.Textures.groundTexture(),
      };
      scene.fog = new THREE.FogExp2(this.fogColor.getHex(), 0.0049);
      scene.background = this.fogColor.clone();
      this.buildSky();
      this.buildLights();
      this.buildTerrain();
      this.buildRoad();
      this.buildPuddles();
      this.buildGantryAndSigns();
      this.buildForest();
      this.buildUndergrowth();
      this.buildAtmosphere();
      this.setQuality('high');
    }

    // ───────────────────────────── Небо и свет ─────────────────────────────
    buildSky() {
      const geo = new THREE.SphereGeometry(1200, 32, 18);
      const mat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          zenith: { value: C('#36566c') },
          mid: { value: C('#7f9aa0') },
          horizon: { value: C('#f1c896') },
          sunColor: { value: C('#ffd49b') },
          sunDir: { value: this.sunDir.clone() },
        },
        vertexShader: [
          'varying vec3 vDir;',
          'void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; }',
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 zenith; uniform vec3 mid; uniform vec3 horizon; uniform vec3 sunColor; uniform vec3 sunDir;',
          'varying vec3 vDir;',
          'void main(){',
          '  vec3 d = normalize(vDir);',
          '  float h = clamp(d.y, -0.12, 1.0);',
          '  vec3 col = mix(horizon, mid, smoothstep(-0.03, 0.22, h));',
          '  col = mix(col, zenith, smoothstep(0.16, 0.78, h));',
          '  float sd = max(dot(d, normalize(sunDir)), 0.0);',
          '  col += sunColor * (pow(sd, 480.0) * 2.4 + pow(sd, 26.0) * 0.42 + pow(sd, 6.0) * 0.16);',
          '  float haze = exp(-max(h, 0.0) * 12.0);',
          '  col = mix(col, horizon * 1.04, haze * 0.45);',
          '  gl_FragColor = vec4(col, 1.0);',
          '  #include <tonemapping_fragment>',
          '  #include <colorspace_fragment>',
          '}',
        ].join('\n'),
      });
      this.sky = new THREE.Mesh(geo, mat);
      this.sky.frustumCulled = false;
      this.sky.renderOrder = -50;
      this.scene.add(this.sky);

      // Клочковатые облака на горизонте — плоские полупрозрачные шейпы.
      const cloudTex = makeCanvasTexture((() => {
        const c = document.createElement('canvas'); c.width = 512; c.height = 160;
        const x = c.getContext('2d');
        const r = rng(903);
        for (let i = 0; i < 32; i++) {
          const px = r() * 512, py = 55 + r() * 60, rw = 40 + r() * 85, rh = 10 + r() * 20;
          const gr = x.createRadialGradient(px, py, 0, px, py, rw);
          gr.addColorStop(0, `rgba(255,222,189,${0.10 + r() * 0.12})`);
          gr.addColorStop(0.55, `rgba(240,201,171,${0.04 + r() * 0.05})`);
          gr.addColorStop(1, 'rgba(235,196,170,0)');
          x.save(); x.translate(px, py); x.scale(1, rh / rw); x.translate(-px, -py);
          x.fillStyle = gr; x.fillRect(px - rw, py - rw, rw * 2, rw * 2); x.restore();
        }
        return c;
      })(), { repeat: false });
      const cloudMat = new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.9, depthWrite: false, fog: false, color: 0xffffff });
      this.clouds = [];
      for (let i = 0; i < 7; i++) {
        const sp = new THREE.Sprite(cloudMat);
        sp.position.copy(this.sunDir).multiplyScalar(900);
        sp.position.y = 160 + i * 35;
        sp.position.x += Math.sin(i * 2.4) * 450;
        sp.position.z += Math.cos(i * 1.9) * 450;
        sp.scale.set(420 + i * 35, 105 + i * 8, 1);
        sp.material.rotation = (i - 3) * 0.045;
        sp.renderOrder = -40;
        this.scene.add(sp);
        this.clouds.push(sp);
      }
    }

    buildLights() {
      this.hemi = new THREE.HemisphereLight(C('#a8c4d2'), C('#4e4130'), 1.45);
      this.scene.add(this.hemi);
      this.ambient = new THREE.AmbientLight(C('#6f8490'), 0.24);
      this.scene.add(this.ambient);
      this.sun = new THREE.DirectionalLight(C('#ffd2a0'), 3.4);
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(1024, 1024);
      this.sun.shadow.camera.left = -78;
      this.sun.shadow.camera.right = 78;
      this.sun.shadow.camera.top = 78;
      this.sun.shadow.camera.bottom = -78;
      this.sun.shadow.camera.near = 1;
      this.sun.shadow.camera.far = 330;
      this.sun.shadow.bias = -0.00045;
      this.sun.shadow.normalBias = 0.045;
      this.sun.shadow.radius = 2.2;
      this.sunTarget = new THREE.Object3D();
      this.scene.add(this.sunTarget);
      this.sun.target = this.sunTarget;
      this.scene.add(this.sun);
      // Холодный контровой свет для читаемости силуэтов в тени.
      this.rim = new THREE.DirectionalLight(C('#8fb9d5'), 0.58);
      this.rim.position.set(120, 85, -130);
      this.scene.add(this.rim);
    }

    // ───────────────────────────── Рельеф ─────────────────────────────
    buildTerrain() {
      const seg = 240;
      const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, seg, seg);
      geo.rotateX(-Math.PI / 2);
      const pos = geo.getAttribute('position');
      const colors = new Float32Array(pos.count * 3);

      const mossDark = C('#3f4c2e');
      const moss = C('#667347');
      const olive = C('#7e8050');
      const soil = C('#745d43');
      const dry = C('#987656');
      const shoulder = C('#66543f');
      const bogEdge = C('#423b2d');
      const tmp = new THREE.Color();
      const tmp2 = new THREE.Color();

      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        const info = this.track.nearest(x, z);
        const y = this.track.meshHeightAt(x, z);
        pos.setY(i, y);
        const d = Math.abs(info.lat);
        const n1 = fbm(x * 0.018 + 3.1, z * 0.018 - 1.7, 3, 701);
        const n2 = fbm(x * 0.065 - 2.4, z * 0.065 + 5.6, 3, 733);
        const n3 = noise2(x * 0.21, z * 0.21, 761);
        tmp.copy(mossDark).lerp(moss, smoothstep(-0.17, 0.15, n1));
        tmp2.copy(olive).lerp(dry, smoothstep(-0.06, 0.22, n2));
        tmp.lerp(tmp2, smoothstep(-0.04, 0.25, n2 + n1 * 0.5) * 0.62);
        tmp.lerp(soil, smoothstep(0.12, 0.33, n2 + n3 * 0.30) * 0.48);
        // Ближе к дороге — утоптанная земля, у болот — тёмный торф.
        const shoulderMix = 1 - smoothstep(this.track.halfWidth + 1.2, this.track.halfWidth + 7.0, d);
        tmp.lerp(shoulder, shoulderMix * 0.72);
        const mud = this.track.mudAt(info.u);
        if (mud > 0.05) {
          const bogMix = (1 - smoothstep(this.track.halfWidth + 1.0, this.track.halfWidth + 15, d)) * smoothstep(0.05, 0.75, mud);
          tmp.lerp(bogEdge, bogMix * 0.52);
        }
        const shade = 1 + n3 * 0.055;
        colors[i * 3] = tmp.r * shade;
        colors[i * 3 + 1] = tmp.g * shade;
        colors[i * 3 + 2] = tmp.b * shade;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      this.tex.ground.repeat.set(136, 136);
      const mat = new THREE.MeshLambertMaterial({
        map: this.tex.ground,
        vertexColors: true,
      });
      this.terrain = new THREE.Mesh(geo, mat);
      this.terrain.receiveShadow = true;
      this.terrain.castShadow = false;
      this.scene.add(this.terrain);
    }

    // ───────────────────────────── Полотно трассы ─────────────────────────────
    ribbonGeometry(columns, widthFn, yFn, uFn, vScale, filterFn = null) {
      const samples = this.track.samples;
      const N = this.track.count;
      const indicesOfRows = [];
      for (let i = 0; i < N; i++) if (!filterFn || filterFn(i)) indicesOfRows.push(i);
      // Разбиваем на непрерывные серии строк.
      const runs = [];
      let run = [];
      for (let k = 0; k < indicesOfRows.length; k++) {
        if (k > 0 && indicesOfRows[k] !== indicesOfRows[k - 1] + 1) { if (run.length) runs.push(run); run = []; }
        run.push(indicesOfRows[k]);
      }
      if (run.length) runs.push(run);
      const positions = [];
      const uvs = [];
      const indices = [];
      let offset = 0;
      for (const r of runs) {
        for (const i of r) {
          const s = samples[i];
          for (let j = 0; j < columns; j++) {
            const c = (j / (columns - 1)) * 2 - 1;
            const lat = c * widthFn(i);
            positions.push(s.x + s.rx * lat, yFn(s, c, i), s.z + s.rz * lat);
            uvs.push(uFn(c, j), (s.s * vScale));
          }
        }
        const rows = r.length;
        for (let a = 0; a < rows - 1; a++) {
          for (let j = 0; j < columns - 1; j++) {
            const a0 = offset + a * columns + j;
            const a1 = a0 + columns;
            indices.push(a0, a1, a0 + 1, a0 + 1, a1, a1 + 1);
          }
        }
        offset += rows * columns;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      return geo;
    }

    buildRoad() {
      const track = this.track;
      const half = track.halfWidth;
      const cols = 5;

      // Грунтовая подушка и обочины.
      const shoulderGeo = this.ribbonGeometry(
        cols,
        () => half + 1.6,
        (s, c) => s.y + track.roadOffset - 0.085 + 0.045 * c * c,
        (c) => c * 0.5 + 0.5,
        1 / 10,
      );
      const shoulderMat = new THREE.MeshStandardMaterial({
        map: this.tex.earth, color: C('#a69b85'), roughness: 1, metalness: 0,
      });
      this.shoulders = new THREE.Mesh(shoulderGeo, shoulderMat);
      this.shoulders.receiveShadow = true;
      this.scene.add(this.shoulders);

      // Основное полотно.
      const roadGeo = this.ribbonGeometry(
        cols,
        () => half,
        (s, c) => s.y + track.roadOffset + 0.018 * c * c,
        (c, j) => j / (cols - 1),
        1 / 9.2,
      );
      this.roadTex = this.tex.earth.clone();
      this.roadTex.needsUpdate = true;
      this.roadTex.wrapS = this.roadTex.wrapT = THREE.RepeatWrapping;
      this.roadTex.colorSpace = THREE.SRGBColorSpace;
      this.roadTex.anisotropy = 12;
      const roadMat = new THREE.MeshStandardMaterial({
        map: this.roadTex, roughness: 0.93, metalness: 0.02, color: C('#fff7ea'),
      });
      this.road = new THREE.Mesh(roadGeo, roadMat);
      this.road.receiveShadow = true;
      this.scene.add(this.road);

      // Мокрый торф поверх грунтовки на болотах.
      this.mudTex = this.tex.mud.clone();
      this.mudTex.needsUpdate = true;
      this.mudTex.wrapS = this.mudTex.wrapT = THREE.RepeatWrapping;
      this.mudTex.colorSpace = THREE.SRGBColorSpace;
      this.mudTex.anisotropy = 12;
      const mudGeo = this.ribbonGeometry(
        cols,
        () => half + 0.035,
        (s, c) => s.y + track.roadOffset + 0.018 * c * c + 0.012,
        (c, j) => j / (cols - 1),
        1 / 8.3,
        (i) => this.track.mudAt(i / track.count) > 0.014,
      );
      const mudMat = new THREE.MeshStandardMaterial({
        map: this.mudTex, roughness: 0.47, metalness: 0.0, color: C('#a38b73'), envMapIntensity: 0.4,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      this.mudMesh = new THREE.Mesh(mudGeo, mudMat);
      this.mudMesh.receiveShadow = true;
      this.scene.add(this.mudMesh);
    }

    buildPuddles() {
      const track = this.track;
      const r = rng(4242);
      const geos = [];
      for (let k = 0; k < 3; k++) {
        const g = new THREE.CircleGeometry(1, 16);
        g.rotateX(-Math.PI / 2);
        const p = g.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), z = p.getZ(i);
          const a = Math.atan2(z, x);
          const rr = 1 + 0.18 * Math.sin(a * 3 + k * 2.1) + 0.1 * Math.sin(a * 5 + k);
          p.setXYZ(i, x * rr, 0, z * rr);
        }
        g.computeVertexNormals();
        geos.push(g);
      }
      const mats = [
        new THREE.MeshPhongMaterial({ color: C('#3f5558'), specular: C('#f5d7a6'), shininess: 150, transparent: true, opacity: 0.64, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
        new THREE.MeshPhongMaterial({ color: C('#505c52'), specular: C('#f2d3a1'), shininess: 130, transparent: true, opacity: 0.56, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
        new THREE.MeshPhongMaterial({ color: C('#423b2e'), specular: C('#edd4ab'), shininess: 120, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
      ];
      const buckets = [[], [], []];
      for (const zone of track.mudZones) {
        const zoneMeters = (zone.end - zone.start) * track.length;
        const count = Math.max(3, Math.round(zoneMeters / (zone.bog ? 9.7 : 11.2)));
        for (let n = 0; n < count; n++) {
          const u = lerp(zone.start + 0.008, zone.end - 0.008, r());
          const f = track.frameAtProgress(u);
          const lat = (r() * 2 - 1) * (track.halfWidth - 0.48);
          const sx = zone.bog ? 0.32 + r() * 0.74 : 0.24 + r() * 0.46;
          const sz = zone.bog ? 0.55 + r() * 1.55 : 0.4 + r() * 0.85;
          buckets[Math.floor(r() * 3)].push({ f, lat, sx, sz, rot: r() * TAU });
        }
      }
      this.puddleMeshes = [];
      const dummy = new THREE.Object3D();
      for (let m = 0; m < 3; m++) {
        const arr = buckets[m];
        if (!arr.length) continue;
        const inst = new THREE.InstancedMesh(geos[m], mats[m], arr.length);
        for (let i = 0; i < arr.length; i++) {
          const p = arr[i];
          dummy.position.set(
            p.f.x + p.f.rx * p.lat,
            p.f.y + track.roadOffset + 0.018 * Math.pow(p.lat / track.halfWidth, 2) + 0.036,
            p.f.z + p.f.rz * p.lat
          );
          dummy.rotation.set(0, Math.atan2(p.f.tx, p.f.tz) + p.rot * 0.18, 0);
          dummy.scale.set(p.sx, 1, p.sz);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.renderOrder = 2;
        inst.frustumCulled = false;
        this.scene.add(inst);
        this.puddleMeshes.push(inst);
      }
    }

    // ───────────────────────────── Стартовые ворота и навигация ─────────────────────────────
    buildGantryAndSigns() {
      const track = this.track;
      const f = track.frameAtProgress(0);
      const heading = Math.atan2(f.tx, f.tz);
      const group = new THREE.Group();
      group.position.set(f.x, f.y, f.z);
      group.rotation.y = heading;
      this.gantry = group;

      const steel = new THREE.MeshStandardMaterial({ color: C('#242826'), roughness: 0.42, metalness: 0.72 });
      const orangeSteel = new THREE.MeshStandardMaterial({ color: C('#b94a22'), roughness: 0.4, metalness: 0.5 });
      const postGeo = new THREE.CylinderGeometry(0.16, 0.2, 5.9, 12);
      const footGeo = new THREE.CylinderGeometry(0.42, 0.52, 0.28, 12);
      const span = track.halfWidth + 1.25;
      for (const side of [-1, 1]) {
        const post = shadow(new THREE.Mesh(postGeo, steel), true, true);
        post.position.set(side * span, 2.95, 0);
        group.add(post);
        const foot = shadow(new THREE.Mesh(footGeo, orangeSteel), true, true);
        foot.position.set(side * span, 0.14, 0);
        group.add(foot);
        // Косынки-раскосы у основания.
        for (const zdir of [-1, 1]) {
          const brace = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 1.85, 8), steel));
          brace.position.set(side * span, 0.66, zdir * 0.55);
          brace.rotation.x = zdir * 0.74;
          group.add(brace);
        }
      }
      const beam = shadow(new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.9, 0.22, 0.26), steel));
      beam.position.set(0, 5.86, 0);
      group.add(beam);
      const beam2 = shadow(new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.35, 0.12, 0.18), orangeSteel));
      beam2.position.set(0, 5.58, 0);
      group.add(beam2);

      const bannerMat = new THREE.MeshStandardMaterial({
        map: makeBannerTexture(Math.round(track.length)), roughness: 0.78, metalness: 0.0, side: THREE.DoubleSide,
        emissive: C('#3b1a0c'), emissiveIntensity: 0.28,
      });
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(9.45, 1.4), bannerMat);
      banner.position.set(0, 4.82, -0.15);
      banner.rotation.y = Math.PI;
      group.add(banner);
      // Второе полотно лицом к зрителю на стартовой поляне: баннер читается с обеих сторон.
      const bannerFront = new THREE.Mesh(new THREE.PlaneGeometry(9.45, 1.4), bannerMat);
      bannerFront.position.set(0, 4.82, 0.15);
      group.add(bannerFront);

      // Клетчатая стартовая линия.
      const checker = new THREE.Mesh(
        new THREE.PlaneGeometry(8.55, 1.15),
        new THREE.MeshStandardMaterial({ map: makeCheckerTexture(), roughness: 0.82, metalness: 0.0, color: C('#fff5df') })
      );
      checker.rotation.x = -Math.PI / 2;
      checker.position.set(0, track.roadOffset + 0.03, 0.05);
      checker.receiveShadow = true;
      group.add(checker);
      this.scene.add(group);

      // Километровые столбы с указанием пройденного расстояния.
      const marks = [];
      for (let meters = 250; meters < track.length - 90; meters += 250) marks.push(meters);
      marks.forEach((meters, idx) => {
        const u = meters / track.length;
        const fr = track.frameAtProgress(u);
        const side = idx % 2 === 0 ? 1 : -1;
        this.addBoardSign(fr, side * (track.halfWidth + 2.25), makeDistanceTexture(meters), 1.2, 0.72, 1.65, 0.085);
      });
      // Таблички «БОЛОТО» перед каждой топью.
      track.mudZones.forEach((z, idx) => {
        const fr = track.frameAtProgress(z.start - 0.017);
        this.addBoardSign(fr, (idx % 2 === 0 ? -1 : 1) * (track.halfWidth + 2.55), makeWarningTexture(z), 1.62, 0.82, 1.95, 0.1);
      });

      // Шевроны на самых крутых поворотах.
      const peaks = [];
      const stepU = 0.004;
      for (let u = 0.02; u < 0.985; u += stepU) {
        const c = track.curvatureAtProgress(u);
        const cPrev = track.curvatureAtProgress(u - stepU);
        const cNext = track.curvatureAtProgress(u + stepU);
        if (Math.abs(c) > 0.0098 && Math.abs(c) >= Math.abs(cPrev) && Math.abs(c) > Math.abs(cNext)) peaks.push({ u, c });
      }
      peaks.sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
      const chosen = [];
      for (const p of peaks) {
        if (chosen.some((q) => Math.abs(q.u - p.u) < 0.035 || Math.abs(q.u - p.u) > 0.965)) continue;
        chosen.push(p);
        if (chosen.length >= 12) break;
      }
      for (const p of chosen) {
        const dir = p.c > 0 ? 1 : -1;
        for (let n = 0; n < 2; n++) {
          const fr = track.frameAtProgress(mod(p.u - 0.012 + n * 0.008, 1));
          this.addBoardSign(fr, -dir * (track.halfWidth + 2.55), makeChevronTexture(dir), 1.5, 0.82, 1.5, 0.075, dir);
        }
      }
    }

    addBoardSign(frame, lateral, texture, w, h, centerY, postRadius, curveDir = 0) {
      const track = this.track;
      const x = frame.x + frame.rx * lateral;
      const z = frame.z + frame.rz * lateral;
      const groundY = track.heightAt(x, z);
      const heading = Math.atan2(frame.tx, frame.tz);
      const g = new THREE.Group();
      g.position.set(x, groundY, z);
      g.rotation.y = heading + Math.PI + (curveDir ? -curveDir * 0.16 : Math.sign(lateral) * 0.07);
      const dark = new THREE.MeshStandardMaterial({ color: C('#292d29'), roughness: 0.55, metalness: 0.45 });
      const post = shadow(new THREE.Mesh(new THREE.CylinderGeometry(postRadius, postRadius * 1.18, centerY + h * 0.5 + 0.15, 8), dark));
      post.position.y = (centerY + h * 0.5 + 0.15) * 0.5;
      g.add(post);
      const boardMat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.58, metalness: 0.08, color: C('#ffffff'), emissive: C('#2d1e10'), emissiveIntensity: 0.22, side: THREE.DoubleSide });
      const board = shadow(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.06), [dark, dark, dark, dark, boardMat, boardMat]));
      board.position.y = centerY;
      g.add(board);
      // Небольшой козырёк, чтобы таблички читались в контражуре.
      const cap = shadow(new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.045, 0.15), dark));
      cap.position.set(0, centerY + h * 0.5 + 0.025, 0.045);
      g.add(cap);
      this.scene.add(g);
      return g;
    }

    // ───────────────────────────── Хвойный лес ─────────────────────────────
    buildForest() {
      const track = this.track;
      const r = rng(20261207);
      const quotas = { spruce: 2400, pine: 1700, birch: 880 };
      const buckets = { spruce: [], pine: [], birch: [] };
      const cell = 3.05;
      const occupied = new Map();
      const cellKey = (ix, iz) => ix * 10007 + iz;
      let total = 0;
      const target = quotas.spruce + quotas.pine + quotas.birch;
      let tries = 0;
      const startFrame = track.frameAtProgress(track.startU);
      const clearingR2 = START_CLEARING_RADIUS * START_CLEARING_RADIUS;

      while (total < target && tries < 160000) {
        tries++;
        const angle = r() * TAU;
        const radius = Math.sqrt(r()) * FOREST_RADIUS;
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius;
        // Стартовая поляна шире придорожного коридора: с линии старта можно свободно
        // уехать влево или вправо по лугу, не встречая ствол сразу за обочиной.
        if ((x - startFrame.x) * (x - startFrame.x) + (z - startFrame.z) * (z - startFrame.z) < clearingR2) continue;
        const info = track.nearest(x, z);
        const d = Math.abs(info.lat);
        if (d < 8.65) continue;
        const ix = Math.floor(x / cell);
        const iz = Math.floor(z / cell);
        let crowded = false;
        for (let ax = -1; ax <= 1 && !crowded; ax++) {
          for (let az = -1; az <= 1 && !crowded; az++) {
            const list = occupied.get(cellKey(ix + ax, iz + az));
            if (!list) continue;
            for (const p of list) {
              const dx = x - p[0], dz = z - p[1];
              if (dx * dx + dz * dz < 8.4) { crowded = true; break; }
            }
          }
        }
        if (crowded) continue;
        const pick = r();
        const cluster = fbm(x * 0.026 + 2.2, z * 0.026 - 7.4, 3, 515);
        const birchChance = 0.09 + 0.2 * smoothstep(-0.05, 0.24, cluster);
        let type;
        if (pick < birchChance) type = 'birch';
        else if (pick < birchChance + (1 - birchChance) * 0.58) type = 'spruce';
        else type = 'pine';
        if (buckets[type].length >= quotas[type]) {
          const alt = Object.keys(quotas).find((k) => buckets[k].length < quotas[k]);
          if (!alt) break;
          type = alt;
        }
        const scale = type === 'birch' ? 0.74 + r() * 0.5 : 0.7 + r() * 0.59;
        const y = track.heightAt(x, z);
        const h = { x, z, y, scale, rot: r() * TAU, tint: 0.84 + r() * 0.2, lean: (r() - 0.5) * 0.035 };
        buckets[type].push(h);
        let list = occupied.get(cellKey(ix, iz));
        if (!list) { list = []; occupied.set(cellKey(ix, iz), list); }
        list.push([x, z]);
        total++;
      }

      // Для леса достаточно ламбертовского освещения: оно заметно дешевле PBR на каждом
      // пикселе густой листвы, а характерный низкополигональный стиль сохраняется.
      const pineMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
      const leafMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
      const barkPine = new THREE.MeshLambertMaterial({ map: LP.Textures.barkTexture('pine'), color: C('#d7c6ac') });
      const barkBirch = new THREE.MeshLambertMaterial({ map: LP.Textures.barkTexture('birch'), color: C('#e7e2d2') });
      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();
      this.forestMeshes = [];
      this.forestBatches = [];
      this._treeColliders = [];

      const specs = {
        spruce: {
          baseHeight: 13.1, bottomR: 0.029, topR: 0.008, collision: 0.86,
          foliage: makeSpruceFoliageGeometry(), material: pineMat, bark: barkPine,
        },
        pine: {
          baseHeight: 17.4, bottomR: 0.026, topR: 0.011, collision: 0.9,
          foliage: makePineFoliageGeometry(), material: pineMat, bark: barkPine,
        },
        birch: {
          baseHeight: 10.6, bottomR: 0.023, topR: 0.012, collision: 0.8,
          foliage: makeBirchFoliageGeometry(), material: leafMat, bark: barkBirch,
        },
      };

      for (const type of Object.keys(specs)) {
        const list = buckets[type];
        const spec = specs[type];
        const trunkGeo = makeTrunkGeometry(spec.bottomR, spec.topR);
        const trunks = new THREE.InstancedMesh(trunkGeo, spec.bark, list.length);
        const crowns = new THREE.InstancedMesh(spec.foliage, spec.material, list.length);
        const batch = { trunks, crowns, total: list.length, type, activeCount: list.length };
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          dummy.position.set(t.x, t.y - 0.08, t.z);
          dummy.rotation.set(t.lean * Math.sin(t.rot * 3), t.rot, t.lean * Math.cos(t.rot * 3));
          dummy.scale.setScalar(t.scale);
          dummy.updateMatrix();
          crowns.setMatrixAt(i, dummy.matrix);
          tint.setRGB(t.tint * (0.97 + 0.06 * Math.sin(i)), t.tint, t.tint * 0.95);
          crowns.setColorAt(i, tint);
          dummy.position.set(t.x, t.y - 0.22, t.z);
          dummy.rotation.set(t.lean * Math.sin(t.rot * 3), t.rot, t.lean * Math.cos(t.rot * 3));
          dummy.scale.setScalar(spec.baseHeight * t.scale);
          dummy.updateMatrix();
          trunks.setMatrixAt(i, dummy.matrix);
          // Ствол толще у земли; для столкновений берём немного меньший радиус.
          const trunkRadius = spec.bottomR * spec.baseHeight * t.scale * spec.collision;
          const collider = this.addCollider(t.x, t.z, trunkRadius, 'tree');
          this._treeColliders.push({ collider, batch, index: i });
        }
        trunks.instanceMatrix.needsUpdate = true;
        crowns.instanceMatrix.needsUpdate = true;
        if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
        trunks.castShadow = false;
        trunks.receiveShadow = true;
        crowns.castShadow = true;
        crowns.receiveShadow = false;
        this.scene.add(trunks);
        this.scene.add(crowns);
        this.forestMeshes.push(trunks, crowns);
        this.forestBatches.push(batch);
        if (type === 'spruce') {
          this.spruceFoliageGeo = spec.foliage;
          this.spruceMaterial = spec.material;
        }
      }
      this.treeCount = total;
    }

    // ───────────────────────────── Травы, папоротники, камни, тростник ─────────────────────────────
    buildUndergrowth() {
      const track = this.track;
      const r = rng(88031);
      const grassGeo = makeGrassTuftGeometry();
      const grassMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
      const placements = [];
      // Густые пучки травы по кромке трассы.
      for (let i = 0; i < 4200; i++) {
        const u = r();
        const f = track.frameAtProgress(u);
        const zone = track.zoneAtU(u);
        const side = r() < 0.5 ? -1 : 1;
        let lat = side * (track.halfWidth + 1.15 + Math.pow(r(), 1.55) * 24);
        if (zone && r() < 0.52) lat = side * (track.halfWidth + 1.4 + r() * 2.8);
        const x = f.x + f.rx * lat + (r() - 0.5) * 0.7;
        const z = f.z + f.rz * lat + (r() - 0.5) * 0.7;
        const y = track.heightAt(x, z);
        const bog = zone ? zone.strength : track.mudAt(track.nearest(x, z).u);
        const scale = (0.6 + r() * 0.95) * (bog > 0.2 ? 1.16 : 1);
        placements.push({ x, y: y - 0.025, z, scale, rot: r() * TAU, tint: 0.8 + r() * 0.34, golden: +r() * (bog > 0.25 ? 0.4 : 1) });
      }
      // Высокий рогоз и осока на болотных окраинах.
      for (const zone of track.mudZones) {
        const zoneMeters = (zone.end - zone.start) * track.length;
        const count = Math.round(zoneMeters * (zone.bog ? 0.82 : 0.52));
        for (let i = 0; i < count; i++) {
          const u = lerp(zone.start, zone.end, r());
          const f = track.frameAtProgress(u);
          const side = r() < 0.5 ? -1 : 1;
          const lat = side * (track.halfWidth + 1.25 + r() * 4.2);
          const x = f.x + f.rx * lat + (r() - 0.5) * 0.55;
          const z = f.z + f.rz * lat + (r() - 0.5) * 0.55;
          const y = track.heightAt(x, z);
          placements.push({ x, y: y - 0.03, z, scale: 1.0 + r() * 1.15, rot: r() * TAU, tint: 0.74 + r() * 0.3, golden: 0.2 + r() * 0.45, reed: true });
        }
      }
      const grass = new THREE.InstancedMesh(grassGeo, grassMat, placements.length);
      const dummy = new THREE.Object3D();
      const col = new THREE.Color();
      const tint = new THREE.Color();
      for (let i = 0; i < placements.length; i++) {
        const p = placements[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set((r() - 0.5) * 0.12, p.rot, (r() - 0.5) * 0.12);
        if (p.reed) dummy.scale.set(p.scale * 0.72, p.scale * 1.8, p.scale * 0.72);
        else dummy.scale.set(p.scale, p.scale * (0.75 + p.golden * 0.4), p.scale);
        dummy.updateMatrix();
        grass.setMatrixAt(i, dummy.matrix);
        col.setRGB(p.tint * (1 + p.golden * 0.14), p.tint * (1 + p.golden * 0.035), p.tint * (0.90 - p.golden * 0.08));
        grass.setColorAt(i, col);
      }
      grass.instanceMatrix.needsUpdate = true;
      grass.instanceColor.needsUpdate = true;
      grass.receiveShadow = true;
      grass.castShadow = false;
      grass.frustumCulled = false;
      this.scene.add(grass);
      this.grass = grass;
      this._grassTotal = placements.length;

      // Молодые ёлочки-подросток оживляют подлесок.
      if (this.spruceFoliageGeo) {
        const saplingCount = 680;
        const sap = new THREE.InstancedMesh(this.spruceFoliageGeo, this.spruceMaterial, saplingCount);
        for (let i = 0; i < saplingCount; i++) {
          let placed = false;
          for (let attempt = 0; attempt < 8 && !placed; attempt++) {
            const angle = r() * TAU, rad = Math.sqrt(r()) * (FOREST_RADIUS - 18);
            const x = Math.cos(angle) * rad, z = Math.sin(angle) * rad;
            const info = track.nearest(x, z);
            if (Math.abs(info.lat) < 6.8) continue;
            const y = track.heightAt(x, z);
            const s = 0.1 + r() * 0.15;
            dummy.position.set(x, y - 0.05, z);
            dummy.rotation.set(0, r() * TAU, 0);
            dummy.scale.setScalar(s);
            dummy.updateMatrix();
            sap.setMatrixAt(i, dummy.matrix);
            tint.setRGB(1.0 + r() * 0.1, 1.04 + r() * 0.1, 0.92);
            sap.setColorAt(i, tint);
            placed = true;
          }
        }
        sap.instanceMatrix.needsUpdate = true;
        if (sap.instanceColor) sap.instanceColor.needsUpdate = true;
        sap.castShadow = false;
        sap.receiveShadow = false;
        this.scene.add(sap);
        this.saplings = sap;
        this._saplingTotal = saplingCount;
      }

      // Валуны и замшелые камни.
      const rockGeo = makeRockGeometry();
      const rockMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
      const rocks = [];
      const clearCenter = track.frameAtProgress(track.startU);
      const rockClearingR2 = START_CLEARING_RADIUS * START_CLEARING_RADIUS;
      for (let i = 0; i < 270; i++) {
        let x, z, info, ok = false;
        for (let k = 0; k < 8 && !ok; k++) {
          if (i < 105) {
            const f = track.frameAtProgress(r());
            const side = r() < 0.5 ? -1 : 1;
            const lat = side * (track.halfWidth + 1.55 + r() * (i < 70 ? 2.6 : 18));
            x = f.x + f.rx * lat; z = f.z + f.rz * lat;
          } else {
            const a = r() * TAU, rad = 60 + r() * 540;
            x = Math.cos(a) * rad; z = Math.sin(a) * rad;
          }
          if ((x - clearCenter.x) * (x - clearCenter.x) + (z - clearCenter.z) * (z - clearCenter.z) < rockClearingR2) continue;
          info = track.nearest(x, z);
          if (Math.abs(info.lat) > track.halfWidth + 1.45) ok = true;
        }
        if (!ok) continue;
        const s = 0.22 + Math.pow(r(), 2.3) * 1.25;
        const y = track.heightAt(x, z);
        rocks.push({ x, y, z, sx: s * (0.8 + r() * 0.55), sy: s * (0.55 + r() * 0.5), sz: s * (0.8 + r() * 0.55), rot: r() * TAU, tilt: (r() - 0.5) * 0.6, tint: 0.8 + r() * 0.3 });
        if (s > 0.62) this.addCollider(x, z, s * 0.72, 'rock');
      }
      const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length);
      const stone = new THREE.Color();
      for (let i = 0; i < rocks.length; i++) {
        const p = rocks[i];
        dummy.position.set(p.x, p.y + p.sy * 0.22, p.z);
        dummy.rotation.set(p.tilt, p.rot, p.tilt * 0.5);
        dummy.scale.set(p.sx, p.sy, p.sz);
        dummy.updateMatrix();
        rockMesh.setMatrixAt(i, dummy.matrix);
        stone.setRGB(p.tint * 0.92, p.tint * 0.96, p.tint * 0.9);
        rockMesh.setColorAt(i, stone);
      }
      rockMesh.instanceMatrix.needsUpdate = true;
      rockMesh.instanceColor.needsUpdate = true;
      rockMesh.castShadow = false;
      rockMesh.receiveShadow = true;
      this.scene.add(rockMesh);
      this.rocks = rockMesh;
      this._rockTotal = rocks.length;
    }

    // ───────────────────────────── Атмосфера ─────────────────────────────
    buildAtmosphere() {
      const track = this.track;
      const r = rng(66012);
      const tex = LP.Textures.mistTexture();
      this.mistMaterials = [];
      // Полосы тумана над низинами.
      for (let matIdx = 0; matIdx < 3; matIdx++) {
        const mat = new THREE.SpriteMaterial({
          map: tex, color: C(matIdx === 0 ? '#e2e0cb' : matIdx === 1 ? '#cfd8ca' : '#e9dbc1'),
          transparent: true, opacity: 0.5, depthWrite: false, fog: true,
        });
        this.mistMaterials.push(mat);
      }
      for (const zone of track.mudZones) {
        const zoneMeters = (zone.end - zone.start) * track.length;
        const count = Math.max(3, Math.round(zoneMeters / (zone.bog ? 9.6 : 10.5)));
        for (let i = 0; i < count; i++) {
          const u = lerp(zone.start - 0.006, zone.end + 0.006, r());
          const f = track.frameAtProgress(u);
          const lat = (r() * 2 - 1) * (track.halfWidth + 4.5);
          // У каждого клочка тумана собственный материал, чтобы плавно растворять
          // его при приближении камеры и не затягивать весь экран молочной пеленой.
          const mistMat = this.mistMaterials[Math.floor(r() * 3)].clone();
          mistMat.opacity = 0.01;
          const sp = new THREE.Sprite(mistMat);
          const x = f.x + f.rx * lat, z = f.z + f.rz * lat;
          const y = f.y + 0.9 + r() * 1.9;
          sp.position.set(x, y, z);
          const w = 10 + r() * 15;
          sp.scale.set(w, w * (0.22 + r() * 0.12), 1);
          sp.material.rotation = (r() - 0.5) * 0.15;
          sp.renderOrder = 4;
          this.scene.add(sp);
          this.wisps.push({ sprite: sp, x, y, z, phase: r() * TAU, amp: 0.5 + r() * 1.6, speed: 0.08 + r() * 0.15, baseOpacity: 0.36 + r() * 0.32, zone });
        }
      }
      // Тёплые пылинки в лучах солнца.
      const moteCount = 150;
      const positions = new Float32Array(moteCount * 3);
      this.moteBase = [];
      for (let i = 0; i < moteCount; i++) {
        this.moteBase.push({ x: (r() - 0.5) * 52, y: 0.4 + r() * 11, z: (r() - 0.5) * 52, ph: r() * TAU, sp: 0.25 + r() * 0.7 });
        positions[i * 3] = 0; positions[i * 3 + 1] = 0; positions[i * 3 + 2] = 0;
      }
      const mgeo = new THREE.BufferGeometry();
      mgeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mmat = new THREE.PointsMaterial({
        map: LP.Textures.softDiscTexture(), color: C('#ffddad'), size: 0.19, sizeAttenuation: true,
        transparent: true, opacity: 0.68, depthWrite: false, blending: THREE.AdditiveBlending, fog: true,
      });
      this.motes = new THREE.Points(mgeo, mmat);
      this.motes.frustumCulled = false;
      this.scene.add(this.motes);
    }

    // ───────────────────────────── Коллайдеры и обновление ─────────────────────────────
    // Профили качества для окружения: на слабых GPU убираем лишние источники света,
    // часть тумана и пыльцы, не меняя геометрию трассы и физику.
    setQuality(level) {
      this.quality = level;
      if (this.rim) this.rim.visible = level !== 'low';
      if (this.motes) this.motes.visible = level !== 'low';
      // На слабых устройствах уменьшаем количество инстансов леса и подлеска:
      // выборка равномерная, поэтому лес остаётся плотным, но вершин меньше на 35–45%.
      const treeFactor = level === 'low' ? 0.58 : level === 'medium' ? 0.84 : 1;
      if (this.forestBatches) {
        for (const b of this.forestBatches) {
          const count = Math.max(1, Math.floor(b.total * treeFactor));
          b.trunks.count = count;
          b.crowns.count = count;
          b.activeCount = count;
        }
      }
      // Коллизии должны принадлежать только реально нарисованным стволам. Иначе на
      // облегчённом профиле можно было въехать в невидимое дерево, как в стену.
      if (this._treeColliders) {
        for (const entry of this._treeColliders) entry.collider.active = entry.index < entry.batch.activeCount;
      }
      if (this.saplings && this._saplingTotal) this.saplings.count = Math.max(1, Math.floor(this._saplingTotal * (level === 'low' ? 0.42 : level === 'medium' ? 0.76 : 1)));
      if (this.grass && this._grassTotal) this.grass.count = Math.max(1, Math.floor(this._grassTotal * (level === 'low' ? 0.45 : level === 'medium' ? 0.78 : 1)));
      // Камни оставляем целиком: их немного, зато каждый видимый валун имеет честную коллизию.
      if (this.rocks && this._rockTotal) this.rocks.count = this._rockTotal;
      for (let i = 0; i < this.wisps.length; i++) {
        this.wisps[i].sprite.visible = level === 'high' || (level === 'medium' ? i % 2 === 0 : i % 4 === 0);
      }
      if (this.clouds) {
        for (let i = 0; i < this.clouds.length; i++) this.clouds[i].visible = level !== 'low' || i < 4;
      }
    }

    addCollider(x, z, r, kind) {
      const c = { x, z, r, kind, active: true };
      this.colliders.push(c);
      return c;
    }

    // Возвращает ближайшие к области круги-коллайдеры (деревья и крупные валуны).
    collidersNear(x, z, radius) {
      // Поскольку стволов около трёх тысяч, линейный проход с быстрым отбором дешевле,
      // чем поддержка большой разреженной сетки. Вызывается только при движении.
      const out = [];
      const rr = radius + 1.4;
      for (let i = 0; i < this.colliders.length; i++) {
        const c = this.colliders[i];
        if (c.active === false) continue;
        const dx = c.x - x, dz = c.z - z;
        if (dx * dx + dz * dz < rr * rr) out.push(c);
      }
      return out;
    }

    update(dt, time, camera, focusPoint) {
      this.time = time;
      this.sky.position.copy(camera.position);
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        c.position.set(
          camera.position.x + this.sunDir.x * 780 + Math.sin(i * 2.4) * 390 + Math.sin(time * 0.012 + i) * 26,
          camera.position.y + 175 + i * 22,
          camera.position.z + this.sunDir.z * 780 + Math.cos(i * 1.9) * 340
        );
      }
      // Тень следует за игроком, сохраняя высокое разрешение.
      const fp = focusPoint || camera.position;
      const snap = 4;
      const fx = Math.round(fp.x / snap) * snap;
      const fz = Math.round(fp.z / snap) * snap;
      this.sunTarget.position.set(fx, fp.y + 0.5, fz);
      this.sun.position.set(fx + this.sunDir.x * 150, fp.y + 5 + this.sunDir.y * 150, fz + this.sunDir.z * 150);
      this.sunTarget.updateMatrixWorld();
      // Туман медленно перетекает через болото.
      for (const w of this.wisps) {
        const s = w.sprite;
        s.position.x = w.x + Math.sin(time * w.speed + w.phase) * w.amp;
        s.position.z = w.z + Math.cos(time * w.speed * 0.63 + w.phase * 1.3) * w.amp;
        s.position.y = w.y + Math.sin(time * w.speed * 0.8 + w.phase) * 0.18;
        const camDist = Math.hypot(s.position.x - camera.position.x, s.position.y - camera.position.y, s.position.z - camera.position.z);
        w.sprite.material.opacity = w.baseOpacity * smoothstep(6.5, 25, camDist);
      }
      // Пыльца держится в объёме вокруг камеры.
      if (this.motes) {
        const arr = this.motes.geometry.getAttribute('position');
        for (let i = 0; i < this.moteBase.length; i++) {
          const b = this.moteBase[i];
          const wx = camera.position.x + b.x + Math.sin(time * b.sp * 0.42 + b.ph) * 1.4;
          const wz = camera.position.z + b.z + Math.cos(time * b.sp * 0.37 + b.ph) * 1.4;
          const wy = camera.position.y - 1.5 + ((b.y + time * 0.08 * b.sp) % 12);
          arr.setXYZ(i, wx, wy, wz);
        }
        arr.needsUpdate = true;
        this.motes.material.opacity = 0.52 + Math.sin(time * 0.3) * 0.1;
      }
    }
  }

  // ───────────────────────────── Геометрии растительности ─────────────────────────────
  function makeTrunkGeometry(bottomR, topR) {
    const g = new THREE.CylinderGeometry(topR, bottomR, 1, 7, 3, false);
    g.translate(0, 0.5, 0);
    return g;
  }

  function makeSpruceFoliageGeometry() {
    const rr = rng(4311);
    const parts = [];
    const tiers = [
      [1.7, 3.15, 2.65, '#1d372b'], [3.2, 2.9, 2.7, '#203d2e'],
      [4.65, 2.58, 2.65, '#264631'], [6.02, 2.26, 2.55, '#2b4e35'],
      [7.3, 1.94, 2.4, '#31573a'], [8.48, 1.6, 2.22, '#375f3d'],
      [9.55, 1.24, 2.0, '#3d6741'], [10.5, 0.9, 1.75, '#426d45'],
      [11.32, 0.58, 1.48, '#496f46'], [11.95, 0.31, 1.15, '#52784d'],
    ];
    for (let i = 0; i < tiers.length; i++) {
      const [base, radius, height, hex] = tiers[i];
      const g = new THREE.ConeGeometry(radius, height, 8, 1, false);
      g.rotateY(rr() * TAU);
      g.translate((rr() - 0.5) * 0.22, base + height * 0.5, (rr() - 0.5) * 0.22);
      parts.push(paintGeometry(g, C(hex), 0.08));
    }
    const merged = mergeGeometries(parts);
    merged.computeBoundingSphere();
    return merged;
  }

  function makeIcosaPart(detail, sx, sy, sz, px, py, pz, rot, hex, rr, variation = 0.075) {
    const g = new THREE.IcosahedronGeometry(1, detail);
    g.scale(sx, sy, sz);
    g.rotateY(rot);
    g.rotateZ((rr() - 0.5) * 0.35);
    g.translate(px, py, pz);
    return paintGeometry(g, C(hex), variation);
  }

  function makePineFoliageGeometry() {
    const rr = rng(9322);
    const parts = [];
    const lobes = [
      [0, 0.0, 13.1, 0.2, 2.05, 1.25, 2.0, '#2b4a33'],
      [0, 2.05, 14.3, 0.4, 2.25, 1.42, 2.1, '#365837'],
      [0, -2.05, 14.15, -0.2, 2.3, 1.45, 2.15, '#345536'],
      [0, 0.55, 14.0, 1.85, 2.12, 1.3, 2.08, '#3d603b'],
      [0, -0.55, 14.25, -1.85, 2.05, 1.32, 1.95, '#355738'],
      [1, 0.1, 15.95, 0.05, 2.72, 1.62, 2.62, '#466741'],
      [0, 1.45, 16.1, 0.45, 1.72, 1.35, 1.66, '#527346'],
      [0, -1.22, 16.0, -0.35, 1.8, 1.36, 1.72, '#496b40'],
      [0, -0.2, 16.95, 0.25, 1.48, 1.38, 1.45, '#5b7b4c'],
      [0, 0.1, 15.3, 1.3, 1.6, 1.2, 1.6, '#507146'],
    ];
    for (const l of lobes) {
      parts.push(makeIcosaPart(l[0], l[4], l[5], l[6], l[1], l[2], l[3], rr() * TAU, l[7], rr));
    }
    const merged = mergeGeometries(parts);
    merged.computeBoundingSphere();
    return merged;
  }

  function makeBirchFoliageGeometry() {
    const rr = rng(5527);
    const parts = [];
    const lobes = [
      [0, 9.05, 0, 2.15, 2.3, 2.12, '#c8953c'],
      [1.55, 8.35, 0.4, 1.65, 1.9, 1.52, '#d7a546'],
      [-1.55, 8.5, -0.3, 1.7, 2.0, 1.65, '#bd8738'],
      [0.45, 8.05, -1.45, 1.45, 1.65, 1.55, '#dfaf54'],
      [-0.35, 8.35, 1.5, 1.55, 1.8, 1.6, '#b37c31'],
      [0.6, 10.1, 0.4, 1.45, 1.75, 1.4, '#e4b657'],
      [-0.55, 10.0, -0.55, 1.4, 1.6, 1.45, '#cb9439'],
      [0, 7.25, 0.2, 1.58, 1.28, 1.55, '#9c7635'],
      [-1.15, 8.9, 1.05, 1.35, 1.5, 1.25, '#d5a14b'],
      [1.2, 9.25, -0.95, 1.35, 1.45, 1.2, '#b8893e'],
    ];
    for (const l of lobes) {
      parts.push(makeIcosaPart(0, l[3], l[4], l[5], l[0], l[1], l[2], rr() * TAU, l[6], rr, 0.095));
    }
    const merged = mergeGeometries(parts);
    merged.computeBoundingSphere();
    return merged;
  }

  function makeGrassTuftGeometry() {
    const rr = rng(7731);
    const positions = [], colors = [], indices = [];
    const bladeCount = 7;
    const cb = C('#31441f'), cm = C('#6e773d'), ct = C('#b4a65c');
    let vi = 0;
    for (let b = 0; b < bladeCount; b++) {
      const ang = rr() * TAU;
      const px = Math.cos(ang), pz = Math.sin(ang); // направление изгиба
      const ox = (rr() - 0.5) * 0.26, oz = (rr() - 0.5) * 0.26;
      const h = 0.52 + rr() * 0.58;
      const w = 0.036 + rr() * 0.036;
      const lean = 0.12 + rr() * 0.34;
      const tintTip = rr();
      const tri = (x, y, z, col, k) => {
        positions.push(x, y, z);
        colors.push(col.r * (1 + k), col.g * (1 + k), col.b * (1 + k));
        return vi++;
      };
      const bx = ox, bz = oz;
      const mx = ox + px * lean * 0.36, mz = oz + pz * lean * 0.36;
      const tx = ox + px * lean, tz = oz + pz * lean;
      // перпендикуляр к направлению изгиба
      const qx = -pz, qz = px;
      const bL = tri(bx - qx * w, 0, bz - qz * w, cb, 0);
      const bR = tri(bx + qx * w, 0, bz + qz * w, cb, 0);
      const mL = tri(mx - qx * w * 0.62, h * 0.56, mz - qz * w * 0.62, cm, 0.04);
      const mR = tri(mx + qx * w * 0.62, h * 0.56, mz + qz * w * 0.62, cm, 0.04);
      const tp = tri(tx, h, tz, ct, 0.05 + tintTip * 0.1);
      indices.push(bL, bR, mR, bL, mR, mL, mL, mR, tp);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }

  function makeRockGeometry() {
    const g = new THREE.DodecahedronGeometry(1, 0);
    g.scale(1.0, 0.78, 0.92);
    const colored = paintGeometry(g, C('#8b9184'), 0.075);
    colored.computeVertexNormals();
    return colored;
  }

  // ───────────────────────────── Таблички и баннер ─────────────────────────────
  function makeBannerTexture(lengthMeters) {
    const c = document.createElement('canvas'); c.width = 1536; c.height = 256;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#d65c28'); g.addColorStop(0.55, '#bc451c'); g.addColorStop(1, '#993417');
    x.fillStyle = g; x.fillRect(0, 0, 1536, 256);
    x.fillStyle = '#17201c'; x.fillRect(0, 0, 1536, 17); x.fillRect(0, 239, 1536, 17);
    x.fillStyle = '#ffbf6a'; x.fillRect(0, 17, 1536, 4); x.fillRect(0, 235, 1536, 4);
    // диагональная предохранительная штриховка у краёв
    x.save(); x.globalAlpha = 0.15; x.strokeStyle = '#ffe1a8'; x.lineWidth = 15;
    for (let k = 0; k < 7; k++) {
      x.beginPath(); x.moveTo(232 + k * 28, 235); x.lineTo(292 + k * 28, 21); x.stroke();
      x.beginPath(); x.moveTo(1230 + k * 28, 235); x.lineTo(1290 + k * 28, 21); x.stroke();
    }
    x.restore();
    // эмблема слева
    x.fillStyle = '#14211d'; x.beginPath(); x.roundRect(26, 36, 160, 184, 18); x.fill();
    x.strokeStyle = '#ffd08b'; x.lineWidth = 4; x.stroke();
    x.fillStyle = '#f8e6c2'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = '400 107px "Russo One", Impact, sans-serif'; x.fillText('07', 106, 116);
    x.font = '700 21px "Manrope", Arial, sans-serif'; x.fillStyle = '#ffb763'; x.fillText('ТАЙГА-РЕЙД', 106, 188);
    // эмблема справа
    x.fillStyle = '#14211d'; x.beginPath(); x.roundRect(1350, 36, 160, 184, 18); x.fill();
    x.strokeStyle = '#ffd08b'; x.lineWidth = 4; x.stroke();
    x.fillStyle = '#f8e6c2'; x.font = '400 82px "Russo One", Impact, sans-serif'; x.fillText('4×4', 1430, 114);
    x.font = '700 20px "Manrope", Arial, sans-serif'; x.fillStyle = '#ffb763'; x.fillText('БАГГИ · 280 Л.С.', 1430, 188);
    // заголовок
    x.textAlign = 'center'; x.fillStyle = '#4f1c0e';
    x.font = '400 110px "Russo One", Impact, sans-serif';
    x.fillText('ЛЕСНОЙ ПРОГОН', 775 + 5, 143 + 6);
    x.fillStyle = '#fff0d4'; x.fillText('ЛЕСНОЙ ПРОГОН', 775, 143);
    x.font = '700 25px "Manrope", Arial, sans-serif'; x.fillStyle = '#ffe1b1';
    x.fillText('Б А Г Г И - Р А Л Л И   ·   С Е В Е Р Н Ы Й   Т Р А К Т', 775, 51);
    x.font = '700 21px "Manrope", Arial, sans-serif'; x.fillStyle = '#2a140d';
    x.fillText(`СТАРТ  /  ФИНИШ    ·    ДЛИНА КРУГА ${String(lengthMeters).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} М    ·    ТРИ ГРЯЗНЫХ УЧАСТКА`, 775, 211);
    return makeCanvasTexture(c, { repeat: false, aniso: 12 });
  }

  function makeCheckerTexture() {
    const c = document.createElement('canvas'); c.width = 512; c.height = 64;
    const x = c.getContext('2d');
    const cols = 16, rows = 2;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      x.fillStyle = (i + j) % 2 === 0 ? '#f7ead1' : '#16201d';
      x.fillRect(i * (512 / cols), j * (64 / rows), 512 / cols, 64 / rows);
    }
    x.strokeStyle = 'rgba(20,25,20,.55)'; x.lineWidth = 4; x.strokeRect(2, 2, 508, 60);
    return makeCanvasTexture(c, { repeat: false, aniso: 12 });
  }

  function makeDistanceTexture(meters) {
    const c = document.createElement('canvas'); c.width = 384; c.height = 230;
    const x = c.getContext('2d');
    x.fillStyle = '#183029'; x.fillRect(0, 0, 384, 230);
    x.strokeStyle = '#e7d5ae'; x.lineWidth = 12; x.strokeRect(10, 10, 364, 210);
    x.fillStyle = '#f4e5c8'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = '400 116px "Russo One", Impact, sans-serif'; x.fillText(String(meters), 192, 104);
    x.fillStyle = '#ffb353'; x.font = '700 26px "Manrope", Arial, sans-serif';
    x.fillText('М Е Т Р О В   О Т   С Т А Р Т А', 192, 181);
    return makeCanvasTexture(c, { repeat: false, aniso: 8 });
  }

  function makeWarningTexture(zone) {
    const c = document.createElement('canvas'); c.width = 420; c.height = 214;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 420, 214);
    g.addColorStop(0, '#d35a24'); g.addColorStop(1, '#a63d18');
    x.fillStyle = g; x.fillRect(0, 0, 420, 214);
    x.strokeStyle = '#1b211d'; x.lineWidth = 14; x.strokeRect(7, 7, 406, 200);
    x.fillStyle = '#1b211d'; x.beginPath(); x.moveTo(42, 46); x.lineTo(100, 151); x.lineTo(42, 151); x.closePath(); x.fill();
    x.fillStyle = '#ffd274'; x.font = '700 30px "Manrope", Arial, sans-serif'; x.textBaseline = 'middle'; x.textAlign = 'center';
    x.fillText(zone.bog ? '!' : '↗', 62, 111);
    x.textAlign = 'left'; x.fillStyle = '#ffe4b5'; x.font = '700 23px "Manrope", Arial, sans-serif';
    x.fillText(zone.tag + '  ·  ОПАСНЫЙ УЧАСТОК', 119, 55);
    x.fillStyle = '#fff4dc'; x.font = '400 43px "Russo One", Impact, sans-serif';
    const name = zone.name.length > 13 ? zone.name.replace('ГРЯЗЕВОЙ ', 'ГРЯЗЕВОЙ') : zone.name;
    x.fillText(name, 36, 112);
    x.fillStyle = '#2a1a10'; x.fillRect(36, 143, 346, 41);
    x.fillStyle = '#ffd690'; x.font = '700 21px "Manrope", Arial, sans-serif';
    x.fillText(zone.bog ? 'ГЛУБОКАЯ ЖИЖА · ДЕРЖИ ГАЗ' : 'СКОЛЬЗКИЙ ПОДЪЁМ · ГАЗ В ПОЛ', 51, 165);
    return makeCanvasTexture(c, { repeat: false, aniso: 8 });
  }

  function makeChevronTexture(dir) {
    const c = document.createElement('canvas'); c.width = 320; c.height = 176;
    const x = c.getContext('2d');
    x.fillStyle = '#ffae2a'; x.fillRect(0, 0, 320, 176);
    x.strokeStyle = '#191c18'; x.lineWidth = 12; x.strokeRect(6, 6, 308, 164);
    x.strokeStyle = '#191c18'; x.lineWidth = 23; x.lineJoin = 'miter'; x.lineCap = 'butt';
    for (let i = -1; i <= 1; i++) {
      const cx = 160 + i * 76 + dir * 10;
      x.beginPath();
      x.moveTo(cx - dir * 27, 43);
      x.lineTo(cx + dir * 27, 88);
      x.lineTo(cx - dir * 27, 133);
      x.stroke();
    }
    return makeCanvasTexture(c, { repeat: false, aniso: 8 });
  }

  LP.World = World;
  LP.worldHelpers = { shadow, V3, WORLD_SIZE };
})();
