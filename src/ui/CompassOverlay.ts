import type { QuestMarker } from '../gameplay/MissionSystem';
import {
  MAX_PLACED_CAMPFIRES,
  type SavedCampfireCoords,
  type WaypointCoords,
} from '../gameplay/SaveSystem';
import {
  CLINIC_POS,
  ISLAND_POIS,
  SAFEHOUSE_POS,
  SIGNAL_BUNKER_POS,
  type IslandPoi,
  type PoiIconType,
} from '../world/Terrain';

const TWO_PI = Math.PI * 2;
const COMPASS_HALF_FOV_RAD = (65 * Math.PI) / 180;
const POI_MIN_SPACING_PX = 52;
const WAYPOINT_SPACING_PX = 60;
const QUEST_SPACING_PX = 56;
const MAX_QUEST_MARKERS = 3;
const MAX_COMPASS_CAMPFIRES = 1 + MAX_PLACED_CAMPFIRES;

interface CampfireMarkerSlot {
  active: boolean;
  x: number;
  z: number;
  el: HTMLDivElement;
  textEl: HTMLSpanElement;
  lastX: number;
  lastText: string;
  visible: boolean;
}

interface CardinalMarker {
  angleRad: number;
  el: HTMLSpanElement;
  lastX: number;
  lastOpacity: number;
  visible: boolean;
}

interface MinorTickMarker {
  angleRad: number;
  el: HTMLSpanElement;
  lastX: number;
  lastOpacity: number;
  visible: boolean;
}

interface PoiMarkerState {
  poi: IslandPoi;
  el: HTMLDivElement;
  distEl: HTMLSpanElement;
  lastX: number;
  lastOpacity: number;
  lastDistRounded: number;
  visible: boolean;
  currentDist: number;
  currentPx: number;
  currentAbsNorm: number;
  accepted: boolean;
}

interface QuestMarkerSlot {
  active: boolean;
  x: number;
  z: number;
  icon: string;
  el: HTMLDivElement;
  textEl: HTMLSpanElement;
  lastX: number;
  lastText: string;
  visible: boolean;
  currentDist: number;
  currentNorm: number;
  currentPx: number;
}

function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % TWO_PI;
  if (a < 0) {
    a += TWO_PI;
  }
  return a - Math.PI;
}

function getPoiIconSvg(icon: PoiIconType): string {
  switch (icon) {
    case 'pier':
      return '<svg class="hud-compass-poi-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M8 7h8M5 14a7 7 0 0014 0M12 5a1.5 1.5 0 110-3 1.5 1.5 0 010 3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'town':
      return '<svg class="hud-compass-poi-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21h18M5 21V9l4-3 4 3v12M13 21v-8h6v8M9 12h.01M9 16h.01M16 16h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'bridge':
      return '<svg class="hud-compass-poi-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 15h20M4 15v-3M20 15v-3M8 15v-2M16 15v-2M3 19c2.5-3.5 15.5-3.5 18 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'tower':
      return '<svg class="hud-compass-poi-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4L7 21M12 4l5 17M8.8 15h6.4M10 10h4M12 4v2M7 6a7 7 0 0110 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'lighthouse':
      return '<svg class="hud-compass-poi-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21l1.2-11h3.6L15 21M8 21h8M9.5 10V7a2.5 2.5 0 015 0v3M4 6l3 1M20 6l-3 1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'shipwreck':
      return '<svg class="hud-compass-poi-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15l15-4 2 4-14 3.5L3 15zM11 12.5L9.5 5M11 8l4-1M3 20c3-1.5 6 1.5 9 0s6 1.5 9 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
}

export class CompassOverlay {
  private readonly container: HTMLElement;
  private readonly trackElement: HTMLDivElement;
  private readonly cardinalRow: HTMLDivElement;
  private readonly poiRow: HTMLDivElement;
  private readonly resizeObserver: ResizeObserver;

  private readonly waypointEl: HTMLDivElement;
  private readonly waypointTextEl: HTMLSpanElement;
  private hasActiveWaypoint = false;
  private readonly waypointScratch: WaypointCoords = { x: 0, z: 0 };
  private lastWaypointX = Number.NaN;
  private lastWaypointText = '';

  private readonly boatEl: HTMLDivElement;
  private readonly boatTextEl: HTMLSpanElement;
  private boatTracked = false;
  private boatX = 0;
  private boatZ = 0;
  private boatDomVisible = false;
  private lastBoatPx = Number.NaN;
  private lastBoatText = '';

  private readonly roverEl: HTMLDivElement;
  private readonly roverTextEl: HTMLSpanElement;
  private roverTracked = false;
  private roverX = 0;
  private roverZ = 0;
  private roverDomVisible = false;
  private lastRoverPx = Number.NaN;
  private lastRoverText = '';

  private readonly safehouseEl: HTMLDivElement;
  private readonly safehouseTextEl: HTMLSpanElement;
  private safehouseDomVisible = false;
  private lastSafehousePx = Number.NaN;
  private lastSafehouseText = '';

  private readonly clinicEl: HTMLDivElement;
  private readonly clinicTextEl: HTMLSpanElement;
  private clinicDomVisible = false;
  private lastClinicPx = Number.NaN;
  private lastClinicText = '';

  private readonly bunkerEl: HTMLDivElement;
  private readonly bunkerTextEl: HTMLSpanElement;
  private bunkerTracked = false;
  private bunkerUnlockedState = false;
  private bunkerDomVisible = false;
  private lastBunkerPx = Number.NaN;
  private lastBunkerText = '';

  private readonly campfireSlots: CampfireMarkerSlot[] = [];
  private readonly questSlots: QuestMarkerSlot[] = [];

  private readonly cardinals: CardinalMarker[] = [];
  private readonly ticks: MinorTickMarker[] = [];
  private readonly pois: PoiMarkerState[] = [];
  private readonly visiblePoiScratch: PoiMarkerState[] = [];
  private readonly acceptedPxScratch: number[] = [];

  private trackHalfWidth = 140;
  private isVisibleState = true;
  private lastCompassUpdateSec = -1;
  private lastDistUpdateSec = -1;
  private lastYawApplied = Number.NaN;
  private lastXApplied = Number.NaN;
  private lastZApplied = Number.NaN;

  constructor(root: HTMLElement) {
    this.container = document.createElement('aside');
    this.container.id = 'hud-compass';
    this.container.className = 'hud-compass';
    this.container.setAttribute('aria-label', 'Compass and landmark directions');

    const caret = document.createElement('div');
    caret.className = 'hud-compass-caret';
    caret.setAttribute('aria-hidden', 'true');

    this.trackElement = document.createElement('div');
    this.trackElement.className = 'hud-compass-track';

    this.cardinalRow = document.createElement('div');
    this.cardinalRow.className = 'hud-compass-row-cardinals';

    this.poiRow = document.createElement('div');
    this.poiRow.className = 'hud-compass-row-pois';

    const cardinalDefs: ReadonlyArray<{ label: string; deg: number; isNorth?: boolean }> = [
      { label: 'N', deg: 0, isNorth: true },
      { label: 'NE', deg: 45 },
      { label: 'E', deg: 90 },
      { label: 'SE', deg: 135 },
      { label: 'S', deg: 180 },
      { label: 'SW', deg: -135 },
      { label: 'W', deg: -90 },
      { label: 'NW', deg: -45 },
    ];

    for (let i = 0; i < cardinalDefs.length; i += 1) {
      const def = cardinalDefs[i];
      const el = document.createElement('span');
      el.className = def.isNorth
        ? 'hud-compass-cardinal is-north'
        : 'hud-compass-cardinal';
      el.textContent = def.label;
      this.cardinalRow.append(el);

      this.cardinals.push({
        angleRad: (def.deg * Math.PI) / 180,
        el,
        lastX: Number.NaN,
        lastOpacity: -1,
        visible: false,
      });
    }

    // Minor 22.5° ticks between cardinals on upper track
    for (let i = 0; i < 8; i += 1) {
      const deg = -157.5 + i * 45;
      const el = document.createElement('span');
      el.className = 'hud-compass-tick';
      el.setAttribute('aria-hidden', 'true');
      this.cardinalRow.append(el);

      this.ticks.push({
        angleRad: (deg * Math.PI) / 180,
        el,
        lastX: Number.NaN,
        lastOpacity: -1,
        visible: false,
      });
    }

    // 6 POI markers with icons + live distance readout on lower track
    for (let i = 0; i < ISLAND_POIS.length; i += 1) {
      const poi = ISLAND_POIS[i];
      const el = document.createElement('div');
      el.className = 'hud-compass-poi';
      el.setAttribute('data-poi', poi.id);
      el.innerHTML = getPoiIconSvg(poi.icon);

      const distEl = document.createElement('span');
      distEl.className = 'hud-compass-poi-dist';
      distEl.textContent = '--m';
      el.append(distEl);

      this.poiRow.append(el);

      this.pois.push({
        poi,
        el,
        distEl,
        lastX: Number.NaN,
        lastOpacity: -1,
        lastDistRounded: -1,
        visible: false,
        currentDist: 0,
        currentPx: 0,
        currentAbsNorm: 0,
        accepted: false,
      });
    }

    // Custom player waypoint marker (highest priority)
    this.waypointEl = document.createElement('div');
    this.waypointEl.id = 'hud-compass-waypoint';
    this.waypointEl.className = 'hud-compass-waypoint';
    this.waypointEl.style.display = 'none';

    this.waypointTextEl = document.createElement('span');
    this.waypointTextEl.className = 'hud-compass-waypoint-text';
    this.waypointTextEl.textContent = '📍 --m';
    this.waypointEl.append(this.waypointTextEl);
    this.poiRow.append(this.waypointEl);

    // Coastal Motorboat marker (🚤)
    this.boatEl = document.createElement('div');
    this.boatEl.id = 'hud-compass-boat';
    this.boatEl.className = 'hud-compass-boat';
    this.boatEl.style.display = 'none';

    this.boatTextEl = document.createElement('span');
    this.boatTextEl.className = 'hud-compass-boat-text';
    this.boatTextEl.textContent = '🚤 --m';
    this.boatEl.append(this.boatTextEl);
    this.poiRow.append(this.boatEl);

    // Island Utility Rover marker (🚙)
    this.roverEl = document.createElement('div');
    this.roverEl.id = 'hud-compass-rover';
    this.roverEl.className = 'hud-compass-rover';
    this.roverEl.style.display = 'none';

    this.roverTextEl = document.createElement('span');
    this.roverTextEl.className = 'hud-compass-rover-text';
    this.roverTextEl.textContent = '🚙 --m';
    this.roverEl.append(this.roverTextEl);
    this.poiRow.append(this.roverEl);

    // West Guesthouse Safehouse marker (🏠)
    this.safehouseEl = document.createElement('div');
    this.safehouseEl.id = 'hud-compass-safehouse';
    this.safehouseEl.className = 'hud-compass-safehouse';
    this.safehouseEl.style.display = 'none';

    this.safehouseTextEl = document.createElement('span');
    this.safehouseTextEl.className = 'hud-compass-safehouse-text';
    this.safehouseTextEl.textContent = '🏠 --m';
    this.safehouseEl.append(this.safehouseTextEl);
    this.poiRow.append(this.safehouseEl);

    // Tengah Island Clinic marker (🏥)
    this.clinicEl = document.createElement('div');
    this.clinicEl.id = 'hud-compass-clinic';
    this.clinicEl.className = 'hud-compass-clinic';
    this.clinicEl.style.display = 'none';

    this.clinicTextEl = document.createElement('span');
    this.clinicTextEl.className = 'hud-compass-clinic-text';
    this.clinicTextEl.textContent = '🏥 --m';
    this.clinicEl.append(this.clinicTextEl);
    this.poiRow.append(this.clinicEl);

    // Hillside Signal Bunker marker (🔐 / 🔓)
    this.bunkerEl = document.createElement('div');
    this.bunkerEl.id = 'hud-compass-bunker';
    this.bunkerEl.className = 'hud-compass-bunker';
    this.bunkerEl.style.display = 'none';

    this.bunkerTextEl = document.createElement('span');
    this.bunkerTextEl.className = 'hud-compass-bunker-text';
    this.bunkerTextEl.textContent = '🔐 --m';
    this.bunkerEl.append(this.bunkerTextEl);
    this.poiRow.append(this.bunkerEl);

    // Active Campfire markers (🔥)
    for (let i = 0; i < MAX_COMPASS_CAMPFIRES; i += 1) {
      const cEl = document.createElement('div');
      cEl.className = 'hud-compass-campfire';
      cEl.style.display = 'none';

      const cText = document.createElement('span');
      cText.className = 'hud-compass-campfire-text';
      cText.textContent = '🔥 --m';
      cEl.append(cText);
      this.poiRow.append(cEl);

      this.campfireSlots.push({
        active: false,
        x: 0,
        z: 0,
        el: cEl,
        textEl: cText,
        lastX: Number.NaN,
        lastText: '',
        visible: false,
      });
    }

    // Fixed 3-slot pool of active mission quest markers (⚡ / 🎯)
    for (let i = 0; i < MAX_QUEST_MARKERS; i += 1) {
      const qEl = document.createElement('div');
      qEl.className = 'hud-compass-quest';
      qEl.style.display = 'none';

      const qText = document.createElement('span');
      qText.className = 'hud-compass-quest-text';
      qText.textContent = '⚡ --m';
      qEl.append(qText);
      this.poiRow.append(qEl);

      this.questSlots.push({
        active: false,
        x: 0,
        z: 0,
        icon: '⚡',
        el: qEl,
        textEl: qText,
        lastX: Number.NaN,
        lastText: '',
        visible: false,
        currentDist: 0,
        currentNorm: 0,
        currentPx: 0,
      });
    }

    this.trackElement.append(this.cardinalRow, this.poiRow);
    this.container.append(caret, this.trackElement);
    root.append(this.container);

    this.measureTrack();
    this.resizeObserver = new ResizeObserver(() => {
      this.measureTrack();
      this.lastYawApplied = Number.NaN;
    });
    this.resizeObserver.observe(this.trackElement);
  }

  public setVisible(visible: boolean): void {
    if (this.isVisibleState === visible) {
      return;
    }
    this.isVisibleState = visible;
    this.container.hidden = !visible;
    this.container.classList.toggle('is-hud-hidden', !visible);
    if (visible) {
      this.measureTrack();
      this.lastYawApplied = Number.NaN;
    }
  }

  public setWaypoint(waypoint: WaypointCoords | null): void {
    if (!waypoint) {
      this.hasActiveWaypoint = false;
      this.waypointEl.style.display = 'none';
      this.lastWaypointX = Number.NaN;
      this.lastWaypointText = '';
      this.lastYawApplied = Number.NaN;
      return;
    }
    this.hasActiveWaypoint = true;
    this.waypointScratch.x = waypoint.x;
    this.waypointScratch.z = waypoint.z;
    this.waypointEl.style.display = 'inline-flex';
    this.lastYawApplied = Number.NaN;
  }

  public setBoatPose(x: number, z: number, visible: boolean): void {
    if (!visible) {
      if (this.boatTracked || this.boatDomVisible) {
        this.boatTracked = false;
        this.boatDomVisible = false;
        this.boatEl.style.display = 'none';
        this.lastBoatPx = Number.NaN;
        this.lastBoatText = '';
        this.lastYawApplied = Number.NaN;
      }
      return;
    }
    const moved =
      !this.boatTracked || Math.abs(x - this.boatX) > 0.2 || Math.abs(z - this.boatZ) > 0.2;
    this.boatTracked = true;
    this.boatX = x;
    this.boatZ = z;
    if (moved) {
      this.lastYawApplied = Number.NaN;
    }
  }

  public setRoverPose(x: number, z: number, visible: boolean): void {
    if (!visible) {
      if (this.roverTracked || this.roverDomVisible) {
        this.roverTracked = false;
        this.roverDomVisible = false;
        this.roverEl.style.display = 'none';
        this.lastRoverPx = Number.NaN;
        this.lastRoverText = '';
        this.lastYawApplied = Number.NaN;
      }
      return;
    }
    const moved =
      !this.roverTracked || Math.abs(x - this.roverX) > 0.2 || Math.abs(z - this.roverZ) > 0.2;
    this.roverTracked = true;
    this.roverX = x;
    this.roverZ = z;
    if (moved) {
      this.lastYawApplied = Number.NaN;
    }
  }

  public setSignalBunkerState(visible: boolean, unlocked: boolean): void {
    if (this.bunkerTracked === visible && this.bunkerUnlockedState === unlocked) {
      return;
    }
    this.bunkerTracked = visible;
    this.bunkerUnlockedState = unlocked;
    if (!visible && this.bunkerDomVisible) {
      this.bunkerEl.style.display = 'none';
      this.bunkerDomVisible = false;
    }
    this.lastBunkerPx = Number.NaN;
    this.lastBunkerText = '';
    this.lastYawApplied = Number.NaN;
  }

  public setCampfires(campfires: readonly SavedCampfireCoords[]): void {
    const count = Math.min(MAX_COMPASS_CAMPFIRES, campfires.length);
    for (let i = 0; i < MAX_COMPASS_CAMPFIRES; i += 1) {
      const slot = this.campfireSlots[i];
      if (i < count) {
        const cf = campfires[i];
        slot.active = true;
        slot.x = cf.x;
        slot.z = cf.z;
        slot.lastX = Number.NaN;
        slot.lastText = '';
        slot.visible = false;
        slot.el.style.display = 'none';
      } else {
        slot.active = false;
        slot.visible = false;
        slot.lastX = Number.NaN;
        slot.lastText = '';
        slot.el.style.display = 'none';
      }
    }
    this.lastYawApplied = Number.NaN;
  }

  public setQuestMarkers(markers: readonly QuestMarker[]): void {
    const count = Math.min(MAX_QUEST_MARKERS, markers.length);
    for (let i = 0; i < MAX_QUEST_MARKERS; i += 1) {
      const slot = this.questSlots[i];
      if (i < count) {
        const m = markers[i];
        slot.active = true;
        slot.x = m.x;
        slot.z = m.z;
        slot.icon = m.icon;
        slot.lastX = Number.NaN;
        slot.lastText = '';
        slot.visible = false;
        slot.el.style.display = 'none';
        slot.el.classList.toggle('is-target', m.icon === '🎯');
      } else {
        slot.active = false;
        slot.visible = false;
        slot.lastX = Number.NaN;
        slot.lastText = '';
        slot.el.style.display = 'none';
      }
    }
    this.lastYawApplied = Number.NaN;
  }

  public update(
    cameraYaw: number,
    playerX: number,
    playerZ: number,
    elapsedSeconds?: number,
  ): void {
    if (!this.isVisibleState) {
      return;
    }

    if (elapsedSeconds !== undefined) {
      if (this.lastCompassUpdateSec >= 0 && elapsedSeconds - this.lastCompassUpdateSec < 0.05) {
        return;
      }
      if (
        !Number.isNaN(this.lastYawApplied) &&
        Math.abs(cameraYaw - this.lastYawApplied) < 0.002 &&
        Math.hypot(playerX - this.lastXApplied, playerZ - this.lastZApplied) < 0.15
      ) {
        return;
      }
      this.lastCompassUpdateSec = elapsedSeconds;
      this.lastYawApplied = cameraYaw;
      this.lastXApplied = playerX;
      this.lastZApplied = playerZ;
    }

    const updateDistText =
      elapsedSeconds === undefined ||
      this.lastDistUpdateSec < 0 ||
      elapsedSeconds - this.lastDistUpdateSec >= 0.1;
    if (updateDistText && elapsedSeconds !== undefined) {
      this.lastDistUpdateSec = elapsedSeconds;
    }

    // Camera forward = (-sin(cameraYaw), -cos(cameraYaw)), so North (-Z) is cameraYaw = 0, East (+X) is +PI/2? Wait:
    // At cameraYaw = -PI/2, forward = (+1, 0) = East; cameraBearing = -cameraYaw = +PI/2 (East).
    const cameraBearing = -cameraYaw;
    const halfW = this.trackHalfWidth;

    for (let i = 0; i < this.cardinals.length; i += 1) {
      const m = this.cardinals[i];
      const delta = wrapAngleRad(m.angleRad - cameraBearing);
      const norm = delta / COMPASS_HALF_FOV_RAD;
      const absNorm = Math.abs(norm);

      if (absNorm > 1.06) {
        if (m.visible) {
          m.el.style.visibility = 'hidden';
          m.visible = false;
        }
        continue;
      }

      if (!m.visible) {
        m.el.style.visibility = 'visible';
        m.visible = true;
      }

      const px = Math.round(norm * halfW * 2) * 0.5;
      if (px !== m.lastX) {
        m.lastX = px;
        m.el.style.transform = `translate3d(calc(-50% + ${px.toFixed(1)}px), 0, 0)`;
      }

      const op = absNorm < 0.72 ? 1 : Math.max(0, 1 - (absNorm - 0.72) / 0.34);
      const roundedOp = Math.round(op * 20) / 20;
      if (roundedOp !== m.lastOpacity) {
        m.lastOpacity = roundedOp;
        m.el.style.opacity = roundedOp.toString();
      }
    }

    for (let i = 0; i < this.ticks.length; i += 1) {
      const t = this.ticks[i];
      const delta = wrapAngleRad(t.angleRad - cameraBearing);
      const norm = delta / COMPASS_HALF_FOV_RAD;
      const absNorm = Math.abs(norm);

      if (absNorm > 1.05) {
        if (t.visible) {
          t.el.style.visibility = 'hidden';
          t.visible = false;
        }
        continue;
      }

      if (!t.visible) {
        t.el.style.visibility = 'visible';
        t.visible = true;
      }

      const px = Math.round(norm * halfW * 2) * 0.5;
      if (px !== t.lastX) {
        t.lastX = px;
        t.el.style.transform = `translate3d(calc(-50% + ${px.toFixed(1)}px), 0, 0)`;
      }

      const op = absNorm < 0.72 ? 0.55 : Math.max(0, (1 - (absNorm - 0.72) / 0.32) * 0.55);
      const roundedOp = Math.round(op * 20) / 20;
      if (roundedOp !== t.lastOpacity) {
        t.lastOpacity = roundedOp;
        t.el.style.opacity = roundedOp.toString();
      }
    }

    this.visiblePoiScratch.length = 0;
    this.acceptedPxScratch.length = 0;

    // Pass 0: Active Custom Waypoint (always rendered & prioritized over nearby Zone POIs)
    if (this.hasActiveWaypoint) {
      const wdx = this.waypointScratch.x - playerX;
      const wdz = this.waypointScratch.z - playerZ;
      const wDist = Math.hypot(wdx, wdz);
      const wBearing = Math.atan2(wdx, -wdz);
      const wDelta = wrapAngleRad(wBearing - cameraBearing);
      const wNorm = wDelta / COMPASS_HALF_FOV_RAD;
      const clampedNorm = Math.max(-0.92, Math.min(0.92, wNorm));
      const wPx = Math.round(clampedNorm * halfW * 2) * 0.5;

      if (wPx !== this.lastWaypointX) {
        this.lastWaypointX = wPx;
        this.waypointEl.style.transform = `translate3d(calc(-50% + ${wPx.toFixed(1)}px), 0, 0)`;
      }

      if (updateDistText || this.lastWaypointText.length === 0) {
        const distRounded = Math.round(wDist);
        let label = `📍 ${distRounded}m`;
        if (wNorm < -0.96) {
          label = `◀ 📍 ${distRounded}m`;
        } else if (wNorm > 0.96) {
          label = `📍 ${distRounded}m ▶`;
        }
        if (label !== this.lastWaypointText) {
          this.lastWaypointText = label;
          this.waypointTextEl.textContent = label;
        }
      }

      this.acceptedPxScratch.push(wPx);
    }

    // Pass 0.5: Active Mission Quest Markers (nearest always edge-clamped; extras shown when in-FOV without overlap)
    let nearestQuestIdx = -1;
    let nearestQuestDist = Infinity;
    for (let i = 0; i < this.questSlots.length; i += 1) {
      const q = this.questSlots[i];
      if (!q.active) {
        continue;
      }
      const qdx = q.x - playerX;
      const qdz = q.z - playerZ;
      const qDist = Math.hypot(qdx, qdz);
      const qBearing = Math.atan2(qdx, -qdz);
      const qDelta = wrapAngleRad(qBearing - cameraBearing);
      const qNorm = qDelta / COMPASS_HALF_FOV_RAD;
      q.currentDist = qDist;
      q.currentNorm = qNorm;
      q.currentPx = Math.round(Math.max(-0.92, Math.min(0.92, qNorm)) * halfW * 2) * 0.5;
      if (qDist < nearestQuestDist) {
        nearestQuestDist = qDist;
        nearestQuestIdx = i;
      }
    }

    for (let i = 0; i < this.questSlots.length; i += 1) {
      const q = this.questSlots[i];
      if (!q.active) {
        continue;
      }
      const isNearest = i === nearestQuestIdx;
      const inFov = Math.abs(q.currentNorm) <= 1.0;
      let show = isNearest || inFov;
      if (show && !isNearest) {
        for (let j = 0; j < this.acceptedPxScratch.length; j += 1) {
          if (Math.abs(q.currentPx - this.acceptedPxScratch[j]) < QUEST_SPACING_PX) {
            show = false;
            break;
          }
        }
      }

      if (!show) {
        if (q.visible) {
          q.el.style.display = 'none';
          q.visible = false;
        }
        continue;
      }

      if (!q.visible) {
        q.el.style.display = 'inline-flex';
        q.visible = true;
      }

      if (q.currentPx !== q.lastX) {
        q.lastX = q.currentPx;
        q.el.style.transform = `translate3d(calc(-50% + ${q.currentPx.toFixed(1)}px), 0, 0)`;
      }

      if (updateDistText || q.lastText.length === 0) {
        const distRounded = Math.round(q.currentDist);
        let label = `${q.icon} ${distRounded}m`;
        if (q.currentNorm < -0.96) {
          label = `◀ ${q.icon} ${distRounded}m`;
        } else if (q.currentNorm > 0.96) {
          label = `${q.icon} ${distRounded}m ▶`;
        }
        if (label !== q.lastText) {
          q.lastText = label;
          q.textEl.textContent = label;
        }
      }

      this.acceptedPxScratch.push(q.currentPx);
    }

    // Pass 0.75: Coastal Motorboat marker (🚤)
    if (this.boatTracked) {
      const bdx = this.boatX - playerX;
      const bdz = this.boatZ - playerZ;
      const bDist = Math.hypot(bdx, bdz);
      const bBearing = Math.atan2(bdx, -bdz);
      const bDelta = wrapAngleRad(bBearing - cameraBearing);
      const bNorm = bDelta / COMPASS_HALF_FOV_RAD;
      const bPx = Math.round(bNorm * halfW * 2) * 0.5;

      let showBoat = bDist >= 4.5 && Math.abs(bNorm) <= 1.0;
      if (showBoat) {
        for (let j = 0; j < this.acceptedPxScratch.length; j += 1) {
          if (Math.abs(bPx - this.acceptedPxScratch[j]) < POI_MIN_SPACING_PX) {
            showBoat = false;
            break;
          }
        }
      }

      if (!showBoat) {
        if (this.boatDomVisible) {
          this.boatEl.style.display = 'none';
          this.boatDomVisible = false;
        }
      } else {
        if (!this.boatDomVisible) {
          this.boatEl.style.display = 'inline-flex';
          this.boatDomVisible = true;
        }
        if (bPx !== this.lastBoatPx) {
          this.lastBoatPx = bPx;
          this.boatEl.style.transform = `translate3d(calc(-50% + ${bPx.toFixed(1)}px), 0, 0)`;
        }
        if (updateDistText || this.lastBoatText.length === 0) {
          const label = `🚤 ${Math.round(bDist)}m`;
          if (label !== this.lastBoatText) {
            this.lastBoatText = label;
            this.boatTextEl.textContent = label;
          }
        }
        this.acceptedPxScratch.push(bPx);
      }
    } else if (this.boatDomVisible) {
      this.boatEl.style.display = 'none';
      this.boatDomVisible = false;
    }

    // Pass 0.78: Island Utility Rover marker (🚙)
    if (this.roverTracked) {
      const rdx = this.roverX - playerX;
      const rdz = this.roverZ - playerZ;
      const rDist = Math.hypot(rdx, rdz);
      const rBearing = Math.atan2(rdx, -rdz);
      const rDelta = wrapAngleRad(rBearing - cameraBearing);
      const rNorm = rDelta / COMPASS_HALF_FOV_RAD;
      const rPx = Math.round(rNorm * halfW * 2) * 0.5;

      let showRover = rDist >= 4.5 && Math.abs(rNorm) <= 1.0;
      if (showRover) {
        for (let j = 0; j < this.acceptedPxScratch.length; j += 1) {
          if (Math.abs(rPx - this.acceptedPxScratch[j]) < POI_MIN_SPACING_PX) {
            showRover = false;
            break;
          }
        }
      }

      if (!showRover) {
        if (this.roverDomVisible) {
          this.roverEl.style.display = 'none';
          this.roverDomVisible = false;
        }
      } else {
        if (!this.roverDomVisible) {
          this.roverEl.style.display = 'inline-flex';
          this.roverDomVisible = true;
        }
        if (rPx !== this.lastRoverPx) {
          this.lastRoverPx = rPx;
          this.roverEl.style.transform = `translate3d(calc(-50% + ${rPx.toFixed(1)}px), 0, 0)`;
        }
        if (updateDistText || this.lastRoverText.length === 0) {
          const label = `🚙 ${Math.round(rDist)}m`;
          if (label !== this.lastRoverText) {
            this.lastRoverText = label;
            this.roverTextEl.textContent = label;
          }
        }
        this.acceptedPxScratch.push(rPx);
      }
    } else if (this.roverDomVisible) {
      this.roverEl.style.display = 'none';
      this.roverDomVisible = false;
    }

    // Pass 0.79: West Guesthouse Safehouse marker (🏠)
    {
      const sdx = SAFEHOUSE_POS.x - playerX;
      const sdz = SAFEHOUSE_POS.z - playerZ;
      const sDist = Math.hypot(sdx, sdz);
      const sBearing = Math.atan2(sdx, -sdz);
      const sDelta = wrapAngleRad(sBearing - cameraBearing);
      const sNorm = sDelta / COMPASS_HALF_FOV_RAD;
      const sPx = Math.round(sNorm * halfW * 2) * 0.5;

      let showSafe = sDist >= 6.5 && Math.abs(sNorm) <= 1.0;
      if (showSafe) {
        for (let j = 0; j < this.acceptedPxScratch.length; j += 1) {
          if (Math.abs(sPx - this.acceptedPxScratch[j]) < POI_MIN_SPACING_PX) {
            showSafe = false;
            break;
          }
        }
      }

      if (!showSafe) {
        if (this.safehouseDomVisible) {
          this.safehouseEl.style.display = 'none';
          this.safehouseDomVisible = false;
        }
      } else {
        if (!this.safehouseDomVisible) {
          this.safehouseEl.style.display = 'inline-flex';
          this.safehouseDomVisible = true;
        }
        if (sPx !== this.lastSafehousePx) {
          this.lastSafehousePx = sPx;
          this.safehouseEl.style.transform = `translate3d(calc(-50% + ${sPx.toFixed(1)}px), 0, 0)`;
        }
        if (updateDistText || this.lastSafehouseText.length === 0) {
          const label = `🏠 ${Math.round(sDist)}m`;
          if (label !== this.lastSafehouseText) {
            this.lastSafehouseText = label;
            this.safehouseTextEl.textContent = label;
          }
        }
        this.acceptedPxScratch.push(sPx);
      }
    }

    // Pass 0.792: Tengah Island Clinic marker (🏥)
    {
      const cdx = CLINIC_POS.x - playerX;
      const cdz = CLINIC_POS.z - playerZ;
      const cDist = Math.hypot(cdx, cdz);
      const cBearing = Math.atan2(cdx, -cdz);
      const cDelta = wrapAngleRad(cBearing - cameraBearing);
      const cNorm = cDelta / COMPASS_HALF_FOV_RAD;
      const cPx = Math.round(cNorm * halfW * 2) * 0.5;

      let showClinic = cDist >= 6.5 && Math.abs(cNorm) <= 1.0;
      if (showClinic) {
        for (let j = 0; j < this.acceptedPxScratch.length; j += 1) {
          if (Math.abs(cPx - this.acceptedPxScratch[j]) < POI_MIN_SPACING_PX) {
            showClinic = false;
            break;
          }
        }
      }

      if (!showClinic) {
        if (this.clinicDomVisible) {
          this.clinicEl.style.display = 'none';
          this.clinicDomVisible = false;
        }
      } else {
        if (!this.clinicDomVisible) {
          this.clinicEl.style.display = 'inline-flex';
          this.clinicDomVisible = true;
        }
        if (cPx !== this.lastClinicPx) {
          this.lastClinicPx = cPx;
          this.clinicEl.style.transform = `translate3d(calc(-50% + ${cPx.toFixed(1)}px), 0, 0)`;
        }
        if (updateDistText || this.lastClinicText.length === 0) {
          const label = `🏥 ${Math.round(cDist)}m`;
          if (label !== this.lastClinicText) {
            this.lastClinicText = label;
            this.clinicTextEl.textContent = label;
          }
        }
        this.acceptedPxScratch.push(cPx);
      }
    }

    // Pass 0.795: Secret Hillside Signal Bunker marker (🔐 / 🔓)
    if (this.bunkerTracked) {
      const kdx = SIGNAL_BUNKER_POS.x - playerX;
      const kdz = SIGNAL_BUNKER_POS.z - playerZ;
      const kDist = Math.hypot(kdx, kdz);
      const kBearing = Math.atan2(kdx, -kdz);
      const kDelta = wrapAngleRad(kBearing - cameraBearing);
      const kNorm = kDelta / COMPASS_HALF_FOV_RAD;
      const kPx = Math.round(kNorm * halfW * 2) * 0.5;

      let showBunker = kDist >= 6.5 && Math.abs(kNorm) <= 1.0;
      if (showBunker) {
        for (let j = 0; j < this.acceptedPxScratch.length; j += 1) {
          if (Math.abs(kPx - this.acceptedPxScratch[j]) < POI_MIN_SPACING_PX) {
            showBunker = false;
            break;
          }
        }
      }

      if (!showBunker) {
        if (this.bunkerDomVisible) {
          this.bunkerEl.style.display = 'none';
          this.bunkerDomVisible = false;
        }
      } else {
        if (!this.bunkerDomVisible) {
          this.bunkerEl.style.display = 'inline-flex';
          this.bunkerDomVisible = true;
        }
        if (kPx !== this.lastBunkerPx) {
          this.lastBunkerPx = kPx;
          this.bunkerEl.style.transform = `translate3d(calc(-50% + ${kPx.toFixed(1)}px), 0, 0)`;
        }
        if (updateDistText || this.lastBunkerText.length === 0) {
          const icon = this.bunkerUnlockedState ? '🔓' : '🔐';
          const label = `${icon} ${Math.round(kDist)}m`;
          if (label !== this.lastBunkerText) {
            this.lastBunkerText = label;
            this.bunkerTextEl.textContent = label;
          }
        }
        this.acceptedPxScratch.push(kPx);
      }
    } else if (this.bunkerDomVisible) {
      this.bunkerEl.style.display = 'none';
      this.bunkerDomVisible = false;
    }

    // Pass 0.8: Active Campfire markers (🔥)
    for (let i = 0; i < this.campfireSlots.length; i += 1) {
      const cf = this.campfireSlots[i];
      if (!cf.active) {
        continue;
      }
      const cdx = cf.x - playerX;
      const cdz = cf.z - playerZ;
      const cDist = Math.hypot(cdx, cdz);
      const cBearing = Math.atan2(cdx, -cdz);
      const cDelta = wrapAngleRad(cBearing - cameraBearing);
      const cNorm = cDelta / COMPASS_HALF_FOV_RAD;
      const cPx = Math.round(cNorm * halfW * 2) * 0.5;

      let showFire = cDist >= 4.5 && Math.abs(cNorm) <= 1.0;
      if (showFire) {
        for (let j = 0; j < this.acceptedPxScratch.length; j += 1) {
          if (Math.abs(cPx - this.acceptedPxScratch[j]) < POI_MIN_SPACING_PX) {
            showFire = false;
            break;
          }
        }
      }

      if (!showFire) {
        if (cf.visible) {
          cf.el.style.display = 'none';
          cf.visible = false;
        }
        continue;
      }

      if (!cf.visible) {
        cf.el.style.display = 'inline-flex';
        cf.visible = true;
      }
      if (cPx !== cf.lastX) {
        cf.lastX = cPx;
        cf.el.style.transform = `translate3d(calc(-50% + ${cPx.toFixed(1)}px), 0, 0)`;
      }
      if (updateDistText || cf.lastText.length === 0) {
        const label = `🔥 ${Math.round(cDist)}m`;
        if (label !== cf.lastText) {
          cf.lastText = label;
          cf.textEl.textContent = label;
        }
      }
      this.acceptedPxScratch.push(cPx);
    }

    // Pass 1: Collect in-FOV Zone POIs (zero allocations)
    for (let i = 0; i < this.pois.length; i += 1) {
      const p = this.pois[i];
      p.accepted = false;

      const dx = p.poi.x - playerX;
      const dz = p.poi.z - playerZ;
      const dist = Math.hypot(dx, dz);
      if (dist < 4.5) {
        continue;
      }

      const bearing = Math.atan2(dx, -dz);
      const delta = wrapAngleRad(bearing - cameraBearing);
      const norm = delta / COMPASS_HALF_FOV_RAD;
      const absNorm = Math.abs(norm);
      if (absNorm > 1.0) {
        continue;
      }

      p.currentDist = dist;
      p.currentPx = Math.round(norm * halfW * 2) * 0.5;
      p.currentAbsNorm = absNorm;
      this.visiblePoiScratch.push(p);
    }

    // Pass 2: Insertion-sort visible POIs in-place by nearest distance
    for (let i = 1; i < this.visiblePoiScratch.length; i += 1) {
      const key = this.visiblePoiScratch[i];
      let j = i - 1;
      while (j >= 0 && this.visiblePoiScratch[j].currentDist > key.currentDist) {
        this.visiblePoiScratch[j + 1] = this.visiblePoiScratch[j];
        j -= 1;
      }
      this.visiblePoiScratch[j + 1] = key;
    }

    // Pass 3: Horizontal collision filter (waypoint + quests + nearest POIs win)
    for (let i = 0; i < this.visiblePoiScratch.length; i += 1) {
      const p = this.visiblePoiScratch[i];
      let overlaps = false;
      for (let j = 0; j < this.acceptedPxScratch.length; j += 1) {
        const threshold = this.hasActiveWaypoint && j === 0 ? WAYPOINT_SPACING_PX : POI_MIN_SPACING_PX;
        if (Math.abs(p.currentPx - this.acceptedPxScratch[j]) < threshold) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        p.accepted = true;
        this.acceptedPxScratch.push(p.currentPx);
      }
    }

    // Pass 4: Apply cached DOM updates
    for (let i = 0; i < this.pois.length; i += 1) {
      const p = this.pois[i];
      if (!p.accepted) {
        if (p.visible) {
          p.el.style.visibility = 'hidden';
          p.visible = false;
        }
        continue;
      }

      if (!p.visible) {
        p.el.style.visibility = 'visible';
        p.visible = true;
      }

      if (p.currentPx !== p.lastX) {
        p.lastX = p.currentPx;
        p.el.style.transform = `translate3d(calc(-50% + ${p.currentPx.toFixed(1)}px), 0, 0)`;
      }

      if (updateDistText) {
        const distRounded = Math.round(p.currentDist);
        if (distRounded !== p.lastDistRounded) {
          p.lastDistRounded = distRounded;
          p.distEl.textContent = `${distRounded}m`;
        }
      }

      const op =
        p.currentAbsNorm < 0.72 ? 1 : Math.max(0, 1 - (p.currentAbsNorm - 0.72) / 0.28);
      const roundedOp = Math.round(op * 20) / 20;
      if (roundedOp !== p.lastOpacity) {
        p.lastOpacity = roundedOp;
        p.el.style.opacity = roundedOp.toString();
      }
    }
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    this.container.remove();
    this.cardinals.length = 0;
    this.ticks.length = 0;
    this.pois.length = 0;
    this.campfireSlots.length = 0;
    this.questSlots.length = 0;
    this.visiblePoiScratch.length = 0;
    this.acceptedPxScratch.length = 0;
    this.lastCompassUpdateSec = -1;
    this.lastDistUpdateSec = -1;
    this.lastYawApplied = Number.NaN;
    this.lastXApplied = Number.NaN;
    this.lastZApplied = Number.NaN;
    this.lastWaypointX = Number.NaN;
    this.lastWaypointText = '';
    this.boatTracked = false;
    this.boatDomVisible = false;
    this.lastBoatPx = Number.NaN;
    this.lastBoatText = '';
    this.safehouseDomVisible = false;
    this.lastSafehousePx = Number.NaN;
    this.lastSafehouseText = '';
    this.clinicDomVisible = false;
    this.lastClinicPx = Number.NaN;
    this.lastClinicText = '';
    this.bunkerTracked = false;
    this.bunkerUnlockedState = false;
    this.bunkerDomVisible = false;
    this.lastBunkerPx = Number.NaN;
    this.lastBunkerText = '';
  }

  private measureTrack(): void {
    const w = this.trackElement.clientWidth;
    if (w > 0) {
      this.trackHalfWidth = w * 0.5;
    }
  }
}
