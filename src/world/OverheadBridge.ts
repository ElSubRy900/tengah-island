import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from './GeometryUtils';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import {
  OVERHEAD_BRIDGE_POS,
  STREET_BOUNDS,
  TOWN_ELEVATION,
} from './Terrain';
import type { RoofShelterBounds, WetSurfaceSpec } from './WeatherSystem';

export class OverheadBridge {
  public readonly group = new THREE.Group();
  public readonly roofShelters: RoofShelterBounds[] = [];
  public readonly wetSurfaces: WetSurfaceSpec[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly lampMat: THREE.MeshStandardMaterial;

  constructor(collisionWorld: CollisionWorld, textures: ProceduralTextureLibrary) {
    this.group.name = 'SingaporeOverheadPedestrianBridge';

    const deckY = OVERHEAD_BRIDGE_POS.deckY;
    const canopyY = OVERHEAD_BRIDGE_POS.canopyY;
    const minX = OVERHEAD_BRIDGE_POS.minX;
    const maxX = OVERHEAD_BRIDGE_POS.maxX;
    const minZ = OVERHEAD_BRIDGE_POS.minZ;
    const maxZ = OVERHEAD_BRIDGE_POS.maxZ;
    const centerZ = OVERHEAD_BRIDGE_POS.centerZ;
    const stairEndZ = OVERHEAD_BRIDGE_POS.stairEndZ;
    const sidewalkY = STREET_BOUNDS.sidewalkY;
    const spanX = maxX - minX;
    const widthZ = maxZ - minZ;

    const concreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd4cfc4,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.9,
        metalness: 0.02,
      }),
    );

    const deckWalkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb0aba0,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.92,
        metalness: 0.02,
      }),
    );

    const tealSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x24625d,
        roughness: 0.48,
        metalness: 0.42,
      }),
    );

    const handrailMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd8ddd8,
        roughness: 0.34,
        metalness: 0.65,
      }),
    );

    const canopyRoofMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2b6e67,
        roughness: 0.62,
        metalness: 0.24,
      }),
    );

    const canopyUnderMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe8e2d4,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.03,
        side: THREE.FrontSide,
      }),
    );

    const planterLeafMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x45793a,
        roughness: 0.88,
        envMapIntensity: 0.06,
      }),
    );

    const bougainvilleaMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc9426c,
        roughness: 0.78,
        envMapIntensity: 0.06,
      }),
    );

    this.lampMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffefd2,
        emissive: 0xffc97e,
        emissiveIntensity: 0.75,
        roughness: 0.3,
        envMapIntensity: 0.03,
      }),
    );

    this.wetSurfaces.push(
      {
        material: deckWalkMat,
        dryRoughness: 0.92,
        wetRoughness: 0.48,
        dryEnvMapIntensity: 0.2,
        wetEnvMapIntensity: 0.45,
        dryColorHex: 0xb0aba0,
        wetColorHex: 0x8d8980,
      },
      {
        material: canopyRoofMat,
        dryRoughness: 0.62,
        wetRoughness: 0.24,
        dryMetalness: 0.24,
        wetMetalness: 0.34,
        dryEnvMapIntensity: 0.28,
        wetEnvMapIntensity: 0.72,
        dryColorHex: 0x2b6e67,
        wetColorHex: 0x1a4b45,
      },
    );

    const dummy = new THREE.Object3D();
    const concreteParts: THREE.BufferGeometry[] = [];
    const deckParts: THREE.BufferGeometry[] = [];
    const tealParts: THREE.BufferGeometry[] = [];
    const railParts: THREE.BufferGeometry[] = [];
    const canopyParts: THREE.BufferGeometry[] = [];
    const leafParts: THREE.BufferGeometry[] = [];
    const flowerParts: THREE.BufferGeometry[] = [];
    const lampParts: THREE.BufferGeometry[] = [];

    // 1. Main High Span Deck Slab (soffit y = 6.90m -> ~4.82m clearance above roadY = 2.08m!)
    const mainSlab = new THREE.BoxGeometry(spanX, 0.28, widthZ);
    mainSlab.translate(0, deckY - 0.14, centerZ);
    concreteParts.push(mainSlab);

    const deckStrip = new THREE.BoxGeometry(spanX - 0.14, 0.04, widthZ - 0.24);
    deckStrip.translate(0, deckY - 0.015, centerZ);
    deckParts.push(deckStrip);

    // Side parapet fascia beams flanking the road span
    for (const sideZ of [minZ + 0.08, maxZ - 0.08]) {
      const fascia = new THREE.BoxGeometry(spanX, 0.42, 0.16);
      fascia.translate(0, deckY - 0.08, sideZ);
      concreteParts.push(fascia);
    }

    // 4 concrete support columns seated outside sidewalks (|x| = 6.35m, 100% clear of road & walking lane)
    const colH = deckY - 0.16 - TOWN_ELEVATION;
    const colGeo = new THREE.CylinderGeometry(0.22, 0.26, colH, 10);
    for (const px of [-6.35, 6.35]) {
      for (const pz of [minZ + 0.35, maxZ - 0.35]) {
        dummy.position.set(px, TOWN_ELEVATION + colH * 0.5, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pushTransformedPart(concreteParts, colGeo, dummy.matrix);
        collisionWorld.addCircle(px, pz, 0.28, TOWN_ELEVATION, deckY);
      }
    }
    colGeo.dispose();

    // 2. Signature Singapore Bougainvillea Planter Troughs flanking road span
    for (const side of [-1, 1] as const) {
      const troughZ = centerZ + side * (widthZ * 0.5 + 0.24);
      const trough = new THREE.BoxGeometry(9.6, 0.34, 0.36);
      trough.translate(0, deckY + 0.18, troughZ);
      concreteParts.push(trough);

      const leafBush = new THREE.DodecahedronGeometry(0.26, 0);
      const bloomCluster = new THREE.DodecahedronGeometry(0.14, 0);
      for (let k = 0; k < 14; k += 1) {
        const bx = -4.2 + (k / 13) * 8.4;
        dummy.position.set(bx, deckY + 0.44, troughZ);
        dummy.rotation.set(0.2 * (k % 3), k * 0.85, 0.15);
        dummy.scale.set(1.25, 0.72, 0.9);
        dummy.updateMatrix();
        pushTransformedPart(leafParts, leafBush, dummy.matrix);

        if (k % 2 === 0) {
          dummy.position.set(bx + 0.12, deckY + 0.54, troughZ + side * 0.06);
          dummy.scale.set(1.1, 0.85, 1.0);
          dummy.updateMatrix();
          pushTransformedPart(flowerParts, bloomCluster, dummy.matrix);
        }
      }
      leafBush.dispose();
      bloomCluster.dispose();
    }

    // 3. Upper Deck Safety Railings & Portal Canopy Columns
    const addHorizontalRailing = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      yBase: number,
    ): void => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      const yaw = Math.atan2(dx, dz);
      const railH = 1.08;

      const topBar = new THREE.BoxGeometry(0.08, 0.06, len + 0.06);
      dummy.position.set((x0 + x1) * 0.5, yBase + railH, (z0 + z1) * 0.5);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(railParts, topBar, dummy.matrix);
      topBar.dispose();

      const midBar = new THREE.BoxGeometry(0.05, 0.045, len + 0.04);
      dummy.position.set((x0 + x1) * 0.5, yBase + 0.62, (z0 + z1) * 0.5);
      dummy.updateMatrix();
      pushTransformedPart(railParts, midBar, dummy.matrix);
      midBar.dispose();

      const postCount = Math.max(3, Math.round(len / 0.55) + 1);
      const picketGeo = new THREE.BoxGeometry(0.04, railH - 0.1, 0.04);
      for (let i = 0; i < postCount; i += 1) {
        const t = i / (postCount - 1);
        dummy.position.set(x0 + dx * t, yBase + 0.08 + (railH - 0.1) * 0.5, z0 + dz * t);
        dummy.updateMatrix();
        pushTransformedPart(railParts, picketGeo, dummy.matrix);
      }
      picketGeo.dispose();
    };

    // Upper deck perimeter railings (leaving South x=-8.5..-6.5 and x=6.5..8.5 open for staircases)
    addHorizontalRailing(minX + 0.08, minZ + 0.08, maxX - 0.08, minZ + 0.08, deckY);
    addHorizontalRailing(-6.5, maxZ - 0.08, 6.5, maxZ - 0.08, deckY);
    addHorizontalRailing(minX + 0.08, minZ + 0.08, minX + 0.08, maxZ - 0.08, deckY);
    addHorizontalRailing(maxX - 0.08, minZ + 0.08, maxX - 0.08, maxZ - 0.08, deckY);

    // Height-bounded upper deck railing Box3 colliders (zero effect below deckY)
    collisionWorld.addBox3(minX - 0.08, deckY, minZ - 0.08, maxX + 0.08, deckY + 1.45, minZ + 0.2, false, true);
    collisionWorld.addBox3(-6.52, deckY, maxZ - 0.2, 6.52, deckY + 1.45, maxZ + 0.08, false, true);
    collisionWorld.addBox3(minX - 0.1, deckY, minZ - 0.08, minX + 0.16, deckY + 1.45, maxZ + 0.08, false, true);
    collisionWorld.addBox3(maxX - 0.16, deckY, minZ - 0.08, maxX + 0.1, deckY + 1.45, maxZ + 0.08, false, true);

    // 4. Dual Accessible Side Staircases (West x=-8.5..-6.5, East x=6.5..8.5, z=29.4..38.8)
    const stairRun = stairEndZ - maxZ; // 9.4m
    const stairRise = deckY - sidewalkY; // 4.96m
    const stepCount = 24;
    const stepDepth = stairRun / stepCount;
    const stepRise = stairRise / stepCount;
    const stairHyp = Math.hypot(stairRun, stairRise);
    const stairPitch = Math.atan2(stairRise, stairRun);
    const stepGeo = new THREE.BoxGeometry(2.0, stepRise + 0.06, stepDepth + 0.06);

    for (const side of [-1, 1] as const) {
      const stairCX = side * 7.5;
      const innerEdgeX = side * 6.54;
      const outerEdgeX = side * 8.46;

      // 24 staircase treads
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      for (let s = 0; s < stepCount; s += 1) {
        const t = (s + 0.5) / stepCount;
        const sy = deckY - (s + 0.5) * stepRise;
        const sz = maxZ + t * stairRun;
        dummy.position.set(stairCX, sy - 0.03, sz);
        dummy.updateMatrix();
        pushTransformedPart(deckParts, stepGeo, dummy.matrix);
      }

      // Sloped structural concrete stringers flanking treads
      const stringerGeo = new THREE.BoxGeometry(0.18, 0.36, stairHyp + 0.35);
      for (const sx of [innerEdgeX, outerEdgeX]) {
        dummy.position.set(sx, (deckY + sidewalkY) * 0.5 - 0.16, (maxZ + stairEndZ) * 0.5);
        dummy.rotation.set(stairPitch, 0, 0);
        dummy.updateMatrix();
        pushTransformedPart(concreteParts, stringerGeo, dummy.matrix);
      }
      stringerGeo.dispose();

      // Sloped metal handrails & balusters on both sides of staircase
      const slopedRailGeo = new THREE.BoxGeometry(0.065, 0.055, stairHyp + 0.3);
      for (const sx of [innerEdgeX, outerEdgeX]) {
        dummy.position.set(sx, (deckY + sidewalkY) * 0.5 + 1.02, (maxZ + stairEndZ) * 0.5);
        dummy.rotation.set(stairPitch, 0, 0);
        dummy.updateMatrix();
        pushTransformedPart(railParts, slopedRailGeo, dummy.matrix);

        const postGeo = new THREE.BoxGeometry(0.045, 1.04, 0.045);
        dummy.rotation.set(0, 0, 0);
        for (let p = 0; p <= 8; p += 1) {
          const pt = p / 8;
          const py = THREE.MathUtils.lerp(deckY, sidewalkY, pt);
          const pz = THREE.MathUtils.lerp(maxZ, stairEndZ, pt);
          dummy.position.set(sx, py + 0.5, pz);
          dummy.updateMatrix();
          pushTransformedPart(railParts, postGeo, dummy.matrix);
        }
        postGeo.dispose();
      }
      slopedRailGeo.dispose();

      // Height-bounded staircase handrail colliders (4 stepped segments per edge)
      for (let seg = 0; seg < 4; seg += 1) {
        const t0 = seg / 4;
        const t1 = (seg + 1) / 4;
        const z0 = THREE.MathUtils.lerp(maxZ, stairEndZ, t0);
        const z1 = THREE.MathUtils.lerp(maxZ, stairEndZ, t1);
        const yHigh = THREE.MathUtils.lerp(deckY, sidewalkY, t0);
        const yLow = THREE.MathUtils.lerp(deckY, sidewalkY, t1);
        for (const sx of [innerEdgeX, outerEdgeX]) {
          collisionWorld.addBox3(
            sx - 0.1,
            yLow - 0.1,
            z0,
            sx + 0.1,
            yHigh + 1.4,
            z1,
            false,
            true,
          );
        }
      }

      // Ground sidewalk apron landing connecting stair foot seamlessly into South Avenue sidewalk
      const apronMinX = side < 0 ? -8.6 : 6.1;
      const apronMaxX = side < 0 ? -6.1 : 8.6;
      const apronPlinth = new THREE.BoxGeometry(apronMaxX - apronMinX, 0.56, 1.5);
      apronPlinth.translate((apronMinX + apronMaxX) * 0.5, sidewalkY - 0.28, stairEndZ + 0.7);
      concreteParts.push(apronPlinth);

      collisionWorld.addWalkableSurface(
        apronMinX - 0.05,
        apronMaxX + 0.05,
        stairEndZ - 0.05,
        stairEndZ + 1.5,
        sidewalkY,
        0.75,
      );

      // Walkable sloped stair surface
      const stairMinX = Math.min(innerEdgeX, outerEdgeX) - 0.1;
      const stairMaxX = Math.max(innerEdgeX, outerEdgeX) + 0.1;
      collisionWorld.addWalkableSurface(
        stairMinX,
        stairMaxX,
        maxZ - 0.05,
        stairEndZ + 0.15,
        (_x: number, z: number) => {
          const t = THREE.MathUtils.clamp((stairEndZ - z) / stairRun, 0, 1);
          return sidewalkY + t * stairRise;
        },
        0.85,
      );

      // Under-stair base solid blocks safely >0.25m below stair treads so ground players don't walk under low wedge
      collisionWorld.addBox3(
        stairMinX,
        TOWN_ELEVATION,
        maxZ,
        stairMaxX,
        5.2,
        maxZ + 3.2,
        false,
        true,
      );
      collisionWorld.addBox3(
        stairMinX,
        TOWN_ELEVATION,
        maxZ + 3.2,
        stairMaxX,
        3.6,
        maxZ + 6.2,
        false,
        true,
      );

      // Sloped rain-proof canopy roof over each staircase
      const stairCanopyH = canopyY - deckY; // ~2.67m headroom
      const stairRoofPanel = new THREE.BoxGeometry(2.45, 0.1, stairHyp + 0.55);
      dummy.position.set(stairCX, (deckY + sidewalkY) * 0.5 + stairCanopyH + 0.15, (maxZ + stairEndZ) * 0.5);
      dummy.rotation.set(stairPitch, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(canopyParts, stairRoofPanel, dummy.matrix);
      stairRoofPanel.dispose();

      // Stair canopy support posts & light strips
      const stairPostGeo = new THREE.BoxGeometry(0.11, stairCanopyH + 0.18, 0.11);
      dummy.rotation.set(0, 0, 0);
      for (const pt of [0.35, 0.72, 0.98]) {
        const py = THREE.MathUtils.lerp(deckY, sidewalkY, pt);
        const pz = THREE.MathUtils.lerp(maxZ, stairEndZ, pt);
        for (const sx of [innerEdgeX, outerEdgeX]) {
          dummy.position.set(sx, py + (stairCanopyH + 0.18) * 0.5, pz);
          dummy.updateMatrix();
          pushTransformedPart(tealParts, stairPostGeo, dummy.matrix);
        }
      }
      stairPostGeo.dispose();

      const stairLightStrip = new THREE.BoxGeometry(0.18, 0.04, stairHyp * 0.8);
      dummy.position.set(stairCX, (deckY + sidewalkY) * 0.5 + stairCanopyH + 0.07, (maxZ + stairEndZ) * 0.5);
      dummy.rotation.set(stairPitch, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(lampParts, stairLightStrip, dummy.matrix);
      stairLightStrip.dispose();
    }
    stepGeo.dispose();

    // 5. Overhead Main Span Portal Frames + Arched Rain-Proof Canopy Roof + Warm LED Strips
    const portalH = canopyY - deckY;
    const portalPostGeo = new THREE.BoxGeometry(0.13, portalH + 0.2, 0.13);
    const roofRibGeo = new THREE.BoxGeometry(0.12, 0.12, widthZ + 0.7);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);

    for (const px of [-8.38, -4.5, 0, 4.5, 8.38]) {
      for (const pz of [minZ + 0.09, maxZ - 0.09]) {
        // Leave South stair entrance opening at ±7.5 clear; portal posts at ±8.38, ±4.5, 0
        dummy.position.set(px, deckY + (portalH + 0.2) * 0.5, pz);
        dummy.updateMatrix();
        pushTransformedPart(tealParts, portalPostGeo, dummy.matrix);
      }
      dummy.position.set(px, canopyY + 0.12, centerZ);
      dummy.updateMatrix();
      pushTransformedPart(tealParts, roofRibGeo, dummy.matrix);
    }
    portalPostGeo.dispose();
    roofRibGeo.dispose();

    // Longitudinal teal eaves beams
    const eaveBeamGeo = new THREE.BoxGeometry(spanX + 0.6, 0.14, 0.12);
    for (const pz of [minZ - 0.24, maxZ + 0.24]) {
      dummy.position.set(0, canopyY + 0.06, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(tealParts, eaveBeamGeo, dummy.matrix);
    }
    eaveBeamGeo.dispose();

    // Pitched double-slope tropical canopy roof panels over upper bridge deck
    const halfSlopeDepth = (widthZ + 0.85) * 0.54;
    const canopySlopeGeo = new THREE.BoxGeometry(spanX + 0.8, 0.1, halfSlopeDepth);
    for (const side of [-1, 1] as const) {
      dummy.position.set(0, canopyY + 0.28, centerZ + side * (halfSlopeDepth * 0.46));
      dummy.rotation.set(side * 0.24, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(canopyParts, canopySlopeGeo, dummy.matrix);
    }
    canopySlopeGeo.dispose();

    const ridgeCap = new THREE.BoxGeometry(spanX + 0.84, 0.12, 0.26);
    ridgeCap.translate(0, canopyY + 0.5, centerZ);
    canopyParts.push(ridgeCap);

    // Matte cream underside ceiling under canopy (envMapIntensity = 0.03)
    const underGeo = this.trackGeo(new THREE.PlaneGeometry(spanX + 0.4, widthZ + 0.4));
    underGeo.rotateX(Math.PI / 2);
    const underMesh = new THREE.Mesh(underGeo, canopyUnderMat);
    underMesh.position.set(0, canopyY + 0.14, centerZ);
    this.group.add(underMesh);

    // Recessed warm ceiling LED strip bars (zero PointLights!)
    const mainLedBase = new THREE.BoxGeometry(2.6, 0.04, 0.2);
    dummy.rotation.set(0, 0, 0);
    for (const lx of [-5.2, 0, 5.2]) {
      dummy.position.set(lx, canopyY + 0.11, centerZ);
      dummy.updateMatrix();
      pushTransformedPart(lampParts, mainLedBase, dummy.matrix);
    }
    mainLedBase.dispose();

    // Register upper walkable deck surface + camera occluders (ONLY above y = 6.86m -> 4.8m road clearance!)
    collisionWorld.addWalkableSurface(minX - 0.05, maxX + 0.05, minZ - 0.05, maxZ + 0.05, deckY, 0.85);
    collisionWorld.addCameraBox(minX - 0.1, deckY - 0.32, minZ - 0.1, maxX + 0.1, deckY + 0.04, maxZ + 0.1);
    collisionWorld.addCameraBox(minX - 0.35, canopyY - 0.05, minZ - 0.45, maxX + 0.35, canopyY + 0.65, maxZ + 0.45);

    // Commit merged geometry batches
    const addBatch = (
      parts: THREE.BufferGeometry[],
      mat: THREE.Material,
      keepUv: boolean,
      castShadow: boolean,
    ): void => {
      if (parts.length === 0) return;
      const m = new THREE.Mesh(
        this.trackGeo(mergeAndDisposeParts(parts, { keepUv })),
        mat,
      );
      m.castShadow = castShadow;
      m.receiveShadow = true;
      this.group.add(m);
    };

    addBatch(concreteParts, concreteMat, true, true);
    addBatch(deckParts, deckWalkMat, true, true);
    addBatch(tealParts, tealSteelMat, false, true);
    addBatch(railParts, handrailMat, false, false);
    addBatch(canopyParts, canopyRoofMat, false, true);
    addBatch(leafParts, planterLeafMat, false, false);
    addBatch(flowerParts, bougainvilleaMat, false, false);
    addBatch(lampParts, this.lampMat, false, false);

    // 6. Register Rain-Proof Overhead Shelters in WeatherSystem (upper deck & both stairs stay dry!)
    this.roofShelters.push(
      {
        id: 'overhead_bridge_deck',
        minX: minX - 0.4,
        maxX: maxX + 0.4,
        minZ: minZ - 0.4,
        maxZ: maxZ + 0.4,
        minY: 2.0,
        roofY: canopyY + 0.55,
      },
      {
        id: 'overhead_bridge_stair_west',
        minX: -8.75,
        maxX: -6.25,
        minZ: maxZ,
        maxZ: stairEndZ + 0.3,
        minY: 2.0,
        roofY: canopyY,
      },
      {
        id: 'overhead_bridge_stair_east',
        minX: 6.25,
        maxX: 8.75,
        minZ: maxZ,
        maxZ: stairEndZ + 0.3,
        minY: 2.0,
        roofY: canopyY,
      },
    );
  }

  public update(elapsedSeconds: number, lampFactor: number): void {
    const lf = THREE.MathUtils.clamp(lampFactor, 0, 1);
    const pulse = 0.97 + 0.03 * Math.sin(elapsedSeconds * 2.2);
    this.lampMat.emissiveIntensity = THREE.MathUtils.lerp(0.35, 1.35, lf) * pulse;
  }

  public dispose(): void {
    this.group.removeFromParent();
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.roofShelters.length = 0;
    this.wetSurfaces.length = 0;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }
}
