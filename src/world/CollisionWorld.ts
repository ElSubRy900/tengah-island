import * as THREE from 'three';
import {
  OFFSHORE_HARD_RADIUS,
  PIER_BOUNDS,
  getTerrainHeight,
  getWalkableHeight,
  isOnPier,
} from './Terrain';

export interface WalkableSurface {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  getY: (x: number, z: number) => number;
  maxStepUp: number;
  overridesWaterClamp: boolean;
}

interface CircleCollider {
  x: number;
  z: number;
  radius: number;
  minY: number;
  maxY: number;
}

interface BoxCollider {
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  cosRot: number;
  sinRot: number;
  minY: number;
  maxY: number;
  enabled?: boolean;
  dynamicId?: number;
}

interface CameraCylinder {
  x: number;
  z: number;
  radius: number;
  minY: number;
  maxY: number;
}

interface FadeableOccluder {
  kind: 'box' | 'cylinder';
  boxMinX: number;
  boxMinY: number;
  boxMinZ: number;
  boxMaxX: number;
  boxMaxY: number;
  boxMaxZ: number;
  cylX: number;
  cylZ: number;
  cylRadius: number;
  cylMinY: number;
  cylMaxY: number;
  canopyMinY: number;
  canopyRadius: number;
  centerX: number;
  centerZ: number;
  broadRadius: number;
  meshes: THREE.Mesh[];
  originalMaterials: THREE.Material[];
  fadeMaterials: THREE.Material[] | null;
  uniqueFadeClones: THREE.Material[] | null;
  currentOpacity: number;
  isFaded: boolean;
}

const SIGHTLINE_CAPSULE_RADIUS = 0.44;
const CAMERA_PROXIMITY_RADIUS = 0.75;
const FADE_OPACITY_TARGET = 0.22;

function intersectSegmentExpandedBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  expand: number,
  allowInwardWallCheck: boolean,
): number {
  const eMinX = minX - expand;
  const eMinY = minY - expand;
  const eMinZ = minZ - expand;
  const eMaxX = maxX + expand;
  const eMaxY = maxY + expand;
  const eMaxZ = maxZ + expand;

  let tMin = -Infinity;
  let tMax = Infinity;

  if (Math.abs(dx) < 1e-8) {
    if (ox < eMinX || ox > eMaxX) return 1;
  } else {
    const invD = 1 / dx;
    let t1 = (eMinX - ox) * invD;
    let t2 = (eMaxX - ox) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return 1;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < eMinY || oy > eMaxY) return 1;
  } else {
    const invD = 1 / dy;
    let t1 = (eMinY - oy) * invD;
    let t2 = (eMaxY - oy) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return 1;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < eMinZ || oz > eMaxZ) return 1;
  } else {
    const invD = 1 / dz;
    let t1 = (eMinZ - oz) * invD;
    let t2 = (eMaxZ - oz) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return 1;
  }

  if (tMax < 0 || tMin > 1) {
    return 1;
  }

  if (tMin >= 0) {
    return tMin;
  }

  // Origin is inside the expanded box shell; only clamp if ray points into the wall
  if (!allowInwardWallCheck) {
    return 0;
  }

  const clampX = THREE.MathUtils.clamp(ox, minX, maxX);
  const clampY = THREE.MathUtils.clamp(oy, minY, maxY);
  const clampZ = THREE.MathUtils.clamp(oz, minZ, maxZ);
  const nx = ox - clampX;
  const ny = oy - clampY;
  const nz = oz - clampZ;

  if (nx === 0 && ny === 0 && nz === 0) {
    return 0;
  }

  return nx * dx + ny * dy + nz * dz < 0 ? 0 : 1;
}

function intersectSegmentExpandedCylinder(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cyl: CameraCylinder,
  expand: number,
): number {
  const eMinY = cyl.minY - expand;
  const eMaxY = cyl.maxY + expand;
  const r = cyl.radius + expand;

  let tY0 = -Infinity;
  let tY1 = Infinity;
  if (Math.abs(dy) < 1e-8) {
    if (oy < eMinY || oy > eMaxY) return 1;
  } else {
    const invY = 1 / dy;
    tY0 = (eMinY - oy) * invY;
    tY1 = (eMaxY - oy) * invY;
    if (tY0 > tY1) {
      const tmp = tY0;
      tY0 = tY1;
      tY1 = tmp;
    }
  }

  const rx = ox - cyl.x;
  const rz = oz - cyl.z;
  const a = dx * dx + dz * dz;
  const c = rx * rx + rz * rz - r * r;

  let tCyl0 = -Infinity;
  let tCyl1 = Infinity;
  if (a < 1e-8) {
    if (c > 0) return 1;
  } else {
    const b = 2 * (rx * dx + rz * dz);
    const disc = b * b - 4 * a * c;
    if (disc < 0) return 1;
    const sqrtDisc = Math.sqrt(disc);
    const inv2a = 1 / (2 * a);
    tCyl0 = (-b - sqrtDisc) * inv2a;
    tCyl1 = (-b + sqrtDisc) * inv2a;
  }

  const tEnter = Math.max(tCyl0, tY0);
  const tExit = Math.min(tCyl1, tY1);

  if (tExit < 0 || tEnter > 1 || tEnter > tExit) {
    return 1;
  }

  if (tEnter >= 0) {
    return tEnter;
  }

  // Origin is inside inflated cylinder margin shell; pull only if pointing inward
  if (rx * rx + rz * rz <= cyl.radius * cyl.radius && oy >= cyl.minY && oy <= cyl.maxY) {
    return 0;
  }
  return rx * dx + rz * dz < 0 ? 0 : 1;
}

export class CollisionWorld {
  private readonly circles: CircleCollider[] = [];
  private readonly boxes: BoxCollider[] = [];
  private readonly cameraBoxes: THREE.Box3[] = [];
  private readonly cameraBoxEnabled: boolean[] = [];
  private readonly cameraBoxDynamicId: number[] = [];
  private readonly cameraCylinders: CameraCylinder[] = [];
  private readonly fadeables: FadeableOccluder[] = [];
  private readonly walkableSurfaces: WalkableSurface[] = [];
  private nextDynamicId = 1;

  public addWalkableSurface(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    yOrFn: number | ((x: number, z: number) => number),
    maxStepUp = 0.75,
    overridesWaterClamp = false,
  ): void {
    const getY = typeof yOrFn === 'number' ? (): number => yOrFn : yOrFn;
    this.walkableSurfaces.push({
      minX,
      maxX,
      minZ,
      maxZ,
      getY,
      maxStepUp,
      overridesWaterClamp,
    });
  }

  public getSupportHeight(x: number, z: number, currentY: number): number {
    let bestY = isOnPier(x, z) ? getTerrainHeight(x, z) : getWalkableHeight(x, z);

    for (let i = 0; i < this.walkableSurfaces.length; i += 1) {
      const s = this.walkableSurfaces[i];
      if (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) {
        const sy = s.getY(x, z);
        if (sy <= currentY + s.maxStepUp && sy > bestY) {
          bestY = sy;
        }
      }
    }

    return bestY;
  }

  public isOnWaterBridgeSurface(x: number, z: number, currentY: number): boolean {
    for (let i = 0; i < this.walkableSurfaces.length; i += 1) {
      const s = this.walkableSurfaces[i];
      if (s.overridesWaterClamp && x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) {
        const sy = s.getY(x, z);
        if (sy <= currentY + s.maxStepUp && currentY >= sy - 0.85) {
          return true;
        }
      }
    }
    return false;
  }

  public addCircle(
    x: number,
    z: number,
    radius: number,
    minY = -Infinity,
    maxY = Infinity,
  ): void {
    this.circles.push({ x, z, radius, minY, maxY });
  }

  public addBox(
    cx: number,
    cz: number,
    width: number,
    depth: number,
    rotationY = 0,
    minY = -Infinity,
    maxY = Infinity,
  ): void {
    this.boxes.push({
      cx,
      cz,
      halfW: width * 0.5,
      halfD: depth * 0.5,
      cosRot: Math.cos(rotationY),
      sinRot: Math.sin(rotationY),
      minY,
      maxY,
    });
  }

  public addBox3(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    addCameraOccluder = false,
    useVerticalBounds = false,
  ): void {
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const width = Math.max(0.02, maxX - minX);
    const depth = Math.max(0.02, maxZ - minZ);
    this.addBox(
      cx,
      cz,
      width,
      depth,
      0,
      useVerticalBounds ? minY : -Infinity,
      useVerticalBounds ? maxY : Infinity,
    );
    if (addCameraOccluder) {
      this.addCameraBox(minX, minY, minZ, maxX, maxY, maxZ);
    }
  }

  public addDynamicBox3(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    addCameraOccluder = true,
    useVerticalBounds = true,
  ): number {
    const id = this.nextDynamicId;
    this.nextDynamicId += 1;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const width = Math.max(0.02, maxX - minX);
    const depth = Math.max(0.02, maxZ - minZ);
    this.boxes.push({
      cx,
      cz,
      halfW: width * 0.5,
      halfD: depth * 0.5,
      cosRot: 1,
      sinRot: 0,
      minY: useVerticalBounds ? minY : -Infinity,
      maxY: useVerticalBounds ? maxY : Infinity,
      enabled: true,
      dynamicId: id,
    });
    if (addCameraOccluder) {
      this.cameraBoxes.push(
        new THREE.Box3(
          new THREE.Vector3(minX, minY, minZ),
          new THREE.Vector3(maxX, maxY, maxZ),
        ),
      );
      this.cameraBoxEnabled.push(true);
      this.cameraBoxDynamicId.push(id);
    }
    return id;
  }

  public setDynamicBoxEnabled(dynamicId: number, enabled: boolean): void {
    for (let i = 0; i < this.boxes.length; i += 1) {
      const b = this.boxes[i];
      if (b.dynamicId === dynamicId) {
        b.enabled = enabled;
      }
    }
    for (let i = 0; i < this.cameraBoxDynamicId.length; i += 1) {
      if (this.cameraBoxDynamicId[i] === dynamicId) {
        this.cameraBoxEnabled[i] = enabled;
      }
    }
  }

  public addCameraBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): void {
    this.cameraBoxes.push(
      new THREE.Box3(
        new THREE.Vector3(minX, minY, minZ),
        new THREE.Vector3(maxX, maxY, maxZ),
      ),
    );
    this.cameraBoxEnabled.push(true);
    this.cameraBoxDynamicId.push(-1);
  }

  public addCameraCylinder(
    x: number,
    z: number,
    radius: number,
    minY: number,
    maxY: number,
  ): void {
    this.cameraCylinders.push({ x, z, radius, minY, maxY });
  }

  public addFadeableBox(
    meshes: readonly THREE.Mesh[],
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): void {
    if (meshes.length === 0) return;

    const originalMaterials: THREE.Material[] = [];
    for (let i = 0; i < meshes.length; i += 1) {
      const mat = meshes[i].material;
      originalMaterials.push(Array.isArray(mat) ? mat[0] : mat);
    }

    const centerX = (minX + maxX) * 0.5;
    const centerZ = (minZ + maxZ) * 0.5;
    const broadRadius = Math.hypot((maxX - minX) * 0.5, (maxZ - minZ) * 0.5);

    this.fadeables.push({
      kind: 'box',
      boxMinX: minX,
      boxMinY: minY,
      boxMinZ: minZ,
      boxMaxX: maxX,
      boxMaxY: maxY,
      boxMaxZ: maxZ,
      cylX: centerX,
      cylZ: centerZ,
      cylRadius: broadRadius,
      cylMinY: minY,
      cylMaxY: maxY,
      canopyMinY: maxY + 1,
      canopyRadius: broadRadius,
      centerX,
      centerZ,
      broadRadius,
      meshes: meshes.slice(),
      originalMaterials,
      fadeMaterials: null,
      uniqueFadeClones: null,
      currentOpacity: 1,
      isFaded: false,
    });
  }

  public addFadeableCylinder(
    meshes: readonly THREE.Mesh[],
    x: number,
    z: number,
    radius: number,
    minY: number,
    maxY: number,
    canopyMinY = maxY + 1,
    canopyRadius = radius,
  ): void {
    if (meshes.length === 0) return;

    const originalMaterials: THREE.Material[] = [];
    for (let i = 0; i < meshes.length; i += 1) {
      const mat = meshes[i].material;
      originalMaterials.push(Array.isArray(mat) ? mat[0] : mat);
    }

    const broadRadius = Math.max(radius, canopyRadius);
    this.fadeables.push({
      kind: 'cylinder',
      boxMinX: x - broadRadius,
      boxMinY: minY,
      boxMinZ: z - broadRadius,
      boxMaxX: x + broadRadius,
      boxMaxY: maxY,
      boxMaxZ: z + broadRadius,
      cylX: x,
      cylZ: z,
      cylRadius: radius,
      cylMinY: minY,
      cylMaxY: maxY,
      canopyMinY,
      canopyRadius,
      centerX: x,
      centerZ: z,
      broadRadius,
      meshes: meshes.slice(),
      originalMaterials,
      fadeMaterials: null,
      uniqueFadeClones: null,
      currentOpacity: 1,
      isFaded: false,
    });
  }

  public castCameraSpringArm(
    origin: THREE.Vector3,
    desiredPos: THREE.Vector3,
    margin: number,
  ): number {
    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const dx = desiredPos.x - ox;
    const dy = desiredPos.y - oy;
    const dz = desiredPos.z - oz;

    let bestT = 1;

    for (let i = 0; i < this.cameraBoxes.length; i += 1) {
      if (!this.cameraBoxEnabled[i]) {
        continue;
      }
      const box = this.cameraBoxes[i];
      const hitT = intersectSegmentExpandedBox(
        ox,
        oy,
        oz,
        dx,
        dy,
        dz,
        box.min.x,
        box.min.y,
        box.min.z,
        box.max.x,
        box.max.y,
        box.max.z,
        margin,
        true,
      );
      if (hitT < bestT) {
        bestT = hitT;
      }
    }

    for (let i = 0; i < this.cameraCylinders.length; i += 1) {
      const cyl = this.cameraCylinders[i];
      const hitT = intersectSegmentExpandedCylinder(
        ox,
        oy,
        oz,
        dx,
        dy,
        dz,
        cyl,
        margin,
      );
      if (hitT < bestT) {
        bestT = hitT;
      }
    }

    return bestT;
  }

  public updateCameraOcclusionFade(
    origin: THREE.Vector3,
    cameraPos: THREE.Vector3,
    deltaSeconds: number,
  ): void {
    const dt = Math.min(deltaSeconds, 0.05);
    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const cx = cameraPos.x;
    const cy = cameraPos.y;
    const cz = cameraPos.z;

    const dx = cx - ox;
    const dy = cy - oy;
    const dz = cz - oz;
    const segXzLenSq = dx * dx + dz * dz;

    const midX = (ox + cx) * 0.5;
    const midZ = (oz + cz) * 0.5;
    const halfSegXz = Math.sqrt(segXzLenSq) * 0.5 + CAMERA_PROXIMITY_RADIUS;

    for (let i = 0; i < this.fadeables.length; i += 1) {
      const entry = this.fadeables[i];

      // Broad-phase XZ rejection skips distant props in 3 arithmetic ops
      const maxReach = halfSegXz + entry.broadRadius + SIGHTLINE_CAPSULE_RADIUS;
      const bdx = entry.centerX - midX;
      const bdz = entry.centerZ - midZ;
      if (bdx * bdx + bdz * bdz > maxReach * maxReach) {
        if (entry.isFaded) {
          this.dampAndApplyFade(entry, false, dt);
        }
        continue;
      }

      let occluded = false;
      if (entry.kind === 'box') {
        const hitT = intersectSegmentExpandedBox(
          ox,
          oy,
          oz,
          dx,
          dy,
          dz,
          entry.boxMinX,
          entry.boxMinY,
          entry.boxMinZ,
          entry.boxMaxX,
          entry.boxMaxY,
          entry.boxMaxZ,
          SIGHTLINE_CAPSULE_RADIUS,
          false,
        );
        if (hitT < 1) {
          occluded = true;
        } else {
          // Near-lens proximity check
          const nearX = THREE.MathUtils.clamp(cx, entry.boxMinX, entry.boxMaxX) - cx;
          const nearY = THREE.MathUtils.clamp(cy, entry.boxMinY, entry.boxMaxY) - cy;
          const nearZ = THREE.MathUtils.clamp(cz, entry.boxMinZ, entry.boxMaxZ) - cz;
          if (
            nearX * nearX + nearY * nearY + nearZ * nearZ <=
            CAMERA_PROXIMITY_RADIUS * CAMERA_PROXIMITY_RADIUS
          ) {
            occluded = true;
          }
        }
      } else {
        // Cylinder prop (streetlamps, harbor lantern, palm/canopy trees)
        let tProj = 1;
        if (segXzLenSq > 1e-6) {
          tProj = THREE.MathUtils.clamp(
            ((entry.cylX - ox) * dx + (entry.cylZ - oz) * dz) / segXzLenSq,
            0.02,
            1.0,
          );
        }

        const closestX = ox + dx * tProj;
        const closestY = oy + dy * tProj;
        const closestZ = oz + dz * tProj;

        if (
          closestY >= entry.cylMinY - SIGHTLINE_CAPSULE_RADIUS &&
          closestY <= entry.cylMaxY + SIGHTLINE_CAPSULE_RADIUS
        ) {
          const propRadius =
            closestY >= entry.canopyMinY ? entry.canopyRadius : entry.cylRadius;
          const effR = propRadius + SIGHTLINE_CAPSULE_RADIUS;
          const distSq =
            (closestX - entry.cylX) * (closestX - entry.cylX) +
            (closestZ - entry.cylZ) * (closestZ - entry.cylZ);
          if (distSq <= effR * effR) {
            occluded = true;
          }
        }

        if (
          !occluded &&
          cy >= entry.cylMinY - CAMERA_PROXIMITY_RADIUS &&
          cy <= entry.cylMaxY + CAMERA_PROXIMITY_RADIUS
        ) {
          const camPropRadius =
            cy >= entry.canopyMinY ? entry.canopyRadius : entry.cylRadius;
          const proxR = camPropRadius + CAMERA_PROXIMITY_RADIUS;
          const camDistSq =
            (cx - entry.cylX) * (cx - entry.cylX) +
            (cz - entry.cylZ) * (cz - entry.cylZ);
          if (camDistSq <= proxR * proxR) {
            occluded = true;
          }
        }
      }

      if (occluded || entry.isFaded) {
        this.dampAndApplyFade(entry, occluded, dt);
      }
    }
  }

  public clear(): void {
    for (let i = 0; i < this.fadeables.length; i += 1) {
      const entry = this.fadeables[i];
      if (entry.isFaded) {
        for (let m = 0; m < entry.meshes.length; m += 1) {
          entry.meshes[m].material = entry.originalMaterials[m];
        }
      }
      if (entry.uniqueFadeClones) {
        for (let c = 0; c < entry.uniqueFadeClones.length; c += 1) {
          entry.uniqueFadeClones[c].dispose();
        }
      }
    }

    this.circles.length = 0;
    this.boxes.length = 0;
    this.cameraBoxes.length = 0;
    this.cameraBoxEnabled.length = 0;
    this.cameraBoxDynamicId.length = 0;
    this.cameraCylinders.length = 0;
    this.fadeables.length = 0;
    this.walkableSurfaces.length = 0;
    this.nextDynamicId = 1;
  }

  public resolvePlayerPosition(
    prevX: number,
    prevZ: number,
    target: THREE.Vector3,
    playerRadius: number,
  ): void {
    let desiredX = target.x;
    let desiredZ = target.z;
    const desiredR = Math.hypot(desiredX, desiredZ);
    if (desiredR > OFFSHORE_HARD_RADIUS && desiredR > 1e-4) {
      const s = OFFSHORE_HARD_RADIUS / desiredR;
      desiredX *= s;
      desiredZ *= s;
    }

    // Continuous sub-stepped circle & OBB slide resolution (prevents sprinting tunneling)
    const moveDist = Math.hypot(desiredX - prevX, desiredZ - prevZ);
    const subSteps = Math.max(1, Math.min(8, Math.ceil(moveDist / 0.12)));
    const stepX = (desiredX - prevX) / subSteps;
    const stepZ = (desiredZ - prevZ) / subSteps;

    target.x = prevX;
    target.z = prevZ;
    for (let s = 0; s < subSteps; s += 1) {
      target.x += stepX;
      target.z += stepZ;
      for (let iter = 0; iter < 3; iter += 1) {
        this.resolveObstaclesPass(target, playerRadius);
      }
    }
  }

  public resolveBoatObstacles(target: THREE.Vector3, boatRadius: number): boolean {
    const startX = target.x;
    const startZ = target.z;

    // 1. Keep motorboat hull cleanly outside Harbor Pier footprint (smooth slide along sides/end)
    const pierMinX = PIER_BOUNDS.minX - boatRadius;
    const pierMaxX = PIER_BOUNDS.maxX + boatRadius;
    const pierMinZ = PIER_BOUNDS.startZ - boatRadius;
    const pierMaxZ = PIER_BOUNDS.endZ + boatRadius;
    if (
      target.x > pierMinX &&
      target.x < pierMaxX &&
      target.z > pierMinZ &&
      target.z < pierMaxZ
    ) {
      const dLeft = target.x - pierMinX;
      const dRight = pierMaxX - target.x;
      const dStart = target.z - pierMinZ;
      const dEnd = pierMaxZ - target.z;
      const minPen = Math.min(dLeft, dRight, dStart, dEnd);
      if (minPen === dLeft) {
        target.x = pierMinX;
      } else if (minPen === dRight) {
        target.x = pierMaxX;
      } else if (minPen === dStart) {
        target.z = pierMinZ;
      } else {
        target.z = pierMaxZ;
      }
    }

    // 2. Slide smoothly around shoreline boulders and Shipwreck Cove hull
    for (let iter = 0; iter < 2; iter += 1) {
      this.resolveObstaclesPass(target, boatRadius);
    }

    const dx = target.x - startX;
    const dz = target.z - startZ;
    return dx * dx + dz * dz > 1e-6;
  }

  public resolveRoverObstacles(
    prevX: number,
    prevZ: number,
    target: THREE.Vector3,
    roverRadius: number,
  ): boolean {
    let desiredX = target.x;
    let desiredZ = target.z;
    const desiredR = Math.hypot(desiredX, desiredZ);
    if (desiredR > OFFSHORE_HARD_RADIUS && desiredR > 1e-4) {
      const s = OFFSHORE_HARD_RADIUS / desiredR;
      desiredX *= s;
      desiredZ *= s;
    }

    const moveDist = Math.hypot(desiredX - prevX, desiredZ - prevZ);
    const subSteps = Math.max(1, Math.min(6, Math.ceil(moveDist / 0.25)));
    const stepX = (desiredX - prevX) / subSteps;
    const stepZ = (desiredZ - prevZ) / subSteps;

    target.x = prevX;
    target.z = prevZ;
    for (let s = 0; s < subSteps; s += 1) {
      target.x += stepX;
      target.z += stepZ;
      for (let iter = 0; iter < 3; iter += 1) {
        this.resolveObstaclesPass(target, roverRadius);
      }
    }

    const dx = target.x - desiredX;
    const dz = target.z - desiredZ;
    return dx * dx + dz * dz > 1e-6;
  }

  public hasHorizontalObstacle(
    x: number,
    z: number,
    clearance: number,
    refY?: number,
  ): boolean {
    for (let i = 0; i < this.circles.length; i += 1) {
      const c = this.circles[i];
      if (refY !== undefined && (refY + 1.65 <= c.minY || refY >= c.maxY)) {
        continue;
      }
      const dx = x - c.x;
      const dz = z - c.z;
      const minDist = c.radius + clearance;
      if (dx * dx + dz * dz < minDist * minDist) {
        return true;
      }
    }

    const clearanceSq = clearance * clearance;
    for (let i = 0; i < this.boxes.length; i += 1) {
      const b = this.boxes[i];
      if (b.enabled === false) {
        continue;
      }
      if (refY !== undefined && (refY + 1.65 <= b.minY || refY >= b.maxY)) {
        continue;
      }
      const dx = x - b.cx;
      const dz = z - b.cz;
      const lx = dx * b.cosRot - dz * b.sinRot;
      const lz = dx * b.sinRot + dz * b.cosRot;
      const clampedX = THREE.MathUtils.clamp(lx, -b.halfW, b.halfW);
      const clampedZ = THREE.MathUtils.clamp(lz, -b.halfD, b.halfD);
      const diffX = lx - clampedX;
      const diffZ = lz - clampedZ;
      if (diffX * diffX + diffZ * diffZ < clearanceSq) {
        return true;
      }
    }

    return false;
  }

  private dampAndApplyFade(
    entry: FadeableOccluder,
    occluded: boolean,
    dt: number,
  ): void {
    const targetOpacity = occluded ? FADE_OPACITY_TARGET : 1.0;
    const speed = occluded ? 15.0 : 9.0;
    entry.currentOpacity = THREE.MathUtils.damp(
      entry.currentOpacity,
      targetOpacity,
      speed,
      dt,
    );

    if (entry.currentOpacity < 0.995) {
      if (!entry.fadeMaterials || !entry.uniqueFadeClones) {
        const uniqueOriginals: THREE.Material[] = [];
        const uniqueClones: THREE.Material[] = [];
        const perMeshClones: THREE.Material[] = [];

        for (let m = 0; m < entry.originalMaterials.length; m += 1) {
          const orig = entry.originalMaterials[m];
          const existingIdx = uniqueOriginals.indexOf(orig);
          if (existingIdx !== -1) {
            perMeshClones.push(uniqueClones[existingIdx]);
          } else {
            const clone = orig.clone();
            clone.transparent = true;
            clone.depthWrite = false;
            clone.needsUpdate = true;
            uniqueOriginals.push(orig);
            uniqueClones.push(clone);
            perMeshClones.push(clone);
          }
        }

        entry.fadeMaterials = perMeshClones;
        entry.uniqueFadeClones = uniqueClones;
      }

      if (!entry.isFaded) {
        for (let m = 0; m < entry.meshes.length; m += 1) {
          entry.meshes[m].material = entry.fadeMaterials[m];
        }
        entry.isFaded = true;
      }

      for (let c = 0; c < entry.uniqueFadeClones.length; c += 1) {
        entry.uniqueFadeClones[c].opacity = entry.currentOpacity;
      }
    } else if (entry.isFaded) {
      entry.currentOpacity = 1.0;
      for (let m = 0; m < entry.meshes.length; m += 1) {
        entry.meshes[m].material = entry.originalMaterials[m];
      }
      entry.isFaded = false;
    } else {
      entry.currentOpacity = 1.0;
    }
  }

  private resolveObstaclesPass(target: THREE.Vector3, playerRadius: number): void {
    for (let i = 0; i < this.circles.length; i += 1) {
      const c = this.circles[i];
      if (target.y + 1.65 <= c.minY || target.y >= c.maxY) {
        continue;
      }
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
      if (b.enabled === false) {
        continue;
      }
      if (target.y + 1.65 <= b.minY || target.y >= b.maxY) {
        continue;
      }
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
}
