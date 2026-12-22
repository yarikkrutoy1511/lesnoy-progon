/* Золотые монеты «Тайга-рейда»: группы по трассе, вращение, мягкое свечение и сбор. */
(function () {
  'use strict';
  const LP = window.LP;
  const { TAU, mod, rng, mergeGeometries } = LP.util;

  class Coins {
    constructor(scene, track) {
      this.scene = scene;
      this.track = track;
      this.group = new THREE.Group();
      this.group.name = 'coins';
      scene.add(this.group);
      this.pickRadius = 1.38;
      this.buildGeometry();
      this.buildPlacements();
      this.flags = new Uint8Array(this.defs.length);
      this.collected = 0;
      this.total = this.defs.length;
      this.mesh = new THREE.InstancedMesh(this.geometry, this.material, this.total);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.castShadow = true;
      this.mesh.receiveShadow = true;
      this.mesh.frustumCulled = false;
      this.group.add(this.mesh);
      // Мягкие золотые ореолы вокруг ещё не собранных монет.
      const glowPositions = new Float32Array(this.total * 3);
      this.glowGeo = new THREE.BufferGeometry();
      this.glowGeo.setAttribute('position', new THREE.BufferAttribute(glowPositions, 3).setUsage(THREE.DynamicDrawUsage));
      this.glowGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
      this.glowMat = new THREE.PointsMaterial({
        map: LP.Textures.softDiscTexture(), color: new THREE.Color('#ffb83e'), size: 1.5, sizeAttenuation: true,
        transparent: true, opacity: 0.34, depthWrite: false, blending: THREE.AdditiveBlending, fog: true,
      });
      this.glow = new THREE.Points(this.glowGeo, this.glowMat);
      this.glow.frustumCulled = false;
      this.glow.renderOrder = 5;
      this.group.add(this.glow);
      this._dummy = new THREE.Object3D();
      this.update(0);
    }

    buildGeometry() {
      const parts = [];
      const body = new THREE.CylinderGeometry(0.305, 0.305, 0.076, 30, 1, false);
      body.rotateX(Math.PI / 2);
      parts.push(body);
      const rim = new THREE.TorusGeometry(0.292, 0.036, 9, 30);
      parts.push(rim);
      for (const side of [-1, 1]) {
        const collar = new THREE.TorusGeometry(0.212, 0.018, 7, 26);
        collar.translate(0, 0, side * 0.042);
        parts.push(collar);
        const shape = new THREE.Shape();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const r = i % 2 === 0 ? 0.158 : 0.073;
          const x = Math.cos(a) * r, y = Math.sin(a) * r;
          if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
        }
        shape.closePath();
        const star = new THREE.ExtrudeGeometry(shape, {
          depth: 0.025, steps: 1, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.006, bevelSegments: 1,
        });
        if (side === 1) star.translate(0, 0, 0.038);
        else { star.rotateY(Math.PI); star.translate(0, 0, -0.038); }
        parts.push(star);
      }
      this.geometry = mergeGeometries(parts);
      this.material = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#ffc24a'), metalness: 0.72, roughness: 0.24,
        emissive: new THREE.Color('#9c4b00'), emissiveIntensity: 0.52, envMapIntensity: 1.55,
      });
    }

    addLine(startU, count, stepU, lateralFn, height = 1.04) {
      for (let i = 0; i < count; i++) {
        const u = mod(startU + i * stepU, 1);
        const f = this.track.frameAtProgress(u);
        const t = count > 1 ? i / (count - 1) : 0.5;
        const lat = typeof lateralFn === 'function' ? lateralFn(t, i) : (lateralFn || 0);
        const x = f.x + f.rx * lat;
        const z = f.z + f.rz * lat;
        const y = f.y + this.track.roadOffset + height + 0.018 * Math.pow(lat / this.track.halfWidth, 2);
        const heading = Math.atan2(f.tx, f.tz);
        this.defs.push({ x, y, z, baseYaw: heading, phase: this.rr() * TAU, spin: 2.35 + this.rr() * 0.55, u });
      }
    }

    // 97 монет на 2,9 км: дуги на подъёмах, змейки в связках, монеты над жижей
    // и на трамплинах. Часть групп требует сознательно выбрать траекторию.
    buildPlacements() {
      this.defs = [];
      this.rr = rng(70707);
      this.addLine(0.0145, 6, 0.0031, (t) => 1.45 * Math.sin(t * TAU));
      this.addLine(0.056, 8, 0.0056, (t) => 1.7 * Math.cos(t * Math.PI * 2.5));
      this.addLine(0.112, 7, 0.0058, (t) => 1.9 * Math.cos(t * Math.PI));
      this.addLine(0.239, 4, 0.0046, (t) => 1.05 * Math.sin(t * Math.PI));
      this.addLine(0.272, 5, 0.0047, (t) => 0.8 * Math.sin(t * TAU));
      this.addLine(0.326, 8, 0.0054, (t) => 1.8 * Math.sin(t * TAU));
      this.addLine(0.405, 6, 0.0056, (t) => 1.9 * Math.cos(t * Math.PI));
      this.addLine(0.481, 9, 0.0062, (t) => 1.65 * Math.sin(t * TAU * 0.75));
      this.addLine(0.582, 6, 0.0056, (t) => 1.5 * Math.sin(t * Math.PI));
      this.addLine(0.677, 4, 0.0046, (t) => 1.05 * Math.sin(t * Math.PI));
      this.addLine(0.710, 5, 0.0048, (t) => 0.82 * Math.sin(t * TAU));
      this.addLine(0.756, 6, 0.0051, (t) => 1.65 * Math.sin(t * Math.PI * 1.25));
      this.addLine(0.789, 4, 0.0040, (t) => 0.72 * Math.sin(t * TAU));
      this.addLine(0.816, 6, 0.0055, (t) => 1.85 * Math.cos(t * Math.PI));
      this.addLine(0.864, 5, 0.0053, (t) => 1.5 * Math.sin(t * Math.PI));
      this.addLine(0.936, 8, 0.0061, (t) => 1.55 * Math.sin(t * TAU));
    }

    reset() {
      this.flags.fill(0);
      this.collected = 0;
      this.update(0);
    }

    update(time) {
      const d = this._dummy;
      const glowPos = this.glowGeo.getAttribute('position');
      let active = 0;
      for (let i = 0; i < this.total; i++) {
        const c = this.defs[i];
        if (this.flags[i]) {
          d.position.set(0, -120, 0);
          d.scale.setScalar(0.0001);
          d.rotation.set(0, 0, 0);
        } else {
          const bob = Math.sin(time * 2.15 + c.phase) * 0.085;
          d.position.set(c.x, c.y + bob, c.z);
          d.rotation.set(0.06 * Math.sin(time * 1.4 + c.phase), c.baseYaw + time * c.spin + c.phase * 0.18, 0.12 * Math.sin(time * 1.8 + c.phase));
          d.scale.setScalar(1);
          glowPos.setXYZ(active, c.x, c.y + bob, c.z);
          active++;
        }
        d.updateMatrix();
        this.mesh.setMatrixAt(i, d.matrix);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
      this.glowGeo.setDrawRange(0, active);
      glowPos.needsUpdate = true;
      this.glowMat.opacity = 0.3 + 0.07 * Math.sin(time * 3.1);
      this.material.emissiveIntensity = 0.48 + 0.12 * Math.sin(time * 2.6);
    }

    // Возвращает индексы собранных за этот шаг монет.
    detect(x, z) {
      const got = [];
      const r2 = this.pickRadius * this.pickRadius;
      for (let i = 0; i < this.total; i++) {
        if (this.flags[i]) continue;
        const dx = this.defs[i].x - x, dz = this.defs[i].z - z;
        if (dx * dx + dz * dz < r2) {
          this.flags[i] = 1;
          this.collected++;
          got.push(i);
        }
      }
      return got;
    }
  }

  LP.Coins = Coins;
})();
