import * as THREE from 'three';
import type { SeatAnchor } from '../gameplay/SeatSystem';
import type { CollisionWorld } from './CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from './GeometryUtils';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import { CLINIC_POS, TOWN_ELEVATION } from './Terrain';
import type { RoofShelterBounds, WetSurfaceSpec } from './WeatherSystem';

export const CLINIC_EXAM_BED_POS = {
  x: -24.8,
  y: 2.24,
  z: 13.4,
} as const;

export const CLINIC_MEDICAL_LOG_POS = {
  x: -19.2,
  y: 3.24,
  z: 10.6,
} as const;

const MIN_X = -27.2;
const MAX_X = -16.8;
const MIN_Z = 7.4;
const MAX_Z = 15.6;
const CX = (MIN_X + MAX_X) * 0.5;
const CZ = (MIN_Z + MAX_Z) * 0.5;
const WALL_T = 0.34;

const FLOOR_Y = 2.24;
const CEILING_Y = 5.64;

export class TengahClinic {
  public readonly group = new THREE.Group();
  public readonly roofShelters: RoofShelterBounds[] = [];
  public readonly wetSurfaces: WetSurfaceSpec[] = [];
  public readonly seatAnchors: SeatAnchor[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly ceilingMat: THREE.MeshStandardMaterial;
  private readonly lampMat: THREE.MeshStandardMaterial;
  private readonly monitorScreenMat: THREE.MeshStandardMaterial;
  private readonly logRingMat: THREE.MeshBasicMaterial;
  private readonly floorGlowMat: THREE.MeshBasicMaterial;
  private readonly logRingMesh: THREE.Mesh;

  constructor(collisionWorld: CollisionWorld, textures: ProceduralTextureLibrary) {
    this.group.name = 'TengahIslandClinic';

    // All clinic interior & wall surfaces use envMapIntensity = 0.03 and zero new PointLights
    const exteriorWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6ece7,
        map: textures.plasterStucco.map,
        roughnessMap: textures.plasterStucco.roughnessMap,
        roughness: 0.94,
        envMapIntensity: 0.03,
      }),
    );

    const interiorWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf1f4ef,
        map: textures.plasterStucco.map,
        roughnessMap: textures.plasterStucco.roughnessMap,
        roughness: 0.95,
        envMapIntensity: 0.03,
      }),
    );

    const terrazzoFloorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdbe3dd,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.88,
        envMapIntensity: 0.03,
      }),
    );

    const tealTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x246768,
        roughness: 0.78,
        envMapIntensity: 0.03,
      }),
    );

    const roofTealMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x265b5d,
        roughness: 0.76,
        metalness: 0.12,
        envMapIntensity: 0.03,
      }),
    );

    this.wetSurfaces.push({
      material: roofTealMat,
      dryRoughness: 0.76,
      wetRoughness: 0.34,
      dryMetalness: 0.12,
      wetMetalness: 0.22,
      dryEnvMapIntensity: 0.03,
      wetEnvMapIntensity: 0.18,
      dryColorHex: 0x265b5d,
      wetColorHex: 0x183d3f,
    });

    const whiteSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xeaf0ed,
        roughness: 0.56,
        metalness: 0.18,
        envMapIntensity: 0.03,
      }),
    );

    const chromeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2cbd2,
        roughness: 0.34,
        metalness: 0.76,
        envMapIntensity: 0.03,
      }),
    );

    const linenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4f6f4,
        roughness: 0.92,
        envMapIntensity: 0.03,
      }),
    );

    const medicalMintMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b948e,
        roughness: 0.86,
        envMapIntensity: 0.03,
      }),
    );

    const redCrossMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc93b33,
        roughness: 0.72,
        envMapIntensity: 0.03,
      }),
    );

    const darkGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b2326,
        roughness: 0.38,
        envMapIntensity: 0.03,
      }),
    );

    this.ceilingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xedf2ee,
        emissive: 0xdff6ef,
        emissiveIntensity: 0.14,
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.03,
        side: THREE.FrontSide,
      }),
    );

    this.lampMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4fffc,
        emissive: 0xdaf7ef,
        emissiveIntensity: 0.92,
        roughness: 0.3,
        envMapIntensity: 0.03,
      }),
    );

    this.monitorScreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x143330,
        emissive: 0x45e6b8,
        emissiveIntensity: 0.85,
        roughness: 0.24,
        envMapIntensity: 0.03,
      }),
    );

    this.floorGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.radialGlow,
        color: 0xdcf7ef,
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

    // 1. Concrete Plinth & Walkable Terrazzo Floor + Front Porch (touches West Avenue South sidewalk)
    const porchMinZ = 5.8;
    const plinthH = FLOOR_Y - TOWN_ELEVATION + 0.48;
    const plinthMesh = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(MAX_X - MIN_X + 0.4, plinthH, MAX_Z - porchMinZ + 0.3)),
      tealTrimMat,
    );
    plinthMesh.position.set(CX, FLOOR_Y - 0.08 - plinthH * 0.5, (porchMinZ + MAX_Z) * 0.5);
    plinthMesh.receiveShadow = true;
    this.group.add(plinthMesh);

    const floorDeckMesh = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(MAX_X - MIN_X, 0.08, MAX_Z - porchMinZ)),
      terrazzoFloorMat,
    );
    floorDeckMesh.position.set(CX, FLOOR_Y - 0.04, (porchMinZ + MAX_Z) * 0.5);
    floorDeckMesh.receiveShadow = true;
    this.group.add(floorDeckMesh);

    collisionWorld.addWalkableSurface(MIN_X - 0.2, MAX_X + 0.2, porchMinZ - 0.1, MAX_Z + 0.2, FLOOR_Y, 0.75);

    // 2. Segmented Exterior Walls with Open 3.0m Doorway (x: -23.5 .. -20.5, z = 7.4) & Camera Occluders
    const exteriorParts: THREE.BufferGeometry[] = [];
    const interiorParts: THREE.BufferGeometry[] = [];
    const tealParts: THREE.BufferGeometry[] = [];
    const whiteSteelParts: THREE.BufferGeometry[] = [];
    const chromeParts: THREE.BufferGeometry[] = [];
    const dummy = new THREE.Object3D();

    const addWallSegment = (
      segMinX: number,
      segMaxX: number,
      segMinZ: number,
      segMaxZ: number,
      segMinY: number,
      segMaxY: number,
      addCollider = true,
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
        collisionWorld.addBox3(segMinX, segMinY, segMinZ, segMaxX, segMaxY, segMaxZ, addCameraOccluder, true);
      } else if (addCameraOccluder) {
        collisionWorld.addCameraBox(segMinX, segMinY, segMinZ, segMaxX, segMaxY, segMaxZ);
      }
    };

    // West, East, South solid walls
    addWallSegment(MIN_X, MIN_X + WALL_T, MIN_Z, MAX_Z, FLOOR_Y, CEILING_Y, true, true);
    addWallSegment(MAX_X - WALL_T, MAX_X, MIN_Z, MAX_Z, FLOOR_Y, CEILING_Y, true, true);
    addWallSegment(MIN_X, MAX_X, MAX_Z - WALL_T, MAX_Z, FLOOR_Y, CEILING_Y, true, true);

    // North facade wall split around 3.0m open front entrance (x = -23.5 .. -20.5, doorTopY = 4.94)
    const doorMinX = -23.5;
    const doorMaxX = -20.5;
    const doorTopY = 4.94;
    addWallSegment(MIN_X, doorMinX, MIN_Z, MIN_Z + WALL_T, FLOOR_Y, CEILING_Y, true, true);
    addWallSegment(doorMaxX, MAX_X, MIN_Z, MIN_Z + WALL_T, FLOOR_Y, CEILING_Y, true, true);
    addWallSegment(doorMinX, doorMaxX, MIN_Z, MIN_Z + WALL_T, doorTopY, CEILING_Y, false, true);

    // Teal exterior wall dado & upper cornice band
    const cornice = new THREE.BoxGeometry(MAX_X - MIN_X + 0.12, 0.22, MAX_Z - MIN_Z + 0.12);
    cornice.translate(CX, CEILING_Y + 0.04, CZ);
    tealParts.push(cornice);

    // Matte THREE.FrontSide Interior Ceiling (rotated +PI/2 to face downward)
    const ceilGeo = this.trackGeo(
      new THREE.PlaneGeometry(MAX_X - MIN_X - WALL_T * 2, MAX_Z - MIN_Z - WALL_T * 2),
    );
    ceilGeo.rotateX(Math.PI / 2);
    const ceilMesh = new THREE.Mesh(ceilGeo, this.ceilingMat);
    ceilMesh.name = 'TengahClinicCeiling';
    ceilMesh.position.set(CX, CEILING_Y - 0.012, CZ);
    this.group.add(ceilMesh);

    // 3. Pitched Coastal Clinic Roof + Cantilevered Porch Awning + Signboard + Red Cross Emblem
    const roofCapMesh = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(MAX_X - MIN_X + 0.55, 0.26, MAX_Z - MIN_Z + 0.55)),
      tealTrimMat,
    );
    roofCapMesh.position.set(CX, CEILING_Y + 0.13, CZ);
    roofCapMesh.castShadow = true;
    roofCapMesh.receiveShadow = true;
    this.group.add(roofCapMesh);

    const mainRoofCone = new THREE.ConeGeometry(7.7, 2.05, 4);
    mainRoofCone.rotateY(Math.PI / 4);
    mainRoofCone.scale(1.02, 1, 0.84);
    mainRoofCone.translate(CX, CEILING_Y + 1.26, CZ);

    const porchCanopy = new THREE.BoxGeometry(5.6, 0.14, 1.95);
    porchCanopy.rotateX(-0.14);
    porchCanopy.translate(-22.0, doorTopY + 0.18, MIN_Z - 0.88);

    const roofMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts([mainRoofCone, porchCanopy], { keepUv: false })),
      roofTealMat,
    );
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    this.group.add(roofMesh);

    collisionWorld.addCameraBox(MIN_X - 0.3, CEILING_Y - 0.04, MIN_Z - 0.3, MAX_X + 0.3, CEILING_Y + 2.35, MAX_Z + 0.3);
    collisionWorld.addCameraBox(-24.85, doorTopY, MIN_Z - 1.9, -19.15, doorTopY + 0.45, MIN_Z + 0.1);

    // Porch awning support posts outside doorway clearance
    const postGeo = new THREE.BoxGeometry(0.14, doorTopY - FLOOR_Y + 0.12, 0.14);
    for (const px of [-24.55, -19.45]) {
      dummy.position.set(px, (FLOOR_Y + doorTopY) * 0.5, 5.98);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(chromeParts, postGeo, dummy.matrix);
      collisionWorld.addCircle(px, 5.98, 0.16, FLOOR_Y, doorTopY);
    }
    postGeo.dispose();

    // TENGAH CLINIC Signboard facing -Z toward West Avenue
    const signBack = new THREE.BoxGeometry(4.4, 0.72, 0.14);
    signBack.translate(-22.0, doorTopY + 0.55, MIN_Z - 0.14);
    tealParts.push(signBack);

    const signMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.signTengahClinic,
        roughness: 0.75,
        metalness: 0.04,
        envMapIntensity: 0.05,
      }),
    );
    const signFace = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(4.24, 0.62)), signMat);
    signFace.position.set(-22.0, doorTopY + 0.55, MIN_Z - 0.22);
    signFace.rotation.y = Math.PI;
    this.group.add(signFace);

    // Raised 3D Medical Red Cross plaque on facade beside doorway
    const crossV = new THREE.BoxGeometry(0.18, 0.54, 0.06);
    crossV.translate(-25.35, FLOOR_Y + 2.1, MIN_Z - 0.03);
    const crossH = new THREE.BoxGeometry(0.54, 0.18, 0.06);
    crossH.translate(-25.35, FLOOR_Y + 2.1, MIN_Z - 0.03);
    const crossMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts([crossV, crossH], { keepUv: false })),
      redCrossMat,
    );
    this.group.add(crossMesh);

    // Doorframe & North Clinic Windows
    for (const jx of [doorMinX, doorMaxX]) {
      const jamb = new THREE.BoxGeometry(0.11, doorTopY - FLOOR_Y, WALL_T + 0.06);
      jamb.translate(jx, (FLOOR_Y + doorTopY) * 0.5, MIN_Z + WALL_T * 0.5);
      tealParts.push(jamb);
    }
    const lintelTrim = new THREE.BoxGeometry(doorMaxX - doorMinX + 0.2, 0.12, WALL_T + 0.08);
    lintelTrim.translate(-22.0, doorTopY, MIN_Z + WALL_T * 0.5);
    tealParts.push(lintelTrim);

    const winPaneParts: THREE.BufferGeometry[] = [];
    for (const wx of [-25.35, -18.65]) {
      const frame = new THREE.BoxGeometry(1.56, 1.24, 0.09);
      frame.translate(wx, FLOOR_Y + 1.55, MIN_Z - 0.02);
      tealParts.push(frame);

      const glass = new THREE.BoxGeometry(1.36, 1.04, 0.05);
      glass.translate(wx, FLOOR_Y + 1.55, MIN_Z - 0.02);
      winPaneParts.push(glass);
    }
    const winMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(winPaneParts, { keepUv: false })),
      darkGlassMat,
    );
    this.group.add(winMesh);

    // 4. Interior Furnishings: Reception Counter + Medical Log, Exam Bed + Privacy Screen, Supply Shelf, 3 Waiting Chairs
    // Reception Counter (x: -20.4 .. -17.4, z: 10.2 .. 11.2)
    const counterBody = new THREE.BoxGeometry(3.0, 0.94, 0.96);
    counterBody.translate(-18.9, FLOOR_Y + 0.47, 10.7);
    whiteSteelParts.push(counterBody);

    const counterTop = new THREE.BoxGeometry(3.12, 0.08, 1.08);
    counterTop.translate(-18.9, FLOOR_Y + 0.96, 10.7);
    tealParts.push(counterTop);
    collisionWorld.addBox3(-20.5, FLOOR_Y, 10.14, -17.3, FLOOR_Y + 1.35, 11.28, false, true);

    // Desktop medical monitor + keyboard on counter
    const monitorScreen = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.46, 0.34, 0.05)), this.monitorScreenMat);
    monitorScreen.position.set(-18.15, FLOOR_Y + 1.26, 10.75);
    monitorScreen.rotation.y = -0.35;
    const monitorStand = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.12, 0.16, 0.12)), chromeMat);
    monitorStand.position.set(-18.15, FLOOR_Y + 1.06, 10.75);
    this.group.add(monitorScreen, monitorStand);

    // Readable Clinic Medical Log binder + subtle highlight ring at CLINIC_MEDICAL_LOG_POS
    const logCover = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.36, 0.05, 0.28)), medicalMintMat);
    logCover.position.set(CLINIC_MEDICAL_LOG_POS.x, CLINIC_MEDICAL_LOG_POS.y + 0.025, CLINIC_MEDICAL_LOG_POS.z);
    logCover.rotation.y = 0.24;
    const logCross = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.12, 0.056, 0.12)), redCrossMat);
    logCross.position.set(CLINIC_MEDICAL_LOG_POS.x, CLINIC_MEDICAL_LOG_POS.y + 0.026, CLINIC_MEDICAL_LOG_POS.z);
    logCross.rotation.y = 0.24;
    this.group.add(logCover, logCross);

    this.logRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x62f2cf,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.logRingMesh = new THREE.Mesh(this.trackGeo(new THREE.RingGeometry(0.22, 0.29, 20)), this.logRingMat);
    this.logRingMesh.rotation.x = -Math.PI / 2;
    this.logRingMesh.position.set(CLINIC_MEDICAL_LOG_POS.x, CLINIC_MEDICAL_LOG_POS.y + 0.01, CLINIC_MEDICAL_LOG_POS.z);
    this.group.add(this.logRingMesh);

    // Medical Exam Bed (x: -26.15 .. -23.55, z: 12.7 .. 14.1) -> Interact: Rest & Recover
    const bedX = CLINIC_EXAM_BED_POS.x;
    const bedZ = CLINIC_EXAM_BED_POS.z;
    const bedLegGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.54, 8);
    for (const lx of [-0.95, 0.95]) {
      for (const lz of [-0.46, 0.46]) {
        dummy.position.set(bedX + lx, FLOOR_Y + 0.27, bedZ + lz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pushTransformedPart(chromeParts, bedLegGeo, dummy.matrix);
      }
    }
    bedLegGeo.dispose();

    const bedFrame = new THREE.BoxGeometry(2.22, 0.12, 1.16);
    bedFrame.translate(bedX, FLOOR_Y + 0.56, bedZ);
    whiteSteelParts.push(bedFrame);

    const mattress = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.14, 0.16, 1.08)), linenMat);
    mattress.position.set(bedX, FLOOR_Y + 0.7, bedZ);
    const blanket = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.42, 0.18, 1.12)), medicalMintMat);
    blanket.position.set(bedX + 0.34, FLOOR_Y + 0.71, bedZ);
    const pillow = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.42, 0.12, 0.84)), linenMat);
    pillow.position.set(bedX - 0.76, FLOOR_Y + 0.82, bedZ);
    this.group.add(mattress, blanket, pillow);
    collisionWorld.addBox3(-26.15, FLOOR_Y, 12.7, -23.55, FLOOR_Y + 1.15, 14.1, false, true);

    // Bedside Vital Monitor Stand
    const vitPole = new THREE.CylinderGeometry(0.035, 0.08, 1.28, 8);
    vitPole.translate(-26.3, FLOOR_Y + 0.64, 14.55);
    chromeParts.push(vitPole);
    const vitHead = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.36, 0.28, 0.18)), this.monitorScreenMat);
    vitHead.position.set(-26.3, FLOOR_Y + 1.32, 14.55);
    vitHead.rotation.y = 0.5;
    this.group.add(vitHead);

    // Half-width Teal Privacy Curtain Divider (x = -23.0, z = 12.6 .. 15.2)
    const screenPostGeo = new THREE.CylinderGeometry(0.028, 0.028, 1.88, 6);
    for (const sz of [12.7, 15.1]) {
      dummy.position.set(-23.0, FLOOR_Y + 0.94, sz);
      dummy.updateMatrix();
      pushTransformedPart(chromeParts, screenPostGeo, dummy.matrix);
    }
    screenPostGeo.dispose();
    const curtainMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.06, 1.54, 2.34)), medicalMintMat);
    curtainMesh.position.set(-23.0, FLOOR_Y + 1.04, 13.9);
    this.group.add(curtainMesh);
    collisionWorld.addBox3(-23.16, FLOOR_Y, 12.56, -22.84, FLOOR_Y + 1.9, 15.24, false, true);

    // Medical Supply Shelf against South Wall (holds 2 First-Aid Kit pickups at y=3.12)
    for (const px of [-22.1, -19.7]) {
      const post = new THREE.BoxGeometry(0.08, 1.88, 0.52);
      post.translate(px, FLOOR_Y + 0.94, 14.95);
      whiteSteelParts.push(post);
    }
    for (const sy of [FLOOR_Y + 0.22, FLOOR_Y + 0.85, FLOOR_Y + 1.58]) {
      const shelf = new THREE.BoxGeometry(2.48, 0.06, 0.52);
      shelf.translate(-20.9, sy, 14.95);
      whiteSteelParts.push(shelf);
    }
    // Decorative medical supply boxes on top/bottom shelves (middle shelf stays clear for pickups)
    const supplyBoxA = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.38, 0.24, 0.3)), tealTrimMat);
    supplyBoxA.position.set(-21.6, FLOOR_Y + 1.72, 14.95);
    const supplyBoxB = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.44, 0.26, 0.32)), linenMat);
    supplyBoxB.position.set(-20.3, FLOOR_Y + 0.38, 14.95);
    this.group.add(supplyBoxA, supplyBoxB);
    collisionWorld.addBox3(-22.25, FLOOR_Y, 14.62, -19.55, FLOOR_Y + 2.0, 15.32, false, true);

    // 3 Waiting Room Chairs along West interior wall (z = 8.9, 10.15, 11.4, facing +X)
    const buildWaitingChair = (cxPos: number, czPos: number, idx: number): void => {
      const chair = new THREE.Group();
      chair.position.set(cxPos, FLOOR_Y, czPos);
      chair.rotation.y = Math.PI / 2;

      const frame = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.68, 0.08, 0.64)), chromeMat);
      frame.position.y = 0.36;
      const seat = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.64, 0.1, 0.58)), medicalMintMat);
      seat.position.y = 0.44;
      const back = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.64, 0.48, 0.1)), medicalMintMat);
      back.position.set(0, 0.72, -0.24);
      back.rotation.x = -0.08;

      const legGeo = this.trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.36, 6));
      for (const lx of [-0.28, 0.28]) {
        for (const lz of [-0.24, 0.24]) {
          const leg = new THREE.Mesh(legGeo, chromeMat);
          leg.position.set(lx, 0.18, lz);
          chair.add(leg);
        }
      }

      chair.add(frame, seat, back);
      this.group.add(chair);
      collisionWorld.addCircle(cxPos, czPos, 0.42, FLOOR_Y, FLOOR_Y + 1.15);

      this.seatAnchors.push({
        id: `clinic_waiting_chair_${idx}`,
        label: 'Clinic Waiting Chair',
        x: cxPos,
        y: FLOOR_Y + 0.48,
        z: czPos,
        yaw: Math.PI / 2,
        standBackward: false,
      });
    };

    const chairZs = [8.9, 10.15, 11.4];
    for (let i = 0; i < chairZs.length; i += 1) {
      buildWaitingChair(-26.25, chairZs[i], i + 1);
    }

    // 5. Ceiling Fluorescent Light Strips + Zero-PointLight Floor Glow Decals
    const lampParts: THREE.BufferGeometry[] = [];
    const lightStripBase = new THREE.BoxGeometry(1.45, 0.045, 0.26);
    const glowPlaneGeo = this.trackGeo(new THREE.PlaneGeometry(5.6, 5.6));
    glowPlaneGeo.rotateX(-Math.PI / 2);

    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    for (const [lx, lz] of [
      [-24.2, 11.2],
      [-19.5, 11.8],
    ] as const) {
      dummy.position.set(lx, CEILING_Y - 0.036, lz);
      dummy.updateMatrix();
      pushTransformedPart(lampParts, lightStripBase, dummy.matrix);

      const glowMesh = new THREE.Mesh(glowPlaneGeo, this.floorGlowMat);
      glowMesh.position.set(lx, FLOOR_Y + 0.025, lz);
      glowMesh.renderOrder = 6;
      this.group.add(glowMesh);
    }
    lightStripBase.dispose();

    const porchLamp = new THREE.BoxGeometry(0.95, 0.05, 0.22);
    porchLamp.translate(-22.0, doorTopY + 0.06, MIN_Z - 0.72);
    lampParts.push(porchLamp);

    const lampMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(lampParts, { keepUv: false })),
      this.lampMat,
    );
    this.group.add(lampMesh);

    // Commit merged structural geometry batches
    const exteriorMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(exteriorParts, { keepUv: true })),
      exteriorWallMat,
    );
    exteriorMesh.castShadow = true;
    exteriorMesh.receiveShadow = true;

    const interiorMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(interiorParts, { keepUv: true })),
      interiorWallMat,
    );
    interiorMesh.receiveShadow = true;

    const tealMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(tealParts, { keepUv: false })),
      tealTrimMat,
    );
    tealMesh.castShadow = true;
    tealMesh.receiveShadow = true;

    const steelMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(whiteSteelParts, { keepUv: false })),
      whiteSteelMat,
    );
    steelMesh.receiveShadow = true;

    const chromeMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(chromeParts, { keepUv: false })),
      chromeMat,
    );

    this.group.add(exteriorMesh, interiorMesh, tealMesh, steelMesh, chromeMesh);

    // 6. Rain-Proof Shelters (Main Interior + Front Porch Canopy)
    this.roofShelters.push(
      {
        id: 'tengah_clinic_main',
        minX: MIN_X - 0.1,
        maxX: MAX_X + 0.1,
        minZ: MIN_Z - 0.1,
        maxZ: MAX_Z + 0.1,
        minY: 2.0,
        roofY: CEILING_Y + 0.16,
      },
      {
        id: 'tengah_clinic_porch',
        minX: -24.8,
        maxX: -19.2,
        minZ: 5.5,
        maxZ: MIN_Z,
        minY: 2.0,
        roofY: doorTopY + 0.18,
      },
    );

    void CLINIC_POS;
  }

  public update(elapsedSeconds: number, lampFactor: number): void {
    const lf = THREE.MathUtils.clamp(lampFactor, 0, 1);
    const pulse = 0.97 + 0.03 * Math.sin(elapsedSeconds * 2.0);
    this.lampMat.emissiveIntensity = THREE.MathUtils.lerp(0.68, 1.25, lf) * pulse;
    this.ceilingMat.emissiveIntensity = THREE.MathUtils.lerp(0.1, 0.2, lf);
    this.floorGlowMat.opacity = THREE.MathUtils.lerp(0.1, 0.18, lf);
    this.logRingMat.opacity = 0.45 + 0.25 * Math.sin(elapsedSeconds * 3.2);
    this.logRingMesh.rotation.z = elapsedSeconds * 0.45;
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
    this.seatAnchors.length = 0;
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
