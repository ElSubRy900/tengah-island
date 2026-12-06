import * as THREE from 'three';
import type { SeatAnchor } from '../gameplay/SeatSystem';
import type { CollisionWorld } from './CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from './GeometryUtils';
import type { ProceduralTextureLibrary } from './ProceduralTextures';
import { SIGNAL_BUNKER_POS } from './Terrain';
import type { RoofShelterBounds, WetSurfaceSpec } from './WeatherSystem';

export const BUNKER_DOOR_INTERACT_POS = {
  x: SIGNAL_BUNKER_POS.x,
  y: SIGNAL_BUNKER_POS.floorY,
  z: SIGNAL_BUNKER_POS.z + 5.5,
} as const;

export const BUNKER_ARCHIVE_TERMINAL_POS = {
  x: SIGNAL_BUNKER_POS.x,
  y: SIGNAL_BUNKER_POS.floorY,
  z: SIGNAL_BUNKER_POS.z - 2.85,
} as const;

const BX = SIGNAL_BUNKER_POS.x;
const BZ = SIGNAL_BUNKER_POS.z;
const FLOOR_Y = SIGNAL_BUNKER_POS.floorY;
const CEILING_Y = FLOOR_Y + 3.4; // 17.75m
const MIN_X = BX - 5.0; // 13.0
const MAX_X = BX + 5.0; // 23.0
const MIN_Z = BZ - 5.0; // -123.0
const MAX_Z = BZ + 5.0; // -113.0
const WALL_T = 0.55;

const DOOR_MIN_X = BX - 1.3; // 16.7
const DOOR_MAX_X = BX + 1.3; // 19.3
const DOOR_TOP_Y = FLOOR_Y + 2.6;
const DOOR_CLOSED_X = BX;
const DOOR_OPEN_X = BX - 2.62;

export class SignalBunker {
  public readonly group = new THREE.Group();
  public readonly roofShelters: RoofShelterBounds[] = [];
  public readonly wetSurfaces: WetSurfaceSpec[] = [];
  public readonly seatAnchors: SeatAnchor[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly texturesToDispose: THREE.Texture[] = [];

  private readonly collisionWorld: CollisionWorld;
  private readonly doorColliderId: number;
  private readonly blastDoorGroup: THREE.Group;
  private readonly readerLedMat: THREE.MeshStandardMaterial;
  private readonly cyanLedMat: THREE.MeshStandardMaterial;
  private readonly amberLedMat: THREE.MeshStandardMaterial;
  private readonly archiveScreenMat: THREE.MeshStandardMaterial;

  private unlocked = false;
  private openProgress = 0;

  constructor(collisionWorld: CollisionWorld, textures: ProceduralTextureLibrary) {
    this.collisionWorld = collisionWorld;
    this.group.name = 'HillsideSignalBunker';

    const concreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x626664,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 0.96,
        envMapIntensity: 0.04,
      }),
    );

    this.wetSurfaces.push({
      material: concreteMat,
      dryRoughness: 0.96,
      wetRoughness: 0.44,
      dryMetalness: 0.0,
      wetMetalness: 0.04,
      dryEnvMapIntensity: 0.04,
      wetEnvMapIntensity: 0.3,
      dryColorHex: 0x626664,
      wetColorHex: 0x484b49,
    });

    const interiorFloorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x35393e,
        map: textures.asphaltPlain.map,
        roughnessMap: textures.asphaltPlain.roughnessMap,
        roughness: 0.88,
        envMapIntensity: 0.03,
      }),
    );

    const earthBermMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x52643a,
        map: textures.terrainGrass.map,
        roughnessMap: textures.terrainGrass.roughnessMap,
        roughness: 0.98,
        envMapIntensity: 0.06,
      }),
    );

    const heavySteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c3339,
        roughness: 0.54,
        metalness: 0.65,
        envMapIntensity: 0.08,
      }),
    );

    const rackMetalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e242a,
        roughness: 0.56,
        metalness: 0.58,
        envMapIntensity: 0.03,
      }),
    );

    const hazardYellowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc9922c,
        roughness: 0.68,
        metalness: 0.15,
        envMapIntensity: 0.04,
      }),
    );

    const ceilingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x32363b,
        roughness: 0.96,
        metalness: 0.0,
        envMapIntensity: 0.03,
        side: THREE.FrontSide,
      }),
    );

    const ceilingTubeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdff8ff,
        emissive: 0x8be9ff,
        emissiveIntensity: 0.85,
        roughness: 0.25,
        envMapIntensity: 0.03,
      }),
    );

    this.cyanLedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x76f2ff,
        emissive: 0x3ad8ff,
        emissiveIntensity: 1.55,
        roughness: 0.25,
        envMapIntensity: 0.03,
      }),
    );

    this.amberLedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd27d,
        emissive: 0xffa73b,
        emissiveIntensity: 1.35,
        roughness: 0.25,
        envMapIntensity: 0.03,
      }),
    );

    this.archiveScreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xaaffea,
        emissive: 0x36f5c2,
        emissiveIntensity: 1.45,
        roughness: 0.22,
        envMapIntensity: 0.03,
      }),
    );

    this.readerLedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff624a,
        emissive: 0xff3b28,
        emissiveIntensity: 1.6,
        roughness: 0.25,
        envMapIntensity: 0.03,
      }),
    );

    // 1. Concrete Floor Slab & Entry Apron (0.85m thick, top cleanly above graded 14.18m terrain)
    const floorGeo = this.trackGeo(new THREE.BoxGeometry(10.6, 0.85, 13.4));
    const floorMesh = new THREE.Mesh(floorGeo, interiorFloorMat);
    floorMesh.position.set(BX, FLOOR_Y - 0.425, BZ + 1.5);
    floorMesh.receiveShadow = true;
    this.group.add(floorMesh);

    collisionWorld.addWalkableSurface(MIN_X - 0.2, MAX_X + 0.2, MIN_Z - 0.2, MAX_Z + 3.2, FLOOR_Y, 0.85);

    // 2. Reinforced Concrete Walls & Earth-Bermed Hillside Shell
    const extConcreteParts: THREE.BufferGeometry[] = [];
    const bermParts: THREE.BufferGeometry[] = [];
    const rackParts: THREE.BufferGeometry[] = [];

    const addBunkerWall = (
      wMinX: number,
      wMaxX: number,
      wMinZ: number,
      wMaxZ: number,
      wMinY: number,
      wMaxY: number,
      addWalkCollider = true,
      useVerticalBounds = false,
      addCameraOccluder = true,
    ): void => {
      const w = wMaxX - wMinX;
      const d = wMaxZ - wMinZ;
      const h = wMaxY - wMinY;
      const sx = (wMinX + wMaxX) * 0.5;
      const sy = (wMinY + wMaxY) * 0.5;
      const sz = (wMinZ + wMaxZ) * 0.5;

      const block = new THREE.BoxGeometry(w, h, d);
      block.translate(sx, sy, sz);
      extConcreteParts.push(block);

      if (addWalkCollider) {
        collisionWorld.addBox3(wMinX, wMinY, wMinZ, wMaxX, wMaxY, wMaxZ, addCameraOccluder, useVerticalBounds);
      } else if (addCameraOccluder) {
        collisionWorld.addCameraBox(wMinX, wMinY, wMinZ, wMaxX, wMaxY, wMaxZ);
      }
    };

    // North, West, and East enclosed walls (inset slightly on Z for West/East to prevent corner overlap)
    addBunkerWall(MIN_X, MAX_X, MIN_Z, MIN_Z + WALL_T, FLOOR_Y, CEILING_Y, true, false, true);
    addBunkerWall(MIN_X, MIN_X + WALL_T, MIN_Z + WALL_T, MAX_Z - WALL_T, FLOOR_Y, CEILING_Y, true, false, true);
    addBunkerWall(MAX_X - WALL_T, MAX_X, MIN_Z + WALL_T, MAX_Z - WALL_T, FLOOR_Y, CEILING_Y, true, false, true);

    // South portal wall split around 2.6m blast doorway (DOOR_MIN_X..DOOR_MAX_X)
    addBunkerWall(MIN_X, DOOR_MIN_X, MAX_Z - WALL_T, MAX_Z, FLOOR_Y, CEILING_Y, true, false, true);
    addBunkerWall(DOOR_MAX_X, MAX_X, MAX_Z - WALL_T, MAX_Z, FLOOR_Y, CEILING_Y, true, false, true);
    addBunkerWall(DOOR_MIN_X, DOOR_MAX_X, MAX_Z - WALL_T, MAX_Z, DOOR_TOP_Y, CEILING_Y, false, true, true);

    // Concrete portal wing walls flanking the entry apron
    for (const [wx0, wx1] of [
      [MIN_X - 0.35, MIN_X + 0.45],
      [MAX_X - 0.45, MAX_X + 0.35],
    ] as const) {
      const wing = new THREE.BoxGeometry(wx1 - wx0, 2.55, 2.8);
      wing.translate((wx0 + wx1) * 0.5, FLOOR_Y + 1.275, MAX_Z + 1.42);
      extConcreteParts.push(wing);
      collisionWorld.addBox3(wx0, FLOOR_Y, MAX_Z, wx1, FLOOR_Y + 2.65, MAX_Z + 2.8, false, true);
    }

    // Thick reinforced concrete roof slab + camera occluder
    const roofSlab = new THREE.BoxGeometry(10.6, 0.56, 10.6);
    roofSlab.translate(BX, CEILING_Y + 0.28, BZ);
    extConcreteParts.push(roofSlab);
    collisionWorld.addCameraBox(MIN_X - 0.4, CEILING_Y - 0.04, MIN_Z - 0.4, MAX_X + 0.4, CEILING_Y + 1.9, MAX_Z + 0.3);

    // Separate FrontSide matte dark-concrete interior ceiling
    const intCeilingGeo = this.trackGeo(new THREE.PlaneGeometry(MAX_X - MIN_X - WALL_T * 2, MAX_Z - MIN_Z - WALL_T * 2));
    intCeilingGeo.rotateX(Math.PI / 2);
    const intCeilingMesh = new THREE.Mesh(intCeilingGeo, ceilingMat);
    intCeilingMesh.position.set(BX, CEILING_Y - 0.01, BZ);
    this.group.add(intCeilingMesh);

    // Heavy Earth-Bermed Hillside Mound wrapping West, East, North walls & roof (strictly outside interior walls)
    const topBerm = new THREE.BoxGeometry(11.6, 0.85, 11.4);
    topBerm.translate(BX, CEILING_Y + 0.99, BZ - 0.3);
    bermParts.push(topBerm);

    const crestBerm = new THREE.CylinderGeometry(3.8, 5.8, 0.9, 8);
    crestBerm.scale(1.18, 1, 1.08);
    crestBerm.translate(BX, CEILING_Y + 1.45, BZ - 0.4);
    bermParts.push(crestBerm);

    // Sloped side & rear earth embankments + exterior blockers
    const westBerm = new THREE.BoxGeometry(2.8, 3.8, 11.8);
    westBerm.rotateZ(0.24);
    westBerm.translate(MIN_X - 1.85, FLOOR_Y + 1.65, BZ - 0.3);
    bermParts.push(westBerm);
    collisionWorld.addBox3(MIN_X - 3.0, FLOOR_Y - 0.4, MIN_Z - 2.6, MIN_X + 0.05, CEILING_Y + 2.0, MAX_Z + 0.4, false, false);

    const eastBerm = new THREE.BoxGeometry(2.8, 3.8, 11.8);
    eastBerm.rotateZ(-0.24);
    eastBerm.translate(MAX_X + 1.85, FLOOR_Y + 1.65, BZ - 0.3);
    bermParts.push(eastBerm);
    collisionWorld.addBox3(MAX_X - 0.05, FLOOR_Y - 0.4, MIN_Z - 2.6, MAX_X + 3.0, CEILING_Y + 2.0, MAX_Z + 0.4, false, false);

    const northBerm = new THREE.BoxGeometry(14.8, 3.8, 2.8);
    northBerm.rotateX(-0.24);
    northBerm.translate(BX, FLOOR_Y + 1.7, MIN_Z - 1.85);
    bermParts.push(northBerm);
    collisionWorld.addBox3(MIN_X - 3.0, FLOOR_Y - 0.4, MIN_Z - 3.0, MAX_X + 3.0, CEILING_Y + 2.0, MIN_Z + 0.05, false, false);

    // Rooftop concrete exhaust vent & HF antenna mast
    const ventHood = new THREE.BoxGeometry(1.15, 0.72, 1.15);
    ventHood.translate(BX + 2.2, CEILING_Y + 1.85, BZ - 1.2);
    extConcreteParts.push(ventHood);

    const mastPart = new THREE.CylinderGeometry(0.035, 0.055, 3.4, 6);
    mastPart.translate(BX - 2.4, CEILING_Y + 3.1, BZ - 1.6);
    rackParts.push(mastPart);

    // Stenciled "SIGNAL BUNKER 04" concrete lintel header plate
    const signCanvas = document.createElement('canvas');
    signCanvas.width = 512;
    signCanvas.height = 128;
    const sCtx = signCanvas.getContext('2d');
    if (sCtx) {
      sCtx.fillStyle = '#32373c';
      sCtx.fillRect(0, 0, 512, 128);
      sCtx.strokeStyle = '#c9922c';
      sCtx.lineWidth = 8;
      sCtx.strokeRect(8, 8, 496, 112);
      sCtx.fillStyle = '#e8dfd0';
      sCtx.font = 'bold 42px Inter, system-ui, sans-serif';
      sCtx.textAlign = 'center';
      sCtx.textBaseline = 'middle';
      sCtx.fillText('SIGNAL BUNKER 04', 256, 66);
    }
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    signTex.needsUpdate = true;
    this.texturesToDispose.push(signTex);

    const signMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: signTex,
        roughness: 0.78,
        metalness: 0.12,
        envMapIntensity: 0.08,
      }),
    );
    const signMesh = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(2.5, 0.56)), signMat);
    signMesh.position.set(BX, FLOOR_Y + 3.0, MAX_Z + 0.03);
    this.group.add(signMesh);

    // Entry approach bollards
    const bollardGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.85, 8);
    for (const bxPos of [BX - 2.15, BX + 2.15]) {
      const bMesh = new THREE.Mesh(this.trackGeo(bollardGeo.clone()), hazardYellowMat);
      bMesh.position.set(bxPos, FLOOR_Y + 0.425, MAX_Z + 2.45);
      bMesh.castShadow = true;
      this.group.add(bMesh);
      collisionWorld.addCircle(bxPos, MAX_Z + 2.45, 0.2, FLOOR_Y, FLOOR_Y + 1.1);
    }
    bollardGeo.dispose();

    // 3. Sliding Steel Blast Door & Keycard Reader Panel
    this.blastDoorGroup = new THREE.Group();
    this.blastDoorGroup.name = 'SignalBunkerBlastDoor';
    this.blastDoorGroup.position.set(DOOR_CLOSED_X, FLOOR_Y, MAX_Z - WALL_T * 0.5);

    const doorPanel = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.66, 2.6, 0.28)), heavySteelMat);
    doorPanel.position.y = 1.3;
    doorPanel.castShadow = true;
    doorPanel.receiveShadow = true;
    this.blastDoorGroup.add(doorPanel);

    const ribGeo = this.trackGeo(new THREE.BoxGeometry(2.5, 0.1, 0.34));
    for (const ry of [0.55, 1.3, 2.05]) {
      const rib = new THREE.Mesh(ribGeo, rackMetalMat);
      rib.position.y = ry;
      this.blastDoorGroup.add(rib);
    }

    const hazardBar = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.58, 0.14, 0.32)), hazardYellowMat);
    hazardBar.position.y = 0.12;
    this.blastDoorGroup.add(hazardBar);

    const lockWheel = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.22, 0.035, 8, 12)), hazardYellowMat);
    lockWheel.position.set(0.7, 1.25, 0.18);
    this.blastDoorGroup.add(lockWheel);
    this.group.add(this.blastDoorGroup);

    this.doorColliderId = collisionWorld.addDynamicBox3(
      DOOR_MIN_X - 0.05,
      FLOOR_Y,
      MAX_Z - WALL_T - 0.05,
      DOOR_MAX_X + 0.05,
      FLOOR_Y + 2.75,
      MAX_Z + 0.05,
      true,
      true,
    );

    // Wall-mounted Keycard Reader Panel on right portal jamb
    const readerBox = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.24, 0.36, 0.12)), rackMetalMat);
    readerBox.position.set(DOOR_MAX_X + 0.42, FLOOR_Y + 1.28, MAX_Z + 0.06);
    const readerLed = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.14, 0.05, 0.14)), this.readerLedMat);
    readerLed.position.set(DOOR_MAX_X + 0.42, FLOOR_Y + 1.38, MAX_Z + 0.07);
    this.group.add(readerBox, readerLed);

    // 4. Atmospheric Bunker Interior (Zero New PointLights!)
    // 4a. 3 West Server Racks with Cyan/Amber LED strips
    const rackGeo = new THREE.BoxGeometry(0.84, 2.25, 1.35);
    const ledBarGeo = this.trackGeo(new THREE.BoxGeometry(0.05, 0.04, 0.95));
    const rackZCoords = [BZ - 2.8, BZ - 0.4, BZ + 2.0];
    const dummy = new THREE.Object3D();

    for (let r = 0; r < rackZCoords.length; r += 1) {
      const rz = rackZCoords[r];
      dummy.position.set(MIN_X + WALL_T + 0.62, FLOOR_Y + 1.125, rz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(rackParts, rackGeo, dummy.matrix);

      for (let b = 0; b < 4; b += 1) {
        const bar = new THREE.Mesh(ledBarGeo, b % 2 === 0 ? this.cyanLedMat : this.amberLedMat);
        bar.position.set(MIN_X + WALL_T + 1.05, FLOOR_Y + 0.55 + b * 0.42, rz);
        this.group.add(bar);
      }
      collisionWorld.addBox3(
        MIN_X + WALL_T,
        FLOOR_Y,
        rz - 0.72,
        MIN_X + WALL_T + 1.12,
        FLOOR_Y + 2.35,
        rz + 0.72,
        false,
        true,
      );
    }
    rackGeo.dispose();

    // 4b. North Telemetry & Oscilloscope Console + Classified Archive Terminal
    const deskPart = new THREE.BoxGeometry(4.8, 0.92, 1.02);
    deskPart.translate(BX, FLOOR_Y + 0.46, BZ - 3.65);
    rackParts.push(deskPart);
    collisionWorld.addBox3(BX - 2.48, FLOOR_Y, BZ - 4.35, BX + 2.48, FLOOR_Y + 2.1, BZ - 2.98, false, true);

    const monitorHousingGeo = this.trackGeo(new THREE.BoxGeometry(0.95, 0.68, 0.42));
    const monitorScreenGeo = this.trackGeo(new THREE.PlaneGeometry(0.78, 0.5));
    const monitorConfigs: Array<{ x: number; mat: THREE.MeshStandardMaterial }> = [
      { x: BX - 1.45, mat: this.cyanLedMat },
      { x: BX, mat: this.archiveScreenMat },
      { x: BX + 1.45, mat: this.amberLedMat },
    ];
    for (let m = 0; m < monitorConfigs.length; m += 1) {
      const cfg = monitorConfigs[m];
      const housing = new THREE.Mesh(monitorHousingGeo, rackMetalMat);
      housing.position.set(cfg.x, FLOOR_Y + 1.26, BZ - 3.76);
      const screen = new THREE.Mesh(monitorScreenGeo, cfg.mat);
      screen.position.set(cfg.x, FLOOR_Y + 1.26, BZ - 3.54);
      this.group.add(housing, screen);
    }

    // Keyboard tray on central Classified Archive Terminal
    const keyboardMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.62, 0.04, 0.24)), heavySteelMat);
    keyboardMesh.position.set(BX, FLOOR_Y + 0.94, BZ - 3.3);
    this.group.add(keyboardMesh);

    // 4c. East Emergency Supply Rack (ration_bunker & battery_bunker placed on middle shelf at y = FLOOR_Y + 0.96)
    for (const sz of [BZ - 2.4, BZ + 0.5]) {
      const post = new THREE.BoxGeometry(0.84, 1.95, 0.08);
      post.translate(MAX_X - WALL_T - 0.55, FLOOR_Y + 0.975, sz);
      rackParts.push(post);
    }
    for (const sy of [FLOOR_Y + 0.22, FLOOR_Y + 0.92, FLOOR_Y + 1.68]) {
      const shelf = new THREE.BoxGeometry(0.84, 0.06, 2.98);
      shelf.translate(MAX_X - WALL_T - 0.55, sy, BZ - 0.95);
      rackParts.push(shelf);
    }
    collisionWorld.addBox3(MAX_X - WALL_T - 1.05, FLOOR_Y, BZ - 2.52, MAX_X - WALL_T, FLOOR_Y + 2.1, BZ + 0.62, false, true);

    // 4d. East-South Industrial Metal Bench (registered for Sit)
    const benchX = BX + 3.25;
    const benchZ = BZ + 2.4;
    const benchSeat = new THREE.BoxGeometry(0.62, 0.08, 1.78);
    benchSeat.translate(benchX, FLOOR_Y + 0.44, benchZ);
    rackParts.push(benchSeat);
    for (const bzOff of [-0.72, 0.72]) {
      const bLeg = new THREE.BoxGeometry(0.54, 0.42, 0.08);
      bLeg.translate(benchX, FLOOR_Y + 0.21, benchZ + bzOff);
      rackParts.push(bLeg);
    }
    collisionWorld.addBox3(benchX - 0.36, FLOOR_Y, benchZ - 0.94, benchX + 0.36, FLOOR_Y + 0.95, benchZ + 0.94, false, true);

    this.seatAnchors.push({
      id: 'bunker_metal_bench',
      label: 'Bunker Bench',
      x: benchX,
      y: FLOOR_Y + 0.48,
      z: benchZ,
      yaw: -Math.PI / 2,
      standBackward: false,
    });

    // 4e. Caged Overhead Fluorescent Bars & Soft Cyan Floor Glow Decals (Zero PointLights)
    const tubeGeo = this.trackGeo(new THREE.BoxGeometry(2.2, 0.06, 0.22));
    for (const tz of [BZ - 2.0, BZ + 1.8]) {
      const tube = new THREE.Mesh(tubeGeo, ceilingTubeMat);
      tube.position.set(BX, CEILING_Y - 0.05, tz);
      this.group.add(tube);
    }

    const glowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.radialGlow,
        color: 0x5be8ff,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    const glowGeo = this.trackGeo(new THREE.PlaneGeometry(5.6, 5.6));
    glowGeo.rotateX(-Math.PI / 2);
    for (const [gx, gz] of [
      [BX, BZ - 1.9],
      [BX, BZ + 1.7],
    ] as const) {
      const glow = new THREE.Mesh(glowGeo, glowMat);
      glow.position.set(gx, FLOOR_Y + 0.025, gz);
      glow.renderOrder = 6;
      this.group.add(glow);
    }

    // Finalize merged meshes
    const extConcreteMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(extConcreteParts, { keepUv: true })),
      concreteMat,
    );
    extConcreteMesh.castShadow = true;
    extConcreteMesh.receiveShadow = true;

    const bermMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(bermParts, { keepUv: true })),
      earthBermMat,
    );
    bermMesh.castShadow = true;
    bermMesh.receiveShadow = true;

    const rackMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(rackParts, { keepUv: false })),
      rackMetalMat,
    );
    rackMesh.castShadow = true;
    rackMesh.receiveShadow = true;

    this.group.add(extConcreteMesh, bermMesh, rackMesh);

    // 5. Roof Shelter inside chamber
    this.roofShelters.push({
      id: 'signal_bunker_chamber',
      minX: MIN_X - 0.1,
      maxX: MAX_X + 0.1,
      minZ: MIN_Z - 0.1,
      maxZ: MAX_Z + 0.1,
      minY: FLOOR_Y - 0.5,
      roofY: CEILING_Y + 0.1,
    });
  }

  public setUnlocked(unlocked: boolean, instant = false): void {
    this.unlocked = unlocked;
    if (instant) {
      this.openProgress = unlocked ? 1 : 0;
      this.applyDoorTransform();
    }
  }

  public update(deltaSeconds: number, elapsedSeconds: number): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const target = this.unlocked ? 1 : 0;
    if (this.openProgress !== target) {
      const rate = 0.48; // ~2.1s heavy hydraulic slide
      if (this.openProgress < target) {
        this.openProgress = Math.min(1, this.openProgress + rate * dt);
      } else {
        this.openProgress = Math.max(0, this.openProgress - rate * dt * 2.0);
      }
      this.applyDoorTransform();
    }

    // Subtle server telemetry & keycard reader pulse
    this.cyanLedMat.emissiveIntensity = 1.25 + 0.35 * Math.sin(elapsedSeconds * 2.8);
    this.amberLedMat.emissiveIntensity = 1.05 + 0.45 * Math.sin(elapsedSeconds * 4.2 + 1.1);
    this.archiveScreenMat.emissiveIntensity = 1.25 + 0.25 * Math.sin(elapsedSeconds * 2.1);

    if (this.unlocked) {
      this.readerLedMat.color.setHex(0x4effc2);
      this.readerLedMat.emissive.setHex(0x28e6a2);
      this.readerLedMat.emissiveIntensity = 1.35;
    } else {
      const blink = 0.5 + 0.5 * Math.sin(elapsedSeconds * 4.0);
      this.readerLedMat.color.setHex(0xff624a);
      this.readerLedMat.emissive.setHex(0xff3b28);
      this.readerLedMat.emissiveIntensity = 0.35 + blink * 1.45;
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
    for (let i = 0; i < this.texturesToDispose.length; i += 1) {
      this.texturesToDispose[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.texturesToDispose.length = 0;
    this.roofShelters.length = 0;
    this.wetSurfaces.length = 0;
    this.seatAnchors.length = 0;
  }

  private applyDoorTransform(): void {
    const smooth = this.openProgress * this.openProgress * (3 - 2 * this.openProgress);
    this.blastDoorGroup.position.x = THREE.MathUtils.lerp(DOOR_CLOSED_X, DOOR_OPEN_X, smooth);
    this.collisionWorld.setDynamicBoxEnabled(this.doorColliderId, this.openProgress < 0.72);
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
