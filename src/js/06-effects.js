/* Частицы: дорожная пыль, комья торфа, брызги, дым из выхлопа и редкие осенние листья. */
(function () {
  'use strict';
  const LP = window.LP;
  const { clamp, lerp } = LP.util;

  class Effects {
    constructor(scene, max = 1100) {
      this.max = max;
      this.parts = [];
      this.density = 1;
      this.positions = new Float32Array(max * 3);
      this.colors = new Float32Array(max * 3);
      this.sizes = new Float32Array(max);
      this.alphas = new Float32Array(max);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
      geo.setDrawRange(0, 0);
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
      this.geometry = geo;
      this.material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        uniforms: { uScale: { value: 800 } },
        vertexShader: [
          'attribute vec3 color;',
          'attribute float aSize;',
          'attribute float aAlpha;',
          'uniform float uScale;',
          'varying vec3 vColor;',
          'varying float vAlpha;',
          'void main(){',
          '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
          '  gl_PointSize = mv.z < -0.35 ? clamp(aSize * uScale / max(-mv.z, 0.5), 1.0, 420.0) : 0.0;',
          '  gl_Position = projectionMatrix * mv;',
          '  vColor = color;',
          '  vAlpha = aAlpha;',
          '}',
        ].join('\n'),
        fragmentShader: [
          'varying vec3 vColor;',
          'varying float vAlpha;',
          'void main(){',
          '  vec2 q = gl_PointCoord - vec2(0.5);',
          '  float d = length(q);',
          '  float a = smoothstep(0.5, 0.08, d) * vAlpha;',
          '  if (a < 0.008) discard;',
          '  gl_FragColor = vec4(vColor, a);',
          '  #include <tonemapping_fragment>',
          '  #include <colorspace_fragment>',
          '}',
        ].join('\n'),
      });
      this.points = new THREE.Points(geo, this.material);
      this.points.frustumCulled = false;
      this.points.renderOrder = 6;
      scene.add(this.points);
    }

    emit(p) {
      if (this.parts.length >= this.max) {
        // Переиспользуем самый старый слот.
        this.parts.shift();
      }
      this.parts.push(p);
    }

    setQuality(level) {
      this.density = level === 'low' ? 0.42 : level === 'medium' ? 0.72 : 1;
    }

    spawn(o) {
      if (this.density < 1 && Math.random() > this.density) return;
      this.emit({
        x: o.x, y: o.y, z: o.z,
        vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0,
        gravity: o.gravity || 0, drag: o.drag || 1.5,
        life: o.life, maxLife: o.life,
        size0: o.size0, size1: o.size1 === undefined ? o.size0 : o.size1,
        alpha: o.alpha === undefined ? 0.6 : o.alpha,
        r: o.r, g: o.g, b: o.b,
        fadeIn: o.fadeIn || 0.12,
        wobble: o.wobble || 0,
        phase: o.phase || 0,
      });
    }

    update(dt, camera, renderer, time) {
      const parts = this.parts;
      let w = 0;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0) continue;
        const dragK = Math.exp(-p.drag * dt);
        p.vx *= dragK; p.vz *= dragK;
        p.vy = p.vy * dragK + p.gravity * dt;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        if (p.wobble) {
          p.x += Math.sin(time * 2.2 + p.phase) * p.wobble * dt;
          p.z += Math.cos(time * 1.8 + p.phase) * p.wobble * dt;
        }
        p.y += p.vy * dt;
        parts[w++] = p;
      }
      parts.length = w;
      const pos = this.positions, col = this.colors, sz = this.sizes, al = this.alphas;
      for (let i = 0; i < w; i++) {
        const p = parts[i];
        const t = 1 - p.life / p.maxLife;
        const fade = Math.min(1, t / p.fadeIn) * Math.pow(1 - t, 1.25);
        pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
        col[i * 3] = p.r; col[i * 3 + 1] = p.g; col[i * 3 + 2] = p.b;
        sz[i] = lerp(p.size0, p.size1, Math.pow(t, 0.72));
        al[i] = p.alpha * fade;
      }
      const geo = this.geometry;
      geo.setDrawRange(0, w);
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
      geo.attributes.aSize.needsUpdate = true;
      geo.attributes.aAlpha.needsUpdate = true;
      const h = renderer.domElement.height;
      this.material.uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5));
    }

    clear() { this.parts.length = 0; }
  }

  LP.Effects = Effects;
})();
