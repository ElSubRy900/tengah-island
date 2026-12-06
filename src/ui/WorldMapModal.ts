import type { MapResourceDot } from '../gameplay/CampfireSystem';
import type { QuestMarker } from '../gameplay/MissionSystem';
import type { SavedCampfireCoords, WaypointCoords } from '../gameplay/SaveSystem';
import { LORE_NOTES } from '../gameplay/SurvivalTypes';
import type { BoatMapPose } from '../vehicles/CoastalBoat';
import type { RoverMapPose } from '../vehicles/IslandRover';
import type { FerryMapPose } from '../world/RescueFerry';
import {
  BRIDGE_BOUNDS,
  CLINIC_POS,
  COASTAL_RING_ROAD_POINTS,
  DIRT_TRAIL_POLYLINES,
  ISLAND_POIS,
  LIGHTHOUSE_POS,
  OVERHEAD_BRIDGE_POS,
  PIER_BOUNDS,
  RADIO_TOWER_POS,
  RING_ROAD_CONNECTOR_POLYLINES,
  RING_ROAD_HALF_WIDTH,
  SAFEHOUSE_POS,
  SE_CAUSEWAY_BOUNDS,
  SHIPWRECK_POS,
  SIGNAL_BUNKER_POS,
  STREAM_SAMPLES,
  STREET_BOUNDS,
  type ZoneName,
  getTerrainHeight,
  getZoneName,
} from '../world/Terrain';
import { MAP_BUILDING_FOOTPRINTS } from '../world/TownProps';

export interface WorldMapData {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  discoveredZones: ReadonlySet<ZoneName>;
  readNoteIds: ReadonlySet<string>;
  waypoint: WaypointCoords | null;
  questMarkers: readonly QuestMarker[];
  objectiveText: string;
  ferryPos: FerryMapPose | null;
  boatPos: BoatMapPose | null;
  roverPos?: RoverMapPose | null;
  campfires: readonly SavedCampfireCoords[];
  materials?: readonly MapResourceDot[];
  showSignalBunker?: boolean;
  signalBunkerUnlocked?: boolean;
}

export interface WorldMapCallbacks {
  onSetWaypoint: (x: number, z: number) => void;
  onClearWaypoint: () => void;
  onPauseChange: (paused: boolean) => void;
}

const MAP_WORLD_MIN = -245;
const MAP_WORLD_MAX = 245;
const MAP_WORLD_SPAN = MAP_WORLD_MAX - MAP_WORLD_MIN;
const BASE_MAP_RESOLUTION = 512;
const TERRAIN_SAMPLE_GRID = 246;
const TOTAL_ZONES = ISLAND_POIS.length;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function worldToNorm(worldCoord: number): number {
  return (worldCoord - MAP_WORLD_MIN) / MAP_WORLD_SPAN;
}

function normToWorld(norm: number): number {
  return MAP_WORLD_MIN + norm * MAP_WORLD_SPAN;
}

export class WorldMapModal {
  private readonly callbacks: WorldMapCallbacks;

  private readonly backdropElement: HTMLDivElement;
  private readonly modalElement: HTMLElement;
  private readonly summaryEl: HTMLSpanElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly canvasElement: HTMLCanvasElement;
  private readonly footerStatusEl: HTMLSpanElement;
  private readonly clearPinBtn: HTMLButtonElement;

  private baseMapCanvas: HTMLCanvasElement | null = null;
  private latestData: WorldMapData | null = null;
  private isOpenState = false;
  private activeTapPointerId: number | null = null;
  private tapStartX = 0;
  private tapStartY = 0;

  constructor(root: HTMLElement, callbacks: WorldMapCallbacks) {
    this.callbacks = callbacks;

    this.backdropElement = document.createElement('div');
    this.backdropElement.id = 'world-map-backdrop';
    this.backdropElement.className = 'modal-backdrop world-map-backdrop';
    this.backdropElement.hidden = true;
    this.backdropElement.setAttribute('aria-hidden', 'true');

    this.modalElement = document.createElement('section');
    this.modalElement.id = 'world-map-modal';
    this.modalElement.className = 'world-map-modal touch-control-interactive';
    this.modalElement.setAttribute('role', 'dialog');
    this.modalElement.setAttribute('aria-modal', 'true');
    this.modalElement.setAttribute('aria-label', 'Tengah Island Topographical Map');

    const header = document.createElement('header');
    header.className = 'modal-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'world-map-title-wrap';

    const title = document.createElement('h2');
    title.className = 'modal-title';
    title.textContent = '🗺️ ISLAND MAP';

    this.summaryEl = document.createElement('span');
    this.summaryEl.className = 'world-map-summary';
    this.summaryEl.textContent = `Zones 1/${TOTAL_ZONES} • Notes 0/${LORE_NOTES.length}`;

    titleWrap.append(title, this.summaryEl);

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'modal-close-btn touch-control-interactive';
    this.closeBtn.setAttribute('aria-label', 'Close island map');
    this.closeBtn.textContent = '✕';

    header.append(titleWrap, this.closeBtn);

    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'world-map-canvas-wrap';

    this.canvasElement = document.createElement('canvas');
    this.canvasElement.id = 'world-map-canvas';
    this.canvasElement.className = 'world-map-canvas touch-control-interactive';
    this.canvasElement.setAttribute(
      'aria-label',
      'Interactive topographical map of Tengah Island. Tap anywhere to place a compass waypoint.',
    );

    canvasWrap.append(this.canvasElement);

    const footer = document.createElement('footer');
    footer.className = 'modal-footer world-map-footer';

    this.footerStatusEl = document.createElement('span');
    this.footerStatusEl.className = 'world-map-footer-status';
    this.footerStatusEl.textContent = 'Tap anywhere on the map to pin a compass waypoint.';

    this.clearPinBtn = document.createElement('button');
    this.clearPinBtn.id = 'world-map-clear-pin-btn';
    this.clearPinBtn.type = 'button';
    this.clearPinBtn.className = 'world-map-clear-btn touch-control-interactive';
    this.clearPinBtn.textContent = 'Clear Pin';
    this.clearPinBtn.hidden = true;

    footer.append(this.footerStatusEl, this.clearPinBtn);
    this.modalElement.append(header, canvasWrap, footer);
    this.backdropElement.append(this.modalElement);
    root.append(this.backdropElement);

    this.backdropElement.addEventListener('pointerdown', this.onBackdropPointerDown);
    this.modalElement.addEventListener('pointerdown', this.stopPointerPropagation);
    this.closeBtn.addEventListener('click', this.onCloseClick);
    this.clearPinBtn.addEventListener('click', this.onClearPinClick);
    this.canvasElement.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvasElement.addEventListener('pointerup', this.onCanvasPointerUp);
    this.canvasElement.addEventListener('pointercancel', this.onCanvasPointerCancel);
    window.addEventListener('resize', this.onWindowResize, { passive: true });
  }

  public get isOpen(): boolean {
    return this.isOpenState;
  }

  public open(data: WorldMapData): void {
    this.latestData = {
      playerX: data.playerX,
      playerZ: data.playerZ,
      playerYaw: data.playerYaw,
      discoveredZones: data.discoveredZones,
      readNoteIds: data.readNoteIds,
      waypoint: data.waypoint ? { x: data.waypoint.x, z: data.waypoint.z } : null,
      questMarkers: data.questMarkers.slice(),
      objectiveText: data.objectiveText,
      ferryPos: data.ferryPos ? { ...data.ferryPos } : null,
      boatPos: data.boatPos ? { ...data.boatPos } : null,
      roverPos: data.roverPos ? { ...data.roverPos } : null,
      campfires: data.campfires.map((cf) => ({ x: cf.x, z: cf.z })),
      materials: data.materials
        ? data.materials.map((m) => ({ x: m.x, z: m.z, kind: m.kind }))
        : undefined,
      showSignalBunker: data.showSignalBunker === true,
      signalBunkerUnlocked: data.signalBunkerUnlocked === true,
    };

    this.isOpenState = true;
    this.backdropElement.hidden = false;
    this.backdropElement.classList.add('is-open');
    this.backdropElement.setAttribute('aria-hidden', 'false');
    this.callbacks.onPauseChange(true);

    this.ensureBaseMapBuilt();
    this.syncHeaderAndFooter();
    this.redraw();
  }

  public close(): boolean {
    if (!this.isOpenState) {
      return false;
    }
    this.isOpenState = false;
    this.activeTapPointerId = null;
    this.backdropElement.classList.remove('is-open');
    this.backdropElement.setAttribute('aria-hidden', 'true');
    this.backdropElement.hidden = true;
    this.callbacks.onPauseChange(false);
    return true;
  }

  public toggle(data: WorldMapData): void {
    if (this.isOpenState) {
      this.close();
    } else {
      this.open(data);
    }
  }

  public refreshIfOpen(data: WorldMapData): void {
    if (!this.isOpenState) {
      return;
    }
    this.latestData = {
      playerX: data.playerX,
      playerZ: data.playerZ,
      playerYaw: data.playerYaw,
      discoveredZones: data.discoveredZones,
      readNoteIds: data.readNoteIds,
      waypoint: data.waypoint ? { x: data.waypoint.x, z: data.waypoint.z } : null,
      questMarkers: data.questMarkers.slice(),
      objectiveText: data.objectiveText,
      ferryPos: data.ferryPos ? { ...data.ferryPos } : null,
      boatPos: data.boatPos ? { ...data.boatPos } : null,
      roverPos: data.roverPos ? { ...data.roverPos } : null,
      campfires: data.campfires.map((cf) => ({ x: cf.x, z: cf.z })),
      materials: data.materials
        ? data.materials.map((m) => ({ x: m.x, z: m.z, kind: m.kind }))
        : undefined,
      showSignalBunker: data.showSignalBunker === true,
      signalBunkerUnlocked: data.signalBunkerUnlocked === true,
    };
    this.syncHeaderAndFooter();
    this.redraw();
  }

  public dispose(): void {
    this.backdropElement.removeEventListener('pointerdown', this.onBackdropPointerDown);
    this.modalElement.removeEventListener('pointerdown', this.stopPointerPropagation);
    this.closeBtn.removeEventListener('click', this.onCloseClick);
    this.clearPinBtn.removeEventListener('click', this.onClearPinClick);
    this.canvasElement.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvasElement.removeEventListener('pointerup', this.onCanvasPointerUp);
    this.canvasElement.removeEventListener('pointercancel', this.onCanvasPointerCancel);
    window.removeEventListener('resize', this.onWindowResize);

    this.backdropElement.remove();
    this.baseMapCanvas = null;
    this.latestData = null;
  }

  private syncHeaderAndFooter(): void {
    if (!this.latestData) {
      return;
    }
    let discoveredCount = 0;
    for (let i = 0; i < ISLAND_POIS.length; i += 1) {
      if (this.latestData.discoveredZones.has(ISLAND_POIS[i].name)) {
        discoveredCount += 1;
      }
    }
    this.summaryEl.textContent = `Zones ${discoveredCount}/${TOTAL_ZONES} • Notes ${this.latestData.readNoteIds.size}/${LORE_NOTES.length}`;

    if (this.latestData.waypoint) {
      const dist = Math.round(
        Math.hypot(
          this.latestData.waypoint.x - this.latestData.playerX,
          this.latestData.waypoint.z - this.latestData.playerZ,
        ),
      );
      const zone = getZoneName(this.latestData.waypoint.x, this.latestData.waypoint.z);
      this.footerStatusEl.textContent = `📍 Waypoint • ${dist}m (${zone})`;
      this.clearPinBtn.hidden = false;
    } else {
      this.footerStatusEl.textContent =
        this.latestData.objectiveText.length > 0
          ? `${this.latestData.objectiveText} • Tap map to pin`
          : 'Tap anywhere on the map to pin a compass waypoint.';
      this.clearPinBtn.hidden = true;
    }
  }

  private ensureBaseMapBuilt(): void {
    if (this.baseMapCanvas !== null) {
      return;
    }

    const baseCanvas = document.createElement('canvas');
    baseCanvas.width = BASE_MAP_RESOLUTION;
    baseCanvas.height = BASE_MAP_RESOLUTION;
    const ctx = baseCanvas.getContext('2d');
    if (!ctx) {
      return;
    }

    // 1. Sample deterministic heightmap onto compact grid
    const gridN = TERRAIN_SAMPLE_GRID;
    const heights = new Float32Array(gridN * gridN);
    const stepWorld = MAP_WORLD_SPAN / (gridN - 1);

    for (let row = 0; row < gridN; row += 1) {
      const wz = MAP_WORLD_MIN + row * stepWorld;
      const offset = row * gridN;
      for (let col = 0; col < gridN; col += 1) {
        const wx = MAP_WORLD_MIN + col * stepWorld;
        heights[offset + col] = getTerrainHeight(wx, wz);
      }
    }

    // 2. Render topographical terrain + bathymetry + contour lines
    const terrainCanvas = document.createElement('canvas');
    terrainCanvas.width = gridN;
    terrainCanvas.height = gridN;
    const tCtx = terrainCanvas.getContext('2d');
    if (tCtx) {
      const img = tCtx.createImageData(gridN, gridN);
      const data = img.data;

      for (let row = 0; row < gridN; row += 1) {
        const rUp = row > 0 ? row - 1 : 0;
        const rDn = row < gridN - 1 ? row + 1 : gridN - 1;
        for (let col = 0; col < gridN; col += 1) {
          const cLt = col > 0 ? col - 1 : 0;
          const cRt = col < gridN - 1 ? col + 1 : gridN - 1;

          const idx = row * gridN + col;
          const h = heights[idx];
          const hL = heights[row * gridN + cLt];
          const hR = heights[row * gridN + cRt];
          const hU = heights[rUp * gridN + col];
          const hD = heights[rDn * gridN + col];

          const dhx = (hR - hL) / (2 * stepWorld);
          const dhz = (hD - hU) / (2 * stepWorld);
          const shade = clamp(0.95 - dhx * 0.42 - dhz * 0.42, 0.72, 1.2);

          let r = 20;
          let g = 52;
          let b = 74;

          if (h < -1.8) {
            const t = clamp((h + 4.6) / 2.8, 0, 1);
            r = lerp(14, 22, t);
            g = lerp(34, 62, t);
            b = lerp(52, 84, t);
          } else if (h < 0.0) {
            const t = clamp((h + 1.8) / 1.8, 0, 1);
            r = lerp(24, 54, t);
            g = lerp(68, 128, t);
            b = lerp(90, 132, t);
          } else if (h < 0.95) {
            const t = clamp(h / 0.95, 0, 1);
            r = lerp(218, 198, t);
            g = lerp(196, 178, t);
            b = lerp(148, 124, t);
          } else if (h < 3.5) {
            const t = clamp((h - 0.95) / 2.55, 0, 1);
            r = lerp(84, 72, t);
            g = lerp(124, 114, t);
            b = lerp(68, 56, t);
          } else if (h < 12.0) {
            const t = clamp((h - 3.5) / 8.5, 0, 1);
            r = lerp(68, 58, t);
            g = lerp(110, 92, t);
            b = lerp(54, 48, t);
          } else {
            const t = clamp((h - 12.0) / 14.0, 0, 1);
            r = lerp(74, 128, t);
            g = lerp(98, 114, t);
            b = lerp(56, 84, t);
          }

          if (h >= 0) {
            r *= shade;
            g *= shade;
            b *= shade;

            // Subtle shoreline highlight
            if (h < 0.18 && (hL < 0 || hR < 0 || hU < 0 || hD < 0)) {
              r = lerp(r, 245, 0.45);
              g = lerp(g, 232, 0.45);
              b = lerp(b, 200, 0.45);
            }

            // Crisp 4m topographical elevation contour lines
            const contourPhase = h / 4.0;
            const contourDist = Math.abs(contourPhase - Math.round(contourPhase));
            if (h > 1.2 && contourDist < 0.045) {
              r *= 0.82;
              g *= 0.84;
              b *= 0.82;
            }
          }

          const p = idx * 4;
          data[p] = clamp(Math.round(r), 0, 255);
          data[p + 1] = clamp(Math.round(g), 0, 255);
          data[p + 2] = clamp(Math.round(b), 0, 255);
          data[p + 3] = 255;
        }
      }

      tCtx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(terrainCanvas, 0, 0, BASE_MAP_RESOLUTION, BASE_MAP_RESOLUTION);
    }

    const toPx = (wx: number): number => worldToNorm(wx) * BASE_MAP_RESOLUTION;
    const toPy = (wz: number): number => worldToNorm(wz) * BASE_MAP_RESOLUTION;
    const scaleM = BASE_MAP_RESOLUTION / MAP_WORLD_SPAN;

    // 3. Rainforest freshwater stream
    if (STREAM_SAMPLES.length > 1) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(78, 198, 214, 0.88)';
      ctx.lineWidth = Math.max(3.2, 4.2 * scaleM);
      ctx.beginPath();
      for (let i = 0; i < STREAM_SAMPLES.length; i += 1) {
        const s = STREAM_SAMPLES[i];
        const sx = toPx(s.x);
        const sy = toPy(s.z);
        if (i === 0) {
          ctx.moveTo(sx, sy);
        } else {
          ctx.lineTo(sx, sy);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // 4. Dirt trails
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(202, 168, 118, 0.86)';
    ctx.lineWidth = Math.max(2.2, 2.8 * scaleM);
    ctx.setLineDash([4, 3]);
    for (let tIdx = 0; tIdx < DIRT_TRAIL_POLYLINES.length; tIdx += 1) {
      const pts = DIRT_TRAIL_POLYLINES[tIdx];
      if (pts.length < 2) {
        continue;
      }
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 1) {
        const px = toPx(pts[i].x);
        const py = toPy(pts[i].z);
        if (i === 0) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    }
    ctx.restore();

    // 4.8 Full 360° Coastal Ring Road & Town connectors
    if (COASTAL_RING_ROAD_POINTS.length >= 3) {
      const ringW = Math.max(2.6, RING_ROAD_HALF_WIDTH * 2 * scaleM);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const traceRingAndConnectors = (): void => {
        ctx.beginPath();
        for (let i = 0; i < COASTAL_RING_ROAD_POINTS.length; i += 1) {
          const pt = COASTAL_RING_ROAD_POINTS[i];
          const px = toPx(pt.x);
          const py = toPy(pt.z);
          if (i === 0) {
            ctx.moveTo(px, py);
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.closePath();
        for (let c = 0; c < RING_ROAD_CONNECTOR_POLYLINES.length; c += 1) {
          const line = RING_ROAD_CONNECTOR_POLYLINES[c];
          for (let i = 0; i < line.length; i += 1) {
            const px = toPx(line[i].x);
            const py = toPy(line[i].z);
            if (i === 0) {
              ctx.moveTo(px, py);
            } else {
              ctx.lineTo(px, py);
            }
          }
        }
      };

      // Subtle shoulder border + clean asphalt fill + dashed centerline
      ctx.strokeStyle = 'rgba(235, 224, 198, 0.42)';
      ctx.lineWidth = ringW + 1.4;
      traceRingAndConnectors();
      ctx.stroke();

      ctx.strokeStyle = '#3b3e47';
      ctx.lineWidth = ringW;
      traceRingAndConnectors();
      ctx.stroke();

      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(238, 212, 138, 0.45)';
      ctx.lineWidth = 0.7;
      traceRingAndConnectors();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 5. Paved town roads & crossroads
    const roadW = STREET_BOUNDS.roadHalfWidth * 2 * scaleM;
    ctx.save();
    ctx.fillStyle = '#363942';
    ctx.strokeStyle = 'rgba(235, 224, 198, 0.45)';
    ctx.lineWidth = 0.8;

    const nsX = toPx(-STREET_BOUNDS.roadHalfWidth);
    const nsY = toPy(STREET_BOUNDS.nsMinZ);
    const nsH = (STREET_BOUNDS.nsMaxZ - STREET_BOUNDS.nsMinZ) * scaleM;
    ctx.fillRect(nsX, nsY, roadW, nsH);
    ctx.strokeRect(nsX, nsY, roadW, nsH);

    const ewX = toPx(STREET_BOUNDS.ewMinX);
    const ewY = toPy(-STREET_BOUNDS.roadHalfWidth);
    const ewW = (STREET_BOUNDS.ewMaxX - STREET_BOUNDS.ewMinX) * scaleM;
    ctx.fillRect(ewX, ewY, ewW, roadW);
    ctx.strokeRect(ewX, ewY, ewW, roadW);
    ctx.restore();

    // 6. Harbor Pier, Rainforest Bridge, SE Causeway Bridge & Town Overhead Bridge
    ctx.save();
    ctx.fillStyle = '#b48a5a';
    ctx.strokeStyle = '#3a2918';
    ctx.lineWidth = 1;
    const pierX = toPx(PIER_BOUNDS.minX);
    const pierY = toPy(PIER_BOUNDS.startZ);
    const pierW = (PIER_BOUNDS.maxX - PIER_BOUNDS.minX) * scaleM;
    const pierH = (PIER_BOUNDS.endZ - PIER_BOUNDS.startZ) * scaleM;
    ctx.fillRect(pierX, pierY, pierW, pierH);
    ctx.strokeRect(pierX, pierY, pierW, pierH);

    const brX = toPx(BRIDGE_BOUNDS.minX);
    const brY = toPy(BRIDGE_BOUNDS.centerZ - BRIDGE_BOUNDS.halfWidthZ);
    const brW = (BRIDGE_BOUNDS.maxX - BRIDGE_BOUNDS.minX) * scaleM;
    const brH = BRIDGE_BOUNDS.halfWidthZ * 2 * scaleM;
    ctx.fillRect(brX, brY, brW, brH);
    ctx.strokeRect(brX, brY, brW, brH);

    // Southeast Coastal Causeway Bridge
    const seX = toPx(SE_CAUSEWAY_BOUNDS.minX);
    const seY = toPy(SE_CAUSEWAY_BOUNDS.centerZ - SE_CAUSEWAY_BOUNDS.halfWidthZ);
    const seW = (SE_CAUSEWAY_BOUNDS.maxX - SE_CAUSEWAY_BOUNDS.minX) * scaleM;
    const seH = SE_CAUSEWAY_BOUNDS.halfWidthZ * 2 * scaleM;
    ctx.fillStyle = '#8b9196';
    ctx.strokeStyle = '#363c42';
    ctx.fillRect(seX, seY, seW, seH);
    ctx.strokeRect(seX, seY, seW, seH);

    // Covered Overhead Pedestrian Bridge across South Avenue
    const obX = toPx(OVERHEAD_BRIDGE_POS.minX);
    const obY = toPy(OVERHEAD_BRIDGE_POS.minZ);
    const obW = (OVERHEAD_BRIDGE_POS.maxX - OVERHEAD_BRIDGE_POS.minX) * scaleM;
    const obH = (OVERHEAD_BRIDGE_POS.maxZ - OVERHEAD_BRIDGE_POS.minZ) * scaleM;
    const stairH = (OVERHEAD_BRIDGE_POS.stairEndZ - OVERHEAD_BRIDGE_POS.maxZ) * scaleM;
    const stairW = 2.0 * scaleM;
    ctx.fillStyle = '#dfe6de';
    ctx.strokeStyle = '#24625d';
    ctx.lineWidth = 1.15;
    ctx.fillRect(obX, obY, obW, obH);
    ctx.strokeRect(obX, obY, obW, obH);
    ctx.fillRect(obX, obY + obH, stairW, stairH);
    ctx.strokeRect(obX, obY + obH, stairW, stairH);
    ctx.fillRect(obX + obW - stairW, obY + obH, stairW, stairH);
    ctx.strokeRect(obX + obW - stairW, obY + obH, stairW, stairH);
    ctx.restore();

    // 7. Town building footprints + landmarks
    ctx.save();
    for (let i = 0; i < MAP_BUILDING_FOOTPRINTS.length; i += 1) {
      const b = MAP_BUILDING_FOOTPRINTS[i];
      const bx = toPx(b.minX);
      const by = toPy(b.minZ);
      const bw = Math.max(4, (b.maxX - b.minX) * scaleM);
      const bh = Math.max(4, (b.maxZ - b.minZ) * scaleM);

      if (b.kind === 'enterable') {
        ctx.fillStyle = '#f0be74';
        ctx.strokeStyle = '#2d1c10';
      } else if (b.kind === 'plaza') {
        ctx.fillStyle = '#c8c0b0';
        ctx.strokeStyle = '#3d3730';
      } else if (b.kind === 'shelter') {
        ctx.fillStyle = '#9aa8b4';
        ctx.strokeStyle = '#262d36';
      } else {
        ctx.fillStyle = '#be7c60';
        ctx.strokeStyle = '#332018';
      }
      ctx.lineWidth = 1;
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeRect(bx, by, bw, bh);
    }

    // Lighthouse footprint
    ctx.fillStyle = '#f2e8d8';
    ctx.strokeStyle = '#b44935';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(toPx(LIGHTHOUSE_POS.x), toPy(LIGHTHOUSE_POS.z), 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Radio tower pad & concrete bunker footprint
    ctx.fillStyle = '#d4cfc4';
    ctx.strokeStyle = '#343a40';
    ctx.lineWidth = 1;
    ctx.fillRect(toPx(RADIO_TOWER_POS.x) - 3, toPy(RADIO_TOWER_POS.z) - 3, 6, 6);
    ctx.strokeRect(toPx(RADIO_TOWER_POS.x) - 3, toPy(RADIO_TOWER_POS.z) - 3, 6, 6);
    ctx.fillRect(toPx(RADIO_TOWER_POS.x + 8.4) - 3, toPy(RADIO_TOWER_POS.z + 3.0) - 2.5, 6, 5);
    ctx.strokeRect(toPx(RADIO_TOWER_POS.x + 8.4) - 3, toPy(RADIO_TOWER_POS.z + 3.0) - 2.5, 6, 5);

    // Stranded shipwreck hull footprint
    ctx.save();
    ctx.translate(toPx(SHIPWRECK_POS.x), toPy(SHIPWRECK_POS.z));
    ctx.rotate(-0.65);
    ctx.fillStyle = '#9e4736';
    ctx.strokeStyle = '#241410';
    ctx.lineWidth = 1;
    ctx.fillRect(-9, -3.5, 18, 7);
    ctx.strokeRect(-9, -3.5, 18, 7);
    ctx.restore();

    ctx.restore();
    this.baseMapCanvas = baseCanvas;
  }

  private redraw(): void {
    if (!this.isOpenState || !this.latestData || !this.baseMapCanvas) {
      return;
    }

    const rect = this.canvasElement.getBoundingClientRect();
    const cssSize = Math.max(220, Math.round(rect.width || 360));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetPx = Math.round(cssSize * dpr);
    if (this.canvasElement.width !== targetPx || this.canvasElement.height !== targetPx) {
      this.canvasElement.width = targetPx;
      this.canvasElement.height = targetPx;
    }

    const ctx = this.canvasElement.getContext('2d');
    if (!ctx) {
      return;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssSize, cssSize);

    // 1. Blit pre-rendered topographical island base
    ctx.drawImage(this.baseMapCanvas, 0, 0, cssSize, cssSize);

    const toX = (wx: number): number => worldToNorm(wx) * cssSize;
    const toY = (wz: number): number => worldToNorm(wz) * cssSize;
    const data = this.latestData;

    // 2. Subtle compass N badge & scale bar
    ctx.save();
    ctx.fillStyle = 'rgba(18, 15, 24, 0.72)';
    ctx.strokeStyle = 'rgba(255, 222, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cssSize - 20, 20, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffd584';
    ctx.font = '700 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', cssSize - 20, 20.5);

    const bar100m = (100 / MAP_WORLD_SPAN) * cssSize;
    const barX = 12;
    const barY = cssSize - 14;
    ctx.fillStyle = 'rgba(18, 15, 24, 0.72)';
    ctx.fillRect(barX - 4, barY - 12, bar100m + 8, 18);
    ctx.strokeStyle = 'rgba(248, 240, 228, 0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(barX, barY);
    ctx.lineTo(barX + bar100m, barY);
    ctx.moveTo(barX, barY - 3);
    ctx.lineTo(barX, barY + 2);
    ctx.moveTo(barX + bar100m, barY - 3);
    ctx.lineTo(barX + bar100m, barY + 2);
    ctx.stroke();

    ctx.fillStyle = '#f8f0e4';
    ctx.font = '600 9px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('100m', barX + 3, barY - 6);
    ctx.restore();

    // 2.5 Uncollected Crafting Material Dots (Driftwood & Flint)
    if (data.materials && data.materials.length > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(12, 10, 16, 0.72)';
      ctx.lineWidth = 0.9;
      for (let i = 0; i < data.materials.length; i += 1) {
        const mat = data.materials[i];
        const mx = clamp(toX(mat.x), 8, cssSize - 8);
        const my = clamp(toY(mat.z), 8, cssSize - 8);
        ctx.fillStyle = mat.kind === 'driftwood' ? '#ffbe5c' : '#8ceaff';
        ctx.beginPath();
        ctx.arc(mx, my, 2.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Zone POIs (discovered vs fogged + per-zone Lore Note indicator 📄 ✓ / 📄 ?)
    for (let i = 0; i < ISLAND_POIS.length; i += 1) {
      const poi = ISLAND_POIS[i];
      const discovered = data.discoveredZones.has(poi.name);
      const px = toX(poi.x);
      const py = toY(poi.z);

      let zoneNotesTotal = 0;
      let zoneNotesRead = 0;
      for (let n = 0; n < LORE_NOTES.length; n += 1) {
        const note = LORE_NOTES[n];
        if (note.zoneLabel === poi.name) {
          zoneNotesTotal += 1;
          if (data.readNoteIds.has(note.id)) {
            zoneNotesRead += 1;
          }
        }
      }

      ctx.save();
      if (discovered) {
        ctx.fillStyle = 'rgba(255, 212, 126, 0.22)';
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffd584';
        ctx.strokeStyle = '#1b1510';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(px, py, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.setLineDash([2.5, 2]);
        ctx.strokeStyle = 'rgba(220, 224, 232, 0.56)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(px, py, 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Label + Lore Note badge positioned cleanly so labels remain legible inside frame
      const labelOffsetY = poi.id === 'pier' ? 14 : -13;
      const clampedX = clamp(px, 42, cssSize - 42);
      const clampedY = clamp(py + labelOffsetY, 16, cssSize - 18);

      const noteBadge =
        zoneNotesTotal > 0
          ? zoneNotesRead >= zoneNotesTotal
            ? ' 📄 ✓'
            : zoneNotesTotal > 1
              ? ` 📄 ${zoneNotesRead}/${zoneNotesTotal}?`
              : ' 📄 ?'
          : '';
      const fullLabel = `${poi.shortLabel}${noteBadge}`;

      ctx.font = discovered
        ? '700 10px Inter, system-ui, sans-serif'
        : '600 9.5px Inter, system-ui, sans-serif';
      const metrics = ctx.measureText(fullLabel);
      const pillW = metrics.width + 10;
      const pillH = 15;

      ctx.fillStyle = discovered ? 'rgba(18, 15, 24, 0.84)' : 'rgba(18, 15, 24, 0.58)';
      ctx.strokeStyle = discovered
        ? 'rgba(255, 214, 136, 0.45)'
        : 'rgba(210, 216, 226, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(clampedX - pillW * 0.5, clampedY - pillH * 0.5, pillW, pillH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = discovered ? '#fff3d6' : 'rgba(220, 224, 232, 0.72)';
      if (zoneNotesTotal > 0 && zoneNotesRead >= zoneNotesTotal && discovered) {
        ctx.fillStyle = '#a8f5cc';
      }
      ctx.fillText(fullLabel, clampedX, clampedY + 0.5);
      ctx.restore();
    }

    const playerPx = clamp(toX(data.playerX), 10, cssSize - 10);
    const playerPy = clamp(toY(data.playerZ), 10, cssSize - 10);

    // 4. Custom Waypoint Pin (📍) + Guide Line
    if (data.waypoint) {
      const wpPx = toX(data.waypoint.x);
      const wpPy = toY(data.waypoint.z);
      const dist = Math.round(
        Math.hypot(data.waypoint.x - data.playerX, data.waypoint.z - data.playerZ),
      );

      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(255, 214, 102, 0.82)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(playerPx, playerPy);
      ctx.lineTo(wpPx, wpPy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Soft pulsing-style gold halo
      const halo = ctx.createRadialGradient(wpPx, wpPy, 2, wpPx, wpPy, 16);
      halo.addColorStop(0, 'rgba(255, 216, 102, 0.75)');
      halo.addColorStop(1, 'rgba(255, 194, 64, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(wpPx, wpPy, 16, 0, Math.PI * 2);
      ctx.fill();

      // Gold Pin teardrop + core
      ctx.fillStyle = '#ffd25a';
      ctx.strokeStyle = '#241708';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(wpPx, wpPy - 6, 5.5, Math.PI, 0, false);
      ctx.lineTo(wpPx, wpPy + 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#241708';
      ctx.beginPath();
      ctx.arc(wpPx, wpPy - 6, 2, 0, Math.PI * 2);
      ctx.fill();

      // Distance tag above pin
      const distTag = `📍 ${dist}m`;
      ctx.font = '700 9.5px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(distTag).width + 9;
      const tagX = clamp(wpPx, tw * 0.5 + 6, cssSize - tw * 0.5 - 6);
      const tagY = wpPy > 30 ? wpPy - 20 : wpPy + 14;
      ctx.fillStyle = 'rgba(26, 18, 10, 0.9)';
      ctx.strokeStyle = 'rgba(255, 214, 104, 0.78)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(tagX - tw * 0.5, tagY - 7, tw, 14, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffe598';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(distTag, tagX, tagY + 0.5);
      ctx.restore();
    }

    // 5. MV Merlion Rescue Ferry (approaching or docked at Harbor Pier)
    if (data.ferryPos) {
      const fx = toX(data.ferryPos.x);
      const fy = toY(data.ferryPos.z);

      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(-data.ferryPos.yaw);

      // Soft wake glow on water
      ctx.fillStyle = data.ferryPos.docked
        ? 'rgba(126, 242, 212, 0.24)'
        : 'rgba(130, 232, 255, 0.34)';
      ctx.beginPath();
      ctx.ellipse(-2, 0, 14, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Navy hull + tapered bow pointing +X
      ctx.fillStyle = '#183254';
      ctx.strokeStyle = '#ffd584';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-9, -3.5);
      ctx.lineTo(6, -3.5);
      ctx.lineTo(10.5, 0);
      ctx.lineTo(6, 3.5);
      ctx.lineTo(-9, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Crisp white upper cabin deck
      ctx.fillStyle = '#fff5e4';
      ctx.fillRect(-6.5, -2.1, 10.5, 4.2);
      ctx.restore();

      const shipTag = data.ferryPos.docked ? '🚢 MV Merlion (Docked)' : '🚢 MV Merlion Inbound';
      ctx.save();
      ctx.font = '700 9px Inter, system-ui, sans-serif';
      const sw = ctx.measureText(shipTag).width + 10;
      const sx = clamp(fx, sw * 0.5 + 6, cssSize - sw * 0.5 - 6);
      const sy = clamp(fy + 15, 16, cssSize - 14);
      ctx.fillStyle = 'rgba(12, 22, 36, 0.9)';
      ctx.strokeStyle = 'rgba(126, 242, 212, 0.72)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx - sw * 0.5, sy - 7, sw, 14, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#c8fff0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(shipTag, sx, sy + 0.5);
      ctx.restore();
    }

    // 5.5 Coastal Outboard Skiff (🚤)
    if (data.boatPos) {
      const bx = clamp(toX(data.boatPos.x), 12, cssSize - 12);
      const by = clamp(toY(data.boatPos.z), 12, cssSize - 12);

      ctx.save();
      const bHalo = ctx.createRadialGradient(bx, by, 2, bx, by, 13);
      bHalo.addColorStop(0, 'rgba(98, 236, 220, 0.72)');
      bHalo.addColorStop(1, 'rgba(98, 236, 220, 0)');
      ctx.fillStyle = bHalo;
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(12, 32, 42, 0.92)';
      ctx.strokeStyle = 'rgba(116, 246, 230, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(bx, by, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🚤', bx, by + 0.5);

      if (!data.boatPos.piloted) {
        const boatTag = '🚤 Skiff';
        ctx.font = '700 8.5px Inter, system-ui, sans-serif';
        const btw = ctx.measureText(boatTag).width + 8;
        const tagX = clamp(bx + 18, btw * 0.5 + 6, cssSize - btw * 0.5 - 6);
        const tagY = clamp(by - 12, 14, cssSize - 14);
        ctx.fillStyle = 'rgba(12, 28, 36, 0.88)';
        ctx.strokeStyle = 'rgba(116, 246, 230, 0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tagX - btw * 0.5, tagY - 6.5, btw, 13, 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#d4fff9';
        ctx.fillText(boatTag, tagX, tagY + 0.5);
      }
      ctx.restore();
    }

    // 5.6 Island Utility Rover (🚙)
    if (data.roverPos) {
      const rx = clamp(toX(data.roverPos.x), 12, cssSize - 12);
      const ry = clamp(toY(data.roverPos.z), 12, cssSize - 12);

      ctx.save();
      const rHalo = ctx.createRadialGradient(rx, ry, 2, rx, ry, 13);
      rHalo.addColorStop(0, 'rgba(246, 208, 112, 0.75)');
      rHalo.addColorStop(1, 'rgba(246, 208, 112, 0)');
      ctx.fillStyle = rHalo;
      ctx.beginPath();
      ctx.arc(rx, ry, 13, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(24, 28, 22, 0.92)';
      ctx.strokeStyle = 'rgba(242, 207, 120, 0.92)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rx, ry, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🚙', rx, ry + 0.5);

      if (!data.roverPos.driven) {
        const roverTag = '🚙 Rover';
        ctx.font = '700 8.5px Inter, system-ui, sans-serif';
        const rtw = ctx.measureText(roverTag).width + 8;
        const tagX = clamp(rx + 18, rtw * 0.5 + 6, cssSize - rtw * 0.5 - 6);
        const tagY = clamp(ry + 12, 14, cssSize - 14);
        ctx.fillStyle = 'rgba(24, 28, 22, 0.9)';
        ctx.strokeStyle = 'rgba(242, 207, 120, 0.75)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tagX - rtw * 0.5, tagY - 6.5, rtw, 13, 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff2cf';
        ctx.fillText(roverTag, tagX, tagY + 0.5);
      }
      ctx.restore();
    }

    // 5.75 Active Campfires (🔥)
    for (let i = 0; i < data.campfires.length; i += 1) {
      const cf = data.campfires[i];
      const cx = clamp(toX(cf.x), 12, cssSize - 12);
      const cy = clamp(toY(cf.z), 12, cssSize - 12);

      ctx.save();
      const cHalo = ctx.createRadialGradient(cx, cy, 2, cx, cy, 14);
      cHalo.addColorStop(0, 'rgba(255, 152, 58, 0.78)');
      cHalo.addColorStop(1, 'rgba(255, 112, 32, 0)');
      ctx.fillStyle = cHalo;
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(38, 18, 10, 0.92)';
      ctx.strokeStyle = 'rgba(255, 186, 94, 0.92)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '10.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🔥', cx, cy + 0.5);
      ctx.restore();
    }

    // 5.8 Personal West Guesthouse Safehouse (🏠)
    {
      const sx = clamp(toX(SAFEHOUSE_POS.x), 14, cssSize - 14);
      const sy = clamp(toY(SAFEHOUSE_POS.z), 14, cssSize - 14);

      ctx.save();
      const sHalo = ctx.createRadialGradient(sx, sy, 2, sx, sy, 13);
      sHalo.addColorStop(0, 'rgba(255, 214, 128, 0.72)');
      sHalo.addColorStop(1, 'rgba(255, 214, 128, 0)');
      ctx.fillStyle = sHalo;
      ctx.beginPath();
      ctx.arc(sx, sy, 13, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(34, 24, 14, 0.92)';
      ctx.strokeStyle = 'rgba(246, 206, 118, 0.92)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '10.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🏠', sx, sy + 0.5);

      const safeTag = '🏠 Safehouse';
      ctx.font = '700 8.5px Inter, system-ui, sans-serif';
      const stw = ctx.measureText(safeTag).width + 8;
      const tagX = clamp(sx - 8, stw * 0.5 + 6, cssSize - stw * 0.5 - 6);
      const tagY = clamp(sy + 14, 14, cssSize - 14);
      ctx.fillStyle = 'rgba(28, 20, 12, 0.9)';
      ctx.strokeStyle = 'rgba(246, 206, 118, 0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(tagX - stw * 0.5, tagY - 6.5, stw, 13, 4.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff2cf';
      ctx.fillText(safeTag, tagX, tagY + 0.5);
      ctx.restore();
    }

    // 5.85 Tengah Island Clinic (🏥)
    {
      const cx = clamp(toX(CLINIC_POS.x), 14, cssSize - 14);
      const cy = clamp(toY(CLINIC_POS.z), 14, cssSize - 14);

      ctx.save();
      const cHalo = ctx.createRadialGradient(cx, cy, 2, cx, cy, 13);
      cHalo.addColorStop(0, 'rgba(92, 236, 188, 0.72)');
      cHalo.addColorStop(1, 'rgba(92, 236, 188, 0)');
      ctx.fillStyle = cHalo;
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(12, 34, 30, 0.92)';
      ctx.strokeStyle = 'rgba(110, 238, 198, 0.92)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '10.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🏥', cx, cy + 0.5);

      const clinicTag = '🏥 Clinic';
      ctx.font = '700 8.5px Inter, system-ui, sans-serif';
      const ctw = ctx.measureText(clinicTag).width + 8;
      const cTagX = clamp(cx + 8, ctw * 0.5 + 6, cssSize - ctw * 0.5 - 6);
      const cTagY = clamp(cy + 15, 14, cssSize - 14);
      ctx.fillStyle = 'rgba(12, 34, 30, 0.9)';
      ctx.strokeStyle = 'rgba(110, 238, 198, 0.78)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(cTagX - ctw * 0.5, cTagY - 6.5, ctw, 13, 4.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#dcfff4';
      ctx.fillText(clinicTag, cTagX, cTagY + 0.5);
      ctx.restore();
    }

    // 5.9 Secret Hillside Signal Bunker (🔐 / 🔓 shown once discovered or hinted)
    if (data.showSignalBunker) {
      const bx = clamp(toX(SIGNAL_BUNKER_POS.x), 14, cssSize - 14);
      const by = clamp(toY(SIGNAL_BUNKER_POS.z), 14, cssSize - 14);
      const bunkerUnlocked = data.signalBunkerUnlocked === true;
      const badgeIcon = bunkerUnlocked ? '🔓' : '🔐';

      ctx.save();
      const bHalo = ctx.createRadialGradient(bx, by, 2, bx, by, 14);
      bHalo.addColorStop(
        0,
        bunkerUnlocked ? 'rgba(98, 245, 200, 0.78)' : 'rgba(98, 228, 255, 0.76)',
      );
      bHalo.addColorStop(1, 'rgba(98, 228, 255, 0)');
      ctx.fillStyle = bHalo;
      ctx.beginPath();
      ctx.arc(bx, by, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(14, 24, 34, 0.94)';
      ctx.strokeStyle = bunkerUnlocked
        ? 'rgba(110, 248, 204, 0.92)'
        : 'rgba(98, 228, 255, 0.92)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(bx, by, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '10.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeIcon, bx, by + 0.5);

      const bTag = `${badgeIcon} Signal Bunker`;
      ctx.font = '700 8.5px Inter, system-ui, sans-serif';
      const btw = ctx.measureText(bTag).width + 8;
      const tagX = clamp(bx, btw * 0.5 + 6, cssSize - btw * 0.5 - 6);
      const tagY = clamp(by + 14, 14, cssSize - 14);
      ctx.fillStyle = 'rgba(12, 22, 32, 0.92)';
      ctx.strokeStyle = bunkerUnlocked
        ? 'rgba(110, 248, 204, 0.78)'
        : 'rgba(98, 228, 255, 0.78)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(tagX - btw * 0.5, tagY - 6.5, btw, 13, 4.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#d8fbff';
      ctx.fillText(bTag, tagX, tagY + 0.5);
      ctx.restore();
    }

    // 6. Active Mission Quest Markers (⚡ / 🎯)
    for (let i = 0; i < data.questMarkers.length; i += 1) {
      const q = data.questMarkers[i];
      const qx = toX(q.x);
      const qy = toY(q.z);
      const isBolt = q.icon === '⚡';
      const qDist = Math.round(Math.hypot(q.x - data.playerX, q.z - data.playerZ));

      ctx.save();
      const qHalo = ctx.createRadialGradient(qx, qy, 2, qx, qy, 16);
      qHalo.addColorStop(0, isBolt ? 'rgba(84, 236, 255, 0.8)' : 'rgba(255, 212, 92, 0.8)');
      qHalo.addColorStop(1, isBolt ? 'rgba(84, 236, 255, 0)' : 'rgba(255, 212, 92, 0)');
      ctx.fillStyle = qHalo;
      ctx.beginPath();
      ctx.arc(qx, qy, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isBolt ? '#4ceeff' : '#ffd55a';
      ctx.strokeStyle = '#0e1824';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(qx, qy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const qTag = `${q.icon} ${q.label} (${qDist}m)`;
      ctx.font = '700 9.5px Inter, system-ui, sans-serif';
      const qw = ctx.measureText(qTag).width + 10;
      const tagX = clamp(qx, qw * 0.5 + 6, cssSize - qw * 0.5 - 6);
      const tagY = qy > 30 ? qy - 16 : qy + 15;
      ctx.fillStyle = isBolt ? 'rgba(10, 26, 36, 0.92)' : 'rgba(32, 22, 10, 0.92)';
      ctx.strokeStyle = isBolt ? 'rgba(84, 236, 255, 0.85)' : 'rgba(255, 212, 96, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(tagX - qw * 0.5, tagY - 7, qw, 14, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isBolt ? '#d4fbff' : '#ffeaa8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(qTag, tagX, tagY + 0.5);
      ctx.restore();
    }

    // 7. Live Directional Player Arrow (▲) rotated to playerYaw
    ctx.save();
    ctx.translate(playerPx, playerPy);
    ctx.rotate(Math.PI - data.playerYaw);

    ctx.fillStyle = 'rgba(116, 236, 255, 0.34)';
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0e2433';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -7.5);
    ctx.lineTo(5.8, 6);
    ctx.lineTo(0, 3.2);
    ctx.lineTo(-5.8, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private readonly stopPointerPropagation = (e: PointerEvent): void => {
    e.stopPropagation();
  };

  private readonly onBackdropPointerDown = (e: PointerEvent): void => {
    if (e.target !== this.backdropElement) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.close();
  };

  private readonly onCloseClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.close();
  };

  private readonly onClearPinClick = (e: MouseEvent): void => {
    e.stopPropagation();
    if (this.latestData) {
      this.latestData.waypoint = null;
    }
    this.callbacks.onClearWaypoint();
    this.syncHeaderAndFooter();
    this.redraw();
  };

  private readonly onCanvasPointerDown = (e: PointerEvent): void => {
    if (this.activeTapPointerId !== null) {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.activeTapPointerId = e.pointerId;
    this.tapStartX = e.clientX;
    this.tapStartY = e.clientY;
  };

  private readonly onCanvasPointerUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.activeTapPointerId) {
      return;
    }
    this.activeTapPointerId = null;
    e.preventDefault();
    e.stopPropagation();

    const moveDist = Math.hypot(e.clientX - this.tapStartX, e.clientY - this.tapStartY);
    if (moveDist > 14) {
      return;
    }

    const rect = this.canvasElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const normX = clamp((e.clientX - rect.left) / rect.width, 0.02, 0.98);
    const normY = clamp((e.clientY - rect.top) / rect.height, 0.02, 0.98);
    const wx = clamp(normToWorld(normX), -235, 235);
    const wz = clamp(normToWorld(normY), -235, 235);

    if (this.latestData) {
      this.latestData.waypoint = { x: wx, z: wz };
    }
    this.callbacks.onSetWaypoint(wx, wz);
    this.syncHeaderAndFooter();
    this.redraw();
  };

  private readonly onCanvasPointerCancel = (e: PointerEvent): void => {
    if (e.pointerId === this.activeTapPointerId) {
      this.activeTapPointerId = null;
    }
  };

  private readonly onWindowResize = (): void => {
    if (this.isOpenState) {
      this.redraw();
    }
  };
}
