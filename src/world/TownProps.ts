import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import {
  PIER_BOUNDS,
  STREET_BOUNDS,
  TOWN_ELEVATION,
  getTerrainHeight,
  getWalkableHeight,
} from './Terrain';

interface ShophouseSpec {
  name: string;
  cx: number;
  cz: number;
  facingDir: 1 | -1; // +1 faces +X (west side), -1 faces -X (east side)
  widthX: number;
  depthZ: number;
  stories: 1 | 2;
  wallColor: number;
  trimColor: number;
  roofColor: number;
  shutterColor: number;
  signColor: number;
  hasBalcony: boolean;
}

function createRoadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for road texture.');
  }

  // Sun-bleached tropical asphalt base
  ctx.fillStyle = '#383a3f';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle aggregate & weathering noise
  for (let i = 0; i < 6500; i += 1) {
    const x = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const y = (Math.sin(i * 78.233) * 19341.123) % 1;
    const px = Math.abs(x) * canvas.width;
    const py = Math.abs(y) * canvas.height;
    const shade = i % 3 === 0 ? 'rgba(255,235,205,0.05)' : 'rgba(18,20,24,0.10)';
    ctx.fillStyle = shade;
    ctx.fillRect(px, py, 2 + (i % 3), 2 + ((i + 1) % 3));
  }

  // Coastal sand & dust creeping along road edges
  const leftDust = ctx.createLinearGradient(0, 0, 38, 0);
  leftDust.addColorStop(0, 'rgba(176, 154, 114, 0.55)');
  leftDust.addColorStop(1, 'rgba(176, 154, 114, 0.0)');
  ctx.fillStyle = leftDust;
  ctx.fillRect(0, 0, 38, canvas.height);

  const rightDust = ctx.createLinearGradient(canvas.width, 0, canvas.width - 38, 0);
  rightDust.addColorStop(0, 'rgba(176, 154, 114, 0.55)');
  rightDust.addColorStop(1, 'rgba(176, 154, 114, 0.0)');
  ctx.fillStyle = rightDust;
  ctx.fillRect(canvas.width - 38, 0, 38, canvas.height);

  // Faint tire tracks
  ctx.fillStyle = 'rgba(24, 24, 28, 0.16)';
  ctx.fillRect(72, 0, 22, canvas.height);
  ctx.fillRect(162, 0, 22, canvas.height);

  // Worn faded edge lines
  ctx.fillStyle = 'rgba(232, 219, 188, 0.34)';
  ctx.fillRect(18, 0, 4, canvas.height);
  ctx.fillRect(canvas.width - 22, 0, 4, canvas.height);

  // Faded dashed yellow/cream center markings
  for (let y = 24; y < canvas.height; y += 92) {
    ctx.fillStyle = 'rgba(232, 194, 114, 0.55)';
    ctx.fillRect(canvas.width / 2 - 4, y, 8, 46);
    // Scuff breaks
    ctx.fillStyle = 'rgba(56, 58, 63, 0.42)';
    ctx.fillRect(canvas.width / 2 - 4, y + 14, 8, 5);
    ctx.fillRect(canvas.width / 2 - 4, y + 32, 8, 4);
  }

  // Hairline asphalt cracks
  ctx.strokeStyle = 'rgba(22, 22, 26, 0.45)';
  ctx.lineWidth = 1.5;
  for (let c = 0; c < 14; c += 1) {
    const startX = 24 + ((c * 53) % (canvas.width - 48));
    const startY = 40 + c * 68;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(startX + (c % 2 === 0 ? 18 : -18), startY + 16);
    ctx.lineTo(startX + (c % 2 === 0 ? 30 : -26), startY + 26);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 2.5);
  texture.anisotropy = 4;
  return texture;
}

function createSidewalkTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for sidewalk texture.');
  }

  ctx.fillStyle = '#9c9383';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < 1600; i += 1) {
    const px = Math.abs((Math.sin(i * 41.3) * 9183.1) % 1) * canvas.width;
    const py = Math.abs((Math.sin(i * 19.7) * 5131.7) % 1) * canvas.height;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,245,225,0.06)' : 'rgba(42,38,32,0.08)';
    ctx.fillRect(px, py, 2, 2);
  }

  // Concrete expansion slab joints
  ctx.fillStyle = 'rgba(48, 44, 38, 0.35)';
  for (let y = 0; y < canvas.height; y += 64) {
    ctx.fillRect(0, y, canvas.width, 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 7.5);
  texture.anisotropy = 4;
  return texture;
}

function createPierPlankTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for pier texture.');
  }

  ctx.fillStyle = '#6c543e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const plankHeight = 16;
  for (let y = 0; y < canvas.height; y += plankHeight) {
    const toneOffset = ((y / plankHeight) % 5) * 6 - 12;
    const r = Math.min(255, Math.max(0, 110 + toneOffset));
    const g = Math.min(255, Math.max(0, 86 + toneOffset));
    const b = Math.min(255, Math.max(0, 64 + Math.round(toneOffset * 0.7)));
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, y + 1, canvas.width, plankHeight - 2);

    ctx.fillStyle = 'rgba(30, 22, 16, 0.55)';
    ctx.fillRect(0, y, canvas.width, 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 3.2);
  texture.anisotropy = 4;
  return texture;
}

function createGrassTuftGeometry(): THREE.BufferGeometry {
  const blades = 5;
  const positions: number[] = [];
  const normals: number[] = [];

  for (let b = 0; b < blades; b += 1) {
    const angle = (b / blades) * Math.PI * 2 + (b % 2) * 0.25;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpZ = cos;

    const baseHalfW = 0.042;
    const height = 0.28 + (b % 3) * 0.08;
    const lean = 0.14 + (b % 2) * 0.07;

    const x0 = cos * 0.04 - perpX * baseHalfW;
    const z0 = sin * 0.04 - perpZ * baseHalfW;
    const x1 = cos * 0.04 + perpX * baseHalfW;
    const z1 = sin * 0.04 + perpZ * baseHalfW;
    const xt = cos * (0.04 + lean);
    const zt = sin * (0.04 + lean);

    positions.push(x0, 0, z0, x1, 0, z1, xt, height, zt);
    normals.push(cos * 0.4, 0.9, sin * 0.4, cos * 0.4, 0.9, sin * 0.4, cos * 0.4, 0.9, sin * 0.4);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function createRadialGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for radial glow texture.');
  }

  const half = size * 0.5;
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0.0, 'rgba(255, 232, 168, 1.0)');
  gradient.addColorStop(0.32, 'rgba(255, 176, 74, 0.42)');
  gradient.addColorStop(0.7, 'rgba(255, 148, 42, 0.12)');
  gradient.addColorStop(1.0, 'rgba(255, 140, 36, 0.0)');

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface SharedLampGlowResources {
  haloSpriteMat: THREE.SpriteMaterial;
  roadPoolMat: THREE.MeshBasicMaterial;
  sidewalkPoolMat: THREE.MeshBasicMaterial;
  poolGeo: THREE.PlaneGeometry;
}

export class TownProps {
  public readonly group = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  constructor(collisionWorld: CollisionWorld) {
    this.group.name = 'OvergrownCoastalTown';

    const glowTex = this.trackTex(createRadialGlowTexture());
    const poolGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    poolGeo.rotateX(-Math.PI / 2);

    const glowResources: SharedLampGlowResources = {
      haloSpriteMat: this.trackMat(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xffd082,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
      roadPoolMat: this.trackMat(
        new THREE.MeshBasicMaterial({
          map: glowTex,
          color: 0xffb85e,
          transparent: true,
          opacity: 0.34,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      ),
      sidewalkPoolMat: this.trackMat(
        new THREE.MeshBasicMaterial({
          map: glowTex,
          color: 0xffbe68,
          transparent: true,
          opacity: 0.24,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      ),
      poolGeo,
    };

    this.buildHarborPier(collisionWorld, glowResources);
    this.buildRoadAndSidewalks();
    this.buildStreetlamps(collisionWorld, glowResources);
    this.buildBusStopShelter(collisionWorld);
    this.buildShophouses(collisionWorld);
    this.buildOvergrownGrass();
  }

  public dispose(): void {
    this.group.removeFromParent();
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    for (let i = 0; i < this.textures.length; i += 1) {
      this.textures[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.textures.push(tex);
    return tex;
  }

  private buildHarborPier(
    collisionWorld: CollisionWorld,
    glowResources: SharedLampGlowResources,
  ): void {
    const pierTex = this.trackTex(createPierPlankTexture());
    const deckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: pierTex,
        roughness: 0.9,
        metalness: 0.04,
      }),
    );

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4f3d2e,
        roughness: 0.94,
      }),
    );

    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262930,
        roughness: 0.65,
        metalness: 0.45,
      }),
    );

    const lanternGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe4a0,
        emissive: 0xffaf4c,
        emissiveIntensity: 2.3,
        roughness: 0.25,
      }),
    );

    const pierWidth = PIER_BOUNDS.maxX - PIER_BOUNDS.minX;
    const flatStartZ = PIER_BOUNDS.startZ + 3.0;
    const flatLength = PIER_BOUNDS.endZ - flatStartZ;
    const flatCenterZ = (flatStartZ + PIER_BOUNDS.endZ) * 0.5;

    // Main horizontal wooden deck
    const flatDeckGeo = this.trackGeo(new THREE.BoxGeometry(pierWidth, 0.18, flatLength));
    const flatDeck = new THREE.Mesh(flatDeckGeo, deckMat);
    flatDeck.position.set(0, PIER_BOUNDS.deckY - 0.09, flatCenterZ);
    flatDeck.castShadow = true;
    flatDeck.receiveShadow = true;
    this.group.add(flatDeck);

    // Transition ramp connecting street threshold (z=40, y=1.65) to pier deck (z=43, y=1.48)
    const rampLen = 3.25;
    const rampGeo = this.trackGeo(new THREE.BoxGeometry(pierWidth, 0.18, rampLen));
    const ramp = new THREE.Mesh(rampGeo, deckMat);
    const dy = TOWN_ELEVATION - PIER_BOUNDS.deckY;
    ramp.position.set(0, (TOWN_ELEVATION + PIER_BOUNDS.deckY) * 0.5 - 0.09, PIER_BOUNDS.startZ + 1.5);
    ramp.rotation.x = Math.atan2(dy, 3.0);
    ramp.castShadow = true;
    ramp.receiveShadow = true;
    this.group.add(ramp);

    // Side timber curb rails
    const curbGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.14, flatLength));
    for (const side of [-1, 1] as const) {
      const curb = new THREE.Mesh(curbGeo, timberMat);
      curb.position.set(side * (pierWidth * 0.5 - 0.1), PIER_BOUNDS.deckY + 0.04, flatCenterZ);
      curb.castShadow = true;
      curb.receiveShadow = true;
      this.group.add(curb);
    }

    // Pilings driven into the harbor seabed
    const pilingGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.17, 4.2, 7));
    for (let z = 44; z <= 63.5; z += 3.8) {
      for (const side of [-1, 1] as const) {
        const piling = new THREE.Mesh(pilingGeo, timberMat);
        piling.position.set(side * (pierWidth * 0.5 - 0.25), -0.45, z);
        piling.castShadow = true;
        piling.receiveShadow = true;
        this.group.add(piling);
      }
    }

    // Mooring bollards
    const bollardGeo = this.trackGeo(new THREE.CylinderGeometry(0.15, 0.18, 0.62, 8));
    const bollardCoords: Array<[number, number]> = [
      [-1.95, 50],
      [1.95, 50],
      [-1.95, 62.6],
      [1.95, 62.6],
    ];
    for (let i = 0; i < bollardCoords.length; i += 1) {
      const [bx, bz] = bollardCoords[i];
      const bollard = new THREE.Mesh(bollardGeo, timberMat);
      bollard.position.set(bx, PIER_BOUNDS.deckY + 0.24, bz);
      bollard.castShadow = true;
      this.group.add(bollard);
      collisionWorld.addCircle(bx, bz, 0.22);
    }

    // Harbor lantern post near pier tip (emissive bulb + additive halo sprite + pier light pool)
    const lampX = 1.9;
    const lampZ = 60.5;
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.08, 2.7, 7));
    const post = new THREE.Mesh(postGeo, ironMat);
    post.position.set(lampX, PIER_BOUNDS.deckY + 1.35, lampZ);
    post.castShadow = true;
    this.group.add(post);

    const bulbGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.11, 0.3, 6));
    const bulb = new THREE.Mesh(bulbGeo, lanternGlowMat);
    bulb.position.set(lampX, PIER_BOUNDS.deckY + 2.82, lampZ);
    this.group.add(bulb);

    const capGeo = this.trackGeo(new THREE.ConeGeometry(0.24, 0.18, 6));
    const cap = new THREE.Mesh(capGeo, ironMat);
    cap.position.set(lampX, PIER_BOUNDS.deckY + 3.04, lampZ);
    this.group.add(cap);

    const halo = new THREE.Sprite(glowResources.haloSpriteMat);
    halo.position.set(lampX, PIER_BOUNDS.deckY + 2.82, lampZ);
    halo.scale.set(1.85, 1.85, 1);
    this.group.add(halo);

    const pierPool = new THREE.Mesh(glowResources.poolGeo, glowResources.sidewalkPoolMat);
    pierPool.position.set(0.6, PIER_BOUNDS.deckY + 0.012, lampZ);
    pierPool.scale.set(3.2, 1, 3.6);
    this.group.add(pierPool);

    collisionWorld.addCircle(lampX, lampZ, 0.22);
  }

  private buildRoadAndSidewalks(): void {
    const roadTex = this.trackTex(createRoadTexture());
    const roadMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: roadTex,
        roughness: 0.94,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );

    const roadLen = STREET_BOUNDS.maxZ - STREET_BOUNDS.minZ;
    const roadWidth = STREET_BOUNDS.roadHalfWidth * 2;
    const roadCenterZ = (STREET_BOUNDS.minZ + STREET_BOUNDS.maxZ) * 0.5;

    const roadGeo = this.trackGeo(new THREE.PlaneGeometry(roadWidth, roadLen));
    roadGeo.rotateX(-Math.PI / 2);
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.name = 'TownAsphaltRoad';
    roadMesh.position.set(0, STREET_BOUNDS.roadY, roadCenterZ);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    // North apron leading onto the packed dirt trail
    const apronMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x454446,
        roughness: 0.96,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    const apronGeo = this.trackGeo(new THREE.CircleGeometry(3.8, 16));
    apronGeo.rotateX(-Math.PI / 2);
    const apronMesh = new THREE.Mesh(apronGeo, apronMat);
    apronMesh.position.set(0, STREET_BOUNDS.roadY - 0.004, STREET_BOUNDS.minZ);
    apronMesh.receiveShadow = true;
    this.group.add(apronMesh);

    // Raised concrete sidewalks
    const sidewalkTex = this.trackTex(createSidewalkTexture());
    const sidewalkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: sidewalkTex,
        roughness: 0.92,
        metalness: 0.02,
      }),
    );

    const swWidth = STREET_BOUNDS.sidewalkOuterX - STREET_BOUNDS.roadHalfWidth;
    const swLen = roadLen - 4.0;
    const swHeight = 0.30;
    const swGeo = this.trackGeo(new THREE.BoxGeometry(swWidth, swHeight, swLen));
    const swCenterX = STREET_BOUNDS.roadHalfWidth + swWidth * 0.5;

    for (const side of [-1, 1] as const) {
      const sidewalk = new THREE.Mesh(swGeo, sidewalkMat);
      sidewalk.position.set(
        side * swCenterX,
        STREET_BOUNDS.sidewalkY - swHeight * 0.5,
        roadCenterZ,
      );
      sidewalk.castShadow = true;
      sidewalk.receiveShadow = true;
      this.group.add(sidewalk);
    }
  }

  private buildStreetlamps(
    collisionWorld: CollisionWorld,
    glowResources: SharedLampGlowResources,
  ): void {
    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x25282e,
        roughness: 0.62,
        metalness: 0.45,
      }),
    );

    const glowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe5a8,
        emissive: 0xffb357,
        emissiveIntensity: 2.5,
        roughness: 0.2,
      }),
    );

    const baseGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.2, 0.45, 7));
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.085, 4.1, 7));
    const armGeo = this.trackGeo(new THREE.BoxGeometry(1.05, 0.07, 0.07));
    const hoodGeo = this.trackGeo(new THREE.ConeGeometry(0.28, 0.18, 6));
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 8, 6));

    const lampPlacements: Array<{ x: number; z: number; armDir: 1 | -1 }> = [
      { x: -4.15, z: 32, armDir: 1 },
      { x: 4.15, z: 24, armDir: -1 },
      { x: -4.15, z: 19.5, armDir: 1 },
      { x: 4.15, z: 8, armDir: -1 },
      { x: -4.15, z: 4, armDir: 1 },
      { x: 4.15, z: -8, armDir: -1 },
      { x: -4.15, z: -14, armDir: 1 },
      { x: 4.15, z: -21, armDir: -1 },
    ];

    for (let i = 0; i < lampPlacements.length; i += 1) {
      const { x, z, armDir } = lampPlacements[i];
      const baseY = STREET_BOUNDS.sidewalkY;

      const lamp = new THREE.Group();
      lamp.position.set(x, baseY, z);

      const base = new THREE.Mesh(baseGeo, ironMat);
      base.position.y = 0.22;
      base.castShadow = true;
      lamp.add(base);

      const pole = new THREE.Mesh(poleGeo, ironMat);
      pole.position.y = 2.05;
      pole.castShadow = true;
      lamp.add(pole);

      const arm = new THREE.Mesh(armGeo, ironMat);
      arm.position.set(armDir * 0.48, 4.05, 0);
      arm.rotation.z = armDir * 0.12;
      arm.castShadow = true;
      lamp.add(arm);

      const tipX = armDir * 0.94;
      const tipY = 4.04;

      const hood = new THREE.Mesh(hoodGeo, ironMat);
      hood.position.set(tipX, tipY + 0.08, 0);
      lamp.add(hood);

      const bulb = new THREE.Mesh(bulbGeo, glowMat);
      bulb.position.set(tipX, tipY - 0.06, 0);
      lamp.add(bulb);

      const halo = new THREE.Sprite(glowResources.haloSpriteMat);
      halo.position.set(tipX, tipY - 0.06, 0);
      halo.scale.set(2.25, 2.25, 1);
      lamp.add(halo);

      this.group.add(lamp);
      collisionWorld.addCircle(x, z, 0.22);

      // Warm additive ground light pools on road and adjacent sidewalk (zero PointLight shader cost)
      const roadPool = new THREE.Mesh(glowResources.poolGeo, glowResources.roadPoolMat);
      roadPool.position.set(x < 0 ? -1.85 : 1.85, STREET_BOUNDS.roadY + 0.015, z);
      roadPool.scale.set(3.2, 1, 4.4);
      this.group.add(roadPool);

      const sidewalkPool = new THREE.Mesh(
        glowResources.poolGeo,
        glowResources.sidewalkPoolMat,
      );
      sidewalkPool.position.set(
        x < 0 ? -4.6 : 4.6,
        STREET_BOUNDS.sidewalkY + 0.012,
        z,
      );
      sidewalkPool.scale.set(2.1, 1, 3.0);
      this.group.add(sidewalkPool);
    }
  }

  private buildBusStopShelter(collisionWorld: CollisionWorld): void {
    const cx = -5.1;
    const cz = 12.0;
    const baseY = STREET_BOUNDS.sidewalkY;

    const shelter = new THREE.Group();
    shelter.name = 'TropicalBusStopShelter';
    shelter.position.set(cx, baseY, cz);

    const frameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c363c,
        roughness: 0.72,
        metalness: 0.35,
      }),
    );

    const tealCanopyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x356968,
        roughness: 0.78,
        metalness: 0.15,
      }),
    );

    const creamWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd6cab6,
        roughness: 0.9,
      }),
    );

    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6b4e38,
        roughness: 0.9,
      }),
    );

    const rustTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x874d3b,
        roughness: 0.85,
      }),
    );

    // 4 upright shelter posts
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 2.35, 6));
    const postCoords: Array<[number, number, number]> = [
      [-0.72, -1.75, 2.25],
      [-0.72, 1.75, 2.25],
      [0.62, -1.75, 2.42],
      [0.62, 1.75, 2.42],
    ];
    for (let i = 0; i < postCoords.length; i += 1) {
      const [px, pz, h] = postCoords[i];
      const post = new THREE.Mesh(postGeo, frameMat);
      post.position.set(px, h * 0.5, pz);
      post.scale.y = h / 2.35;
      post.castShadow = true;
      post.receiveShadow = true;
      shelter.add(post);
    }

    // Back wall panel
    const backWallGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 1.95, 3.65));
    const backWall = new THREE.Mesh(backWallGeo, creamWallMat);
    backWall.position.set(-0.74, 0.98, 0);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    shelter.add(backWall);

    // Faded coastal transit board mounted on the back wall
    const placardGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.72, 1.35));
    const placard = new THREE.Mesh(placardGeo, rustTrimMat);
    placard.position.set(-0.65, 1.38, -0.45);
    shelter.add(placard);

    // Sloped corrugated teal roof canopy
    const roofGeo = this.trackGeo(new THREE.BoxGeometry(2.05, 0.1, 4.15));
    const roof = new THREE.Mesh(roofGeo, tealCanopyMat);
    roof.position.set(-0.02, 2.38, 0);
    roof.rotation.z = 0.11;
    roof.castShadow = true;
    roof.receiveShadow = true;
    shelter.add(roof);

    // Empty slatted wooden bench
    const seatGeo = this.trackGeo(new THREE.BoxGeometry(0.52, 0.08, 2.5));
    const seat = new THREE.Mesh(seatGeo, timberMat);
    seat.position.set(-0.34, 0.48, 0.15);
    seat.castShadow = true;
    seat.receiveShadow = true;
    shelter.add(seat);

    const legGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.45, 0.1));
    for (const lz of [-0.9, 0.15, 1.2]) {
      const leg = new THREE.Mesh(legGeo, frameMat);
      leg.position.set(-0.34, 0.225, lz);
      shelter.add(leg);
    }

    // Standalone bus-stop sign beside the shelter
    const signPoleGeo = this.trackGeo(new THREE.CylinderGeometry(0.038, 0.045, 2.6, 6));
    const signPole = new THREE.Mesh(signPoleGeo, frameMat);
    signPole.position.set(0.95, 1.3, 2.5);
    signPole.castShadow = true;
    shelter.add(signPole);

    const signDiscGeo = this.trackGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 12));
    signDiscGeo.rotateZ(Math.PI / 2);
    const signDisc = new THREE.Mesh(signDiscGeo, tealCanopyMat);
    signDisc.position.set(0.95, 2.48, 2.5);
    signDisc.castShadow = true;
    shelter.add(signDisc);

    this.group.add(shelter);

    // Colliders for shelter back wall/bench and sign pole
    collisionWorld.addBox(cx - 0.46, cz, 0.88, 3.7, 0);
    collisionWorld.addCircle(cx + 0.95, cz + 2.5, 0.2);
  }

  private buildShophouses(collisionWorld: CollisionWorld): void {
    const specs: ShophouseSpec[] = [
      {
        name: 'HarborProvisionShophouse',
        cx: 10.4,
        cz: 26,
        facingDir: -1,
        widthX: 6.4,
        depthZ: 8.8,
        stories: 2,
        wallColor: 0xd9c29c,
        trimColor: 0x73523b,
        roofColor: 0x914a37,
        shutterColor: 0x2f5e56,
        signColor: 0x2b4d59,
        hasBalcony: true,
      },
      {
        name: 'MarineSupplyShop',
        cx: -10.5,
        cz: 25,
        facingDir: 1,
        widthX: 6.2,
        depthZ: 8.2,
        stories: 1,
        wallColor: 0xb7cabd,
        trimColor: 0x5c4738,
        roofColor: 0x51686a,
        shutterColor: 0x8a4d3a,
        signColor: 0x7c4334,
        hasBalcony: false,
      },
      {
        name: 'TerracottaMerchantHouse',
        cx: 10.6,
        cz: 6,
        facingDir: -1,
        widthX: 6.6,
        depthZ: 9.2,
        stories: 2,
        wallColor: 0xc9886b,
        trimColor: 0xebe0cf,
        roofColor: 0x7c3e30,
        shutterColor: 0x3b4d3f,
        signColor: 0x475e48,
        hasBalcony: true,
      },
      {
        name: 'CoastalPostStation',
        cx: -10.6,
        cz: -3,
        facingDir: 1,
        widthX: 6.4,
        depthZ: 8.6,
        stories: 2,
        wallColor: 0xdfd8c8,
        trimColor: 0x3b5f70,
        roofColor: 0x874534,
        shutterColor: 0x355c6e,
        signColor: 0x2f4d5e,
        hasBalcony: true,
      },
      {
        name: 'CornerGuesthouse',
        cx: 10.4,
        cz: -14,
        facingDir: -1,
        widthX: 6.4,
        depthZ: 8.4,
        stories: 2,
        wallColor: 0x9cb3ab,
        trimColor: 0xe6dac4,
        roofColor: 0x6f4335,
        shutterColor: 0x5f4232,
        signColor: 0x664935,
        hasBalcony: false,
      },
    ];

    const darkInteriorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b191d,
        roughness: 0.95,
      }),
    );

    const vineMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3c5d30,
        roughness: 0.9,
      }),
    );

    const crateMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7a5b3e,
        roughness: 0.92,
      }),
    );

    for (let i = 0; i < specs.length; i += 1) {
      const s = specs[i];
      const baseY = TOWN_ELEVATION - 0.12;
      const storyH = 2.95;
      const totalH = s.stories * storyH;

      const house = new THREE.Group();
      house.name = s.name;
      house.position.set(s.cx, baseY, s.cz);

      const wallMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.wallColor,
          roughness: 0.9,
        }),
      );
      const trimMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.trimColor,
          roughness: 0.86,
        }),
      );
      const roofMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.roofColor,
          roughness: 0.82,
        }),
      );
      const shutterMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.shutterColor,
          roughness: 0.85,
        }),
      );
      const signMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: s.signColor,
          roughness: 0.8,
        }),
      );

      // Stone foundation plinth
      const plinthGeo = this.trackGeo(new THREE.BoxGeometry(s.widthX + 0.35, 0.35, s.depthZ + 0.35));
      const plinth = new THREE.Mesh(plinthGeo, trimMat);
      plinth.position.y = 0.18;
      plinth.receiveShadow = true;
      house.add(plinth);

      // Main building mass
      const bodyGeo = this.trackGeo(new THREE.BoxGeometry(s.widthX, totalH, s.depthZ));
      const body = new THREE.Mesh(bodyGeo, wallMat);
      body.position.y = 0.25 + totalH * 0.5;
      body.castShadow = true;
      body.receiveShadow = true;
      house.add(body);

      // Pitched coastal roof
      const roofGeo = this.trackGeo(new THREE.ConeGeometry(Math.max(s.widthX, s.depthZ) * 0.74, 2.0, 4));
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 0.25 + totalH + 0.92;
      roof.scale.set((s.widthX + 0.9) / Math.max(s.widthX, s.depthZ), 1, (s.depthZ + 0.9) / Math.max(s.widthX, s.depthZ));
      roof.castShadow = true;
      roof.receiveShadow = true;
      house.add(roof);

      // Front facade details facing the street
      const frontX = s.facingDir * (s.widthX * 0.5);

      // Five-foot-way veranda overhang & posts
      const awningDepth = 1.65;
      const awningGeo = this.trackGeo(new THREE.BoxGeometry(awningDepth, 0.14, s.depthZ + 0.2));
      const awning = new THREE.Mesh(awningGeo, roofMat);
      awning.position.set(frontX + s.facingDir * (awningDepth * 0.5), 2.75, 0);
      awning.rotation.z = s.facingDir * -0.14;
      awning.castShadow = true;
      awning.receiveShadow = true;
      house.add(awning);

      const postGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 2.68, 0.18));
      const postX = frontX + s.facingDir * (awningDepth - 0.18);
      for (const pz of [-s.depthZ * 0.42, 0, s.depthZ * 0.42]) {
        const post = new THREE.Mesh(postGeo, trimMat);
        post.position.set(postX, 1.45, pz);
        post.castShadow = true;
        house.add(post);
        collisionWorld.addCircle(s.cx + postX, s.cz + pz, 0.16);
      }

      // Recessed dark doorway
      const doorGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 2.15, 1.3));
      const door = new THREE.Mesh(doorGeo, darkInteriorMat);
      door.position.set(frontX + s.facingDir * 0.02, 1.32, 0);
      house.add(door);

      // Ground-floor shuttered windows
      const winGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 1.15, 1.05));
      for (const wz of [-s.depthZ * 0.27, s.depthZ * 0.27]) {
        const win = new THREE.Mesh(winGeo, shutterMat);
        win.position.set(frontX + s.facingDir * 0.03, 1.65, wz);
        house.add(win);
      }

      // Storefront fascia signboard
      const signGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.58, 3.6));
      const sign = new THREE.Mesh(signGeo, signMat);
      sign.position.set(frontX + s.facingDir * 0.1, 2.98, 0);
      house.add(sign);

      // Upper story windows & optional balcony
      if (s.stories === 2) {
        for (const wz of [-s.depthZ * 0.28, 0, s.depthZ * 0.28]) {
          const upperWin = new THREE.Mesh(winGeo, shutterMat);
          upperWin.position.set(frontX + s.facingDir * 0.03, 4.45, wz);
          house.add(upperWin);
        }

        if (s.hasBalcony) {
          const railGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 0.72, s.depthZ * 0.85));
          const rail = new THREE.Mesh(railGeo, trimMat);
          rail.position.set(frontX + s.facingDir * (awningDepth - 0.16), 3.35, 0);
          rail.castShadow = true;
          house.add(rail);
        }
      }

      // Creeping tropical vines along side & base
      const vineGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 1.6 + (i % 2) * 0.9, 1.8));
      const vine = new THREE.Mesh(vineGeo, vineMat);
      vine.position.set(frontX + s.facingDir * 0.04, 1.0, s.depthZ * 0.34);
      vine.castShadow = true;
      house.add(vine);

      // Weathered wooden crate beside storefront
      const crateGeo = this.trackGeo(new THREE.BoxGeometry(0.75, 0.68, 0.75));
      const crate = new THREE.Mesh(crateGeo, crateMat);
      crate.position.set(frontX + s.facingDir * 0.65, 0.58, -s.depthZ * 0.24);
      crate.rotation.y = 0.25 + i * 0.3;
      crate.castShadow = true;
      crate.receiveShadow = true;
      house.add(crate);

      this.group.add(house);

      // Register main building box collider & veranda crate collider
      collisionWorld.addBox(s.cx, s.cz, s.widthX, s.depthZ, 0);
      collisionWorld.addBox(
        s.cx + frontX + s.facingDir * 0.65,
        s.cz - s.depthZ * 0.24,
        0.82,
        0.82,
        0.25 + i * 0.3,
      );
    }
  }

  private buildOvergrownGrass(): void {
    const tuftGeo = this.trackGeo(createGrassTuftGeometry());
    const oliveGrassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c7739,
        roughness: 0.88,
        side: THREE.DoubleSide,
      }),
    );
    const lushGrassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x41642f,
        roughness: 0.88,
        side: THREE.DoubleSide,
      }),
    );

    const positionsA: Array<[number, number, number, number, number]> = [];
    const positionsB: Array<[number, number, number, number, number]> = [];

    // Helper deterministic hash
    const rand = (seed: number): number => {
      const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
      return v - Math.floor(v);
    };

    let seed = 1;
    // 1. Tufts creeping over both asphalt edges & sidewalk joints
    for (let i = 0; i < 160; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const z = -23 + rand(seed++) * 62;
      const curbCluster = rand(seed++) > 0.35;
      const xOffset = curbCluster
        ? 3.15 + rand(seed++) * 0.65 // creeping right onto asphalt shoulder!
        : 5.45 + rand(seed++) * 1.4; // outer sidewalk edge & walls
      const x = side * xOffset;
      const y = getWalkableHeight(x, z) - 0.02;
      const scale = 0.72 + rand(seed++) * 0.75;
      const rotY = rand(seed++) * Math.PI * 2;

      if (i % 2 === 0) {
        positionsA.push([x, y, z, scale, rotY]);
      } else {
        positionsB.push([x, y, z, scale, rotY]);
      }
    }

    // 2. Tufts around north turnaround, bus stop & dirt path border
    for (let i = 0; i < 80; i += 1) {
      const r1 = rand(seed++);
      const r2 = rand(seed++);
      const x = -34 * r1 + (rand(seed++) - 0.5) * 6;
      const z = -23 - r1 * 12 + (r2 - 0.5) * 6;
      const y = getTerrainHeight(x, z) - 0.02;
      if (y < 0.8) {
        continue;
      }
      const scale = 0.8 + rand(seed++) * 0.85;
      const rotY = rand(seed++) * Math.PI * 2;
      if (i % 2 === 0) {
        positionsA.push([x, y, z, scale, rotY]);
      } else {
        positionsB.push([x, y, z, scale, rotY]);
      }
    }

    const dummy = new THREE.Object3D();

    const buildBatch = (
      items: Array<[number, number, number, number, number]>,
      mat: THREE.Material,
    ): void => {
      if (items.length === 0) {
        return;
      }
      const mesh = new THREE.InstancedMesh(tuftGeo, mat, items.length);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      for (let i = 0; i < items.length; i += 1) {
        const [x, y, z, scale, rotY] = items[i];
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.group.add(mesh);
    };

    buildBatch(positionsA, oliveGrassMat);
    buildBatch(positionsB, lushGrassMat);
  }
}
