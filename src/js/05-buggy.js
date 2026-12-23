/* Багги «Тайга-07»: открытый трубный каркас, полный привод, турбо и большой клиренс.
   Модель полностью процедурная: кузов, подвеска, двигатель, колёса и оптика собраны из примитивов. */
(function () {
  'use strict';
  const LP = window.LP;
  const { TAU, clamp, lerp, damp, makeCanvasTexture } = LP.util;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

  class Buggy {
    constructor(scene) {
      this.scene = scene;
      this.wheelRadius = 0.56;
      this.wheelBase = 2.65;
      this.trackHalf = 0.985;
      this.root = new THREE.Group();
      this.root.name = 'buggy';
      scene.add(this.root);
      this.pivotHeight = 0.62;
      this.sprung = new THREE.Group();
      this.sprung.position.y = this.pivotHeight;
      this.root.add(this.sprung);
      this.chassis = new THREE.Group();
      this.chassis.position.y = -this.pivotHeight;
      this.sprung.add(this.chassis);
      this.wheels = [];
      this.tailMats = [];
      this.bounce = 0;
      this.bounceVel = 0;
      this.pitchRender = 0;
      this.rollRender = 0;
      this.brakeGlow = 1.2;
      this.time = 0;
      this.initMaterials();
      this.buildWheelPrototypes();
      this.buildBody();
      this.buildCockpit();
      this.buildMechanicals();
      this.buildSuspensionVisual();
      this.buildLights();
      this.buildAntenna();
      this.attachWheels();
      this.mergeStaticChassis();
      this.setQuality('high');
      this.root.traverse((o) => {
        if (o.isMesh) {
          o.frustumCulled = false;
          if (o.material && o.material.isMeshStandardMaterial && o.castShadow !== false) o.castShadow = true;
        }
      });
    }

    // Все неподвижные детали кузова и подвески с одним материалом склеиваются в один
    // буфер: вместо сотен draw call остаётся ~20 групп. Анимированные узлы (руль, флажок,
    // запасное колесо) и прозрачные стёкла/наклейки не трогаем.
    mergeStaticChassis() {
      const buckets = new Map();
      for (const child of [...this.chassis.children]) {
        if (!child.isMesh || child.userData.dynamic || Array.isArray(child.material) || child.material.transparent) continue;
        const key = child.material.uuid + (child.castShadow ? '|shadow' : '|noshadow');
        let bucket = buckets.get(key);
        if (!bucket) { bucket = { material: child.material, cast: child.castShadow, meshes: [] }; buckets.set(key, bucket); }
        bucket.meshes.push(child);
      }
      for (const bucket of buckets.values()) {
        if (bucket.meshes.length < 2) continue;
        const parts = [];
        for (const mesh of bucket.meshes) {
          mesh.updateMatrix();
          const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
          g.applyMatrix4(mesh.matrix);
          parts.push(g);
          this.chassis.remove(mesh);
        }
        const merged = new THREE.Mesh(LP.util.mergeGeometries(parts), bucket.material);
        merged.castShadow = bucket.cast;
        merged.receiveShadow = true;
        merged.frustumCulled = false;
        merged.name = 'batched-' + bucket.material.uuid.slice(0, 6);
        this.chassis.add(merged);
        for (const g of parts) g.dispose();
      }
    }

    setQuality(level) {
      const lvl = level === 'low' ? 0 : level === 'medium' ? 1 : 2;
      if (this.headlightSpots) this.headlightSpots.forEach((s) => { s.visible = lvl >= 1; });
      if (this.roofSpot) this.roofSpot.visible = lvl >= 2;
      if (this.underGlow) this.underGlow.visible = lvl >= 2;
      this.quality = level;
    }

    initMaterials() {
      const std = (color, rough, metal, extra = {}) =>
        new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: rough, metalness: metal, ...extra });
      this.m = {
        orange: std('#ea5a1e', 0.35, 0.32, { envMapIntensity: 1.15 }),
        orangeDark: std('#ad3d15', 0.42, 0.32),
        cream: std('#f1e1ba', 0.48, 0.16),
        carbon: std('#161a1a', 0.52, 0.28),
        frame: std('#282d2e', 0.34, 0.76),
        steel: std('#989e9a', 0.32, 0.84),
        chrome: std('#d8dbd4', 0.16, 0.98),
        gold: std('#c49645', 0.3, 0.78, { envMapIntensity: 1.4 }),
        goldLight: std('#dfb468', 0.27, 0.76, { envMapIntensity: 1.45 }),
        spring: std('#f0a927', 0.26, 0.65, { envMapIntensity: 1.1 }),
        rubber: std('#131516', 0.94, 0.02),
        engine: std('#363c3e', 0.48, 0.78),
        engineLight: std('#7e8788', 0.43, 0.8),
        seat: std('#241d19', 0.72, 0.05),
        seatAccent: std('#c7a066', 0.66, 0.06),
        jacket: std('#27363a', 0.8, 0.02),
        helmet: std('#f0e2c2', 0.3, 0.22, { envMapIntensity: 1.15 }),
        visor: std('#131b20', 0.12, 0.75, { envMapIntensity: 1.4 }),
        dash: std('#151a1b', 0.7, 0.18),
        mud: std('#5c4a35', 1.0, 0.0),
      };
      this.m.tire = this.m.rubber;
      this.headMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#fff3d5'), emissive: new THREE.Color('#ffcf8d'), emissiveIntensity: 3.2, roughness: 0.18, metalness: 0.1 });
      this.ledMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#f2fbff'), emissive: new THREE.Color('#e4f6ff'), emissiveIntensity: 3.8, roughness: 0.2, metalness: 0.1 });
      this.tailMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#7a1410'), emissive: new THREE.Color('#ff2a1d'), emissiveIntensity: 1.2, roughness: 0.3, metalness: 0.15 });
      this.amberMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#ff9a3c'), emissive: new THREE.Color('#ff7b22'), emissiveIntensity: 1.6, roughness: 0.35 });
      this.glassMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#8db1aa'), transparent: true, opacity: 0.23, roughness: 0.06, metalness: 0.08,
        side: THREE.DoubleSide, depthWrite: false, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.5,
      });
    }

    // ───────────────────────────── Вспомогательные конструкторы ─────────────────────────────
    addMesh(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, cast = true) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    }

    addBox(parent, mat, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0, cast = true) {
      return this.addMesh(parent, new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz, cast);
    }

    addCyl(parent, mat, rt, rb, h, seg, x, y, z, rx = 0, ry = 0, rz = 0, cast = true) {
      return this.addMesh(parent, new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, rx, ry, rz, cast);
    }

    tube(parent, mat, a, b, radius, radial = 7, cast = true) {
      const va = a.isVector3 ? a : V3(a[0], a[1], a[2]);
      const vb = b.isVector3 ? b : V3(b[0], b[1], b[2]);
      const dir = vb.clone().sub(va);
      const len = dir.length();
      const geo = new THREE.CylinderGeometry(radius, radius, len, radial, 1, false);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(va).add(vb).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(V3(0, 1, 0), dir.normalize());
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    }

    curvedTube(parent, mat, pts, radius, seg = 24, radial = 7) {
      const curve = new THREE.CatmullRomCurve3(pts.map((p) => V3(p[0], p[1], p[2])));
      const geo = new THREE.TubeGeometry(curve, seg, radius, radial, false);
      return this.addMesh(parent, geo, mat);
    }

    extrudeProfile(parent, mat, pts, width, xCenter, bevel = 0.035) {
      const shape = new THREE.Shape();
      shape.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: width, steps: 1, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
        bevelSegments: 2, curveSegments: 2,
      });
      geo.translate(0, 0, -width / 2);
      geo.rotateY(-Math.PI / 2);
      return this.addMesh(parent, geo, mat, xCenter, 0, 0);
    }

    // ───────────────────────────── Колёса ─────────────────────────────
    buildWheelPrototypes() {
      const tireParts = [];
      const torus = new THREE.TorusGeometry(0.355, 0.17, 10, 28);
      torus.rotateY(Math.PI / 2);
      tireParts.push(torus);
      const lugCount = 24;
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < lugCount; i++) {
          const a = (i / lugCount) * TAU + (row === 0 ? 0 : Math.PI / lugCount);
          const b = new THREE.BoxGeometry(0.172, 0.066, 0.113);
          b.rotateX(a);
          b.translate(row === 0 ? -0.086 : 0.086, 0.531 * Math.cos(a), 0.531 * Math.sin(a));
          tireParts.push(b);
        }
      }
      this.tireGeo = LP.util.mergeGeometries(tireParts);
      const rimParts = [];
      const barrel = new THREE.CylinderGeometry(0.286, 0.286, 0.31, 24);
      barrel.rotateZ(Math.PI / 2);
      rimParts.push(barrel);
      for (const sx of [-1, 1]) {
        const lip = new THREE.TorusGeometry(0.272, 0.032, 7, 24);
        lip.rotateY(Math.PI / 2);
        lip.translate(sx * 0.158, 0, 0);
        rimParts.push(lip);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU;
          const spoke = new THREE.BoxGeometry(0.035, 0.255, 0.068);
          spoke.rotateX(a);
          spoke.translate(sx * 0.17, 0.142 * Math.cos(a), 0.142 * Math.sin(a));
          rimParts.push(spoke);
        }
        const hub = new THREE.CylinderGeometry(0.086, 0.095, 0.07, 16);
        hub.rotateZ(Math.PI / 2);
        hub.translate(sx * 0.183, 0, 0);
        rimParts.push(hub);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * TAU + 0.2;
          const nut = new THREE.CylinderGeometry(0.018, 0.018, 0.03, 6);
          nut.rotateZ(Math.PI / 2);
          nut.translate(sx * 0.184, 0.134 * Math.cos(a), 0.134 * Math.sin(a));
          rimParts.push(nut);
        }
      }
      this.rimGeo = LP.util.mergeGeometries(rimParts);
    }

    makeWheelGroup() {
      const pivot = new THREE.Group();
      const spin = new THREE.Group();
      pivot.add(spin);
      const tire = new THREE.Mesh(this.tireGeo, this.m.rubber);
      tire.castShadow = true; tire.receiveShadow = true;
      spin.add(tire);
      const rim = new THREE.Mesh(this.rimGeo, this.m.gold);
      rim.castShadow = true; rim.receiveShadow = true;
      spin.add(rim);
      return { pivot, spin };
    }

    attachWheels() {
      const defs = [
        { front: true, side: -1, x: -this.trackHalf, z: 1.305 },
        { front: true, side: 1, x: this.trackHalf, z: 1.305 },
        { front: false, side: -1, x: -this.trackHalf, z: -1.345 },
        { front: false, side: 1, x: this.trackHalf, z: -1.345 },
      ];
      for (const d of defs) {
        const w = this.makeWheelGroup();
        w.pivot.position.set(d.x, this.wheelRadius, d.z);
        w.front = d.front;
        w.side = d.side;
        w.x = d.x; w.z = d.z;
        this.root.add(w.pivot);
        this.wheels.push(w);
      }
      // Запасное колесо на кормовом кронштейне.
      const spare = new THREE.Group();
      const st = new THREE.Mesh(this.tireGeo, this.m.rubber);
      st.castShadow = true; spare.add(st);
      const sr = new THREE.Mesh(this.rimGeo, this.m.gold);
      sr.castShadow = true; spare.add(sr);
      spare.rotation.y = Math.PI / 2;
      spare.rotation.x = 0.035;
      spare.position.set(0.03, 1.205, -1.795);
      this.chassis.add(spare);
      this.spare = spare;
    }

    // ───────────────────────────── Кузов ─────────────────────────────
    buildBody() {
      const m = this.m, p = this.chassis;
      // Центральная ванна и рыночный каркас.
      this.addBox(p, m.carbon, 0.98, 0.38, 1.58, 0, 0.72, -0.10);
      this.addBox(p, m.orangeDark, 1.10, 0.14, 1.14, 0, 0.615, 0.05);

      // Носовая обшивка: цельный штампованный капот со скосами.
      this.extrudeProfile(p, m.orange, [
        [0.44, 0.66], [0.54, 0.955], [0.79, 1.058], [1.12, 0.998],
        [1.52, 0.85], [1.69, 0.72], [1.66, 0.618], [1.44, 0.578], [0.44, 0.57],
      ], 0.9, 0, 0.055);

      // Боковые панели-понтоны с выштамповкой.
      const sideProfile = [
        [-0.88, 0.635], [-0.83, 0.975], [-0.57, 1.045], [-0.18, 0.895],
        [0.15, 0.948], [0.63, 0.962], [0.75, 0.74], [0.59, 0.585], [-0.58, 0.58],
      ];
      this.extrudeProfile(p, m.orange, sideProfile, 0.082, 0.584, 0.035);
      this.extrudeProfile(p, m.orange, sideProfile, 0.082, -0.584, 0.035);

      // Кремовые гоночные полосы на капоте (следуют наклону обшивки).
      const stripeAngle = Math.atan((1.11 - 0.9) / 0.62);
      for (const sx of [-0.165, 0.165]) {
        this.addBox(p, m.cream, 0.105, 0.032, 0.76, sx, 1.044, 1.175, stripeAngle, 0, 0, false);
      }
      // Тёмная окантовка воздухозаборника и сам воздухозаборник.
      this.addBox(p, m.carbon, 0.46, 0.055, 0.045, 0, 1.085, 0.86, 0.15, 0, 0);
      this.addBox(p, m.carbon, 0.39, 0.036, 0.22, 0, 1.075, 0.92, 0.15, 0, 0);
      this.addBox(p, m.orangeDark, 0.52, 0.04, 0.055, 0, 1.079, 0.79, 0.15, 0, 0);
      // Передняя панель-капот между кабиной и лобовым.
      this.addBox(p, m.orange, 1.12, 0.145, 0.26, 0, 0.98, 0.50, 0, 0, 0);
      this.addBox(p, m.carbon, 0.94, 0.035, 0.38, 0, 1.045, 0.53, -0.1, 0, 0);

      // Боковые цифры «07» в кремовых кругах.
      const numTex = this.makeNumberTexture('07');
      const numMat = new THREE.MeshStandardMaterial({ map: numTex, transparent: true, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      for (const sx of [-1, 1]) {
        const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.46), numMat);
        decal.position.set(sx * 0.662, 0.812, 0.17);
        decal.rotation.y = sx * Math.PI / 2;
        p.add(decal);
      }

      // Кремовый акцент на порогах и оранжевые накладки-крылья.
      for (const sx of [-1, 1]) {
        this.addBox(p, m.cream, 0.036, 0.07, 0.9, sx * 0.663, 0.635, 0.04);
        this.addBox(p, m.carbon, 0.115, 0.075, 1.8, sx * 0.645, 0.535, 0.02);
      }

      // Боковые «жабры» моторного отсека: двигатель остаётся открытым сверху и сзади.
      const rearSail = [
        [-1.58, 0.595], [-1.66, 0.70], [-1.57, 0.985], [-1.32, 1.075], [-1.035, 1.045],
        [-0.89, 0.975], [-0.83, 0.63],
      ];
      this.extrudeProfile(p, m.orange, rearSail, 0.085, 0.575, 0.032);
      this.extrudeProfile(p, m.orange, rearSail, 0.085, -0.575, 0.032);
      for (const sx of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          this.addBox(p, m.carbon, 0.034, 0.043, 0.215, sx * 0.647, 0.875 - i * 0.02, -1.37 + i * 0.068, 0.14, 0, 0);
        }
        // Кремовая полоса вдоль борта моторного отсека.
        this.addBox(p, m.cream, 0.018, 0.052, 0.42, sx * 0.647, 0.739, -1.18, 0, 0, 0);
      }

      // Массивные матовые расширители арок над всеми колёсами.
      const fenderGeo = new THREE.TorusGeometry(0.682, 0.085, 8, 22, Math.PI * 0.87);
      fenderGeo.rotateZ(Math.PI * 0.065);
      fenderGeo.rotateY(Math.PI / 2);
      for (const fc of [[-0.99, 1.305], [0.99, 1.305], [-0.985, -1.345], [0.985, -1.345]]) {
        this.addMesh(p, fenderGeo.clone(), m.carbon, fc[0], this.wheelRadius, fc[1]);
      }
      // Грязевики позади колёс.
      for (const sx of [-1, 1]) {
        this.addBox(p, m.rubber, 0.38, 0.35, 0.04, sx * 0.99, 0.415, -1.955, -0.18, 0, 0);
        this.addBox(p, m.rubber, 0.33, 0.25, 0.035, sx * 0.985, 0.45, 0.755, -0.12, 0, 0);
        // Кронштейны арок.
        this.tube(p, m.frame, [sx * 0.61, 0.65, 0.92], [sx * 0.985, 1.13, 1.305], 0.034);
        this.tube(p, m.frame, [sx * 0.61, 0.67, -0.98], [sx * 0.985, 1.09, -1.345], 0.034);
        this.tube(p, m.frame, [sx * 0.61, 0.66, 1.58], [sx * 0.985, 1.1, 1.305], 0.03);
        this.tube(p, m.frame, [sx * 0.61, 0.68, -1.64], [sx * 0.985, 1.07, -1.345], 0.03);
      }

      // Передний буксировочный бар и защита картера.
      this.addBox(p, m.steel, 0.88, 0.055, 1.12, 0, 0.512, 1.03, 0.055, 0, 0);
      this.addBox(p, m.orangeDark, 1.02, 0.09, 0.17, 0, 0.596, 1.655, 0.22, 0, 0);
      this.curvedTube(p, m.frame, [
        [-0.55, 0.68, 1.54], [-0.65, 0.67, 1.77], [-0.44, 0.70, 1.86], [0.0, 0.715, 1.88],
        [0.44, 0.70, 1.86], [0.65, 0.67, 1.77], [0.55, 0.68, 1.54],
      ], 0.052, 28, 8);
      this.curvedTube(p, m.frame, [
        [-0.56, 0.70, 1.76], [-0.52, 0.86, 1.80], [-0.38, 0.99, 1.79], [-0.19, 1.05, 1.77], [0, 1.065, 1.755],
        [0.19, 1.05, 1.77], [0.38, 0.99, 1.79], [0.52, 0.86, 1.80], [0.56, 0.70, 1.76],
      ], 0.044, 32, 8);
      for (const sx of [-1, 1]) this.tube(p, m.frame, [sx * 0.48, 0.69, 1.84], [sx * 0.49, 0.98, 1.79], 0.038);
      // Оранжевые буксировочные скобы.
      for (const sx of [-0.32, 0.32]) {
        const hook = this.addMesh(p, new THREE.TorusGeometry(0.062, 0.021, 7, 16, Math.PI * 1.5), m.orangeDark, sx, 0.62, 1.875, 0, 0, Math.PI * 0.75);
      }
      // Задний силовой бампер.
      this.curvedTube(p, m.frame, [
        [-0.8, 0.68, -1.67], [-0.84, 0.67, -1.88], [-0.56, 0.665, -1.98], [-0.23, 0.66, -2.0],
        [0.0, 0.66, -1.98], [0.23, 0.66, -2.0], [0.56, 0.665, -1.98], [0.84, 0.67, -1.88], [0.8, 0.68, -1.67],
      ], 0.05, 30, 8);
      // Буксировочный трос-петля сзади.
      this.addMesh(p, new THREE.TorusGeometry(0.078, 0.024, 7, 16, Math.PI * 1.35), m.orange, 0.67, 0.62, -2.015, 0, 0, Math.PI * 0.55);
    }

    makeNumberTexture(text) {
      const c = document.createElement('canvas'); c.width = 256; c.height = 256;
      const x = c.getContext('2d');
      x.clearRect(0, 0, 256, 256);
      x.beginPath(); x.arc(128, 128, 112, 0, TAU); x.fillStyle = '#f5e5c4'; x.fill();
      x.lineWidth = 12; x.strokeStyle = '#1a231f'; x.stroke();
      x.beginPath(); x.arc(128, 128, 96, 0, TAU); x.lineWidth = 3; x.strokeStyle = '#c95725'; x.stroke();
      x.fillStyle = '#18211d'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = '400 118px "Russo One", Impact, sans-serif'; x.fillText(text, 128, 137);
      return makeCanvasTexture(c, { repeat: false, aniso: 8 });
    }

    // ───────────────────────────── Кабина и трубчатый каркас ─────────────────────────────
    buildCockpit() {
      const m = this.m, p = this.chassis;
      // Основной силовой каркас безопасности.
      for (const sx of [-1, 1]) {
        this.curvedTube(p, m.frame, [
          [sx * 0.57, 0.63, -0.55], [sx * 0.605, 1.25, -0.50], [sx * 0.47, 1.65, -0.34], [sx * 0.435, 1.765, -0.255],
        ], 0.058, 22, 9);
        this.tube(p, m.frame, [sx * 0.435, 1.765, -0.255], [sx * 0.46, 1.735, 0.085], 0.056, 9);
        this.curvedTube(p, m.frame, [
          [sx * 0.46, 1.735, 0.085], [sx * 0.50, 1.57, 0.19], [sx * 0.575, 1.30, 0.36], [sx * 0.615, 0.985, 0.555],
        ], 0.056, 24, 9);
        this.curvedTube(p, m.frame, [
          [sx * 0.435, 1.765, -0.255], [sx * 0.47, 1.38, -0.72], [sx * 0.475, 0.98, -1.32], [sx * 0.48, 0.78, -1.57],
        ], 0.048, 20, 8);
        this.tube(p, m.frame, [sx * 0.605, 1.25, -0.5], [sx * 0.49, 0.78, -1.57], 0.038, 8);
        this.tube(p, m.frame, [sx * 0.605, 1.25, -0.5], [sx * 0.59, 0.74, 0.52], 0.04, 8);
        this.tube(p, m.frame, [sx * 0.59, 0.74, 0.52], [sx * 0.615, 0.985, 0.555], 0.046, 8);
        // Кронштейн зеркала.
        this.tube(p, m.carbon, [sx * 0.50, 1.30, 0.28], [sx * 0.73, 1.325, 0.26], 0.021, 6);
        this.addBox(p, m.carbon, 0.115, 0.14, 0.065, sx * 0.75, 1.365, 0.255, 0, sx * -0.12, sx * -0.08);
        this.addBox(p, m.visor, 0.088, 0.105, 0.012, sx * 0.75, 1.368, 0.218, 0, sx * -0.12, sx * -0.08, false);
      }
      // Поперечные связи каркаса.
      this.tube(p, m.frame, [-0.46, 1.762, -0.255], [0.46, 1.762, -0.255], 0.054, 9);
      this.tube(p, m.frame, [-0.46, 1.733, 0.085], [0.46, 1.733, 0.085], 0.052, 9);
      this.tube(p, m.frame, [-0.606, 1.25, -0.5], [0.606, 1.25, -0.5], 0.052, 9);
      this.tube(p, m.frame, [-0.58, 0.93, -0.53], [0.58, 0.93, -0.53], 0.044, 8);
      // Задняя крестовина за спинками сидений.
      this.tube(p, m.frame, [-0.565, 0.74, -0.55], [0.47, 1.63, -0.34], 0.041, 8);
      this.tube(p, m.frame, [0.565, 0.74, -0.55], [-0.47, 1.63, -0.34], 0.041, 8);
      // Лёгкая углепластиковая крыша с кремовой полосой.
      this.addBox(p, m.carbon, 0.86, 0.055, 0.36, 0, 1.775, -0.085, 0, 0, 0);
      this.addBox(p, m.orange, 0.23, 0.018, 0.365, 0, 1.808, -0.085, 0, 0, 0);
      // Тонкое лобовое стекло.
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute([
        -0.414, 1.705, 0.075, 0.414, 1.705, 0.075, 0.555, 1.055, 0.51,
        -0.414, 1.705, 0.075, 0.555, 1.055, 0.51, -0.555, 1.055, 0.51,
      ], 3));
      wg.computeVertexNormals();
      const windshield = new THREE.Mesh(wg, this.glassMat);
      windshield.renderOrder = 3;
      windshield.castShadow = false;
      p.add(windshield);
      // Рамка стекла.
      this.tube(p, m.carbon, [-0.555, 1.055, 0.51], [0.555, 1.055, 0.51], 0.026, 7);

      // Сиденья-ковши с выраженной боковой поддержкой.
      const seatProfile = [
        [0.44, 0.595], [0.44, 0.72], [0.105, 0.78], [-0.035, 1.04], [-0.13, 1.425],
        [-0.245, 1.505], [-0.36, 1.465], [-0.31, 1.075], [-0.185, 0.76], [-0.25, 0.595],
      ];
      for (const sx of [-0.265, 0.265]) {
        this.extrudeProfile(p, m.seat, seatProfile, 0.37, sx, 0.045);
        // Кремневая вставка на подголовнике и оранжевая прострочка.
        this.addBox(p, m.seatAccent, 0.125, 0.165, 0.026, sx, 1.426, -0.061, -0.27, 0, 0, false);
        this.addBox(p, m.orangeDark, 0.032, 0.19, 0.03, sx - 0.14, 1.39, -0.075, -0.27, 0, 0, false);
        this.addBox(p, m.orangeDark, 0.032, 0.19, 0.03, sx + 0.14, 1.39, -0.075, -0.27, 0, 0, false);
      }
      // Пилот в шлеме и гоночном комбинезоне.
      const driverX = -0.265;
      const torso = this.addMesh(p, new THREE.SphereGeometry(0.22, 16, 12), m.jacket, driverX, 1.205, -0.105);
      torso.scale.set(0.94, 1.15, 0.67);
      // Плечи-вставки.
      for (const sx of [-1, 1]) {
        const shoulder = this.addMesh(p, new THREE.SphereGeometry(0.095, 12, 8), m.jacket, driverX + sx * 0.18, 1.31, -0.075);
        shoulder.scale.set(1.0, 0.88, 0.9);
      }
      // Руки держат руль.
      this.curvedTube(p, m.jacket, [
        [driverX - 0.185, 1.30, -0.06], [driverX - 0.27, 1.165, 0.015], [driverX - 0.185, 1.085, 0.15], [driverX - 0.115, 1.12, 0.22],
      ], 0.057, 14, 8);
      this.curvedTube(p, m.jacket, [
        [driverX + 0.185, 1.30, -0.06], [driverX + 0.26, 1.17, 0.015], [driverX + 0.175, 1.085, 0.15], [driverX + 0.11, 1.12, 0.22],
      ], 0.057, 14, 8);
      this.addMesh(p, new THREE.SphereGeometry(0.072, 10, 8), m.seat, driverX - 0.112, 1.12, 0.225).scale.set(1, 0.8, 0.9);
      this.addMesh(p, new THREE.SphereGeometry(0.072, 10, 8), m.seat, driverX + 0.108, 1.12, 0.225).scale.set(1, 0.8, 0.9);
      // Шлем.
      const helmet = this.addMesh(p, new THREE.SphereGeometry(0.186, 24, 16), m.helmet, driverX, 1.485, -0.022);
      helmet.scale.set(1.0, 1.035, 1.035);
      const stripe = this.addMesh(p, new THREE.SphereGeometry(0.188, 24, 8, 0, TAU, Math.PI * 0.5 - 0.085, 0.17), m.orange, driverX, 1.488, -0.022, 0, 0, 0, false);
      stripe.scale.set(1.012, 1.035, 1.045);
      const visor = this.addMesh(p, new THREE.SphereGeometry(0.16, 18, 10), m.visor, driverX, 1.492, 0.063, 0, 0, 0, false);
      visor.scale.set(1.0, 0.46, 0.52);
      // HANS-ошейник.
      const hans = this.addMesh(p, new THREE.TorusGeometry(0.175, 0.045, 8, 20, Math.PI * 1.45), m.carbon, driverX, 1.327, -0.035, Math.PI / 2, 0, Math.PI * 0.78);
      hans.scale.set(1, 1, 0.8);

      // Рулевое колесо со спицами.
      const wheelGroup = new THREE.Group();
      wheelGroup.position.set(driverX, 1.122, 0.255);
      wheelGroup.rotation.x = -0.38;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.026, 9, 22), m.carbon);
      rim.castShadow = true;
      wheelGroup.add(rim);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.055, 14), m.frame);
      hub.rotation.x = Math.PI / 2;
      wheelGroup.add(hub);
      for (let i = 0; i < 3; i++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.14, 0.028), m.frame);
        const a = (i / 3) * TAU + Math.PI / 2;
        spoke.position.set(Math.cos(a) * 0.066, Math.sin(a) * 0.066, 0);
        spoke.rotation.z = a - Math.PI / 2;
        wheelGroup.add(spoke);
      }
      p.add(wheelGroup);
      this.steeringWheel = wheelGroup;
      this.addCyl(p, m.carbon, 0.035, 0.04, 0.3, 8, driverX, 1.045, 0.385, -0.64, 0, 0);
      // Приборная панель с тёплой подсветкой.
      this.addBox(p, m.dash, 0.86, 0.17, 0.18, 0, 1.025, 0.47, -0.18, 0, 0);
      const displayMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#29180a'), emissive: new THREE.Color('#ff9b37'), emissiveIntensity: 1.6, roughness: 0.3 });
      for (let i = 0; i < 3; i++) {
        this.addBox(p, displayMat, 0.09, 0.035, 0.022, -0.065 + i * 0.065, 1.038, 0.39, -0.18, 0, 0, false);
      }
      for (let i = 0; i < 5; i++) {
        this.addBox(p, i < 2 ? m.ledMat : m.carbon, 0.024, 0.019, 0.018, -0.06 + i * 0.03, 1.075, 0.405, -0.18, 0, 0, false);
      }
      // Две красные кнопки-тумблера на центральной консоли.
      this.addBox(p, m.orangeDark, 0.055, 0.05, 0.028, -0.095, 0.985, 0.395, -0.18, 0, 0, false);
      this.addBox(p, m.cream, 0.055, 0.05, 0.028, 0.095, 0.985, 0.395, -0.18, 0, 0, false);
    }

    // ───────────────────────────── Двигатель, выпуск и трансмиссия ─────────────────────────────
    buildMechanicals() {
      const m = this.m, p = this.chassis;
      const mx = 0, my = 0.85, mz = -1.095;
      // Блок цилиндров и головки.
      this.addBox(p, m.engine, 0.53, 0.39, 0.58, mx, my, mz);
      for (const sx of [-1, 1]) {
        this.addBox(p, m.engineLight, 0.155, 0.235, 0.53, sx * 0.325, 1.015, mz, 0, 0, sx * -0.13);
        this.addBox(p, m.orangeDark, 0.155, 0.062, 0.46, sx * 0.312, 1.165, mz, 0, 0, sx * -0.16);
        // Рёбра крышки головки.
        for (let i = -2; i <= 2; i++) {
          this.addBox(p, m.orange, 0.09, 0.03, 0.035, sx * 0.327, 1.193, mz + i * 0.082, 0, 0, sx * -0.16);
        }
      }
      // Впускной коллектор и два воздушных фильтра.
      this.addBox(p, m.carbon, 0.25, 0.105, 0.51, 0, 1.184, mz + 0.015);
      for (const sx of [-0.13, 0.13]) {
        this.addCyl(p, m.engineLight, 0.055, 0.068, 0.105, 10, sx, 1.24, mz - 0.08, 0, 0, 0);
      }
      for (const sx of [-0.22, 0.22]) {
        this.addCyl(p, m.cream, 0.072, 0.078, 0.135, 12, sx, 1.268, mz + 0.06, 0, 0, sx * 0.22);
        this.addCyl(p, m.chrome, 0.058, 0.072, 0.035, 12, sx * 1.08, 1.34, mz + 0.06, 0, 0, sx * 0.22);
      }
      // Корпус сцепления и кардан.
      this.addCyl(p, m.engine, 0.16, 0.18, 0.25, 14, 0, 0.69, -0.67, Math.PI / 2, 0, 0);
      this.tube(p, m.steel, [0, 0.665, -0.73], [0, 0.565, -1.31], 0.055, 10);
      this.addCyl(p, m.engine, 0.16, 0.16, 0.28, 12, 0, 0.56, -1.345, 0, 0, Math.PI / 2);
      // Поперечные рычаги задней подвески.
      const halfTrack = this.trackHalf - 0.13;
      for (const sx of [-1, 1]) {
        for (const zz of [-1.59, -1.095]) {
          this.tube(p, m.frame, [sx * 0.31, 0.515, zz], [sx * halfTrack, 0.49, -1.345], 0.038, 7);
        }
      }
      // Топливный бак/масляный радиатор за двигателем.
      this.addBox(p, m.engineLight, 0.5, 0.2, 0.15, 0, 0.78, -1.48);
      for (let i = 0; i < 6; i++) this.addBox(p, m.carbon, 0.024, 0.16, 0.025, -0.19 + i * 0.076, 0.77, -1.565);
      // Коллектор и сдвоенный хромовый выпуск сзади.
      this.addCyl(p, m.engineLight, 0.105, 0.105, 0.66, 14, 0, 0.835, -1.54, 0, 0, Math.PI / 2);
      for (const sx of [-1, 1]) {
        this.curvedTube(p, m.chrome, [
          [sx * 0.386, 1.02, -1.24], [sx * 0.48, 0.94, -1.26], [sx * 0.515, 0.84, -1.4],
          [sx * 0.49, 0.80, -1.59], [sx * 0.463, 0.877, -1.83],
        ], 0.037, 26, 8);
        this.curvedTube(p, m.chrome, [
          [sx * 0.386, 1.075, -1.07], [sx * 0.475, 1.0, -1.07], [sx * 0.535, 0.875, -1.23],
          [sx * 0.53, 0.80, -1.47], [sx * 0.49, 0.81, -1.67], [sx * 0.463, 0.877, -1.83],
        ], 0.033, 28, 8);
        this.addCyl(p, m.chrome, 0.063, 0.072, 0.22, 16, sx * 0.455, 0.885, -1.90, Math.PI / 2 - 0.1, 0, 0);
        this.addMesh(p, new THREE.TorusGeometry(0.061, 0.017, 8, 18), m.steel, sx * 0.455, 0.905, -2.006, 0.0, 0, 0);
        this.addCyl(p, m.carbon, 0.046, 0.046, 0.008, 16, sx * 0.455, 0.906, -2.009, Math.PI / 2, 0, 0, false);
      }
      // Теплозащитный экран и мелкие шланги.
      this.addBox(p, m.steel, 0.31, 0.026, 0.58, 0, 1.11, mz - 0.06, 0, 0, 0);
      this.curvedTube(p, m.rubber, [[-0.27, 1.2, -0.83], [-0.37, 1.13, -0.77], [-0.42, 1.0, -0.82], [-0.41, 0.94, -0.91]], 0.021, 12, 6);
      this.curvedTube(p, m.rubber, [[0.26, 1.2, -0.84], [0.37, 1.12, -0.79], [0.42, 1.01, -0.85], [0.41, 0.95, -0.93]], 0.021, 12, 6);
      // Маленькая табличка с названием команды на корме.
      const badgeTex = this.makeBadgeTexture();
      const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.105), new THREE.MeshStandardMaterial({ map: badgeTex, transparent: true, roughness: 0.5, metalness: 0.15 }));
      badge.position.set(-0.454, 0.78, -1.665);
      badge.rotation.y = -Math.PI / 2 - 0.11;
      badge.rotation.x = 0;
      p.add(badge);
    }

    makeBadgeTexture() {
      const c = document.createElement('canvas'); c.width = 512; c.height = 160;
      const x = c.getContext('2d');
      x.fillStyle = '#17231f'; x.fillRect(0, 0, 512, 160);
      x.strokeStyle = '#f1bf71'; x.lineWidth = 7; x.strokeRect(5, 5, 502, 150);
      x.fillStyle = '#ffe8bb'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = '400 74px "Russo One", Impact, sans-serif'; x.fillText('ТАЙГА-РЕЙД', 256, 68);
      x.fillStyle = '#ffac4d'; x.font = '700 24px "Manrope", Arial, sans-serif'; x.fillText('ТУРБО · 280 Л.С. · 4×4', 256, 125);
      return makeCanvasTexture(c, { repeat: false });
    }

    // ───────────────────────────── А-образные рычаги и пружинные стойки ─────────────────────────────
    buildSuspensionVisual() {
      const m = this.m, p = this.chassis;
      for (const sx of [-1, 1]) {
        // Передняя независимая подвеска.
        for (const zz of [0.97, 1.61]) this.tube(p, m.frame, [sx * 0.37, 0.49, zz], [sx * 0.875, 0.475, 1.305], 0.039, 8);
        for (const zz of [1.04, 1.55]) this.tube(p, m.frame, [sx * 0.385, 0.715, zz], [sx * 0.87, 0.705, 1.305], 0.033, 8);
        this.addBox(p, m.steel, 0.085, 0.32, 0.13, sx * 0.865, 0.565, 1.305, 0, 0, 0);
        // Задняя независимая подвеска.
        for (const zz of [-1.055, -1.63]) this.tube(p, m.frame, [sx * 0.36, 0.505, zz], [sx * 0.875, 0.49, -1.345], 0.039, 8);
        for (const zz of [-1.075, -1.59]) this.tube(p, m.frame, [sx * 0.39, 0.735, zz], [sx * 0.87, 0.715, -1.345], 0.034, 8);
        this.addBox(p, m.steel, 0.085, 0.32, 0.13, sx * 0.865, 0.575, -1.345, 0, 0, 0);
        // Передние стойки с жёлтыми пружинами.
        this.coilover(p, V3(sx * 0.855, 0.54, 1.305), V3(sx * 0.635, 1.34, 1.275), 0.076, 7.2);
        // Задние стойки.
        this.coilover(p, V3(sx * 0.84, 0.53, -1.345), V3(sx * 0.635, 1.36, -1.16), 0.078, 7.6);
      }
      // Стабилизатор поперечной устойчивости.
      this.curvedTube(p, m.frame, [
        [-0.69, 0.52, 1.11], [-0.52, 0.51, 1.095], [0, 0.50, 1.075], [0.52, 0.51, 1.095], [0.69, 0.52, 1.11],
      ], 0.026, 18, 7);
    }

    coilover(parent, start, end, radius, turns) {
      const m = this.m;
      // Шток амортизатора и корпус.
      this.tube(parent, m.chrome, start, end, 0.034, 8);
      const lowerEnd = start.clone().lerp(end, 0.48);
      this.tube(parent, m.carbon, start, lowerEnd, 0.052, 10);
      // Винтовая пружина.
      const dir = end.clone().sub(start);
      const len = dir.length();
      const n = dir.clone().normalize();
      let u = new THREE.Vector3().crossVectors(n, V3(0, 1, 0));
      if (u.lengthSq() < 1e-5) u = V3(1, 0, 0);
      u.normalize();
      const v = new THREE.Vector3().crossVectors(n, u).normalize();
      const steps = Math.round(turns * 16);
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const ang = t * turns * TAU;
        // небольшая конусность к концам
        const rr = radius * (0.92 + 0.08 * Math.sin(t * Math.PI));
        const p = start.clone().addScaledVector(dir, 0.09 + t * 0.82);
        p.addScaledVector(u, Math.cos(ang) * rr).addScaledVector(v, Math.sin(ang) * rr);
        pts.push(p);
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const geo = new THREE.TubeGeometry(curve, steps * 2, 0.021, 6, false);
      const spring = this.addMesh(parent, geo, m.spring);
      // Верхняя и нижняя чашки.
      const p0 = start.clone().addScaledVector(dir, 0.085);
      const p1 = start.clone().addScaledVector(dir, 0.915);
      for (const pc of [p0, p1]) {
        const cap = this.addMesh(parent, new THREE.CylinderGeometry(radius * 1.14, radius * 1.14, 0.028, 14), m.steel);
        cap.position.copy(pc);
        cap.quaternion.setFromUnitVectors(V3(0, 1, 0), n);
      }
      return spring;
    }

    // ───────────────────────────── Светотехника ─────────────────────────────
    buildLights() {
      const m = this.m, p = this.chassis;
      // Основные фары в чёрных корпусах-«глазах».
      for (const sx of [-1, 1]) {
        this.addCyl(p, m.carbon, 0.127, 0.137, 0.15, 20, sx * 0.355, 0.852, 1.688, Math.PI / 2, 0, 0);
        this.addMesh(p, new THREE.TorusGeometry(0.102, 0.019, 8, 22), m.steel, sx * 0.355, 0.852, 1.767);
        this.addCyl(p, this.headMat, 0.093, 0.099, 0.048, 20, sx * 0.355, 0.852, 1.766, Math.PI / 2, 0, 0, false);
        // Янтарные поворотники.
        this.addCyl(p, this.amberMat, 0.038, 0.042, 0.04, 12, sx * 0.545, 0.785, 1.61, Math.PI / 2 - 0.2, 0, 0, false);
      }
      // Светодиодная балка на крыше.
      this.addBox(p, m.carbon, 0.97, 0.126, 0.15, 0, 1.842, 0.19);
      this.addBox(p, m.orangeDark, 0.982, 0.025, 0.158, 0, 1.789, 0.19);
      for (const sx of [-0.34, 0.34]) {
        this.addBox(p, m.steel, 0.07, 0.06, 0.17, sx, 1.753, 0.125);
      }
      for (let i = 0; i < 6; i++) {
        const x = -0.355 + i * 0.142;
        this.addMesh(p, new THREE.TorusGeometry(0.054, 0.014, 7, 16), m.steel, x, 1.842, 0.266);
        this.addCyl(p, this.ledMat, 0.047, 0.047, 0.026, 16, x, 1.842, 0.267, Math.PI / 2, 0, 0, false);
      }
      // Задние фонари: два блока по краям запасного колеса.
      for (const sx of [-1, 1]) {
        this.addBox(p, m.carbon, 0.215, 0.142, 0.1, sx * 0.735, 1.04, -1.61, 0.04, 0, 0);
        this.addBox(p, this.tailMat, 0.172, 0.078, 0.028, sx * 0.735, 1.052, -1.665, 0.04, 0, 0, false);
        this.addBox(p, this.amberMat, 0.07, 0.032, 0.029, sx * 0.78, 0.998, -1.664, 0.04, 0, 0, false);
        this.addBox(p, m.cream, 0.052, 0.033, 0.029, sx * 0.683, 0.998, -1.664, 0.04, 0, 0, false);
        this.tube(p, m.frame, [sx * 0.74, 0.99, -1.59], [sx * 0.73, 0.79, -1.45], 0.025, 7);
      }
      // Настоящие источники света, привязанные к корню машины.
      this.headlightSpots = [];
      for (const sx of [-1, 1]) {
        const sl = new THREE.SpotLight(0xffd19a, 150, 58, 0.52, 0.72, 1.55);
        sl.position.set(sx * 0.355, 0.86, 1.76);
        sl.target.position.set(sx * 0.6, 0.05, 17);
        this.root.add(sl);
        this.root.add(sl.target);
        this.headlightSpots.push(sl);
      }
      this.roofSpot = new THREE.SpotLight(0xe9f5ff, 95, 55, 0.62, 0.85, 1.5);
      this.roofSpot.position.set(0, 1.85, 0.22);
      this.roofSpot.target.position.set(0, 0.0, 18);
      this.root.add(this.roofSpot);
      this.root.add(this.roofSpot.target);
      // Мягкое тёплое свечение под машиной для читаемости днища.
      this.underGlow = new THREE.PointLight(0xffb46a, 2.2, 5.5, 1.9);
      this.underGlow.position.set(0, 0.26, 1.4);
      this.root.add(this.underGlow);
    }

    buildAntenna() {
      const m = this.m, p = this.chassis;
      this.addMesh(p, new THREE.CylinderGeometry(0.036, 0.042, 0.075, 10), m.steel, -0.495, 1.817, -0.385);
      this.tube(p, m.frame, [-0.495, 1.83, -0.385], [-0.515, 2.43, -0.41], 0.013, 6);
      this.tube(p, m.frame, [-0.515, 2.43, -0.41], [-0.535, 2.68, -0.44], 0.009, 6);
      const flag = new THREE.Group();
      flag.position.set(-0.533, 2.665, -0.438);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([
        0, 0, 0, 0, -0.2, 0, -0.43, -0.095, 0.025,
      ], 3));
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#ff7726'), roughness: 0.74, metalness: 0.0, side: THREE.DoubleSide, emissive: new THREE.Color('#6a1904'), emissiveIntensity: 0.45 });
      const pennant = new THREE.Mesh(geo, mat);
      pennant.castShadow = false;
      flag.add(pennant);
      p.add(flag);
      this.pennant = flag;
    }

    // ───────────────────────────── Анимация подвески, колёс и огней ─────────────────────────────
    update(dt, state, time) {
      this.time = time;
      const st = state;
      this.root.position.set(st.x, st.y, st.z);
      if (st.quat) this.root.quaternion.copy(st.quat);
      // Видимое вращение и поворот передних колёс.
      for (let i = 0; i < this.wheels.length; i++) {
        const w = this.wheels[i];
        if (w.front) w.pivot.rotation.y = st.steerAngle || 0;
        const omega = st.wheelOmega ? st.wheelOmega[i] : 0;
        w.spin.rotation.x -= omega * dt;
        w.pivot.position.y = this.wheelRadius + (st.wheelTravel ? st.wheelTravel[i] : 0);
      }
      // Клевки и крены неподрессоренной массы.
      const targetPitch = clamp(-(st.longAccel || 0) * 0.0075, -0.075, 0.085);
      const targetRoll = clamp((st.latAccel || 0) * 0.008, -0.09, 0.09);
      this.pitchRender = damp(this.pitchRender, targetPitch, 7.5, dt);
      this.rollRender = damp(this.rollRender, targetRoll, 7.5, dt);
      // Короткоходная пружина кузова.
      const excitation =
        (st.jolt || 0) * 3.4 +
        Math.sin(time * 38 + Math.sin(time * 0.8)) * 0.0045 * (st.rpm / 6500) +
        Math.sin(time * 13.1) * 0.011 * clamp(Math.abs(st.speed || 0) / 35, 0, 1) * (st.surface === 'forest' ? 1.8 : 1);
      this.bounceVel += (-this.bounce * 185 - this.bounceVel * 15 + excitation * 38) * dt;
      this.bounce = clamp(this.bounce + this.bounceVel * dt, -0.095, 0.095);
      this.sprung.position.y = this.pivotHeight + this.bounce + (st.heave || 0);
      this.sprung.rotation.x = this.pitchRender;
      this.sprung.rotation.z = this.rollRender;
      // Тормозные фонари.
      const braking = (st.braking || 0) > 0.08 || st.handbrake;
      this.brakeGlow = damp(this.brakeGlow, braking ? 6.4 : 1.35, 13, dt);
      this.tailMat.emissiveIntensity = this.brakeGlow;
      // Лёгкое дрожание светодиодной балки при тряске.
      this.ledMat.emissiveIntensity = 3.8 + Math.sin(time * 2.1) * 0.08;
      // Флажок на антенне.
      if (this.pennant) {
        const sp = clamp(Math.abs(st.speed || 0) / 28, 0, 1);
        this.pennant.rotation.y = Math.sin(time * (2.4 + sp * 7.5)) * (0.07 + sp * 0.3) + Math.sin(time * 5.2) * 0.05;
        this.pennant.rotation.z = Math.sin(time * (3.1 + sp * 8.3)) * (0.04 + sp * 0.12);
      }
      if (this.steeringWheel) this.steeringWheel.rotation.z = -(st.steerAngle || 0) * 1.9;
      // При попадании в жижу кузов слегка покрывается грязью.
      const mud = clamp(st.mud || 0, 0, 1);
      const mudAmount = clamp(st.mudCoating || 0, 0, 0.72);
      this.m.orange.color.copy(new THREE.Color('#ea5a1e')).lerp(new THREE.Color('#8e5f3d'), mudAmount * 0.72);
      this.m.cream.color.copy(new THREE.Color('#f1e1ba')).lerp(new THREE.Color('#a98b62'), mudAmount * 0.65);
      this.m.gold.color.copy(new THREE.Color('#c49645')).lerp(new THREE.Color('#806348'), mudAmount * 0.55);
      this.m.rubber.color.copy(new THREE.Color('#131516')).lerp(new THREE.Color('#4c3d30'), mudAmount * 0.5);
    }
  }

  LP.Buggy = Buggy;
})();
