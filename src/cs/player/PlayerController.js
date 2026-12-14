/**
 * PlayerController - Tactical FPS movement physics:
 * Counter-strafing acceleration/friction, weapon-weight run speed, Shift silent walk,
 * Ctrl smooth crouch, authentic Quake/Source skill-based air-strafing bunny hopping,
 * ramp climbing, AABB collision, and camera recoil punch.
 */

import * as THREE from 'three';

import { PHYSICS } from '../constants.js';

export class PlayerController {
  /**
   * @param {THREE.PerspectiveCamera} camera
   */
  constructor(camera) {
    this.camera = camera;
    this.position = new THREE.Vector3(0, 0, 0); // Feet position
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;

    // Camera punch (temporary recoil kick on view)
    this.punchPitch = 0;
    this.punchYaw = 0;

    this.isGrounded = true;
    this.isCrouching = false;
    this.isWalking = false;
    this.currentEyeHeight = PHYSICS.EYE_HEIGHT_STAND;
    this.stepDist = 0;

    // Skill-based bunny hopping state (timed landing jump buffer + air-strafe chain)
    this.jumpBufferTimer = 0;
    this.hopChain = 0;
    this._justLanded = false;
    this._jumpLatchConsumed = false;

    // Tactical crouch-boost head standing state (zero horizontal entity collision)
    this.standingOnEntityId = null;
    this._entityBoostCache = new Map();

    // Input flags
    this.keys = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      jump: false,
      crouch: false,
      walk: false,
    };

    // Frozen during buy phase
    this.frozen = false;
    this.flashBlindness = 0; // 0..1 intensity
    this.flashDecayRate = 0.35;
  }

  spawnAt(spawn) {
    this.position.set(spawn.x, spawn.y || 0, spawn.z);
    this.velocity.set(0, 0, 0);
    this.yaw = spawn.yaw || 0;
    this.pitch = 0;
    this.punchPitch = 0;
    this.punchYaw = 0;
    this.isGrounded = true;
    this.isCrouching = false;
    this.currentEyeHeight = PHYSICS.EYE_HEIGHT_STAND;
    this.jumpBufferTimer = 0;
    this.hopChain = 0;
    this._justLanded = false;
    this._jumpLatchConsumed = false;
    this.standingOnEntityId = null;
    this._entityBoostCache.clear();
    this.flashBlindness = 0;
    this.syncCamera();
  }

  /**
   * Buffer a fresh (non-repeat) Space tap for the 95ms skill-based landing bunny-hop window.
   * Holding Space continuously does NOT trigger auto-bhop — players must time each hop!
   */
  bufferJump() {
    this.jumpBufferTimer = PHYSICS.JUMP_BUFFER_WINDOW;
  }

  applyMouseDelta(dx, dy, sensitivity) {
    this.yaw -= dx * sensitivity;
    this.pitch -= dy * sensitivity;
    const limit = Math.PI / 2 - 0.04;
    this.pitch = Math.max(-limit, Math.min(limit, this.pitch));
  }

  addCameraPunch(pitchRad, yawRad) {
    this.punchPitch = Math.min(0.2, this.punchPitch + pitchRad);
    this.punchYaw = Math.max(-0.1, Math.min(0.1, this.punchYaw + yawRad));
  }

  applyFlash(intensity) {
    if (intensity > this.flashBlindness) {
      this.flashBlindness = Math.min(1.0, intensity);
      this.flashDecayRate = intensity > 0.7 ? 0.28 : 0.65;
    }
  }

  getEyePosition() {
    return new THREE.Vector3(
      this.position.x,
      this.position.y + this.currentEyeHeight,
      this.position.z
    );
  }

  getForwardDirection() {
    const euler = new THREE.Euler(this.pitch + this.punchPitch, this.yaw + this.punchYaw, 0, 'YXZ');
    return new THREE.Vector3(0, 0, -1).applyEuler(euler).normalize();
  }

  getHorizontalSpeed() {
    return Math.sqrt(this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z);
  }

  /**
   * Classic tactical speed units (u/s):
   * Talon Blade base = 280 u/s, pistols = 240 u/s, Korsak-47 = 215 u/s, skilled b-hop up to ~360 u/s.
   */
  getSpeedUnits() {
    return Math.round(this.getHorizontalSpeed() * PHYSICS.SPEED_UNIT_SCALE);
  }

  /**
   * Clamp head-boost target feet Y against any overhead world collider box so uncrouching
   * under a low doorway/ceiling never clips the top player into a roof.
   */
  _clampHeadYForCeiling(targetHeadY, currentY, playerHeight, mapBuilder) {
    const colliders = mapBuilder?.colliders;
    if (!Array.isArray(colliders) || colliders.length === 0) {
      return targetHeadY;
    }
    const checkRadius = Math.max(0.05, PHYSICS.PLAYER_RADIUS - 0.02);
    const radiusSq = checkRadius * checkRadius;
    const minCheckY = Math.min(currentY, targetHeadY) + 0.4;
    let clampedY = targetHeadY;

    for (const b of colliders) {
      if (b.maxY <= minCheckY || b.minY < minCheckY || b.minY >= clampedY + playerHeight) {
        continue;
      }
      const closestX = Math.max(b.minX, Math.min(this.position.x, b.maxX));
      const closestZ = Math.max(b.minZ, Math.min(this.position.z, b.maxZ));
      const dx = this.position.x - closestX;
      const dz = this.position.z - closestZ;
      if (dx * dx + dz * dz < radiusSq) {
        clampedY = Math.min(clampedY, b.minY - playerHeight - 0.001);
      }
    }
    return clampedY;
  }

  /**
   * Step player physics. Returns { speedRatio, madeFootstep, isNoisy }
   */
  update(dt, mapBuilder, weaponSpeedRatio = 1.0, boostEntities = []) {
    const clampedDt = Math.min(dt, 0.05);

    // Decay flash blindness & camera punch
    if (this.flashBlindness > 0) {
      this.flashBlindness = Math.max(0, this.flashBlindness - this.flashDecayRate * clampedDt);
    }
    this.punchPitch *= Math.exp(-11 * clampedDt);
    this.punchYaw *= Math.exp(-11 * clampedDt);

    // Smooth crouch eye height
    this.isCrouching = this.keys.crouch;
    this.isWalking = this.keys.walk;
    const targetEye = this.isCrouching ? PHYSICS.EYE_HEIGHT_CROUCH : PHYSICS.EYE_HEIGHT_STAND;
    this.currentEyeHeight += (targetEye - this.currentEyeHeight) * Math.min(1, clampedDt * 14);

    if (this.frozen) {
      this.velocity.set(0, 0, 0);
      this.jumpBufferTimer = 0;
      this.hopChain = 0;
      this._justLanded = false;
      this.standingOnEntityId = null;
      this._entityBoostCache.clear();
      this.syncCamera();
      return { speedRatio: 0, madeFootstep: false, isNoisy: false };
    }

    // Track living boostable entities (smoothly interpolating crouch <-> stand support height
    // and measuring horizontal delta for smooth shoulder carry; zero horizontal body blocking)
    const activeEntities = new Map();
    if (Array.isArray(boostEntities) && boostEntities.length > 0) {
      const liftRate = Math.min(1, clampedDt * PHYSICS.BOOST_UNCROUCH_RATE);
      for (const ent of boostEntities) {
        if (!ent || ent.id === undefined || ent.id === null || ent.alive === false) {
          continue;
        }
        const ex = Number.isFinite(ent.x) ? ent.x : Number(ent.position?.x ?? ent.pos?.x);
        const ey = Number.isFinite(ent.y) ? ent.y : Number(ent.position?.y ?? ent.pos?.y ?? 0);
        const ez = Number.isFinite(ent.z) ? ent.z : Number(ent.position?.z ?? ent.pos?.z);
        if (!Number.isFinite(ex) || !Number.isFinite(ey) || !Number.isFinite(ez)) {
          continue;
        }
        const isCrouching = Boolean(ent.isCrouching);
        const targetSupport = isCrouching
          ? PHYSICS.BOOST_HEAD_HEIGHT_CROUCH
          : PHYSICS.BOOST_HEAD_HEIGHT_STAND;

        let cached = this._entityBoostCache.get(ent.id);
        let dx = 0;
        let dz = 0;
        let teleported = false;

        if (!cached) {
          cached = {
            prevX: ex,
            prevY: ey,
            prevZ: ez,
            supportHeight: targetSupport,
          };
          this._entityBoostCache.set(ent.id, cached);
        } else {
          const rawDx = ex - cached.prevX;
          const rawDy = ey - cached.prevY;
          const rawDz = ez - cached.prevZ;
          if (Math.hypot(rawDx, rawDz) > 4.0 || Math.abs(rawDy) > 3.0) {
            teleported = true;
            cached.supportHeight = targetSupport;
          } else {
            dx = rawDx;
            dz = rawDz;
            cached.supportHeight += (targetSupport - cached.supportHeight) * liftRate;
            if (Math.abs(targetSupport - cached.supportHeight) < 0.0005) {
              cached.supportHeight = targetSupport;
            }
          }
          cached.prevX = ex;
          cached.prevY = ey;
          cached.prevZ = ez;
        }

        activeEntities.set(ent.id, {
          id: ent.id,
          x: ex,
          y: ey,
          z: ez,
          dx,
          dz,
          teleported,
          isCrouching,
          supportHeight: cached.supportHeight,
        });
      }
    }

    // Prune stale entity IDs from boost cache
    for (const cachedId of this._entityBoostCache.keys()) {
      if (!activeEntities.has(cachedId)) {
        this._entityBoostCache.delete(cachedId);
      }
    }

    // If the entity we were standing on died, disappeared, or teleported, detach cleanly now
    let standingRec =
      this.standingOnEntityId !== null ? activeEntities.get(this.standingOnEntityId) || null : null;
    if (this.standingOnEntityId !== null && (!standingRec || standingRec.teleported)) {
      this.standingOnEntityId = null;
      standingRec = null;
      this.isGrounded = false;
      this._justLanded = false;
    }

    // Max speed from weapon weight + walk/crouch modifiers
    let maxSpeed = PHYSICS.BASE_MAX_SPEED * weaponSpeedRatio;
    if (this.isCrouching) {
      maxSpeed *= PHYSICS.CROUCH_SPEED_MULT;
    } else if (this.isWalking) {
      maxSpeed *= PHYSICS.WALK_SPEED_MULT;
    }

    // Wish direction from WASD relative to yaw
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let wishX = 0;
    let wishZ = 0;
    if (this.keys.forward) {
      wishX += forwardX;
      wishZ += forwardZ;
    }
    if (this.keys.backward) {
      wishX -= forwardX;
      wishZ -= forwardZ;
    }
    if (this.keys.right) {
      wishX += rightX;
      wishZ += rightZ;
    }
    if (this.keys.left) {
      wishX -= rightX;
      wishZ -= rightZ;
    }

    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    // Release single-jump latch once Space is released so holding Space never auto-bhops
    if (!this.keys.jump) {
      this._jumpLatchConsumed = false;
    }

    const wasGrounded = this.isGrounded;
    const hasBufferedJump = this.jumpBufferTimer > 0;
    const wantsFreshGroundJump = hasBufferedJump || (this.keys.jump && !this._jumpLatchConsumed);

    // Ground friction & acceleration (crisp counter-strafing stop, skipped on timed b-hop!)
    if (this.isGrounded) {
      if (hasBufferedJump) {
        // Timed landing jump buffer: skip ground friction completely to preserve momentum!
        if (wishLen > 0) {
          const currentSpeed = this.velocity.x * wishX + this.velocity.z * wishZ;
          const addSpeed = maxSpeed - currentSpeed;
          if (addSpeed > 0) {
            const accelSpeed = Math.min(addSpeed, PHYSICS.GROUND_ACCEL * clampedDt);
            this.velocity.x += wishX * accelSpeed;
            this.velocity.z += wishZ * accelSpeed;
          }
        }
        if (this._justLanded && this.getHorizontalSpeed() > 1.5) {
          this.hopChain += 1;
        } else if (!this._justLanded) {
          this.hopChain = 0;
        }
        this.velocity.y = PHYSICS.JUMP_VELOCITY;
        this.isGrounded = false;
        this.jumpBufferTimer = 0;
        this._justLanded = false;
        this._jumpLatchConsumed = true;
      } else {
        // Normal grounded tick or mistimed landing: break hop chain and apply full friction
        this.hopChain = 0;
        this._justLanded = false;

        const speed = this.getHorizontalSpeed();
        if (speed > 0.001) {
          const drop = Math.max(speed, 1.8) * PHYSICS.GROUND_FRICTION * clampedDt;
          const newSpeed = Math.max(0, speed - drop);
          const scale = newSpeed / speed;
          this.velocity.x *= scale;
          this.velocity.z *= scale;
        }

        if (wishLen > 0) {
          const currentSpeed = this.velocity.x * wishX + this.velocity.z * wishZ;
          const addSpeed = maxSpeed - currentSpeed;
          if (addSpeed > 0) {
            const accelSpeed = Math.min(addSpeed, PHYSICS.GROUND_ACCEL * clampedDt);
            this.velocity.x += wishX * accelSpeed;
            this.velocity.z += wishZ * accelSpeed;
          }
        }

        // Standard single ground jump (non-buffered fallback; holding Space never auto-bhops)
        if (wantsFreshGroundJump) {
          this.velocity.y = PHYSICS.JUMP_VELOCITY;
          this.isGrounded = false;
          this._jumpLatchConsumed = true;
        }
      }
    } else {
      // Classic Quake/Source airAccelerate:
      // Cap wishSpeed against tight AIR_WISH_CAP (NOT total horizontal speed) so smooth mouse
      // yaw turning paired with A/D strafing genuinely builds tangential bunny-hop speed.
      if (wishLen > 0) {
        const wishSpd = Math.min(maxSpeed, PHYSICS.AIR_WISH_CAP);
        const currentSpeed = this.velocity.x * wishX + this.velocity.z * wishZ;
        const addSpeed = wishSpd - currentSpeed;
        if (addSpeed > 0) {
          const accelSpeed = Math.min(addSpeed, PHYSICS.AIR_ACCEL * clampedDt);
          this.velocity.x += wishX * accelSpeed;
          this.velocity.z += wishZ * accelSpeed;

          const maxBhopSpeed = PHYSICS.BASE_MAX_SPEED * PHYSICS.BHOP_MAX_SPEED_MULT;
          const newHoriz = this.getHorizontalSpeed();
          if (newHoriz > maxBhopSpeed) {
            const clampScale = maxBhopSpeed / newHoriz;
            this.velocity.x *= clampScale;
            this.velocity.z *= clampScale;
          }
        }
      }
      this.velocity.y -= PHYSICS.GRAVITY * clampedDt;
    }

    // Decay landing jump buffer timer after evaluating takeoff
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);
    }

    // Detach immediately if player jumped off the bottom entity's head
    if (this.standingOnEntityId !== null && (!this.isGrounded || this.velocity.y > 0)) {
      this.standingOnEntityId = null;
      standingRec = null;
    }

    // Apply horizontal shoulder carry before wall collision so walls always stop them cleanly
    if (standingRec && this.standingOnEntityId === standingRec.id) {
      this.position.x += standingRec.dx;
      this.position.z += standingRec.dz;
    }

    // Integrate position
    const prevX = this.position.x;
    const prevY = this.position.y;
    const prevZ = this.position.z;
    this.position.x += this.velocity.x * clampedDt;
    this.position.z += this.velocity.z * clampedDt;
    this.position.y += this.velocity.y * clampedDt;

    // Resolve horizontal AABB wall/crate collisions (zero horizontal entity-to-entity collision)
    const height = this.isCrouching ? PHYSICS.PLAYER_HEIGHT_CROUCH : PHYSICS.PLAYER_HEIGHT_STAND;
    if (this.velocity.y > 0) {
      const ceilClampY = this._clampHeadYForCeiling(this.position.y, prevY, height, mapBuilder);
      if (ceilClampY < this.position.y && ceilClampY >= prevY - 0.05) {
        this.position.y = ceilClampY;
        this.velocity.y = 0;
      }
    }
    mapBuilder.resolveHorizontalCollision(
      this.position,
      PHYSICS.PLAYER_RADIUS,
      height,
      PHYSICS.STEP_HEIGHT
    );

    // Clamp to map bounds
    if (mapBuilder.currentMap) {
      const b = mapBuilder.currentMap.bounds;
      this.position.x = Math.max(b.minX + 1.2, Math.min(b.maxX - 1.2, this.position.x));
      this.position.z = Math.max(b.minZ + 1.2, Math.min(b.maxZ - 1.2, this.position.z));
    }

    // Ground & Ramp elevation check
    const floorY = mapBuilder.getFloorHeightAt(
      this.position.x,
      this.position.z,
      this.position.y,
      PHYSICS.STEP_HEIGHT
    );

    let supportedByBoost = false;

    // Case A: Already standing on entity E's head (carry + smooth crouch/uncrouch lift + ceiling clamp)
    if (standingRec && this.standingOnEntityId === standingRec.id) {
      const horizDist = Math.hypot(
        this.position.x - standingRec.x,
        this.position.z - standingRec.z
      );
      if (horizDist <= PHYSICS.BOOST_HEAD_RADIUS) {
        const rawHeadY = standingRec.y + standingRec.supportHeight;
        const headY = this._clampHeadYForCeiling(rawHeadY, prevY, height, mapBuilder);
        if (floorY > headY + 0.05) {
          this.standingOnEntityId = null;
        } else {
          this.position.y = Math.max(floorY, headY);
          this.velocity.y = 0;
          this.isGrounded = true;
          supportedByBoost = true;
        }
      } else {
        this.standingOnEntityId = null;
      }
    }

    // Case B: Landing onto a living entity's head while airborne / descending
    if (!supportedByBoost && this.velocity.y <= 0 && activeEntities.size > 0) {
      const canLatchHead = !wasGrounded || this.position.y > floorY + 0.08;
      if (canLatchHead) {
        let bestEntity = null;
        let bestHeadY = -Infinity;

        for (const rec of activeEntities.values()) {
          const horizDist = Math.hypot(this.position.x - rec.x, this.position.z - rec.z);
          if (horizDist > PHYSICS.BOOST_HEAD_RADIUS) {
            continue;
          }
          const rawHeadY = rec.y + rec.supportHeight;
          const headY = this._clampHeadYForCeiling(rawHeadY, prevY, height, mapBuilder);
          if (headY <= floorY + 0.05) {
            continue;
          }
          const landTolerance = rec.isCrouching
            ? PHYSICS.BOOST_LAND_TOLERANCE
            : Math.min(PHYSICS.BOOST_LAND_TOLERANCE, 0.14);
          const sweepDrop = Math.max(
            PHYSICS.BOOST_LAND_TOLERANCE,
            -this.velocity.y * clampedDt + 0.12
          );
          if (
            prevY >= headY - landTolerance &&
            this.position.y <= headY + 0.08 &&
            this.position.y >= headY - sweepDrop
          ) {
            if (headY > bestHeadY) {
              bestHeadY = headY;
              bestEntity = rec;
            }
          }
        }

        if (bestEntity) {
          this.position.y = bestHeadY;
          if (!wasGrounded && this.jumpBufferTimer > 0) {
            if (this.getHorizontalSpeed() > 1.5) {
              this.hopChain += 1;
            } else {
              this.hopChain = 0;
            }
            this.velocity.y = PHYSICS.JUMP_VELOCITY;
            this.isGrounded = false;
            this.standingOnEntityId = null;
            this.jumpBufferTimer = 0;
            this._justLanded = false;
            this._jumpLatchConsumed = true;
          } else {
            this.velocity.y = 0;
            if (!wasGrounded) {
              this._justLanded = true;
            }
            this.isGrounded = true;
            this.standingOnEntityId = bestEntity.id;
          }
          supportedByBoost = true;
        }
      }
    }

    if (!supportedByBoost) {
      if (this.position.y <= floorY + 0.04 && this.velocity.y <= 0) {
        this.position.y = floorY;
        this.standingOnEntityId = null;
        if (!wasGrounded && this.jumpBufferTimer > 0) {
          // Timed pre-landing Space tap inside 95ms window: skip friction & bounce immediately!
          if (this.getHorizontalSpeed() > 1.5) {
            this.hopChain += 1;
          } else {
            this.hopChain = 0;
          }
          this.velocity.y = PHYSICS.JUMP_VELOCITY;
          this.isGrounded = false;
          this.jumpBufferTimer = 0;
          this._justLanded = false;
          this._jumpLatchConsumed = true;
        } else {
          this.velocity.y = 0;
          if (!wasGrounded) {
            this._justLanded = true;
          }
          this.isGrounded = true;
        }
      } else if (this.position.y > floorY + 0.12) {
        this.isGrounded = false;
        this._justLanded = false;
        this.standingOnEntityId = null;
      }
    }

    // Footsteps (silent when Shift-walking or Crouching!)
    const moved = Math.hypot(this.position.x - prevX, this.position.z - prevZ);
    let madeFootstep = false;
    const isNoisy = !this.isWalking && !this.isCrouching && this.isGrounded && moved > 0.01;
    if (isNoisy) {
      this.stepDist += moved;
      if (this.stepDist >= 2.25) {
        this.stepDist = 0;
        madeFootstep = true;
      }
    }

    this.syncCamera();

    const horizSpeed = this.getHorizontalSpeed();
    const speedRatio = Math.min(PHYSICS.BHOP_MAX_SPEED_MULT, horizSpeed / PHYSICS.BASE_MAX_SPEED);
    return { speedRatio, madeFootstep: madeFootstep, isNoisy };
  }

  syncCamera() {
    this.camera.position.set(
      this.position.x,
      this.position.y + this.currentEyeHeight,
      this.position.z
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw + this.punchYaw;
    this.camera.rotation.x = Math.max(
      -Math.PI / 2 + 0.02,
      Math.min(Math.PI / 2 - 0.02, this.pitch + this.punchPitch)
    );
    this.camera.rotation.z = 0;
  }
}
