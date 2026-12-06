import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface TexturePairOptions {
  wrapS: THREE.Wrapping;
  wrapT: THREE.Wrapping;
  repeatX: number;
  repeatY: number;
  isColorMap: boolean;
}

function createCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for procedural texture.');
  }
  return { canvas, ctx };
}

function hash2D(ix: number, iy: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileableNoise2D(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const x = u * periodX;
  const y = v * periodY;

  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;

  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const ix0 = ((x0 % periodX) + periodX) % periodX;
  const iy0 = ((y0 % periodY) + periodY) % periodY;
  const ix1 = (ix0 + 1) % periodX;
  const iy1 = (iy0 + 1) % periodY;

  const n00 = hash2D(ix0, iy0, seed);
  const n10 = hash2D(ix1, iy0, seed);
  const n01 = hash2D(ix0, iy1, seed);
  const n11 = hash2D(ix1, iy1, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function tileableFbm2D(
  u: number,
  v: number,
  basePeriodX: number,
  basePeriodY: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;

  for (let i = 0; i < octaves; i += 1) {
    sum += amp * tileableNoise2D(u, v, px, py, seed + i * 19.3);
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }

  return sum / norm;
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export class ProceduralTextureLibrary {
  public readonly road: PbrTextureSet;
  public readonly asphaltPlain: PbrTextureSet;
  public readonly sidewalk: PbrTextureSet;
  public readonly plasterWeathered: PbrTextureSet;
  public readonly plasterStucco: PbrTextureSet;
  public readonly pierTimber: PbrTextureSet;
  public readonly terrainSand: PbrTextureSet;
  public readonly terrainGrass: PbrTextureSet;
  public readonly graniteRock: PbrTextureSet;
  public readonly treeBark: PbrTextureSet;
  public readonly radialGlow: THREE.CanvasTexture;
  public readonly signTengahMart: THREE.CanvasTexture;
  public readonly signKopiCafe: THREE.CanvasTexture;
  public readonly shophouseSigns: readonly THREE.CanvasTexture[];

  private readonly anisotropy: number;
  private readonly textures: THREE.CanvasTexture[] = [];

  constructor(maxAnisotropy = 4) {
    this.anisotropy = Math.max(1, Math.min(4, Math.floor(maxAnisotropy)));

    this.road = this.createRoadSet();
    this.asphaltPlain = this.createAsphaltPlainSet();
    this.sidewalk = this.createSidewalkSet();
    this.plasterWeathered = this.createPlasterSet(true);
    this.plasterStucco = this.createPlasterSet(false);
    this.pierTimber = this.createPierTimberSet();
    this.terrainSand = this.createTerrainSandSet();
    this.terrainGrass = this.createTerrainGrassSet();
    this.graniteRock = this.createGraniteRockSet();
    this.treeBark = this.createTreeBarkSet();
    this.radialGlow = this.createRadialGlowTexture();
    this.signTengahMart = this.createTengahMartSign();
    this.signKopiCafe = this.createKopiCafeSign();
    this.shophouseSigns = [
      this.createShophouseSign('HARBOR PROVISIONS', '#25434f', '#eadbc0', '#c8734b'),
      this.createShophouseSign('MARINE SUPPLY', '#6e3a2d', '#efe2ca', '#39605e'),
      this.createShophouseSign('MERCHANT HOUSE', '#3f5440', '#eee0c6', '#c56e49'),
      this.createShophouseSign('COASTAL POST', '#284554', '#efe5d2', '#d2894b'),
      this.createShophouseSign('WEST GUESTHOUSE', '#584030', '#efe2cc', '#446d68'),
      this.createShophouseSign('EAST HARDWARE', '#314942', '#ede0c8', '#c66d42'),
    ];
  }

  public dispose(): void {
    for (let i = 0; i < this.textures.length; i += 1) {
      this.textures[i].dispose();
    }
    this.textures.length = 0;
  }

  private finalizeTexture(
    canvas: HTMLCanvasElement,
    options: TexturePairOptions,
  ): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = options.isColorMap ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = options.wrapS;
    tex.wrapT = options.wrapT;
    tex.repeat.set(options.repeatX, options.repeatY);
    tex.anisotropy = this.anisotropy;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    this.textures.push(tex);
    return tex;
  }

  private createRoadSet(): PbrTextureSet {
    const width = 256;
    const height = 1024;
    const colorCanvas = createCanvas(width, height);
    const roughCanvas = createCanvas(width, height);

    const colorImg = colorCanvas.ctx.createImageData(width, height);
    const roughImg = roughCanvas.ctx.createImageData(width, height);

    const cData = colorImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < height; y += 1) {
      const v = y / height;
      for (let x = 0; x < width; x += 1) {
        const u = x / width;
        const idx = (y * width + x) * 4;

        const coarse = tileableFbm2D(u, v, 8, 32, 3, 1.7);
        const fine = tileableNoise2D(u, v, 64, 256, 9.1);
        const micro = tileableNoise2D(u, v, 128, 512, 17.4);

        // Clean weathered charcoal-gray asphalt with subtle aggregate grain
        let r = 102 + (coarse - 0.5) * 9 + (fine - 0.5) * 10 + (micro - 0.5) * 8;
        let g = 100 + (coarse - 0.5) * 9 + (fine - 0.5) * 10 + (micro - 0.5) * 8;
        let b = 101 + (coarse - 0.5) * 8 + (fine - 0.5) * 9 + (micro - 0.5) * 7;

        // Subtle worn tire track bands
        const trackL = Math.exp(-Math.pow((x - 82) / 17, 2));
        const trackR = Math.exp(-Math.pow((x - 174) / 17, 2));
        const trackMask = Math.max(trackL, trackR);
        r -= trackMask * 3.5;
        g -= trackMask * 3.5;
        b -= trackMask * 3.0;

        // Coastal wind-blown sand creeping over asphalt edges
        const edgeDist = Math.min(x, width - 1 - x);
        const sandEdgeNoise = tileableFbm2D(u, v, 6, 24, 2, 5.2) * 10;
        const edgeDust = 1 - smoothstep(4, 34 + sandEdgeNoise, edgeDist);
        if (edgeDust > 0.01) {
          r = THREE.MathUtils.lerp(r, 184 + fine * 14, edgeDust * 0.52);
          g = THREE.MathUtils.lerp(g, 161 + fine * 12, edgeDust * 0.52);
          b = THREE.MathUtils.lerp(b, 124 + fine * 10, edgeDust * 0.52);
        }

        cData[idx] = clampByte(r);
        cData[idx + 1] = clampByte(g);
        cData[idx + 2] = clampByte(b);
        cData[idx + 3] = 255;

        // Even matte asphalt roughness without harsh specular patches
        const roughVal = clampByte(
          222 + (coarse - 0.5) * 12 + (fine - 0.5) * 12 - trackMask * 20 + edgeDust * 12,
        );
        rData[idx] = roughVal;
        rData[idx + 1] = roughVal;
        rData[idx + 2] = roughVal;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    // Worn faded edge lines
    const cCtx = colorCanvas.ctx;
    cCtx.fillStyle = 'rgba(232, 219, 188, 0.36)';
    cCtx.fillRect(18, 0, 4, height);
    cCtx.fillRect(width - 22, 0, 4, height);

    // Faded dashed amber center markings with gentle scuff breaks
    for (let y = 24; y < height; y += 92) {
      cCtx.fillStyle = 'rgba(232, 194, 114, 0.56)';
      cCtx.fillRect(width / 2 - 4, y, 8, 46);
      cCtx.fillStyle = 'rgba(98, 96, 94, 0.24)';
      cCtx.fillRect(width / 2 - 4, y + 14, 8, 5);
      cCtx.fillRect(width / 2 - 4, y + 32, 8, 4);
    }

    // Subtle weathered hairline seams on albedo + roughness
    const rCtx = roughCanvas.ctx;
    cCtx.strokeStyle = 'rgba(68, 68, 72, 0.26)';
    rCtx.strokeStyle = 'rgba(240, 240, 240, 0.35)';
    cCtx.lineWidth = 1.0;
    rCtx.lineWidth = 1.1;

    for (let c = 0; c < 14; c += 1) {
      const startX = 28 + ((c * 53) % (width - 56));
      const startY = (44 + c * 70) % (height - 40);
      const dx1 = c % 2 === 0 ? 18 : -17;
      const dx2 = c % 2 === 0 ? 31 : -27;

      for (const ctx of [cCtx, rCtx]) {
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(startX + dx1, startY + 15);
        ctx.lineTo(startX + dx2, startY + 28);
        ctx.stroke();
      }
    }

    const optsBase = {
      wrapS: THREE.ClampToEdgeWrapping as THREE.Wrapping,
      wrapT: THREE.RepeatWrapping as THREE.Wrapping,
      repeatX: 1,
      repeatY: 2.5,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createAsphaltPlainSet(): PbrTextureSet {
    const size = 256;
    const colorCanvas = createCanvas(size, size);
    const roughCanvas = createCanvas(size, size);

    const colorImg = colorCanvas.ctx.createImageData(size, size);
    const roughImg = roughCanvas.ctx.createImageData(size, size);

    const cData = colorImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < size; y += 1) {
      const v = y / size;
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        const coarse = tileableFbm2D(u, v, 8, 8, 3, 4.3);
        const fine = tileableNoise2D(u, v, 64, 64, 11.7);
        const micro = tileableNoise2D(u, v, 128, 128, 22.9);

        const r = 102 + (coarse - 0.5) * 9 + (fine - 0.5) * 10 + (micro - 0.5) * 8;
        const g = 100 + (coarse - 0.5) * 9 + (fine - 0.5) * 10 + (micro - 0.5) * 8;
        const b = 101 + (coarse - 0.5) * 8 + (fine - 0.5) * 9 + (micro - 0.5) * 7;

        cData[idx] = clampByte(r);
        cData[idx + 1] = clampByte(g);
        cData[idx + 2] = clampByte(b);
        cData[idx + 3] = 255;

        const roughVal = clampByte(222 + (coarse - 0.5) * 12 + (fine - 0.5) * 12);
        rData[idx] = roughVal;
        rData[idx + 1] = roughVal;
        rData[idx + 2] = roughVal;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    const cCtx = colorCanvas.ctx;
    const rCtx = roughCanvas.ctx;
    cCtx.strokeStyle = 'rgba(68, 68, 72, 0.26)';
    rCtx.strokeStyle = 'rgba(240, 240, 240, 0.35)';
    cCtx.lineWidth = 1.0;
    rCtx.lineWidth = 1.1;

    for (let c = 0; c < 6; c += 1) {
      const sx = 32 + ((c * 43) % (size - 64));
      const sy = 28 + ((c * 51) % (size - 56));
      for (const ctx of [cCtx, rCtx]) {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + (c % 2 === 0 ? 22 : -18), sy + 18);
        ctx.lineTo(sx + (c % 2 === 0 ? 34 : -30), sy + 32);
        ctx.stroke();
      }
    }

    const optsBase = {
      wrapS: THREE.RepeatWrapping as THREE.Wrapping,
      wrapT: THREE.RepeatWrapping as THREE.Wrapping,
      repeatX: 1,
      repeatY: 1,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createSidewalkSet(): PbrTextureSet {
    const width = 256;
    const height = 512;
    const colorCanvas = createCanvas(width, height);
    const roughCanvas = createCanvas(width, height);

    const colorImg = colorCanvas.ctx.createImageData(width, height);
    const roughImg = roughCanvas.ctx.createImageData(width, height);

    const cData = colorImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < height; y += 1) {
      const v = y / height;
      const slabIndex = Math.floor(y / 64);
      const slabLocalY = y % 64;
      const isJoint = slabLocalY <= 1 || slabLocalY >= 63;
      const isBevelHighlight = slabLocalY === 2;
      const nearJoint = Math.exp(-Math.min(slabLocalY, 64 - slabLocalY) * 0.24);
      const slabShift = (hash2D(slabIndex, 3, 4.1) - 0.5) * 12;

      for (let x = 0; x < width; x += 1) {
        const u = x / width;
        const idx = (y * width + x) * 4;

        const blotch = tileableFbm2D(u, v, 6, 12, 3, 21.3);
        const grit = tileableNoise2D(u, v, 64, 128, 33.7);
        const micro = tileableNoise2D(u, v, 128, 256, 48.2);

        let r = 154 + slabShift + (blotch - 0.5) * 24 + (grit - 0.5) * 18 + (micro - 0.5) * 10;
        let g = 145 + slabShift + (blotch - 0.5) * 22 + (grit - 0.5) * 16 + (micro - 0.5) * 10;
        let b = 128 + slabShift * 0.8 + (blotch - 0.5) * 19 + (grit - 0.5) * 14 + (micro - 0.5) * 9;

        // Subtle moss/damp grime hugging expansion joints
        if (nearJoint > 0.04) {
          const mossiness = nearJoint * smoothstep(0.38, 0.72, blotch);
          r = THREE.MathUtils.lerp(r, 94, mossiness * 0.58);
          g = THREE.MathUtils.lerp(g, 106, mossiness * 0.54);
          b = THREE.MathUtils.lerp(b, 78, mossiness * 0.58);
        }

        if (isBevelHighlight) {
          r += 16;
          g += 15;
          b += 13;
        }

        if (isJoint) {
          r *= 0.48;
          g *= 0.48;
          b *= 0.48;
        }

        cData[idx] = clampByte(r);
        cData[idx + 1] = clampByte(g);
        cData[idx + 2] = clampByte(b);
        cData[idx + 3] = 255;

        const roughVal = isJoint
          ? 248
          : clampByte(224 + (grit - 0.5) * 26 - nearJoint * 24);
        rData[idx] = roughVal;
        rData[idx + 1] = roughVal;
        rData[idx + 2] = roughVal;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    const optsBase = {
      wrapS: THREE.RepeatWrapping as THREE.Wrapping,
      wrapT: THREE.RepeatWrapping as THREE.Wrapping,
      repeatX: 1,
      repeatY: 7.5,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createPlasterSet(withMossWeathering: boolean): PbrTextureSet {
    const size = 256;
    const colorCanvas = createCanvas(size, size);
    const roughCanvas = createCanvas(size, size);

    const colorImg = colorCanvas.ctx.createImageData(size, size);
    const roughImg = roughCanvas.ctx.createImageData(size, size);

    const cData = colorImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < size; y += 1) {
      const v = y / size; // 0 = top of canvas (UV V=1), 1 = bottom of canvas (UV V=0)
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        const trowel = tileableFbm2D(u, v, 5, 5, 3, 63.2);
        const grain = tileableNoise2D(u, v, 32, 32, 77.9);
        const hairline = tileableNoise2D(u * 1.4, v * 0.7, 16, 16, 91.5);

        // Light neutral plaster tint with crisp baked trowel & hairline relief
        let r = 234 + (trowel - 0.5) * 26 + (grain - 0.5) * 14;
        let g = 232 + (trowel - 0.5) * 24 + (grain - 0.5) * 14;
        let b = 226 + (trowel - 0.5) * 23 + (grain - 0.5) * 13;

        let roughVal = 222 + (trowel - 0.5) * 28 + (grain - 0.5) * 18;

        if (hairline > 0.92 && trowel > 0.55) {
          r -= 22;
          g -= 22;
          b -= 20;
        }

        if (withMossWeathering) {
          // Subtle tropical dampness & moss rising smoothly from bottom edge (v -> 1)
          const mossHeightMask = smoothstep(0.68, 0.99, v + (trowel - 0.5) * 0.14);
          const mossPatch = mossHeightMask * smoothstep(0.32, 0.74, trowel * 0.7 + grain * 0.3);
          const dampBand = smoothstep(0.76, 1.0, v) * 0.24;

          r *= 1 - dampBand * 0.45;
          g *= 1 - dampBand * 0.34;
          b *= 1 - dampBand * 0.48;

          if (mossPatch > 0.01) {
            r = THREE.MathUtils.lerp(r, 124, mossPatch * 0.68);
            g = THREE.MathUtils.lerp(g, 152, mossPatch * 0.58);
            b = THREE.MathUtils.lerp(b, 98, mossPatch * 0.68);
            roughVal -= mossHeightMask * 24;
          }
        }

        cData[idx] = clampByte(r);
        cData[idx + 1] = clampByte(g);
        cData[idx + 2] = clampByte(b);
        cData[idx + 3] = 255;

        const rByte = clampByte(roughVal);
        rData[idx] = rByte;
        rData[idx + 1] = rByte;
        rData[idx + 2] = rByte;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    const optsBase = {
      wrapS: THREE.RepeatWrapping as THREE.Wrapping,
      wrapT: (withMossWeathering ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping) as THREE.Wrapping,
      repeatX: 2,
      repeatY: 1,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createPierTimberSet(): PbrTextureSet {
    const width = 256;
    const height = 512;
    const plankHeight = 16;

    const colorCanvas = createCanvas(width, height);
    const roughCanvas = createCanvas(width, height);

    const colorImg = colorCanvas.ctx.createImageData(width, height);
    const roughImg = roughCanvas.ctx.createImageData(width, height);

    const cData = colorImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < height; y += 1) {
      const plankIdx = Math.floor(y / plankHeight);
      const localY = y % plankHeight;
      const isGap = localY === 0 || localY === plankHeight - 1;
      const isBevelEdge = localY === 1;
      const plankTone = (hash2D(plankIdx, 7, 11.4) - 0.5) * 28;
      const plankSeed = hash2D(plankIdx, 19, 2.8) * 31.7;
      const v = y / height;

      for (let x = 0; x < width; x += 1) {
        const u = x / width;
        const idx = (y * width + x) * 4;

        // Horizontal wood fiber streaks along each plank
        const fiber = tileableNoise2D(u + plankSeed, v * 5.0, 4, 96, 102.3);
        const fineGrain = tileableNoise2D(u + plankSeed * 0.3, v * 8.0, 12, 160, 114.9);
        const centerWear = Math.exp(-Math.pow((u - 0.5) / 0.28, 2));

        let r = 108 + plankTone + (fiber - 0.5) * 32 + (fineGrain - 0.5) * 18 + centerWear * 12;
        let g = 84 + plankTone * 0.85 + (fiber - 0.5) * 26 + (fineGrain - 0.5) * 15 + centerWear * 10;
        let b = 61 + plankTone * 0.65 + (fiber - 0.5) * 19 + (fineGrain - 0.5) * 11 + centerWear * 8;

        let roughVal = 222 + (fiber - 0.5) * 24 - centerWear * 36;

        if (isBevelEdge) {
          r += 14;
          g += 11;
          b += 8;
        }

        // Subtle salt-bleached edge grain and dark seam grooves
        if (isGap) {
          r *= 0.28;
          g *= 0.28;
          b *= 0.28;
          roughVal = 248;
        }

        cData[idx] = clampByte(r);
        cData[idx + 1] = clampByte(g);
        cData[idx + 2] = clampByte(b);
        cData[idx + 3] = 255;

        const rByte = clampByte(roughVal);
        rData[idx] = rByte;
        rData[idx + 1] = rByte;
        rData[idx + 2] = rByte;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    // Subtle weathered nail heads along plank ends
    const cCtx = colorCanvas.ctx;
    for (let y = plankHeight * 0.5; y < height; y += plankHeight) {
      for (const nx of [14, width - 14]) {
        cCtx.fillStyle = 'rgba(32, 24, 18, 0.82)';
        cCtx.fillRect(nx - 1.5, y - 3, 3, 3);
        cCtx.fillRect(nx - 1.5, y + 2, 3, 3);
      }
    }

    const optsBase = {
      wrapS: THREE.RepeatWrapping as THREE.Wrapping,
      wrapT: THREE.RepeatWrapping as THREE.Wrapping,
      repeatX: 1,
      repeatY: 3.2,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createTerrainSandSet(): PbrTextureSet {
    const size = 256;
    const colorCanvas = createCanvas(size, size);
    const roughCanvas = createCanvas(size, size);

    const colorImg = colorCanvas.ctx.createImageData(size, size);
    const roughImg = roughCanvas.ctx.createImageData(size, size);

    const cData = colorImg.data;
    const rData = roughImg.data;

    const tau = Math.PI * 2;
    for (let y = 0; y < size; y += 1) {
      const v = y / size;
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        const warp = tileableFbm2D(u, v, 3, 3, 2, 130.5);
        const ripplePhase = (u * 5.0 + v * 3.0) * tau + (warp - 0.5) * 3.2;
        const ripple = 0.5 + 0.5 * Math.sin(ripplePhase);
        const fineGrain = tileableNoise2D(u, v, 64, 64, 144.2);
        const sparkle = tileableNoise2D(u, v, 128, 128, 159.8);

        // Bright neutral detail multiplier for vertexColors sand (crisp baked wind ripples)
        const shade = 220 + ripple * 27 + (fineGrain - 0.5) * 18 + (sparkle > 0.92 ? 12 : 0);
        cData[idx] = clampByte(shade + 3);
        cData[idx + 1] = clampByte(shade + 1);
        cData[idx + 2] = clampByte(shade - 4);
        cData[idx + 3] = 255;

        const roughVal = clampByte(216 + (fineGrain - 0.5) * 24 - ripple * 10 - (sparkle > 0.94 ? 46 : 0));
        rData[idx] = roughVal;
        rData[idx + 1] = roughVal;
        rData[idx + 2] = roughVal;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    const optsBase = {
      wrapS: THREE.RepeatWrapping as THREE.Wrapping,
      wrapT: THREE.RepeatWrapping as THREE.Wrapping,
      repeatX: 75,
      repeatY: 75,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createTerrainGrassSet(): PbrTextureSet {
    const size = 256;
    const colorCanvas = createCanvas(size, size);
    const roughCanvas = createCanvas(size, size);

    const colorImg = colorCanvas.ctx.createImageData(size, size);
    const roughImg = roughCanvas.ctx.createImageData(size, size);

    const cData = colorImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < size; y += 1) {
      const v = y / size;
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        const clump = tileableFbm2D(u, v, 4, 4, 3, 201.7);
        const blade = tileableNoise2D(u, v, 32, 32, 217.4);
        const soil = tileableNoise2D(u, v, 64, 64, 231.9);

        // Multi-tone neutral/warm turf & soil modulation over vertexColors (crisper clump/blade contrast)
        const soilPatch = smoothstep(0.58, 0.88, clump);
        let r = 230 + (clump - 0.5) * 30 + (blade - 0.5) * 24 + soilPatch * 16;
        let g = 240 + (clump - 0.5) * 26 + (blade - 0.5) * 25 - soilPatch * 12;
        let b = 218 + (clump - 0.5) * 22 + (blade - 0.5) * 18 - soilPatch * 10;

        if (soil > 0.78) {
          r += 9;
          g -= 10;
          b -= 10;
        }

        cData[idx] = clampByte(r);
        cData[idx + 1] = clampByte(g);
        cData[idx + 2] = clampByte(b);
        cData[idx + 3] = 255;

        const roughVal = clampByte(226 + (clump - 0.5) * 22 + (blade - 0.5) * 20);
        rData[idx] = roughVal;
        rData[idx + 1] = roughVal;
        rData[idx + 2] = roughVal;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    const optsBase = {
      wrapS: THREE.RepeatWrapping as THREE.Wrapping,
      wrapT: THREE.RepeatWrapping as THREE.Wrapping,
      repeatX: 75,
      repeatY: 75,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createGraniteRockSet(): PbrTextureSet {
    const size = 256;
    const colorCanvas = createCanvas(size, size);
    const roughCanvas = createCanvas(size, size);

    const colorImg = colorCanvas.ctx.createImageData(size, size);
    const roughImg = roughCanvas.ctx.createImageData(size, size);

    const cData = colorImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < size; y += 1) {
      const v = y / size;
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        const strata = tileableFbm2D(u, v, 5, 8, 3, 301.2);
        const vein = tileableFbm2D(
          (u + strata * 0.14) % 1,
          v,
          4,
          4,
          2,
          311.5,
        );
        const quartz = tileableNoise2D(u, v, 48, 48, 319.7);
        const biotite = tileableNoise2D(u, v, 96, 96, 337.1);
        const crevice = smoothstep(0.045, 0.0, Math.abs(vein - 0.5));

        // Bright neutral mineral multiplier so vertex colors (wet base, granite, moss) shine cleanly
        const shade =
          214 + (strata - 0.5) * 38 + (quartz - 0.5) * 26 + (biotite - 0.5) * 18;
        let r = shade + 3;
        let g = shade + 1;
        let b = shade - 4;

        if (quartz > 0.78) {
          r += 16;
          g += 15;
          b += 12;
        }
        if (biotite < 0.22) {
          r -= 26;
          g -= 25;
          b -= 23;
        }
        if (crevice > 0.01) {
          const k = 1 - crevice * 0.24;
          r *= k;
          g *= k;
          b *= k;
        }

        cData[idx] = clampByte(r);
        cData[idx + 1] = clampByte(g);
        cData[idx + 2] = clampByte(b);
        cData[idx + 3] = 255;

        const roughVal = clampByte(
          226 +
            (strata - 0.5) * 22 +
            (biotite - 0.5) * 16 -
            (quartz > 0.78 ? 38 : 0) +
            crevice * 26,
        );
        rData[idx] = roughVal;
        rData[idx + 1] = roughVal;
        rData[idx + 2] = roughVal;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    const optsBase = {
      wrapS: THREE.RepeatWrapping as THREE.Wrapping,
      wrapT: THREE.RepeatWrapping as THREE.Wrapping,
      repeatX: 2,
      repeatY: 2,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createTreeBarkSet(): PbrTextureSet {
    const size = 256;
    const colorCanvas = createCanvas(size, size);
    const roughCanvas = createCanvas(size, size);

    const colorImg = colorCanvas.ctx.createImageData(size, size);
    const roughImg = roughCanvas.ctx.createImageData(size, size);

    const cData = colorImg.data;
    const rData = roughImg.data;
    const tau = Math.PI * 2;

    for (let y = 0; y < size; y += 1) {
      const v = y / size;
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        const furrow = tileableFbm2D(u, v, 14, 4, 3, 407.3);
        const grain = tileableNoise2D(u, v, 48, 16, 421.9);
        const micro = tileableNoise2D(u, v, 96, 32, 439.5);
        const ringPhase = v * tau * 10 + (furrow - 0.5) * 3.5;
        const ringBand = Math.pow(0.5 + 0.5 * Math.sin(ringPhase), 3.0);

        const base =
          206 +
          (furrow - 0.5) * 44 +
          (grain - 0.5) * 24 +
          (micro - 0.5) * 14 -
          ringBand * 22;

        cData[idx] = clampByte(base + 6);
        cData[idx + 1] = clampByte(base + 1);
        cData[idx + 2] = clampByte(base - 8);
        cData[idx + 3] = 255;

        const roughVal = clampByte(
          228 + (furrow - 0.5) * 20 + ringBand * 16 + (grain - 0.5) * 16,
        );
        rData[idx] = roughVal;
        rData[idx + 1] = roughVal;
        rData[idx + 2] = roughVal;
        rData[idx + 3] = 255;
      }
    }

    colorCanvas.ctx.putImageData(colorImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);

    const optsBase = {
      wrapS: THREE.RepeatWrapping as THREE.Wrapping,
      wrapT: THREE.RepeatWrapping as THREE.Wrapping,
      repeatX: 1,
      repeatY: 2,
    };

    return {
      map: this.finalizeTexture(colorCanvas.canvas, { ...optsBase, isColorMap: true }),
      roughnessMap: this.finalizeTexture(roughCanvas.canvas, { ...optsBase, isColorMap: false }),
    };
  }

  private createRadialGlowTexture(): THREE.CanvasTexture {
    const size = 128;
    const { canvas, ctx } = createCanvas(size, size);
    ctx.clearRect(0, 0, size, size);

    const half = size * 0.5;
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
    gradient.addColorStop(0.0, 'rgba(255, 236, 178, 1.0)');
    gradient.addColorStop(0.22, 'rgba(255, 198, 108, 0.54)');
    gradient.addColorStop(0.45, 'rgba(255, 160, 62, 0.18)');
    gradient.addColorStop(0.65, 'rgba(205, 114, 34, 0.035)');
    gradient.addColorStop(0.80, 'rgba(0, 0, 0, 0.0)');
    gradient.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    this.textures.push(texture);
    return texture;
  }

  private applySignWeathering(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    seed: number,
  ): void {
    // Sun-bleached top fade & damp moss bottom grime
    const topFade = ctx.createLinearGradient(0, 0, 0, height);
    topFade.addColorStop(0.0, 'rgba(255, 246, 224, 0.14)');
    topFade.addColorStop(0.55, 'rgba(0, 0, 0, 0.0)');
    topFade.addColorStop(1.0, 'rgba(24, 30, 20, 0.24)');
    ctx.fillStyle = topFade;
    ctx.fillRect(0, 0, width, height);

    // Rain rust streaks & corner wear
    for (let i = 0; i < 24; i += 1) {
      const rx = hash2D(i, 1, seed) * width;
      const rw = 2 + hash2D(i, 2, seed) * 6;
      const rh = 10 + hash2D(i, 3, seed) * (height * 0.45);
      const ry = hash2D(i, 4, seed) * (height * 0.4);
      ctx.fillStyle =
        i % 3 === 0 ? 'rgba(116, 62, 32, 0.22)' : 'rgba(232, 224, 204, 0.12)';
      ctx.fillRect(rx, ry, rw, rh);
    }

    // Fine paint speckles & scuffs
    for (let s = 0; s < 55; s += 1) {
      const sx = hash2D(s, 9, seed) * width;
      const sy = hash2D(s, 11, seed) * height;
      const sw = 1.5 + hash2D(s, 13, seed) * 5;
      const sh = 1.5 + hash2D(s, 17, seed) * 2.5;
      ctx.fillStyle =
        s % 2 === 0 ? 'rgba(32, 26, 20, 0.18)' : 'rgba(240, 232, 214, 0.16)';
      ctx.fillRect(sx, sy, sw, sh);
    }
  }

  private createTengahMartSign(): THREE.CanvasTexture {
    const width = 512;
    const height = 128;
    const { canvas, ctx } = createCanvas(width, height);

    ctx.fillStyle = '#214d40';
    ctx.fillRect(0, 0, width, height);

    // Classic convenience store orange & cream band
    ctx.fillStyle = '#d9763b';
    ctx.fillRect(0, height - 22, width, 16);
    ctx.fillStyle = '#efe2c7';
    ctx.fillRect(0, height - 26, width, 4);

    // Outer painted frame
    ctx.strokeStyle = 'rgba(242, 229, 198, 0.72)';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, width - 16, height - 16);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8f0dc';
    ctx.font = '800 46px "Inter", "Roboto", system-ui, sans-serif';
    ctx.fillText('TENGAH MART', width * 0.5, 48);

    ctx.fillStyle = '#ffd99e';
    ctx.font = '700 16px "Inter", "Roboto", system-ui, sans-serif';
    ctx.fillText('PROVISIONS  •  COLD DRINKS  •  SUNDRIES', width * 0.5, 86);

    this.applySignWeathering(ctx, width, height, 31.7);

    return this.finalizeTexture(canvas, {
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      repeatX: 1,
      repeatY: 1,
      isColorMap: true,
    });
  }

  private createKopiCafeSign(): THREE.CanvasTexture {
    const width = 512;
    const height = 128;
    const { canvas, ctx } = createCanvas(width, height);

    ctx.fillStyle = '#245250';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = '#e6c993';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, width - 20, height - 20);
    ctx.strokeStyle = 'rgba(214, 128, 72, 0.65)';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, width - 32, height - 32);

    // Vintage coffee cup emblem on left
    ctx.fillStyle = '#f5e7cb';
    ctx.fillRect(42, 50, 34, 28);
    ctx.beginPath();
    ctx.arc(59, 78, 17, 0, Math.PI);
    ctx.fill();
    ctx.fillRect(36, 94, 46, 5);
    ctx.strokeStyle = '#f5e7cb';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(78, 63, 9, -Math.PI * 0.5, Math.PI * 0.5);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f7ebd2';
    ctx.font = '800 46px Georgia, "Times New Roman", serif';
    ctx.fillText('KOPI CAFE', width * 0.54, 48);

    ctx.fillStyle = '#e7c17a';
    ctx.font = '600 16px "Inter", "Roboto", system-ui, sans-serif';
    ctx.fillText('TRADITIONAL KOPI  •  KAYA TOAST  •  TEH', width * 0.54, 88);

    this.applySignWeathering(ctx, width, height, 68.4);

    return this.finalizeTexture(canvas, {
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      repeatX: 1,
      repeatY: 1,
      isColorMap: true,
    });
  }

  private createShophouseSign(
    title: string,
    bgHex: string,
    textHex: string,
    accentHex: string,
  ): THREE.CanvasTexture {
    const width = 384;
    const height = 96;
    const { canvas, ctx } = createCanvas(width, height);

    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = accentHex;
    ctx.fillRect(10, 10, width - 20, 6);
    ctx.fillRect(10, height - 16, width - 20, 6);

    ctx.strokeStyle = 'rgba(244, 232, 206, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, width - 16, height - 16);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = textHex;
    ctx.font = '700 28px Georgia, "Times New Roman", serif';
    ctx.fillText(title, width * 0.5, height * 0.52);

    this.applySignWeathering(ctx, width, height, title.length * 13.7);

    return this.finalizeTexture(canvas, {
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      repeatX: 1,
      repeatY: 1,
      isColorMap: true,
    });
  }
}
