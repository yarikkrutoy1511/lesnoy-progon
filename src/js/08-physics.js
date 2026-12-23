/* Физика багги: полный привод, турбоподдув, автомат, занос, вязкая жижа и столкновения со стволами. */
(function () {
  'use strict';
  const LP = window.LP;
  const { clamp, clamp01, lerp, damp, mod } = LP.util;

  class VehiclePhysics {
    constructor(track, world) {
      this.track = track;
      this.world = world;
      this.idleRpm = 950;
      this.redline = 6500;
      this.maxRpm = 7200;
      this.gearTopKmh = [38, 68, 101, 137, 178];
      this.upKmh = this.gearTopKmh.slice(0, 4).map((v) => v * 0.855);
      this.downKmh = [20, 39, 61, 87];
      this.wheelBase = 2.65;
      this.trackHalf = 0.985;
      this.wheelRadius = 0.56;
      this.radius = 1.12;
      this.startU = track.startU || 0.0062;
      this.events = [];
      this.quat = new THREE.Quaternion();
      this._mat = new THREE.Matrix4();
      this._F = new THREE.Vector3();
      this._R = new THREE.Vector3();
      this._U = new THREE.Vector3();
      this._groundQuat = new THREE.Quaternion();
      this._airBaseQuat = new THREE.Quaternion();
      this._flightQ = new THREE.Quaternion();
      this._flightE = new THREE.Euler();
      this.vy = 0;
      this.groundY = 0;
      this.prevGroundY = 0;
      this.airborne = false;
      this.airTime = 0;
      this.airTimeMax = 0;
      this.landings = 0;
      this.lastLanding = 0;
      this.wheelTravel = [0, 0, 0, 0];
      this.wheelTravelVel = [0, 0, 0, 0];
      // Предыдущее состояние для интерполяции между шагами физики 120 Гц.
      this.prevX = 0; this.prevY = 0; this.prevZ = 0; this.prevYaw = 0; this.prevSteerAngle = 0;
      this.prevQuat = new THREE.Quaternion();
      this.prevWheelTravel = [0, 0, 0, 0];
      this._renderState = Object.create(this);
      this._renderState.quat = new THREE.Quaternion();
      this._renderState.wheelTravel = [0, 0, 0, 0];
      this.reverseTimer = 0;
      this.reverseEngaged = false;
      this.gear = 1;
      this.rpm = this.idleRpm;
      this.boost = 0;
      this.steerAngle = 0;
      this.yaw = 0;
      this.yawRate = 0;
      this.vx = 0; this.vz = 0;
      this.vf = 0; this.vl = 0;
      this.wheelOmega = [0, 0, 0, 0];
      this.surface = 'dirt';
      this.mud = 0;
      this.slip = 0;
      this.wheelSlip = 0;
      this.throttle = 0;
      this.braking = 0;
      this.handbrake = false;
      this.boostActive = false;
      this.boostHeld = false;
      this.longAccel = 0;
      this.latAccel = 0;
      this.airTimeMax = 0;
      this.landings = 0;
      this.lastLanding = 0;
      this.jolt = 0;
      this.mudCoating = 0;
      this.totalProgress = 0;
      this.lapsDone = 0;
      this.maxSpeed = 0;
      this.timeInMud = 0;
      this.distance = 0;
      this.reset(this.startU);
    }

    // Полный сброс на стартовую линию.
    reset(u = this.startU, resetProgress = true) {
      this.placeAt(u);
      this.rpm = this.idleRpm;
      this.gear = 1;
      this.shiftCooldown = 0;
      this.shiftCut = 0;
      this.boost = 0;
      this.slip = 0;
      this.wheelSlip = 0;
      this.jolt = 0;
      this.maxSpeed = 0;
      this.timeInMud = 0;
      this.longAccel = 0;
      this.latAccel = 0;
      this.events.length = 0;
      if (resetProgress) {
        this.totalProgress = 0;
        this.lapsDone = 0;
        this.distance = 0;
        this.mudCoating = 0;
        this.targetProgress = 1 - u;
      }
    }

    // Поставить багги на осевую линию в точке u, сохранив пройденную дистанцию.
    placeAt(u) {
      const f = this.track.frameAtProgress(u);
      this.x = f.x; this.z = f.z;
      this.hint = f.index;
      this.yaw = Math.atan2(f.tx, f.tz);
      this.vx = 0; this.vz = 0; this.vf = 0; this.vl = 0;
      this.yawRate = 0;
      this.steerAngle = 0;
      this.gear = 1;
      this.wheelOmega = [0, 0, 0, 0];
      this.surface = 'dirt'; this.mud = 0; this.slip = 0; this.wheelSlip = 0;
      this.throttle = 0; this.braking = 0; this.handbrake = false; this.boostHeld = false;
      this.vy = 0; this.airborne = false; this.airTime = 0;
      this.wheelTravel = [0, 0, 0, 0];
      this.wheelTravelVel = [0, 0, 0, 0];
      this.reverseTimer = 0; this.reverseEngaged = false;
      this.prevU = f.u;
      this.u = f.u;
      this.region = this.track.regionAt(f.u);
      this.updatePose(0, true);
      this.syncPrevious();
    }

    syncPrevious() {
      this.prevX = this.x; this.prevY = this.y; this.prevZ = this.z;
      this.prevYaw = this.yaw; this.prevQuat.copy(this.quat);
      this.prevSteerAngle = this.steerAngle;
      for (let i = 0; i < 4; i++) this.prevWheelTravel[i] = this.wheelTravel[i];
      this.renderState(1);
    }

    // Состояние для отрисовки: линейная интерполяция положения/углов и slerp ориентации.
    renderState(alpha) {
      const a = clamp(alpha, 0, 1);
      const s = this._renderState;
      s.x = lerp(this.prevX, this.x, a);
      s.y = lerp(this.prevY, this.y, a);
      s.z = lerp(this.prevZ, this.z, a);
      s.yaw = lerp(this.prevYaw, this.yaw, a);
      s.steerAngle = lerp(this.prevSteerAngle, this.steerAngle, a);
      s.quat.copy(this.prevQuat).slerp(this.quat, a);
      for (let i = 0; i < 4; i++) s.wheelTravel[i] = lerp(this.prevWheelTravel[i], this.wheelTravel[i], a);
      return s;
    }

    step(dt, input) {
      dt = Math.min(dt, 1 / 45);
      const T = this.track;
      const wasAirborne = this.airborne;
      this.prevX = this.x; this.prevY = this.y; this.prevZ = this.z;
      this.prevYaw = this.yaw; this.prevQuat.copy(this.quat);
      this.prevSteerAngle = this.steerAngle;
      for (let i = 0; i < 4; i++) this.prevWheelTravel[i] = this.wheelTravel[i];
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      let vf = this.vx * fx + this.vz * fz;
      let vl = this.vx * rx + this.vz * rz;
      const prevVf = vf;

      const speedAbs = Math.hypot(this.vx, this.vz);
      const steerTarget = clamp(input.steer || 0, -1, 1) * lerp(0.46, 0.155, clamp(speedAbs / 36, 0, 1));
      const steerRate = Math.abs(steerTarget) > Math.abs(this.steerAngle) ? 2.75 : 4.8;
      this.steerAngle += clamp(steerTarget - this.steerAngle, -steerRate * dt, steerRate * dt);

      // Покрытие под колёсами.
      const surf = T.surfaceAt(this.x, this.z, this.hint);
      this.hint = surf.info.index;
      const type = surf.type;
      const mud = surf.mud;
      const prevMud = this.mud;
      this.surface = type;
      this.mud = mud;
      this.region = T.regionAt(surf.info.u);

      const throttle = clamp(input.throttle || 0, 0, 1);
      const brake = clamp(input.brake || 0, 0, 1);
      const handbrake = !wasAirborne && !!input.handbrake;
      const wantBoost = !!input.boost && throttle > 0.08 && this.rpm > 1250;
      this.boostHeld = !!input.boost;
      this.boost = damp(this.boost, wantBoost ? 1 : 0, wantBoost ? 5.2 : 3.1, dt);
      this.boostActive = wantBoost;
      this.throttle = throttle;
      this.handbrake = handbrake;

      // Кривая момента: уверенная тяга с холостых, полка около 4300 об/мин.
      const torqueFactor = 0.79 + 0.25 * Math.exp(-Math.pow((this.rpm - 4300) / 2300, 2));
      let enginePotential = throttle * 15.8 * torqueFactor * (1 + 0.46 * this.boost);
      if (handbrake) enginePotential *= 0.35;
      if (this.shiftCut > 0) {
        enginePotential *= 0.52;
        this.shiftCut -= dt;
      }
      let tractionLimit;
      if (type === 'mud') tractionLimit = 3.32 - 0.86 * mud + 0.62 * this.boost;
      else if (type === 'forest') tractionLimit = 7.15 + 0.45 * this.boost;
      else if (type === 'shoulder') tractionLimit = 9.25 + 0.9 * this.boost;
      else tractionLimit = 11.05 + 2.0 * this.boost;

      let driveAccel = 0;
      let wheelSlip = 0;
      if (!wasAirborne && throttle > 0.01) {
        if (vf < -0.6) {
          driveAccel = 13.5 * throttle; // сначала гасим движение назад
          vf += driveAccel * dt;
        } else {
          driveAccel = Math.min(enginePotential, tractionLimit);
          if (enginePotential > 0.05) wheelSlip = clamp01((enginePotential - tractionLimit) / enginePotential);
          vf += driveAccel * dt;
        }
      }
      this.wheelSlip = wheelSlip;

      // Рабочий тормоз и задний ход.
      let braking = 0;
      if (!wasAirborne && brake > 0.01) {
        if (this.reverseEngaged) {
          // Задний ход уже включён. Тяги достаточно и на грунтовой обочине, и на лесном
          // подъёме; на болоте она намеренно слабее.
          const revAcc = (type === 'mud' ? 4.0 : 8.4) * brake * (1 + 0.24 * this.boost);
          vf = Math.max(-9.2, Math.min(0, vf) - revAcc * dt);
          braking = Math.max(braking, Math.min(1, brake * 0.65));
        } else if (vf > 0.12) {
          // Плавное рабочее торможение до полной остановки.
          vf = Math.max(0, vf - 17.5 * brake * dt);
          braking = Math.max(braking, brake);
          this.reverseTimer = 0;
        } else if (vf < -0.12) {
          // Машина катится назад под уклон: сначала останавливаем её тормозом.
          vf = Math.min(0, vf + 15 * brake * dt);
          braking = Math.max(braking, brake);
          this.reverseTimer = 0;
        } else {
          // Пауза на нуле. Небольшой остаток скорости от уклона или отскока от ствола
          // не сбрасывает таймер: иначе вне ровной дороги задний ход не включался бы.
          vf = 0;
          braking = Math.max(braking, brake);
          this.reverseTimer += dt;
          if (this.reverseTimer >= 0.26) {
            this.reverseEngaged = true;
            this.reverseTimer = 0;
          }
        }
      } else if (!wasAirborne) {
        this.reverseTimer = 0;
        this.reverseEngaged = false;
      }
      // Ручник блокирует задние колёса и помогает закинуть корму.
      if (handbrake) {
        const hb = 9.0;
        if (vf > 0) vf = Math.max(0, vf - hb * dt);
        else vf = Math.min(0, vf + hb * dt);
        braking = Math.max(braking, 0.8);
      }
      this.braking = braking;

      // Сопротивление среде и уклон.
      const av = Math.abs(vf);
      let decel = 0;
      if (wasAirborne) {
        // В полёте шины не касаются грунта: только небольшое аэродинамическое сопротивление.
        decel += 0.0012 * vf * vf;
      } else {
        if (type === 'mud') {
          decel += 0.05 * av + mud * (1.65 + 0.225 * av);
        } else if (type === 'forest') {
          decel += 0.28 * av + 0.0045 * vf * vf;
        } else if (type === 'shoulder') {
          decel += 0.18 * av + 0.0036 * vf * vf;
        } else {
          decel += 0.13 * av + 0.0028 * vf * vf;
        }
        if (throttle < 0.06 && brake < 0.05 && av > 0.2) decel += (0.72 + (this.rpm / 7200) * 0.68) * (1 - mud * 0.62);
        if (braking < 0.02 && throttle < 0.05 && av < 0.38) {
          // Стояночный эффект: на уклоне багги не скатывается само по себе.
          vf *= Math.exp(-11 * dt);
        }
      }
      if (av > 0.0001) {
        const dv = Math.min(av, decel * dt);
        vf -= Math.sign(vf) * dv;
      }
      const slopeFront = (T.heightAt(this.x + fx * 0.95, this.z + fz * 0.95, this.hint) -
        T.heightAt(this.x - fx * 0.95, this.z - fz * 0.95, this.hint)) / 1.9;
      if (!wasAirborne && (speedAbs > 0.2 || throttle > 0.03 || Math.abs(slopeFront) > 0.025 || brake > 0.05)) {
        vf -= 9.81 * (slopeFront / Math.sqrt(1 + slopeFront * slopeFront)) * dt;
      }

      // Угловая скорость рыскания и боковое сцепление.
      let targetYawRate = (vf * Math.tan(this.steerAngle)) / this.wheelBase;
      const steerGrip = type === 'mud' ? 0.8 : type === 'forest' ? 0.87 : 1.0;
      targetYawRate *= steerGrip * (handbrake ? 1.24 : 1);
      if (wasAirborne) targetYawRate *= 0.1;
      // Боковое сцепление ограничивает скорость вращения: на высокой скорости багги
      // не «телепортируется» поперёк трассы, а на ручнике охотно идёт в занос.
      const aLatMax = type === 'mud' ? lerp(5.8, 3.7, mud) : type === 'forest' ? 5.2 : type === 'shoulder' ? 6.1 : 6.5;
      const yawCap = (aLatMax * (handbrake ? 2.08 : 1) * (1 + 0.06 * this.boost)) / Math.max(Math.abs(vf), 0.8);
      targetYawRate = clamp(targetYawRate, -yawCap, yawCap);
      const yawResponse = wasAirborne ? 2.1 : handbrake ? 7.2 : type === 'mud' ? 5.0 : 8.2;
      this.yawRate = damp(this.yawRate, targetYawRate, yawResponse, dt);
      let grip = type === 'mud' ? lerp(4.6, 2.3, mud) : type === 'forest' ? 4.55 : type === 'shoulder' ? 5.15 : 5.95;
      if (throttle > 0.5) grip *= 1 - 0.11 * wheelSlip;
      if (handbrake) grip = lerp(grip, 1.08, 0.88);
      if (wasAirborne) grip = 0.22;
      vl *= Math.exp(-grip * dt);
      if (handbrake && throttle > 0.3) vl -= Math.sign(this.yawRate || 1) * Math.min(0.22, av * 0.04) * dt;

      // Собираем мировую скорость и продвигаем машину.
      this.vx = fx * vf + rx * vl;
      this.vz = fz * vf + rz * vl;
      this.yaw += this.yawRate * dt;
      this.x += this.vx * dt;
      this.z += this.vz * dt;

      // Столкновения со стволами и валунами.
      let impact = 0;
      const near = this.world ? this.world.collidersNear(this.x, this.z, this.radius) : [];
      for (let iter = 0; iter < 2; iter++) {
        for (let i = 0; i < near.length; i++) {
          const c = near[i];
          let dx = this.x - c.x, dz = this.z - c.z;
          const rr2 = c.r + this.radius;
          let d2 = dx * dx + dz * dz;
          if (d2 >= rr2 * rr2) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-4) { dx = -fx; dz = -fz; d = 1; }
          const nx = dx / d, nz = dz / d;
          const pen = rr2 - d;
          this.x += nx * pen;
          this.z += nz * pen;
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            const j = -(1 + 0.2) * vn;
            this.vx += nx * j;
            this.vz += nz * j;
            // Трение скольжения о кору/камень.
            const tx = -nz, tz = nx;
            const vt = this.vx * tx + this.vz * tz;
            this.vx -= tx * vt * 0.16;
            this.vz -= tz * vt * 0.16;
            impact = Math.max(impact, -vn);
            this.yawRate *= 0.72;
          }
        }
      }
      if (impact > 0.55) {
        this.jolt = Math.max(this.jolt, clamp(impact / 8, 0.15, 1.3));
        this.events.push({ type: 'impact', strength: clamp(impact / 8, 0.15, 1.3) });
      }
      // Невидимая граница леса.
      const radial = Math.hypot(this.x, this.z);
      const boundRadius = this.world && this.world.driveBound ? this.world.driveBound : 712;
      if (radial > boundRadius) {
        const nx = -this.x / radial, nz = -this.z / radial;
        this.x += nx * (radial - boundRadius);
        this.z += nz * (radial - boundRadius);
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) { this.vx -= nx * vn * 1.25; this.vz -= nz * vn * 1.25; this.yawRate *= 0.6; }
      }

      // Пройденный путь по петле (знаковый, с учётом движения назад).
      const post = T.nearest(this.x, this.z, this.hint);
      this.hint = post.index;
      this.u = post.u;
      let du = post.u - this.prevU;
      du -= Math.floor(du + 0.5);
      this.totalProgress += du;
      this.prevU = post.u;
      if (resetProgressTargetMissing(this)) this.targetProgress = 1 - this.startU;
      this.distance = clamp(this.totalProgress / this.targetProgress, -0.05, 1.3) * T.length;

      // Фактическая скорость относительно нового положения корпуса.
      const fx2 = Math.sin(this.yaw), fz2 = Math.cos(this.yaw);
      const rx2 = Math.cos(this.yaw), rz2 = -Math.sin(this.yaw);
      const vfNow = this.vx * fx2 + this.vz * fz2;
      this.vf = vfNow;
      this.vl = this.vx * rx2 + this.vz * rz2;
      const speed = Math.hypot(this.vx, this.vz);
      const speedKmh = Math.abs(vfNow) * 3.6;

      // Автоматическая коробка: переключения по скорости с гистерезисом.
      if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
      if (this.shiftCooldown <= 0) {
        if (this.gear < 5 && speedKmh > this.upKmh[this.gear - 1] && throttle > 0.25 && !handbrake) {
          this.gear++;
          this.shiftCooldown = 0.42;
          this.shiftCut = 0.14;
          this.events.push({ type: 'shift', up: true });
        } else if (this.gear > 1 && speedKmh < this.downKmh[this.gear - 2]) {
          this.gear--;
          this.shiftCooldown = 0.36;
          this.events.push({ type: 'shift', up: false });
        }
      }
      // Обороты: при пробуксовке мотор раскручивается свободнее колёс.
      const top = this.gearTopKmh[this.gear - 1];
      let baseRpm = this.idleRpm + (speedKmh / top) * (this.redline - this.idleRpm);
      let targetRpm = Math.max(this.idleRpm, Math.min(this.maxRpm, baseRpm));
      if (throttle > 0.02) {
        const freeFactor = wasAirborne ? 0.45 + 0.14 * this.boost : 0.35 + 0.61 * wheelSlip;
        const freeTarget = this.idleRpm + throttle * (this.redline - this.idleRpm) * freeFactor + this.boost * 175;
        targetRpm = Math.max(targetRpm, Math.min(this.maxRpm, freeTarget));
      } else {
        targetRpm = Math.max(this.idleRpm, baseRpm * 0.92);
      }
      this.rpm = damp(this.rpm, targetRpm, targetRpm > this.rpm ? 10.5 : 6.3, dt);

      // Визуальная скорость вращения колёс.
      const rollOmega = vfNow / this.wheelRadius;
      const spinExtra = wasAirborne
        ? throttle * (14 + this.boost * 5.5)
        : throttle > 0.02
          ? wheelSlip * (type === 'mud' ? 39 : 15) * (0.55 + 0.45 * throttle) + this.boost * 3.1 * throttle + (handbrake ? 5 * throttle : 0)
          : 0;
      const rearLocked = handbrake;
      this.wheelOmega[0] = rollOmega + spinExtra * 0.78;
      this.wheelOmega[1] = rollOmega + spinExtra * 0.78;
      this.wheelOmega[2] = rearLocked ? 0 : rollOmega + spinExtra;
      this.wheelOmega[3] = rearLocked ? 0 : rollOmega + spinExtra;

      this.slip = wasAirborne ? 0 : clamp(Math.max(wheelSlip * throttle, handbrake && speed > 2 ? 0.58 : 0, this.boostActive ? wheelSlip * 0.2 : 0), 0, 1);
      this.longAccel = clamp((vfNow - prevVf) / Math.max(dt, 0.001), -24, 18);
      this.latAccel = clamp(this.yawRate * vfNow, -24, 24);
      this.jolt *= Math.exp(-6.4 * dt);
      this.maxSpeed = Math.max(this.maxSpeed, speed * 3.6);
      if (!wasAirborne) {
        this.timeInMud += dt * mud;
        if (mud > 0.12) this.mudCoating = clamp(this.mudCoating + dt * mud * (0.035 + 0.08 * wheelSlip * throttle), 0, 0.72);
        else if (speed > 5) this.mudCoating = Math.max(0, this.mudCoating - dt * 0.0015);
      }

      if (!wasAirborne && prevMud < 0.16 && mud > 0.42 && speed > 3) {
        this.events.push({ type: 'splash', strength: clamp(speed / 17, 0.3, 1.1) });
      }
      this.updatePose(dt);
      return this;
    }

    // Ориентация по четырём точкам контакта, вертикальная баллистика и подвеска колёс.
    updatePose(dt = 0, snap = false) {
      const T = this.track;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      const hw = this.trackHalf, fb = 1.305, rb = -1.345;
      const hFL = T.heightAt(this.x - rx * hw + fx * fb, this.z - rz * hw + fz * fb, this.hint);
      const hFR = T.heightAt(this.x + rx * hw + fx * fb, this.z + rz * hw + fz * fb, this.hint);
      const hRL = T.heightAt(this.x - rx * hw + fx * rb, this.z - rz * hw + fz * rb, this.hint);
      const hRR = T.heightAt(this.x + rx * hw + fx * rb, this.z + rz * hw + fz * rb, this.hint);
      const groundY = (hFL + hFR + hRL + hRR) * 0.25;
      this.groundY = groundY;
      const pitchSlope = ((hFL + hFR) * 0.5 - (hRL + hRR) * 0.5) / this.wheelBase;
      const rollSlope = ((hFR + hRR) * 0.5 - (hFL + hRL) * 0.5) / (2 * hw);
      this.pitchSlope = pitchSlope;
      this.rollSlope = rollSlope;
      const visPitch = clamp(pitchSlope, -0.54, 0.54);
      const visRoll = clamp(rollSlope, -0.5, 0.5);
      this._F.set(fx + 0, visPitch, fz).normalize();
      this._R.set(rx, visRoll, rz).normalize();
      this._U.crossVectors(this._F, this._R).normalize();
      this._R.crossVectors(this._U, this._F).normalize();
      this._mat.makeBasis(this._R, this._U, this._F);
      this._groundQuat.setFromRotationMatrix(this._mat);

      if (snap) {
        this.y = groundY;
        this.groundY = groundY;
        this.prevGroundY = groundY;
        this.vy = 0;
        this.airborne = false;
        this.airTime = 0;
        this.quat.copy(this._groundQuat);
        for (let i = 0; i < 4; i++) { this.wheelTravel[i] = 0; this.wheelTravelVel[i] = 0; }
      } else {
        const G = 9.81;
        if (this.airborne) {
          // Свободный полёт: горизонтальная скорость сохраняется, вертикальная меняется от гравитации.
          this.vy -= G * dt;
          this.y += this.vy * dt;
          this.airTime += dt;
          this.airTimeMax = Math.max(this.airTimeMax, this.airTime);
          const follow = (groundY - this.prevGroundY) / Math.max(dt, 1e-4);
          if (this.y <= groundY) {
            // Приземление: гасим вертикальную скорость, сжимаем подвеску и толкаем камеру.
            const landingSpeed = Math.max(0, follow - this.vy);
            this.y = groundY;
            this.vy = clamp(follow, -7, 7);
            this.airborne = false;
            this.quat.copy(this._groundQuat);
            this.landings++;
            this.lastLanding = landingSpeed;
            const strength = clamp(landingSpeed / 9, 0.12, 1.25);
            const flightTime = this.airTime;
            if (landingSpeed > 0.7 || flightTime > 0.08) {
              this.jolt = Math.max(this.jolt, strength);
            }
            for (let i = 0; i < 4; i++) {
              this.wheelTravel[i] = -0.048 * strength;
              this.wheelTravelVel[i] = 0.09 * strength;
            }
            if (landingSpeed > 0.7 || flightTime > 0.08) {
              this.events.push({ type: 'landing', strength, airTime: flightTime, surface: this.surface });
            }
            this.airTime = 0;
          } else {
            // В воздухе багги слегка задирает нос на подъёме и опускает на снижении.
            const flightPitch = clamp(-this.vy * 0.032, -0.16, 0.16);
            this._flightE.set(flightPitch, 0, 0);
            this._flightQ.setFromEuler(this._flightE);
            this.quat.copy(this._airBaseQuat).multiply(this._flightQ);
          }
        } else {
          // На земле проверяем баллистический прогноз: если полотно уходит вниз быстрее,
          // чем позволяет гравитация, багги отрывается от грунта (гребешки трамплинов).
          this.vy -= G * dt;
          this.y += this.vy * dt;
          if (this.y <= groundY + 0.0005) {
            const follow = (groundY - this.prevGroundY) / Math.max(dt, 1e-4);
            this.y = groundY;
            this.vy = clamp(follow, -14, 14);
            this.quat.copy(this._groundQuat);
          } else {
            this.airborne = true;
            this.airTime = 0;
            this._airBaseQuat.copy(this._groundQuat);
            const flightPitch = clamp(-this.vy * 0.032, -0.16, 0.16);
            this._flightE.set(flightPitch, 0, 0);
            this._flightQ.setFromEuler(this._flightE);
            this.quat.copy(this._airBaseQuat).multiply(this._flightQ);
          }
        }
        // Независимый ход каждого колеса: в полёте колёса вывешиваются, после посадки пружинят.
        for (let i = 0; i < 4; i++) {
          const target = this.airborne ? -0.105 : 0;
          this.wheelTravelVel[i] += (-(this.wheelTravel[i] - target) * 185 - this.wheelTravelVel[i] * 13.5) * dt;
          this.wheelTravel[i] += this.wheelTravelVel[i] * dt;
          this.wheelTravel[i] = clamp(this.wheelTravel[i], -0.145, 0.07);
        }
      }
      this.prevGroundY = groundY;
      this.speed = Math.hypot(this.vx, this.vz);
    }

    // Простой автопилот для демонстрационного режима и автоматических проверок.
    autopilot() {
      const T = this.track;
      const speed = Math.abs(this.vf);
      const lookU = mod(this.u + (6.2 + speed * 0.62) / T.length, 1);
      const tf = T.frameAtProgress(lookU);
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      const dx = tf.x - this.x, dz = tf.z - this.z;
      const lateral = dx * rx + dz * rz;
      const forward = dx * fx + dz * fz;
      const angle = Math.atan2(lateral, Math.max(0.1, forward));
      let steer = clamp(angle * 2.15, -1, 1);
      // Подруливаем к центру просеки, чтобы не цеплять обочины.
      const offset = T.nearest(this.x, this.z, this.hint).lat;
      steer -= clamp(offset * 0.05, -0.4, 0.4);
      const c1 = Math.abs(T.curvatureAtProgress(mod(this.u + (9 + speed * 0.5) / T.length, 1)));
      const c2 = Math.abs(T.curvatureAtProgress(mod(this.u + (23 + speed * 0.85) / T.length, 1)));
      const c3 = Math.abs(T.curvatureAtProgress(mod(this.u + (42 + speed * 1.15) / T.length, 1)));
      const curvature = Math.max(c1, c2 * 0.95, c3 * 0.82, 0.00016);
      const lateralBudget = this.airborne ? 4.3 : 5.15;
      let desired = Math.min(31, Math.sqrt(lateralBudget / curvature));
      if (this.surface === 'mud') desired = Math.min(desired, 14.5 + 3 * this.mud);
      else if (this.surface === 'forest') desired = Math.min(desired, 11.5);
      else if (this.surface === 'shoulder') desired = Math.min(desired, 21);
      let throttle = 1, brake = 0;
      if (speed > desired + 1.6) {
        throttle = 0.08;
        brake = clamp((speed - desired) / 7, 0.1, 0.85);
      } else if (speed > desired - 0.5) {
        throttle = 0.45;
      }
      const boost = throttle > 0.85 && curvature < 0.007 && this.mud < 0.12 && speed > 3 && speed < desired - 2;
      return { throttle, brake, steer, handbrake: false, boost, _angle: angle, _lateral: lateral, _offset: offset };
    }
  }

  function resetProgressTargetMissing(v) {
    return typeof v.targetProgress !== 'number' || !isFinite(v.targetProgress);
  }

  LP.VehiclePhysics = VehiclePhysics;
})();
