import * as THREE from 'three';
import {
  MAX_WADING_DEPTH,
  PIER_BOUNDS,
  getTerrainHeight,
  isOnPier,
} from './Terrain';

interface CircleCollider {
  x: number;
  z: number;
  radius: number;
}

interface BoxCollider {
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  cosRot: number;
  sinRot: number;
}

const WORLD_WALK_LIMIT = 110;

export class CollisionWorld {
  private readonly circles: CircleCollider[] = [];
  private readonly boxes: BoxCollider[] = [];

  public addCircle(x: number, z: number, radius: number): void {
    this.circles.push({ x, z, radius });
  }

  public addBox(
    cx: number,
    cz: number,
    width: number,
    depth: number,
    rotationY = 0,
  ): void {
    this.boxes.push({
      cx,
      cz,
      halfW: width * 0.5,
      halfD: depth * 0.5,
      cosRot: Math.cos(rotationY),
      sinRot: Math.sin(rotationY),
    });
  }

  public clear(): void {
    this.circles.length = 0;
    this.boxes.length = 0;
  }

  public resolvePlayerPosition(
    prevX: number,
    prevZ: number,
    target: THREE.Vector3,
    playerRadius: number,
  ): void {
    target.x = THREE.MathUtils.clamp(target.x, -WORLD_WALK_LIMIT, WORLD_WALK_LIMIT);
    target.z = THREE.MathUtils.clamp(target.z, -WORLD_WALK_LIMIT, WORLD_WALK_LIMIT);

    // Multi-iteration circle & OBB slide resolution
    for (let iter = 0; iter < 3; iter += 1) {
      this.resolveObstaclesPass(target, playerRadius);
    }

    // Gentle shoreline wading depth clamp & pier boundary safety
    const onPierNow = isOnPier(target.x, target.z);
    if (!onPierNow) {
      const terrainY = getTerrainHeight(target.x, target.z);
      if (terrainY < MAX_WADING_DEPTH) {
        if (isOnPier(prevX, prevZ)) {
          // Smoothly slide along the pier edge over deeper harbor water
          target.x = THREE.MathUtils.clamp(
            target.x,
            PIER_BOUNDS.minX + 0.28,
            PIER_BOUNDS.maxX - 0.28,
          );
          target.z = THREE.MathUtils.clamp(
            target.z,
            PIER_BOUNDS.startZ,
            PIER_BOUNDS.endZ - 0.35,
          );
        } else {
          this.clampToShorelineContour(prevX, prevZ, target);
          // Re-check obstacle collisions after shoreline slide
          this.resolveObstaclesPass(target, playerRadius);
        }
      }
    }
  }

  private resolveObstaclesPass(target: THREE.Vector3, playerRadius: number): void {
    for (let i = 0; i < this.circles.length; i += 1) {
      const c = this.circles[i];
      const dx = target.x - c.x;
      const dz = target.z - c.z;
      const minDist = c.radius + playerRadius;
      const distSq = dx * dx + dz * dz;

      if (distSq < minDist * minDist) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const push = (minDist - dist) / dist;
          target.x += dx * push;
          target.z += dz * push;
        } else {
          target.z += minDist;
        }
      }
    }

    for (let i = 0; i < this.boxes.length; i += 1) {
      const b = this.boxes[i];
      const dx = target.x - b.cx;
      const dz = target.z - b.cz;

      // World -> local box space (rotation by -rotationY around +Y)
      const lx = dx * b.cosRot - dz * b.sinRot;
      const lz = dx * b.sinRot + dz * b.cosRot;

      const clampedX = THREE.MathUtils.clamp(lx, -b.halfW, b.halfW);
      const clampedZ = THREE.MathUtils.clamp(lz, -b.halfD, b.halfD);

      const diffX = lx - clampedX;
      const diffZ = lz - clampedZ;
      const distSq = diffX * diffX + diffZ * diffZ;

      if (distSq >= playerRadius * playerRadius) {
        continue;
      }

      let pushLx = 0;
      let pushLz = 0;

      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const pen = playerRadius - dist;
        pushLx = (diffX / dist) * pen;
        pushLz = (diffZ / dist) * pen;
      } else {
        // Center is inside box; push out along shallowest face
        const penNegX = lx + b.halfW;
        const penPosX = b.halfW - lx;
        const penNegZ = lz + b.halfD;
        const penPosZ = b.halfD - lz;

        const minPen = Math.min(penNegX, penPosX, penNegZ, penPosZ);
        if (minPen === penNegX) {
          pushLx = -(penNegX + playerRadius);
        } else if (minPen === penPosX) {
          pushLx = penPosX + playerRadius;
        } else if (minPen === penNegZ) {
          pushLz = -(penNegZ + playerRadius);
        } else {
          pushLz = penPosZ + playerRadius;
        }
      }

      // Local -> world push (rotation by +rotationY around +Y)
      target.x += pushLx * b.cosRot + pushLz * b.sinRot;
      target.z += -pushLx * b.sinRot + pushLz * b.cosRot;
    }
  }

  private clampToShorelineContour(
    prevX: number,
    prevZ: number,
    target: THREE.Vector3,
  ): void {
    const eps = 0.45;
    for (let step = 0; step < 5; step += 1) {
      const h = getTerrainHeight(target.x, target.z);
      if (h >= MAX_WADING_DEPTH - 0.01) {
        return;
      }

      const gradX = (getTerrainHeight(target.x + eps, target.z) - h) / eps;
      const gradZ = (getTerrainHeight(target.x, target.z + eps) - h) / eps;
      const gradLen = Math.hypot(gradX, gradZ);

      if (gradLen < 1e-4) {
        break;
      }

      const depthNeeded = MAX_WADING_DEPTH - h + 0.02;
      const stepDist = Math.min(1.5, depthNeeded / gradLen);
      target.x += (gradX / gradLen) * stepDist;
      target.z += (gradZ / gradLen) * stepDist;
    }

    if (getTerrainHeight(target.x, target.z) < MAX_WADING_DEPTH - 0.05) {
      if (getTerrainHeight(prevX, prevZ) >= MAX_WADING_DEPTH - 0.05) {
        target.x = prevX;
        target.z = prevZ;
      }
    }
  }
}
