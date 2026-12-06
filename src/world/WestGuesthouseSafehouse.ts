import * as THREE from 'three';
import type { SeatAnchor } from '../gameplay/SeatSystem';
import type { CollisionWorld } from './CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from './GeometryUtils';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import { SAFEHOUSE_POS, TOWN_ELEVATION } from './Terrain';
import type { RoofShelterBounds, WetSurfaceSpec } from './WeatherSystem';

export const SAFEHOUSE_KEYCARD_POS = {
  x: -37.2,
  y: 3.28,
  z: 13.05,
} as const;

export const SAFEHOUSE_BED_POS = {
  x: -39.5,
  y: 5.84,
  z: 13.95,
} as const;

export const SAFEHOUSE_SWITCH_POS = {
  x: -38.35,
  y: 7.12,
  z: 7.78,
} as const;

const MIN_X = -41.4;
const MAX_X = -31.0;
const MIN_Z = 7.4;
const MAX_Z = 15.8;
const CX = (MIN_X + MAX_X) * 0.5;
const CZ = (MIN_Z + MAX_Z) * 0.5;
const WALL_T = 0.34;

const FLOOR1_Y = 2.24;
const CEILING1_Y = 5.54;
const FLOOR2_Y = 5.84;
const CEILING2_Y = 9.14;

export class WestGuesthouseSafehouse {
  public readonly group = new THREE.Group();
  public readonly roofShelters: RoofShelterBounds[] = [];
  public readonly wetSurfaces: WetSurfaceSpec[] = [];
  public readonly seatAnchors: SeatAnchor[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly keycardGroup: THREE.Group;
  private readonly keycardRingMat: THREE.MeshBasicMaterial;
  private readonly switchRockerMesh: THREE.Mesh;
  private readonly switchLedMat: THREE.MeshStandardMaterial;

  private readonly lampMat: THREE.MeshStandardMaterial;
  private readonly ceiling1Mat: THREE.MeshStandardMaterial;
  private readonly ceiling2Mat: THREE.MeshStandardMaterial;
  private readonly upperLitWindowMat: THREE.MeshStandardMaterial;
  private readonly floorGlowMat: THREE.MeshBasicMaterial;
  private readonly floorGlowMeshes: THREE.Mesh[] = [];

  private lightsOnTarget = true;
  private lightsLevel = 1.0;
  private keycardVisible = true;

  private readonly ceiling1BaseColor = new THREE.Color(0xdfd3be);
  private readonly ceiling1OffColor = new THREE.Color(0xb8ad9b);
  private readonly ceiling2BaseColor = new THREE.Color(0xe6dbc6);
  private readonly ceiling2OffColor = new THREE.Color(0xafa492);

  constructor(collisionWorld: CollisionWorld, textures: ProceduralTextureLibrary) {
    this.group.name = 'WestGuesthouseSafehouse';

    // Exterior & Structural Materials
    const stuccoMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9cb3ab,
        map: textures.plasterWeathered.map,
        roughnessMap: textures.plasterWeathered.roughnessMap,
        roughness: 0.95,
        envMapIntensity: 0.03,
      }),
    );

    const interiorWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe9dec8,
        map: textures.plasterStucco.map,
        roughnessMap: textures.plasterStucco.roughnessMap,
        roughness: 0.94,
        envMapIntensity: 0.03,
      }),
    );

    const creamTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dac4,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.92,
        envMapIntensity: 0.03,
      }),
    );

    const timberFloorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x876242,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.94,
        envMapIntensity: 0.03,
      }),
    );

    const darkWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x523926,
        map: textures.pierTimber.map,
        roughnessMap: textures.pierTimber.roughnessMap,
        roughness: 0.9,
        envMapIntensity: 0.03,
      }),
    );

    const shutterMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5f4232,
        roughness: 0.86,
        envMapIntensity: 0.03,
      }),
    );

    const roofClayMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6f4335,
        roughness: 0.82,
        envMapIntensity: 0.03,
      }),
    );

    this.wetSurfaces.push({
      material: roofClayMat,
      dryRoughness: 0.82,
      wetRoughness: 0.4,
      dryMetalness: 0.0,
      wetMetalness: 0.04,
      dryEnvMapIntensity: 0.03,
      wetEnvMapIntensity: 0.14,
      dryColorHex: 0x6f4335,
      wetColorHex: 0x512e23,
    });

    const cushionSageMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b675e,
        roughness: 0.92,
        envMapIntensity: 0.03,
      }),
    );

    const linenCreamMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xece3d2,
        roughness: 0.94,
        envMapIntensity: 0.03,
      }),
    );

    const blanketMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa3543d,
        roughness: 0.92,
        envMapIntensity: 0.03,
      }),
    );

    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd4a957,
        roughness: 0.36,
        metalness: 0.72,
        envMapIntensity: 0.08,
      }),
    );

    const darkGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b1d22,
        roughness: 0.4,
        envMapIntensity: 0.03,
      }),
    );

    // Dedicated separate THREE.FrontSide matte ceilings (envMapIntensity = 0.03)
    // Ensures 2nd-floor light glow NEVER bleeds downstairs onto 1st-floor ceiling
    this.ceiling1Mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdfd3be,
        emissive: 0xffe0b2,
        emissiveIntensity: 0.04,
        roughness: 0.95,
        metalness: 0.0,
        envMapIntensity: 0.03,
        side: THREE.FrontSide,
      }),
    );

    this.ceiling2Mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dbc6,
        emissive: 0xffe4bc,
        emissiveIntensity: 0.16,
        roughness: 0.93,
        metalness: 0.0,
        envMapIntensity: 0.03,
        side: THREE.FrontSide,
      }),
    );

    this.lampMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffefd2,
        emissive: 0xffca7a,
        emissiveIntensity: 0.85,
        roughness: 0.34,
        envMapIntensity: 0.03,
      }),
    );

    this.upperLitWindowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x24262b,
        emissive: 0xffbf66,
        emissiveIntensity: 0.55,
        roughness: 0.28,
        metalness: 0.08,
        envMapIntensity: 0.06,
      }),
    );

    this.floorGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.radialGlow,
        color: 0xffe3b0,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    // 1. Ground Plinth, 1st-Floor Deck & Front Porch (connects cleanly to West Avenue sidewalk)
    const porchMinZ = 5.5;
    const plinthH = FLOOR1_Y - TOWN_ELEVATION + 0.48;
    const plinthGeo = this.trackGeo(
      new THREE.BoxGeometry(MAX_X - MIN_X + 0.4, plinthH, MAX_Z - porchMinZ + 0.3),
    );
    const plinthMesh = new THREE.Mesh(plinthGeo, creamTrimMat);
    plinthMesh.position.set(CX, FLOOR1_Y - 0.08 - plinthH * 0.5, (porchMinZ + MAX_Z) * 0.5);
    plinthMesh.receiveShadow = true;
    this.group.add(plinthMesh);

    const floor1DeckGeo = this.trackGeo(new THREE.BoxGeometry(MAX_X - MIN_X, 0.08, MAX_Z - porchMinZ));
    const floor1DeckMesh = new THREE.Mesh(floor1DeckGeo, timberFloorMat);
    floor1DeckMesh.position.set(CX, FLOOR1_Y - 0.04, (porchMinZ + MAX_Z) * 0.5);
    floor1DeckMesh.receiveShadow = true;
    this.group.add(floor1DeckMesh);

    // 1st-floor walkable surface (including porch apron)
    collisionWorld.addWalkableSurface(MIN_X - 0.2, MAX_X + 0.2, porchMinZ - 0.1, MAX_Z + 0.2, FLOOR1_Y, 0.75);

    // 2. Walls (Segmented around 1st-floor doorway, 2nd-floor balcony doorway, and stair bay)
    const exteriorParts: THREE.BufferGeometry[] = [];
    const interiorParts: THREE.BufferGeometry[] = [];
    const trimParts: THREE.BufferGeometry[] = [];
    const darkWoodParts: THREE.BufferGeometry[] = [];
    const shutterParts: THREE.BufferGeometry[] = [];
    const dummy = new THREE.Object3D();

    const addWallSegment = (
      segMinX: number,
      segMaxX: number,
      segMinZ: number,
      segMaxZ: number,
      segMinY: number,
      segMaxY: number,
      addCollider = true,
      useVerticalBounds = true,
      addCameraOccluder = true,
    ): void => {
      const w = segMaxX - segMinX;
      const d = segMaxZ - segMinZ;
      const h = segMaxY - segMinY;
      const sx = (segMinX + segMaxX) * 0.5;
      const sy = (segMinY + segMaxY) * 0.5;
      const sz = (segMinZ + segMaxZ) * 0.5;

      const box = new THREE.BoxGeometry(w, h, d);
      box.translate(sx, sy, sz);
      exteriorParts.push(box);

      // Thin warm cream plaster interior liner so inside walls feel cozy & finished
      const isNorthSouth = d < w;
      if (isNorthSouth) {
        const inner = new THREE.BoxGeometry(Math.max(0.05, w - 0.04), h - 0.04, 0.04);
        const insideOff = sz < CZ ? d * 0.5 + 0.01 : -(d * 0.5 + 0.01);
        inner.translate(sx, sy, sz + insideOff);
        interiorParts.push(inner);
      } else {
        const inner = new THREE.BoxGeometry(0.04, h - 0.04, Math.max(0.05, d - 0.04));
        const insideOff = sx < CX ? w * 0.5 + 0.01 : -(w * 0.5 + 0.01);
        inner.translate(sx + insideOff, sy, sz);
        interiorParts.push(inner);
      }

      if (addCollider) {
        collisionWorld.addBox3(
          segMinX,
          segMinY,
          segMinZ,
          segMaxX,
          segMaxY,
          segMaxZ,
          addCameraOccluder,
          useVerticalBounds,
        );
      } else if (addCameraOccluder) {
        collisionWorld.addCameraBox(segMinX, segMinY, segMinZ, segMaxX, segMaxY, segMaxZ);
      }
    };

    // Full-height West, East, and South structural walls
    addWallSegment(MIN_X, MIN_X + WALL_T, MIN_Z, MAX_Z, FLOOR1_Y, CEILING2_Y, true, false, true);
    addWallSegment(MAX_X - WALL_T, MAX_X, MIN_Z, MAX_Z, FLOOR1_Y, CEILING2_Y, true, false, true);
    addWallSegment(MIN_X, MAX_X, MAX_Z - WALL_T, MAX_Z, FLOOR1_Y, CEILING2_Y, true, false, true);

    // 1st-Floor North Facade Wall (extended up to FLOOR2_Y = 5.84 so ZERO seam gap exists between floors!)
    const door1MinX = -37.7;
    const door1MaxX = -34.7;
    const door1TopY = 4.94;
    addWallSegment(MIN_X, door1MinX, MIN_Z, MIN_Z + WALL_T, FLOOR1_Y, FLOOR2_Y, true, true, true);
    addWallSegment(door1MaxX, MAX_X, MIN_Z, MIN_Z + WALL_T, FLOOR1_Y, FLOOR2_Y, true, true, true);
    addWallSegment(door1MinX, door1MaxX, MIN_Z, MIN_Z + WALL_T, door1TopY, FLOOR2_Y, false, true, true);

    // 2nd-Floor North Facade Wall (open 2.4m balcony doorway: x = -37.8 .. -35.4, doorTopY = 8.34)
    const door2MinX = -37.8;
    const door2MaxX = -35.4;
    const door2TopY = 8.34;
    addWallSegment(MIN_X, door2MinX, MIN_Z, MIN_Z + WALL_T, FLOOR2_Y, CEILING2_Y, true, true, true);
    addWallSegment(door2MaxX, MAX_X, MIN_Z, MIN_Z + WALL_T, FLOOR2_Y, CEILING2_Y, true, true, true);
    addWallSegment(door2MinX, door2MaxX, MIN_Z, MIN_Z + WALL_T, door2TopY, CEILING2_Y, false, true, true);

    // Proud non-coplanar exterior cream belt-course / fascia band overlapping >= 0.24m on both floors
    const fasciaMinY = CEILING1_Y - 0.24; // 5.30
    const fasciaMaxY = FLOOR2_Y + 0.24; // 6.08
    const addFasciaBand = (fx0: number, fx1: number, fz0: number, fz1: number, fy0: number, fy1: number): void => {
      const band = new THREE.BoxGeometry(fx1 - fx0, fy1 - fy0, fz1 - fz0);
      band.translate((fx0 + fx1) * 0.5, (fy0 + fy1) * 0.5, (fz0 + fz1) * 0.5);
      trimParts.push(band);
    };
    addFasciaBand(MIN_X - 0.05, MIN_X + 0.03, MIN_Z - 0.05, MAX_Z + 0.05, fasciaMinY, fasciaMaxY); // West
    addFasciaBand(MAX_X - 0.03, MAX_X + 0.05, MIN_Z - 0.05, MAX_Z + 0.05, fasciaMinY, fasciaMaxY); // East
    addFasciaBand(MIN_X - 0.05, MAX_X + 0.05, MAX_Z - 0.03, MAX_Z + 0.05, fasciaMinY, fasciaMaxY); // South
    // North fascia split cleanly around 2nd-floor balcony doorway threshold
    addFasciaBand(MIN_X - 0.05, door2MinX + 0.04, MIN_Z - 0.05, MIN_Z + 0.03, fasciaMinY, fasciaMaxY);
    addFasciaBand(door2MinX, door2MaxX, MIN_Z - 0.05, MIN_Z + 0.03, fasciaMinY, FLOOR2_Y);
    addFasciaBand(door2MaxX - 0.04, MAX_X + 0.05, MIN_Z - 0.05, MIN_Z + 0.03, fasciaMinY, fasciaMaxY);

    // Proud interior dark-wood floor-beam trim overlapping >= 0.20m on both floors along inside North wall
    const addInnerBeamTrim = (bx0: number, bx1: number, by0: number, by1: number): void => {
      const beam = new THREE.BoxGeometry(bx1 - bx0, by1 - by0, 0.05);
      beam.translate((bx0 + bx1) * 0.5, (by0 + by1) * 0.5, MIN_Z + WALL_T + 0.045);
      darkWoodParts.push(beam);
    };
    addInnerBeamTrim(MIN_X + WALL_T, door2MinX, CEILING1_Y - 0.2, FLOOR2_Y + 0.2);
    addInnerBeamTrim(door2MinX, door2MaxX, CEILING1_Y - 0.2, FLOOR2_Y);
    addInnerBeamTrim(door2MaxX, MAX_X - WALL_T, CEILING1_Y - 0.2, FLOOR2_Y + 0.2);

    // 3. Structural 2nd-Floor Slab (full 0.30m opaque separator under floorboards, leaving East stair bay OPEN!)
    const stairSplitX = -33.3;
    const landingMinZ = 14.15;
    const slabH = FLOOR2_Y - CEILING1_Y; // 0.30m full thickness under floorboards

    const westSlabGeo = new THREE.BoxGeometry(stairSplitX - MIN_X, slabH, MAX_Z - MIN_Z);
    westSlabGeo.translate((MIN_X + stairSplitX) * 0.5, CEILING1_Y + slabH * 0.5, CZ);
    darkWoodParts.push(westSlabGeo);
    collisionWorld.addCameraBox(MIN_X - 0.1, CEILING1_Y - 0.02, MIN_Z - 0.1, stairSplitX, FLOOR2_Y + 0.02, MAX_Z + 0.1);

    const landingSlabGeo = new THREE.BoxGeometry(MAX_X - stairSplitX, slabH, MAX_Z - landingMinZ);
    landingSlabGeo.translate((stairSplitX + MAX_X) * 0.5, CEILING1_Y + slabH * 0.5, (landingMinZ + MAX_Z) * 0.5);
    darkWoodParts.push(landingSlabGeo);
    collisionWorld.addCameraBox(
      stairSplitX,
      CEILING1_Y - 0.02,
      landingMinZ,
      MAX_X + 0.1,
      FLOOR2_Y + 0.02,
      MAX_Z + 0.1,
    );

    // Top 2nd-floor timber floorboards (cleanly separated from 1st floor)
    const floor2WestGeo = new THREE.BoxGeometry(stairSplitX - (MIN_X + WALL_T), 0.03, MAX_Z - MIN_Z - WALL_T * 2);
    floor2WestGeo.translate((MIN_X + WALL_T + stairSplitX) * 0.5, FLOOR2_Y - 0.015, CZ);
    const floor2WestMesh = new THREE.Mesh(this.trackGeo(floor2WestGeo), timberFloorMat);
    floor2WestMesh.receiveShadow = true;
    this.group.add(floor2WestMesh);

    const floor2LandGeo = new THREE.BoxGeometry(MAX_X - WALL_T - stairSplitX, 0.03, MAX_Z - WALL_T - landingMinZ);
    floor2LandGeo.translate((stairSplitX + MAX_X - WALL_T) * 0.5, FLOOR2_Y - 0.015, (landingMinZ + MAX_Z - WALL_T) * 0.5);
    const floor2LandMesh = new THREE.Mesh(this.trackGeo(floor2LandGeo), timberFloorMat);
    floor2LandMesh.receiveShadow = true;
    this.group.add(floor2LandMesh);

    // 2nd-floor walkable surfaces
    collisionWorld.addWalkableSurface(MIN_X, stairSplitX + 0.12, MIN_Z, MAX_Z, FLOOR2_Y, 0.75);
    collisionWorld.addWalkableSurface(stairSplitX - 0.12, MAX_X, landingMinZ - 0.08, MAX_Z, FLOOR2_Y, 0.75);

    // 4. Separate THREE.FrontSide Matte 1st-Floor Ceiling & 2nd-Floor Ceiling (rotated +PI/2 to face DOWN)
    const c1WestW = stairSplitX - (MIN_X + WALL_T);
    const c1WestD = MAX_Z - WALL_T - (MIN_Z + WALL_T);
    const c1WestGeo = this.trackGeo(new THREE.PlaneGeometry(c1WestW, c1WestD));
    c1WestGeo.rotateX(Math.PI / 2);
    const c1WestMesh = new THREE.Mesh(c1WestGeo, this.ceiling1Mat);
    c1WestMesh.name = 'SafehouseFloor1CeilingWest';
    c1WestMesh.position.set((MIN_X + WALL_T + stairSplitX) * 0.5, CEILING1_Y - 0.012, CZ);
    this.group.add(c1WestMesh);

    const c1LandW = MAX_X - WALL_T - stairSplitX;
    const c1LandD = MAX_Z - WALL_T - landingMinZ;
    const c1LandGeo = this.trackGeo(new THREE.PlaneGeometry(c1LandW, c1LandD));
    c1LandGeo.rotateX(Math.PI / 2);
    const c1LandMesh = new THREE.Mesh(c1LandGeo, this.ceiling1Mat);
    c1LandMesh.name = 'SafehouseFloor1CeilingLanding';
    c1LandMesh.position.set((stairSplitX + MAX_X - WALL_T) * 0.5, CEILING1_Y - 0.012, (landingMinZ + MAX_Z - WALL_T) * 0.5);
    this.group.add(c1LandMesh);

    const c2Geo = this.trackGeo(new THREE.PlaneGeometry(MAX_X - MIN_X - WALL_T * 2, MAX_Z - MIN_Z - WALL_T * 2));
    c2Geo.rotateX(Math.PI / 2);
    const c2Mesh = new THREE.Mesh(c2Geo, this.ceiling2Mat);
    c2Mesh.name = 'SafehouseFloor2Ceiling';
    c2Mesh.position.set(CX, CEILING2_Y - 0.012, CZ);
    this.group.add(c2Mesh);

    // 5. 2nd-Floor Street-View Balcony (full building width, embedded 0.20m into North wall, spanning CEILING1_Y..FLOOR2_Y)
    const balcMinX = -41.2;
    const balcMaxX = -31.2;
    const balcMinZ = 5.5;
    const balcMaxZ = MIN_Z;
    const balcSpanX = balcMaxX - balcMinX;
    const balcDepth = balcMaxZ - balcMinZ;
    const balcEmbedZ = MIN_Z + 0.2;
    const balcSlabH = FLOOR2_Y - CEILING1_Y; // 0.30m
    const balcDeckGeo = new THREE.BoxGeometry(MAX_X - MIN_X, balcSlabH, balcEmbedZ - balcMinZ);
    balcDeckGeo.translate(CX, CEILING1_Y + balcSlabH * 0.5, (balcMinZ + balcEmbedZ) * 0.5);
    trimParts.push(balcDeckGeo);

    // Matte underside plane beneath balcony so porch looks crisp from ground
    const porchUnderGeo = this.trackGeo(new THREE.PlaneGeometry(balcSpanX - 0.1, balcDepth - 0.06));
    porchUnderGeo.rotateX(Math.PI / 2);
    const porchUnderMesh = new THREE.Mesh(porchUnderGeo, creamTrimMat);
    porchUnderMesh.position.set(CX, CEILING1_Y - 0.005, (balcMinZ + balcMaxZ) * 0.5);
    this.group.add(porchUnderMesh);

    collisionWorld.addWalkableSurface(balcMinX, balcMaxX, balcMinZ, balcMaxZ + 0.15, FLOOR2_Y, 0.75);
    collisionWorld.addCameraBox(balcMinX - 0.1, CEILING1_Y - 0.02, balcMinZ - 0.1, balcMaxX + 0.1, FLOOR2_Y + 0.02, balcMaxZ);

    // Ground-floor corner veranda columns supporting the balcony
    const col1Geo = new THREE.BoxGeometry(0.24, FLOOR2_Y - FLOOR1_Y - 0.2, 0.24);
    for (const colX of [-40.95, -31.45]) {
      dummy.position.set(colX, (FLOOR1_Y + FLOOR2_Y) * 0.5 - 0.1, 5.72);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(trimParts, col1Geo, dummy.matrix);
      collisionWorld.addCircle(colX, 5.72, 0.2, FLOOR1_Y, FLOOR2_Y);
    }
    col1Geo.dispose();

    // Upper balcony corner posts supporting overhang canopy
    const upperColGeo = new THREE.BoxGeometry(0.18, CEILING2_Y - FLOOR2_Y - 0.1, 0.18);
    for (const colX of [-41.05, -31.35]) {
      dummy.position.set(colX, FLOOR2_Y + (CEILING2_Y - FLOOR2_Y - 0.1) * 0.5, 5.65);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(trimParts, upperColGeo, dummy.matrix);
    }
    upperColGeo.dispose();

    // Balcony safety railings (North z=5.58, West x=-41.12, East x=-31.28)
    const addBalusterRun = (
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
      const railH = 1.02;

      const topBar = new THREE.BoxGeometry(0.09, 0.07, len + 0.08);
      dummy.position.set((x0 + x1) * 0.5, yBase + railH, (z0 + z1) * 0.5);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(darkWoodParts, topBar, dummy.matrix);
      topBar.dispose();

      const botBar = new THREE.BoxGeometry(0.07, 0.06, len + 0.04);
      dummy.position.set((x0 + x1) * 0.5, yBase + 0.14, (z0 + z1) * 0.5);
      dummy.updateMatrix();
      pushTransformedPart(trimParts, botBar, dummy.matrix);
      botBar.dispose();

      const count = Math.max(3, Math.round(len / 0.42) + 1);
      const balGeo = new THREE.BoxGeometry(0.045, railH - 0.16, 0.045);
      for (let i = 0; i < count; i += 1) {
        const t = i / (count - 1);
        dummy.position.set(x0 + dx * t, yBase + 0.14 + (railH - 0.16) * 0.5, z0 + dz * t);
        dummy.updateMatrix();
        pushTransformedPart(trimParts, balGeo, dummy.matrix);
      }
      balGeo.dispose();
    };

    addBalusterRun(-41.12, 5.58, -31.28, 5.58, FLOOR2_Y); // North street railing
    addBalusterRun(-41.12, 5.58, -41.12, MIN_Z, FLOOR2_Y); // West railing
    addBalusterRun(-31.28, 5.58, -31.28, MIN_Z, FLOOR2_Y); // East railing

    // Height-bounded balcony railing Box3 colliders (zero effect on 1st floor)
    collisionWorld.addBox3(-41.22, FLOOR2_Y, 5.46, -31.18, FLOOR2_Y + 1.45, 5.72, false, true);
    collisionWorld.addBox3(-41.24, FLOOR2_Y, 5.46, -40.98, FLOOR2_Y + 1.45, MIN_Z + 0.1, false, true);
    collisionWorld.addBox3(-31.42, FLOOR2_Y, 5.46, -31.16, FLOOR2_Y + 1.45, MIN_Z + 0.1, false, true);

    // 6. Pitched Tropical Roof + Balcony Awning Overhang + Signboard + Shutters
    const roofCapGeo = this.trackGeo(new THREE.BoxGeometry(MAX_X - MIN_X + 0.5, 0.34, MAX_Z - MIN_Z + 0.5));
    const roofCapMesh = new THREE.Mesh(roofCapGeo, darkWoodMat);
    roofCapMesh.position.set(CX, CEILING2_Y + 0.07, CZ);
    roofCapMesh.castShadow = true;
    roofCapMesh.receiveShadow = true;
    this.group.add(roofCapMesh);

    const roofParts: THREE.BufferGeometry[] = [];
    const mainRoofCone = new THREE.ConeGeometry(7.9, 2.25, 4);
    mainRoofCone.rotateY(Math.PI / 4);
    mainRoofCone.scale(1.02, 1, 0.84);
    mainRoofCone.translate(CX, CEILING2_Y + 1.32, CZ);
    roofParts.push(mainRoofCone);

    const balconyAwning = new THREE.BoxGeometry(balcSpanX + 0.4, 0.14, balcDepth + 0.45);
    balconyAwning.rotateX(-0.14);
    balconyAwning.translate(CX, CEILING2_Y - 0.18, (balcMinZ + balcMaxZ) * 0.5 - 0.15);
    roofParts.push(balconyAwning);

    const roofMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(roofParts, { keepUv: false })),
      roofClayMat,
    );
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    this.group.add(roofMesh);

    collisionWorld.addCameraBox(MIN_X - 0.35, CEILING2_Y - 0.04, MIN_Z - 0.35, MAX_X + 0.35, CEILING2_Y + 2.45, MAX_Z + 0.35);
    collisionWorld.addCameraBox(balcMinX - 0.2, CEILING2_Y - 0.38, balcMinZ - 0.35, balcMaxX + 0.2, CEILING2_Y + 0.12, MIN_Z + 0.1);

    // WEST GUESTHOUSE Signboard mounted above the 1st-floor doorway (facing -Z toward West Avenue)
    const signBackPart = new THREE.BoxGeometry(3.8, 0.62, 0.14);
    signBackPart.translate(-36.2, FLOOR2_Y - 0.56, 5.56);
    darkWoodParts.push(signBackPart);

    const signMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.shophouseSigns[4],
        roughness: 0.8,
        metalness: 0.04,
        envMapIntensity: 0.06,
      }),
    );
    const signFaceGeo = this.trackGeo(new THREE.PlaneGeometry(3.64, 0.52));
    const signFace = new THREE.Mesh(signFaceGeo, signMat);
    signFace.position.set(-36.2, FLOOR2_Y - 0.56, 5.48);
    signFace.rotation.y = Math.PI;
    this.group.add(signFace);

    // Exterior doorframes & tropical windows with shutters
    const doorFrameParts: THREE.BufferGeometry[] = [];
    for (const [dMinX, dMaxX, dBaseY, dTopY] of [
      [door1MinX, door1MaxX, FLOOR1_Y, door1TopY],
      [door2MinX, door2MaxX, FLOOR2_Y, door2TopY],
    ] as const) {
      const h = dTopY - dBaseY;
      for (const jx of [dMinX, dMaxX]) {
        const jamb = new THREE.BoxGeometry(0.11, h, WALL_T + 0.06);
        jamb.translate(jx, dBaseY + h * 0.5, MIN_Z + WALL_T * 0.5);
        doorFrameParts.push(jamb);
      }
      const head = new THREE.BoxGeometry(dMaxX - dMinX + 0.2, 0.12, WALL_T + 0.08);
      head.translate((dMinX + dMaxX) * 0.5, dTopY, MIN_Z + WALL_T * 0.5);
      doorFrameParts.push(head);
    }
    for (const p of doorFrameParts) {
      darkWoodParts.push(p);
    }

    // Window trim & louvered shutters on North facade (1st & 2nd floor)
    const winPlacements: Array<{ x: number; y: number; z: number; lit: boolean }> = [
      { x: -39.5, y: FLOOR1_Y + 1.55, z: MIN_Z - 0.02, lit: false },
      { x: -32.8, y: FLOOR1_Y + 1.55, z: MIN_Z - 0.02, lit: false },
      { x: -39.6, y: FLOOR2_Y + 1.55, z: MIN_Z - 0.02, lit: true },
      { x: -33.2, y: FLOOR2_Y + 1.55, z: MIN_Z - 0.02, lit: true },
    ];
    const winSillBase = new THREE.BoxGeometry(1.32, 0.1, 0.18);
    const winFrameBase = new THREE.BoxGeometry(1.22, 1.18, 0.08);
    const shutterLeafBase = new THREE.BoxGeometry(0.46, 1.06, 0.06);
    const darkPaneParts: THREE.BufferGeometry[] = [];
    const upperLitPaneParts: THREE.BufferGeometry[] = [];
    const paneBase = new THREE.BoxGeometry(0.92, 0.94, 0.05);

    for (let i = 0; i < winPlacements.length; i += 1) {
      const w = winPlacements[i];
      dummy.position.set(w.x, w.y - 0.6, w.z - 0.04);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(trimParts, winSillBase, dummy.matrix);

      dummy.position.set(w.x, w.y, w.z);
      dummy.updateMatrix();
      pushTransformedPart(trimParts, winFrameBase, dummy.matrix);
      pushTransformedPart(w.lit ? upperLitPaneParts : darkPaneParts, paneBase, dummy.matrix);

      for (const dir of [-1, 1] as const) {
        dummy.position.set(w.x + dir * 0.78, w.y, w.z - 0.04);
        dummy.rotation.set(0, dir * 0.22, 0);
        dummy.updateMatrix();
        pushTransformedPart(shutterParts, shutterLeafBase, dummy.matrix);
      }
    }
    winSillBase.dispose();
    winFrameBase.dispose();
    shutterLeafBase.dispose();
    paneBase.dispose();

    // 7. Walkable Interior Wooden Stairs (East bay x = -33.24..-31.38, z = 9.2..14.2 -> FLOOR1_Y..FLOOR2_Y)
    const stairStartZ = 9.2;
    const stairEndZ = 14.2;
    const stairSpan = stairEndZ - stairStartZ;
    const stepCount = 16;
    const stepDepth = stairSpan / stepCount;
    const stepRise = (FLOOR2_Y - FLOOR1_Y) / stepCount;
    const stepGeo = new THREE.BoxGeometry(1.86, stepRise + 0.04, stepDepth + 0.04);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);

    for (let s = 0; s < stepCount; s += 1) {
      const t = (s + 0.5) / stepCount;
      const stepY = FLOOR1_Y + (s + 1) * stepRise - (stepRise + 0.04) * 0.5;
      const stepZ = stairStartZ + t * stairSpan;
      dummy.position.set(-32.31, stepY, stepZ);
      dummy.updateMatrix();
      pushTransformedPart(darkWoodParts, stepGeo, dummy.matrix);
    }
    stepGeo.dispose();

    // Walkable stair ramp surface
    collisionWorld.addWalkableSurface(
      -33.3,
      -31.34,
      9.0,
      14.25,
      (_x, z) => {
        const t = THREE.MathUtils.clamp((z - stairStartZ) / stairSpan, 0, 1);
        return FLOOR1_Y + t * (FLOOR2_Y - FLOOR1_Y);
      },
      0.85,
    );

    // Stair stringer & west handrail + 2nd-floor stairwell safety balustrade (x = -33.30)
    const stairHyp = Math.hypot(stairSpan, FLOOR2_Y - FLOOR1_Y);
    const stairPitch = Math.atan2(FLOOR2_Y - FLOOR1_Y, stairSpan);
    const stringerGeo = new THREE.BoxGeometry(0.14, 0.22, stairHyp);
    for (const sx of [-33.22, -31.42]) {
      dummy.position.set(sx, (FLOOR1_Y + FLOOR2_Y) * 0.5 - 0.14, (stairStartZ + stairEndZ) * 0.5);
      dummy.rotation.set(-stairPitch, 0, 0);
      dummy.updateMatrix();
      pushTransformedPart(darkWoodParts, stringerGeo, dummy.matrix);
    }
    stringerGeo.dispose();

    const slopedRailGeo = new THREE.BoxGeometry(0.08, 0.07, stairHyp + 0.16);
    dummy.position.set(-33.26, (FLOOR1_Y + FLOOR2_Y) * 0.5 + 0.96, (stairStartZ + stairEndZ) * 0.5);
    dummy.rotation.set(-stairPitch, 0, 0);
    dummy.updateMatrix();
    pushTransformedPart(darkWoodParts, slopedRailGeo, dummy.matrix);
    slopedRailGeo.dispose();

    const stairPostGeo = new THREE.BoxGeometry(0.08, 0.98, 0.08);
    dummy.rotation.set(0, 0, 0);
    for (let p = 0; p <= 4; p += 1) {
      const t = p / 4;
      dummy.position.set(-33.26, FLOOR1_Y + t * (FLOOR2_Y - FLOOR1_Y) + 0.48, stairStartZ + t * stairSpan);
      dummy.updateMatrix();
      pushTransformedPart(darkWoodParts, stairPostGeo, dummy.matrix);
    }
    stairPostGeo.dispose();

    // 2nd-floor balustrade guarding the open stairwell drop (x = -33.30, z = 7.74..14.15)
    addBalusterRun(-33.28, MIN_Z + WALL_T, -33.28, landingMinZ, FLOOR2_Y);

    // Height-bounded stair guard & stairwell balustrade colliders (camera unobstructed)
    collisionWorld.addBox3(-33.42, FLOOR1_Y, 9.5, -33.16, FLOOR2_Y + 1.15, landingMinZ, false, true);
    collisionWorld.addBox3(-33.42, FLOOR2_Y, MIN_Z + WALL_T, -33.16, FLOOR2_Y + 1.35, landingMinZ, false, true);
    // Block walking into tight wedge under upper landing (completely below upper stair treads)
    collisionWorld.addBox3(-33.3, FLOOR1_Y, 13.6, MAX_X - WALL_T, 4.9, MAX_Z - WALL_T, false, true);

    // 8. 1st-Floor Furniture: Reception Counter, Keycard, Lounge Chair, Starter Supply Shelf
    // Reception Counter (x: -39.2..-36.2, z: 12.6..13.6, y: 2.24..3.26)
    const counterBody = new THREE.BoxGeometry(3.0, 0.96, 0.96);
    counterBody.translate(-37.7, FLOOR1_Y + 0.48, 13.1);
    darkWoodParts.push(counterBody);

    const counterTop = new THREE.BoxGeometry(3.12, 0.08, 1.08);
    counterTop.translate(-37.7, FLOOR1_Y + 0.98, 13.1);
    trimParts.push(counterTop);
    collisionWorld.addBox3(-39.28, FLOOR1_Y, 12.54, -36.12, FLOOR1_Y + 1.35, 13.66, false, true);

    // Brass reception bell & ledger on counter
    const bellGeo = this.trackGeo(new THREE.SphereGeometry(0.11, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55));
    const bellMesh = new THREE.Mesh(bellGeo, brassMat);
    bellMesh.position.set(-36.65, FLOOR1_Y + 1.02, 12.92);
    this.group.add(bellMesh);

    const ledgerGeo = this.trackGeo(new THREE.BoxGeometry(0.36, 0.04, 0.26));
    const ledgerMesh = new THREE.Mesh(ledgerGeo, cushionSageMat);
    ledgerMesh.position.set(-38.25, FLOOR1_Y + 1.04, 13.08);
    ledgerMesh.rotation.y = 0.22;
    this.group.add(ledgerMesh);

    // Collectible 3D Bunker Keycard on Reception Counter
    this.keycardGroup = new THREE.Group();
    this.keycardGroup.name = 'SafehouseBunkerKeycard';
    this.keycardGroup.position.set(SAFEHOUSE_KEYCARD_POS.x, SAFEHOUSE_KEYCARD_POS.y, SAFEHOUSE_KEYCARD_POS.z);

    const cardBodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4ecd8,
        emissive: 0x39d5ff,
        emissiveIntensity: 0.45,
        roughness: 0.35,
        metalness: 0.25,
        envMapIntensity: 0.08,
      }),
    );
    const cardStripMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffc857,
        emissive: 0xffb840,
        emissiveIntensity: 0.75,
        roughness: 0.25,
        metalness: 0.6,
        envMapIntensity: 0.1,
      }),
    );
    const cardBody = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.24, 0.025, 0.16)), cardBodyMat);
    cardBody.rotation.y = 0.34;
    this.keycardGroup.add(cardBody);

    const cardStripe = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.242, 0.028, 0.042)), cardStripMat);
    cardStripe.position.set(0, 0.002, 0);
    cardStripe.rotation.set(0, 0.34, 0);
    this.keycardGroup.add(cardStripe);

    this.keycardRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x52e5ff,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const keycardRing = new THREE.Mesh(this.trackGeo(new THREE.RingGeometry(0.2, 0.26, 20)), this.keycardRingMat);
    keycardRing.rotation.x = -Math.PI / 2;
    keycardRing.position.y = 0.006;
    this.keycardGroup.add(keycardRing);
    this.group.add(this.keycardGroup);

    // 1st-Floor Cozy Lounge Armchair (x: -39.8, z: 9.6) + Side Table (x: -39.8, z: 11.1)
    const buildChair = (cxPos: number, yPos: number, czPos: number, yaw: number): void => {
      const chairGroup = new THREE.Group();
      chairGroup.position.set(cxPos, yPos, czPos);
      chairGroup.rotation.y = yaw;

      const seatBase = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.84, 0.14, 0.78)), darkWoodMat);
      seatBase.position.y = 0.34;
      const seatCushion = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.76, 0.12, 0.7)), cushionSageMat);
      seatCushion.position.y = 0.46;
      const backRest = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.76, 0.56, 0.14)), cushionSageMat);
      backRest.position.set(0, 0.74, -0.3);
      backRest.rotation.x = -0.1;

      const legGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.32, 0.08));
      for (const lx of [-0.34, 0.34]) {
        for (const lz of [-0.3, 0.3]) {
          const leg = new THREE.Mesh(legGeo, darkWoodMat);
          leg.position.set(lx, 0.16, lz);
          chairGroup.add(leg);
        }
      }
      for (const ax of [-0.4, 0.4]) {
        const arm = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.09, 0.24, 0.68)), darkWoodMat);
        arm.position.set(ax, 0.56, 0);
        chairGroup.add(arm);
      }

      chairGroup.add(seatBase, seatCushion, backRest);
      this.group.add(chairGroup);
    };

    const loungeYaw = Math.PI * 0.42;
    buildChair(-39.8, FLOOR1_Y, 9.6, loungeYaw);
    collisionWorld.addCircle(-39.8, 9.6, 0.5, FLOOR1_Y, FLOOR1_Y + 1.15);
    this.seatAnchors.push({
      id: 'safehouse_lounge_chair',
      label: 'Lounge Chair',
      x: -39.8,
      y: FLOOR1_Y + 0.5,
      z: 9.6,
      yaw: loungeYaw,
      standBackward: false,
    });

    const sideTableTop = new THREE.CylinderGeometry(0.36, 0.36, 0.06, 12);
    sideTableTop.translate(-39.8, FLOOR1_Y + 0.56, 11.1);
    darkWoodParts.push(sideTableTop);
    const sideTableStem = new THREE.CylinderGeometry(0.06, 0.12, 0.54, 8);
    sideTableStem.translate(-39.8, FLOOR1_Y + 0.27, 11.1);
    darkWoodParts.push(sideTableStem);
    collisionWorld.addCircle(-39.8, 11.1, 0.4, FLOOR1_Y, FLOOR1_Y + 0.9);

    // 1st-Floor Starter Supply Shelf against South Wall (x: -35.8..-33.6, z: 14.9..15.4, shelf top y = 3.12)
    for (const px of [-35.7, -33.7]) {
      const post = new THREE.BoxGeometry(0.08, 1.85, 0.52);
      post.translate(px, FLOOR1_Y + 0.925, 15.05);
      darkWoodParts.push(post);
    }
    for (const sy of [FLOOR1_Y + 0.22, FLOOR1_Y + 0.85, FLOOR1_Y + 1.56]) {
      const plank = new THREE.BoxGeometry(2.1, 0.06, 0.52);
      plank.translate(-34.7, sy, 15.05);
      trimParts.push(plank);
    }
    collisionWorld.addBox3(-35.85, FLOOR1_Y, 14.74, -33.55, FLOOR1_Y + 2.0, 15.46, false, true);

    // 9. 2nd-Floor Furniture: Survivor Bed, Nightstand & Lamp, Wall Light Switch, Balcony Chair & Potted Plant
    // Cozy Survivor Bed (x: -40.7..-38.3, z: 12.8..15.1, y = FLOOR2_Y)
    const bedX = SAFEHOUSE_BED_POS.x;
    const bedZ = 14.0;
    const bedFrame = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.35, 0.28, 1.56)), darkWoodMat);
    bedFrame.position.set(bedX, FLOOR2_Y + 0.22, bedZ);
    const headboard = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.14, 0.98, 1.58)), darkWoodMat);
    headboard.position.set(bedX - 1.12, FLOOR2_Y + 0.49, bedZ);
    const mattress = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.18, 0.22, 1.44)), linenCreamMat);
    mattress.position.set(bedX + 0.04, FLOOR2_Y + 0.44, bedZ);
    const blanket = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.48, 0.24, 1.48)), blanketMat);
    blanket.position.set(bedX + 0.4, FLOOR2_Y + 0.46, bedZ);
    const pillow = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.42, 0.14, 1.12)), linenCreamMat);
    pillow.position.set(bedX - 0.76, FLOOR2_Y + 0.6, bedZ);
    this.group.add(bedFrame, headboard, mattress, blanket, pillow);
    collisionWorld.addBox3(-40.8, FLOOR2_Y, 13.15, -38.25, FLOOR2_Y + 1.15, 14.85, false, true);

    // Bedside Nightstand + Warm Bedside Table Lamp
    const stand = new THREE.BoxGeometry(0.56, 0.62, 0.56);
    stand.translate(-37.7, FLOOR2_Y + 0.31, 14.95);
    darkWoodParts.push(stand);
    collisionWorld.addBox3(-38.02, FLOOR2_Y, 14.62, -37.38, FLOOR2_Y + 1.0, 15.32, false, true);

    const lampStem = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.04, 0.09, 0.26, 8)), brassMat);
    lampStem.position.set(-37.7, FLOOR2_Y + 0.75, 14.95);
    const lampShade = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.22, 0.24, 10, 1, true)), this.lampMat);
    lampShade.position.set(-37.7, FLOOR2_Y + 0.94, 14.95);
    const lampBulb = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.08, 8, 6)), this.lampMat);
    lampBulb.position.set(-37.7, FLOOR2_Y + 0.88, 14.95);
    this.group.add(lampStem, lampShade, lampBulb);

    // Wall-Mounted Safehouse Light Switch (inside 2nd-floor North wall beside balcony doorway)
    const switchPlate = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.18, 0.26, 0.04)), creamTrimMat);
    switchPlate.position.set(SAFEHOUSE_SWITCH_POS.x, SAFEHOUSE_SWITCH_POS.y, SAFEHOUSE_SWITCH_POS.z);
    this.switchRockerMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.06, 0.1, 0.06)), brassMat);
    this.switchRockerMesh.position.set(SAFEHOUSE_SWITCH_POS.x, SAFEHOUSE_SWITCH_POS.y, SAFEHOUSE_SWITCH_POS.z + 0.02);
    this.switchRockerMesh.rotation.x = -0.35;

    this.switchLedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd076,
        emissive: 0xffb840,
        emissiveIntensity: 0.9,
        roughness: 0.25,
        envMapIntensity: 0.03,
      }),
    );
    const switchLed = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.05, 0.025, 0.05)), this.switchLedMat);
    switchLed.position.set(SAFEHOUSE_SWITCH_POS.x, SAFEHOUSE_SWITCH_POS.y + 0.085, SAFEHOUSE_SWITCH_POS.z + 0.022);
    this.group.add(switchPlate, this.switchRockerMesh, switchLed);

    // 2nd-Floor Street-View Balcony Chair + Decorative Plant
    const balcChairYaw = -Math.PI * 0.78;
    buildChair(-33.0, FLOOR2_Y, 6.62, balcChairYaw);
    collisionWorld.addCircle(-33.0, 6.62, 0.48, FLOOR2_Y, FLOOR2_Y + 1.15);
    this.seatAnchors.push({
      id: 'safehouse_balcony_chair',
      label: 'Balcony Chair',
      x: -33.0,
      y: FLOOR2_Y + 0.5,
      z: 6.62,
      yaw: balcChairYaw,
      standBackward: false,
    });

    const potMesh = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.24, 0.18, 0.38, 10)), roofClayMat);
    potMesh.position.set(-31.85, FLOOR2_Y + 0.19, 6.42);
    const plantTop = new THREE.Mesh(this.trackGeo(new THREE.DodecahedronGeometry(0.32, 0)), cushionSageMat);
    plantTop.position.set(-31.85, FLOOR2_Y + 0.56, 6.42);
    this.group.add(potMesh, plantTop);
    collisionWorld.addCircle(-31.85, 6.42, 0.3, FLOOR2_Y, FLOOR2_Y + 1.0);

    // 10. Interior Ceiling Light Fixtures + Zero-PointLight Floor Glow Decals (1st & 2nd floors separated)
    const lampParts: THREE.BufferGeometry[] = [];
    const fixtureBase = new THREE.BoxGeometry(1.1, 0.045, 0.24);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);

    // 1st-floor ceiling lights
    for (const [lx, lz] of [
      [-37.5, 10.6],
      [-35.4, 13.8],
    ] as const) {
      dummy.position.set(lx, CEILING1_Y - 0.036, lz);
      dummy.updateMatrix();
      pushTransformedPart(lampParts, fixtureBase, dummy.matrix);
    }

    // 2nd-floor ceiling lights + exterior porch sconce
    for (const [lx, lz] of [
      [-37.6, 10.8],
      [-35.8, 14.0],
    ] as const) {
      dummy.position.set(lx, CEILING2_Y - 0.036, lz);
      dummy.updateMatrix();
      pushTransformedPart(lampParts, fixtureBase, dummy.matrix);
    }
    fixtureBase.dispose();

    const porchLantern = new THREE.BoxGeometry(0.24, 0.32, 0.2);
    porchLantern.translate(-34.1, FLOOR1_Y + 2.45, MIN_Z - 0.1);
    lampParts.push(porchLantern);

    const lampMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(lampParts, { keepUv: false })),
      this.lampMat,
    );
    this.group.add(lampMesh);

    const glowPlaneGeo = this.trackGeo(new THREE.PlaneGeometry(5.2, 5.2));
    glowPlaneGeo.rotateX(-Math.PI / 2);

    const addFloorGlow = (gx: number, gy: number, gz: number, scale = 1): void => {
      const m = new THREE.Mesh(glowPlaneGeo, this.floorGlowMat);
      m.position.set(gx, gy, gz);
      m.scale.setScalar(scale);
      m.renderOrder = 6;
      this.floorGlowMeshes.push(m);
      this.group.add(m);
    };

    addFloorGlow(-37.4, FLOOR1_Y + 0.025, 10.8, 1.05);
    addFloorGlow(-35.6, FLOOR1_Y + 0.025, 13.8, 0.85);
    addFloorGlow(-37.6, FLOOR2_Y + 0.025, 11.0, 1.15);
    addFloorGlow(-35.4, FLOOR2_Y + 0.025, 6.45, 0.34);

    // Finalize merged building geometry batches
    const exteriorWallsMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(exteriorParts, { keepUv: true })),
      stuccoMat,
    );
    exteriorWallsMesh.castShadow = true;
    exteriorWallsMesh.receiveShadow = true;

    const interiorLinersMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(interiorParts, { keepUv: true })),
      interiorWallMat,
    );
    interiorLinersMesh.receiveShadow = true;

    const trimMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(trimParts, { keepUv: true })),
      creamTrimMat,
    );
    trimMesh.castShadow = true;
    trimMesh.receiveShadow = true;

    const darkWoodMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(darkWoodParts, { keepUv: true })),
      darkWoodMat,
    );
    darkWoodMesh.castShadow = true;
    darkWoodMesh.receiveShadow = true;

    const shuttersMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(shutterParts, { keepUv: false })),
      shutterMat,
    );

    const darkPanesMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(darkPaneParts, { keepUv: false })),
      darkGlassMat,
    );

    const upperLitPanesMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(upperLitPaneParts, { keepUv: false })),
      this.upperLitWindowMat,
    );

    this.group.add(
      exteriorWallsMesh,
      interiorLinersMesh,
      trimMesh,
      darkWoodMesh,
      shuttersMesh,
      darkPanesMesh,
      upperLitPanesMesh,
    );

    // 11. Roof Shelters (1st Floor, 2nd Floor, Front Porch & Balcony)
    this.roofShelters.push(
      {
        id: 'west_guesthouse_main',
        minX: MIN_X - 0.1,
        maxX: MAX_X + 0.1,
        minZ: MIN_Z - 0.1,
        maxZ: MAX_Z + 0.1,
        minY: 2.0,
        roofY: CEILING2_Y + 0.12,
      },
      {
        id: 'west_guesthouse_balcony_porch',
        minX: balcMinX - 0.1,
        maxX: balcMaxX + 0.1,
        minZ: balcMinZ - 0.15,
        maxZ: MIN_Z,
        minY: 2.0,
        roofY: CEILING2_Y - 0.1,
      },
    );

    // Keep reference to SAFEHOUSE_POS used conceptually
    void SAFEHOUSE_POS;
  }

  public setLightsOn(on: boolean, instant = false): void {
    this.lightsOnTarget = on;
    if (instant) {
      this.lightsLevel = on ? 1 : 0;
      this.applyLightVisuals(0, 0);
    }
    this.switchRockerMesh.rotation.x = on ? -0.35 : 0.35;
    this.switchLedMat.emissiveIntensity = on ? 0.95 : 0.15;
    this.switchLedMat.emissive.setHex(on ? 0xffb840 : 0xff5a36);
  }

  public setKeycardVisible(visible: boolean): void {
    this.keycardVisible = visible;
    this.keycardGroup.visible = visible;
  }

  public update(deltaSeconds: number, elapsedSeconds: number, lampFactor: number): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const target = this.lightsOnTarget ? 1 : 0;
    this.lightsLevel = THREE.MathUtils.damp(this.lightsLevel, target, 8.5, dt);
    this.applyLightVisuals(elapsedSeconds, lampFactor);

    if (this.keycardVisible) {
      this.keycardGroup.position.y =
        SAFEHOUSE_KEYCARD_POS.y + Math.sin(elapsedSeconds * 2.6) * 0.015;
      this.keycardRingMat.opacity = 0.48 + 0.24 * Math.sin(elapsedSeconds * 3.4);
    }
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
    this.floorGlowMeshes.length = 0;
    this.roofShelters.length = 0;
    this.wetSurfaces.length = 0;
    this.seatAnchors.length = 0;
  }

  private applyLightVisuals(elapsedSeconds: number, lampFactor: number): void {
    const l = this.lightsLevel;
    const lf = THREE.MathUtils.clamp(lampFactor, 0, 1);
    const pulse = 0.97 + 0.03 * Math.sin(elapsedSeconds * 2.1);

    this.lampMat.emissiveIntensity = l * THREE.MathUtils.lerp(0.62, 1.35, lf) * pulse;
    this.upperLitWindowMat.emissiveIntensity = l * THREE.MathUtils.lerp(0.18, 0.95, lf);

    this.ceiling1Mat.color.copy(this.ceiling1OffColor).lerp(this.ceiling1BaseColor, l);
    this.ceiling1Mat.emissiveIntensity = l * 0.05;

    this.ceiling2Mat.color.copy(this.ceiling2OffColor).lerp(this.ceiling2BaseColor, l);
    this.ceiling2Mat.emissiveIntensity = l * 0.18;

    const glowOpacity = l * THREE.MathUtils.lerp(0.08, 0.2, lf);
    this.floorGlowMat.opacity = glowOpacity;
    const showGlow = glowOpacity > 0.008;
    for (let i = 0; i < this.floorGlowMeshes.length; i += 1) {
      this.floorGlowMeshes[i].visible = showGlow;
    }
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
