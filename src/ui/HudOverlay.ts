import type { CameraViewMode } from '../player/ThirdPersonCamera';
import type { ZoneName } from '../world/Terrain';

export interface HudCallbacks {
  onOpenBackpack?: () => void;
  onOpenMap?: () => void;
  onOpenSettings?: () => void;
  onToggleCameraView?: () => void;
  onToggleBinoculars?: () => void;
  onZoneDiscovered?: (zone: ZoneName) => void;
}

const HINT_FADE_DELAY_MS = 5500;
const PHOTO_HINT_FADE_DELAY_MS = 1500;
const OBJECTIVE_IDLE_DELAY_MS = 4500;
const ZONE_BANNER_HOLD_MS = 1650;
const TOTAL_NAMED_ZONES = 6;
const SURVIVAL_HUD_INTERVAL_SEC = 0.1;

interface BarDomState {
  fill: HTMLSpanElement;
  item: HTMLDivElement;
  lastScale: number;
  lastLow: boolean;
}

export class HudOverlay {
  private readonly topLeftContainer: HTMLDivElement;
  private readonly survivalPanel: HTMLDivElement;
  private readonly bagButton: HTMLButtonElement;
  private readonly bagCountText: HTMLSpanElement;
  private readonly mapButton: HTMLButtonElement;
  private readonly mapPinDot: HTMLSpanElement;
  private readonly shelterTagElement: HTMLSpanElement;
  private readonly objectiveBar: HTMLDivElement;
  private readonly objectiveTextEl: HTMLSpanElement;

  private readonly staminaBar: BarDomState;
  private readonly hydrationBar: BarDomState;
  private readonly energyBar: BarDomState;
  private readonly batteryBar: BarDomState;

  private readonly topRightContainer: HTMLDivElement;
  private readonly fpsElement: HTMLSpanElement;
  private readonly binocularsButton: HTMLButtonElement;
  private readonly cameraModeButton: HTMLButtonElement;
  private readonly settingsButton: HTMLButtonElement;

  private readonly binocularOverlay: HTMLDivElement;
  private readonly hintElement: HTMLElement;
  private readonly photoHintElement: HTMLElement;
  private readonly zoneBannerElement: HTMLElement;
  private readonly zoneBannerKicker: HTMLSpanElement;
  private readonly zoneBannerTitle: HTMLSpanElement;

  private readonly callbacks: HudCallbacks;
  private readonly discoveredZones = new Set<ZoneName>(['Harbor Pier']);
  private readonly isTouchPrimary: boolean;

  private showFpsEnabled = false;
  private lastRenderedFps: number | null = null;
  private lastRenderedZone: ZoneName | null = null;
  private lastObjectiveText = '';
  private lastObjectiveComplete = false;
  private lastShelteredVisible = false;
  private lastHasWaypoint = false;
  private lastBagSupplies = 0;
  private lastBagNotesRead = 0;
  private lastBagNotesTotal = 6;
  private lastNotesComplete = false;
  private lastCameraMode: CameraViewMode = 'third';
  private lastBinocularsActive = false;
  private lastStatsUpdateSec = -1;
  private hintStarted = false;
  private hintFadeTimeoutId: number | null = null;
  private photoHintTimeoutId: number | null = null;
  private objectiveIdleTimeoutId: number | null = null;
  private zoneBannerTimeoutId: number | null = null;

  constructor(root: HTMLElement, callbacks: HudCallbacks = {}) {
    this.callbacks = callbacks;
    this.isTouchPrimary =
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches) ||
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);

    // 1. Minimal Top-Left Cluster: slim survival micro-bars + compact Bag/Map icons + 1-line objective whisper
    this.topLeftContainer = document.createElement('div');
    this.topLeftContainer.className = 'hud-top-left';

    this.survivalPanel = document.createElement('div');
    this.survivalPanel.id = 'hud-survival-panel';
    this.survivalPanel.className = 'hud-survival-panel';
    this.survivalPanel.setAttribute('aria-label', 'Survival meters');

    this.staminaBar = this.createBarItem('⚡', 'is-stamina', 'Stamina');
    this.hydrationBar = this.createBarItem('💧', 'is-hydration', 'Hydration');
    this.energyBar = this.createBarItem('🥫', 'is-energy', 'Energy');
    this.batteryBar = this.createBarItem('🔦', 'is-battery', 'Torch battery');

    this.survivalPanel.append(
      this.staminaBar.item,
      this.hydrationBar.item,
      this.energyBar.item,
      this.batteryBar.item,
    );

    const bagRow = document.createElement('div');
    bagRow.className = 'hud-bag-row';

    this.bagButton = document.createElement('button');
    this.bagButton.id = 'hud-bag-btn';
    this.bagButton.type = 'button';
    this.bagButton.className = 'hud-bag-btn touch-control-interactive';
    this.bagButton.setAttribute('aria-label', 'Open backpack and island journal');

    const bagIcon = document.createElement('span');
    bagIcon.className = 'hud-bag-icon';
    bagIcon.setAttribute('aria-hidden', 'true');
    bagIcon.textContent = '🎒';

    this.bagCountText = document.createElement('span');
    this.bagCountText.className = 'hud-bag-text';
    this.bagCountText.textContent = '0';

    this.bagButton.append(bagIcon, this.bagCountText);

    this.mapButton = document.createElement('button');
    this.mapButton.id = 'hud-map-btn';
    this.mapButton.type = 'button';
    this.mapButton.className = 'hud-bag-btn hud-map-btn touch-control-interactive';
    this.mapButton.setAttribute('aria-label', 'Open interactive island map (M)');

    const mapIcon = document.createElement('span');
    mapIcon.className = 'hud-bag-icon';
    mapIcon.setAttribute('aria-hidden', 'true');
    mapIcon.textContent = '🗺️';

    this.mapPinDot = document.createElement('span');
    this.mapPinDot.className = 'hud-map-pin-dot';
    this.mapPinDot.textContent = '📍';
    this.mapPinDot.hidden = true;

    this.mapButton.append(mapIcon, this.mapPinDot);

    this.shelterTagElement = document.createElement('span');
    this.shelterTagElement.id = 'hud-shelter-tag';
    this.shelterTagElement.className = 'hud-shelter-tag';
    this.shelterTagElement.setAttribute('aria-live', 'polite');
    this.shelterTagElement.setAttribute('aria-label', 'Sheltered from rain');
    this.shelterTagElement.textContent = '🏠';

    bagRow.append(this.bagButton, this.mapButton, this.shelterTagElement);

    this.objectiveBar = document.createElement('div');
    this.objectiveBar.id = 'hud-objective-bar';
    this.objectiveBar.className = 'hud-objective-bar';
    this.objectiveBar.setAttribute('aria-live', 'polite');

    this.objectiveTextEl = document.createElement('span');
    this.objectiveTextEl.className = 'hud-objective-text';
    this.objectiveTextEl.textContent = '⚡ Collect 3 Relay Fuses (0/3)';
    this.lastObjectiveText = '⚡ Collect 3 Relay Fuses (0/3)';

    this.objectiveBar.append(this.objectiveTextEl);

    this.topLeftContainer.append(this.survivalPanel, bagRow, this.objectiveBar);

    // 2. Ultra-Minimal Top-Right Corner: optional FPS pill + 🔭 Binoculars (1st-person only) + 👁️ View Mode + ⚙️ Settings
    this.topRightContainer = document.createElement('div');
    this.topRightContainer.className = 'hud-top-right';

    this.fpsElement = document.createElement('span');
    this.fpsElement.id = 'hud-fps';
    this.fpsElement.className = 'hud-fps-pill';
    this.fpsElement.setAttribute('aria-live', 'off');
    this.fpsElement.textContent = '-- FPS';
    this.fpsElement.hidden = true;

    this.binocularsButton = document.createElement('button');
    this.binocularsButton.id = 'hud-binoculars-btn';
    this.binocularsButton.type = 'button';
    this.binocularsButton.className = 'hud-settings-fab hud-binoc-fab touch-control-interactive';
    this.binocularsButton.setAttribute('aria-label', 'Toggle binoculars zoom (Z)');
    this.binocularsButton.setAttribute('aria-pressed', 'false');
    this.binocularsButton.textContent = '🔭';
    this.binocularsButton.hidden = true;

    this.cameraModeButton = document.createElement('button');
    this.cameraModeButton.id = 'hud-camera-mode-btn';
    this.cameraModeButton.type = 'button';
    this.cameraModeButton.className = 'hud-settings-fab hud-cam-fab touch-control-interactive';
    this.cameraModeButton.setAttribute('aria-label', 'Switch to 1st-Person view (V)');
    this.cameraModeButton.setAttribute('aria-pressed', 'false');
    this.cameraModeButton.textContent = '👁️';

    this.settingsButton = document.createElement('button');
    this.settingsButton.id = 'hud-settings-btn';
    this.settingsButton.type = 'button';
    this.settingsButton.className = 'hud-settings-fab touch-control-interactive';
    this.settingsButton.setAttribute('aria-label', 'Open quick settings');
    this.settingsButton.textContent = '⚙️';

    this.topRightContainer.append(
      this.fpsElement,
      this.binocularsButton,
      this.cameraModeButton,
      this.settingsButton,
    );

    // Sleek Binoculars Vignette Ring Overlay (visible only during 1st-person 🔭 optical zoom)
    this.binocularOverlay = document.createElement('div');
    this.binocularOverlay.id = 'hud-binocular-overlay';
    this.binocularOverlay.className = 'hud-binocular-overlay';
    this.binocularOverlay.setAttribute('aria-hidden', 'true');

    const binoRing = document.createElement('div');
    binoRing.className = 'hud-binocular-ring';

    const binoReticle = document.createElement('div');
    binoReticle.className = 'hud-binocular-reticle';

    const binoBadge = document.createElement('span');
    binoBadge.className = 'hud-binocular-badge';
    binoBadge.textContent = '🔭 2.8×';

    binoRing.append(binoReticle, binoBadge);
    this.binocularOverlay.append(binoRing);

    // 3. First-visit zone discovery banner
    this.zoneBannerElement = document.createElement('div');
    this.zoneBannerElement.id = 'hud-zone-banner';
    this.zoneBannerElement.className = 'hud-zone-banner';
    this.zoneBannerElement.setAttribute('aria-live', 'polite');

    this.zoneBannerKicker = document.createElement('span');
    this.zoneBannerKicker.className = 'hud-zone-banner-kicker';
    this.zoneBannerKicker.textContent = 'ZONE DISCOVERED • 1/6';

    const bannerRule = document.createElement('span');
    bannerRule.className = 'hud-zone-banner-rule';
    bannerRule.setAttribute('aria-hidden', 'true');

    this.zoneBannerTitle = document.createElement('span');
    this.zoneBannerTitle.className = 'hud-zone-banner-title';
    this.zoneBannerTitle.textContent = 'Harbor Pier';

    this.zoneBannerElement.append(this.zoneBannerKicker, bannerRule, this.zoneBannerTitle);

    // 4. Desktop-only keyboard hint (completely hidden on touch devices)
    this.hintElement = document.createElement('aside');
    this.hintElement.id = 'hud-controls-hint';
    this.hintElement.className = 'hud-controls-hint';
    this.hintElement.textContent =
      'WASD Move • Drag Look • E Interact • V View • Z Zoom • M Map • B Bag • F Torch • P Photo';
    if (this.isTouchPrimary) {
      this.hintElement.hidden = true;
    }

    this.photoHintElement = document.createElement('aside');
    this.photoHintElement.id = 'hud-photo-hint';
    this.photoHintElement.className = 'hud-photo-hint';
    this.photoHintElement.setAttribute('aria-live', 'polite');
    this.photoHintElement.textContent = 'Tap anywhere to exit Photo Mode';

    root.append(
      this.binocularOverlay,
      this.topLeftContainer,
      this.topRightContainer,
      this.zoneBannerElement,
      this.hintElement,
      this.photoHintElement,
    );

    this.binocularsButton.addEventListener('pointerdown', this.onBinocularsPointerDown);
    this.binocularsButton.addEventListener('keydown', this.onBinocularsKeyDown);
    this.cameraModeButton.addEventListener('pointerdown', this.onCameraModePointerDown);
    this.cameraModeButton.addEventListener('keydown', this.onCameraModeKeyDown);
    this.settingsButton.addEventListener('pointerdown', this.onSettingsPointerDown);
    this.settingsButton.addEventListener('keydown', this.onSettingsKeyDown);
    this.bagButton.addEventListener('pointerdown', this.onBagPointerDown);
    this.bagButton.addEventListener('keydown', this.onBagKeyDown);
    this.mapButton.addEventListener('pointerdown', this.onMapPointerDown);
    this.mapButton.addEventListener('keydown', this.onMapKeyDown);
  }

  public setVisible(visible: boolean): void {
    const hidden = !visible;
    this.topLeftContainer.classList.toggle('is-hud-hidden', hidden);
    this.topRightContainer.classList.toggle('is-hud-hidden', hidden);
    this.zoneBannerElement.classList.toggle('is-hud-hidden', hidden);
    this.binocularOverlay.classList.toggle('is-hud-hidden', hidden);
    this.hintElement.classList.toggle('is-hud-hidden', hidden || this.isTouchPrimary);

    if (hidden) {
      if (this.objectiveIdleTimeoutId !== null) {
        window.clearTimeout(this.objectiveIdleTimeoutId);
        this.objectiveIdleTimeoutId = null;
      }
    } else {
      this.wakeObjectiveHint();
    }
  }

  public setCameraMode(mode: CameraViewMode): void {
    if (mode !== this.lastCameraMode) {
      this.lastCameraMode = mode;
      const isFirst = mode === 'first';
      this.cameraModeButton.classList.toggle('is-active', isFirst);
      this.cameraModeButton.setAttribute('aria-pressed', isFirst ? 'true' : 'false');
      this.cameraModeButton.setAttribute(
        'aria-label',
        isFirst ? 'Switch to 3rd-Person view (V)' : 'Switch to 1st-Person view (V)',
      );
      this.binocularsButton.hidden = !isFirst;
      if (!isFirst) {
        this.setBinocularsActive(false);
      }
    }
  }

  public setBinocularsActive(active: boolean): void {
    const effective = active && this.lastCameraMode === 'first';
    if (effective === this.lastBinocularsActive) {
      return;
    }
    this.lastBinocularsActive = effective;
    this.binocularsButton.classList.toggle('is-active', effective);
    this.binocularsButton.setAttribute('aria-pressed', effective ? 'true' : 'false');
    this.binocularOverlay.classList.toggle('is-visible', effective);
  }

  public setShowFps(visible: boolean): void {
    this.showFpsEnabled = visible;
    this.fpsElement.hidden = !visible;
    if (visible && this.lastRenderedFps !== null) {
      this.fpsElement.textContent = `${this.lastRenderedFps} FPS`;
    }
  }

  public setPhotoModeHintVisible(active: boolean): void {
    if (this.photoHintTimeoutId !== null) {
      window.clearTimeout(this.photoHintTimeoutId);
      this.photoHintTimeoutId = null;
    }

    if (!active) {
      this.photoHintElement.classList.remove('is-visible', 'is-faded');
      return;
    }

    this.photoHintElement.classList.remove('is-faded');
    this.photoHintElement.classList.add('is-visible');
    this.photoHintTimeoutId = window.setTimeout(() => {
      this.photoHintElement.classList.add('is-faded');
      this.photoHintTimeoutId = null;
    }, PHOTO_HINT_FADE_DELAY_MS);
  }

  public startControlsHint(): void {
    if (this.isTouchPrimary || this.hintStarted) {
      return;
    }
    this.hintStarted = true;
    this.hintElement.hidden = false;
    this.hintElement.classList.remove('is-faded');
    if (this.hintFadeTimeoutId !== null) {
      window.clearTimeout(this.hintFadeTimeoutId);
    }
    this.hintFadeTimeoutId = window.setTimeout(() => {
      this.hintElement.classList.add('is-faded');
      this.hintFadeTimeoutId = null;
    }, HINT_FADE_DELAY_MS);
  }

  public setHasWaypoint(active: boolean): void {
    if (active === this.lastHasWaypoint) {
      return;
    }
    this.lastHasWaypoint = active;
    this.mapPinDot.hidden = !active;
    this.mapButton.classList.toggle('has-waypoint', active);
  }

  public setObjective(text: string, isComplete = false): void {
    let changed = false;
    if (text !== this.lastObjectiveText) {
      this.lastObjectiveText = text;
      this.objectiveTextEl.textContent = text;
      changed = true;
    }
    if (isComplete !== this.lastObjectiveComplete) {
      this.lastObjectiveComplete = isComplete;
      this.objectiveBar.classList.toggle('is-complete', isComplete);
      changed = true;
    }
    if (changed) {
      this.wakeObjectiveHint();
    }
  }

  public setFps(fps: number): void {
    const rounded = Math.max(0, Math.round(fps));
    if (rounded === this.lastRenderedFps) {
      return;
    }
    this.lastRenderedFps = rounded;
    if (this.showFpsEnabled) {
      this.fpsElement.textContent = `${rounded} FPS`;
    }
  }

  public setDiscoveredZones(zones: ReadonlySet<ZoneName>): void {
    this.discoveredZones.clear();
    this.discoveredZones.add('Harbor Pier');
    for (const z of zones) {
      if (z !== 'Coastal Shoreline') {
        this.discoveredZones.add(z);
      }
    }
  }

  public setZone(zone: ZoneName): void {
    if (zone === this.lastRenderedZone) {
      return;
    }
    this.lastRenderedZone = zone;

    if (zone !== 'Coastal Shoreline' && !this.discoveredZones.has(zone)) {
      this.discoveredZones.add(zone);
      this.callbacks.onZoneDiscovered?.(zone);
      this.showZoneBanner(zone);
    }
  }

  public setSheltered(visible: boolean): void {
    if (visible === this.lastShelteredVisible) {
      return;
    }
    this.lastShelteredVisible = visible;
    this.shelterTagElement.classList.toggle('is-visible', visible);
  }

  public setBagCounts(supplyCount: number, notesRead: number, notesTotal: number): void {
    if (supplyCount !== this.lastBagSupplies) {
      this.lastBagSupplies = supplyCount;
      this.bagCountText.textContent = `${supplyCount}`;
    }

    if (notesRead !== this.lastBagNotesRead || notesTotal !== this.lastBagNotesTotal) {
      this.lastBagNotesRead = notesRead;
      this.lastBagNotesTotal = notesTotal;
      this.bagButton.setAttribute(
        'aria-label',
        `Open backpack (${supplyCount} supplies, ${notesRead} of ${notesTotal} notes)`,
      );
    }

    const allNotesFound = notesTotal > 0 && notesRead >= notesTotal;
    if (allNotesFound !== this.lastNotesComplete) {
      this.lastNotesComplete = allNotesFound;
      this.bagButton.classList.toggle('is-complete', allNotesFound);
    }
  }

  public updateSurvivalStats(
    stamina: number,
    hydration: number,
    energy: number,
    battery: number,
    sprintExhausted: boolean,
    elapsedSeconds: number,
    force = false,
  ): void {
    if (
      !force &&
      this.lastStatsUpdateSec >= 0 &&
      elapsedSeconds - this.lastStatsUpdateSec < SURVIVAL_HUD_INTERVAL_SEC
    ) {
      return;
    }
    this.lastStatsUpdateSec = elapsedSeconds;

    this.applyBarUpdate(this.staminaBar, stamina, sprintExhausted || stamina < 20);
    this.applyBarUpdate(this.hydrationBar, hydration, hydration < 25);
    this.applyBarUpdate(this.energyBar, energy, energy < 25);
    this.applyBarUpdate(this.batteryBar, battery, battery < 18);
  }

  public dispose(): void {
    if (this.hintFadeTimeoutId !== null) {
      window.clearTimeout(this.hintFadeTimeoutId);
      this.hintFadeTimeoutId = null;
    }
    if (this.photoHintTimeoutId !== null) {
      window.clearTimeout(this.photoHintTimeoutId);
      this.photoHintTimeoutId = null;
    }
    if (this.objectiveIdleTimeoutId !== null) {
      window.clearTimeout(this.objectiveIdleTimeoutId);
      this.objectiveIdleTimeoutId = null;
    }
    if (this.zoneBannerTimeoutId !== null) {
      window.clearTimeout(this.zoneBannerTimeoutId);
      this.zoneBannerTimeoutId = null;
    }

    this.binocularsButton.removeEventListener('pointerdown', this.onBinocularsPointerDown);
    this.binocularsButton.removeEventListener('keydown', this.onBinocularsKeyDown);
    this.cameraModeButton.removeEventListener('pointerdown', this.onCameraModePointerDown);
    this.cameraModeButton.removeEventListener('keydown', this.onCameraModeKeyDown);
    this.settingsButton.removeEventListener('pointerdown', this.onSettingsPointerDown);
    this.settingsButton.removeEventListener('keydown', this.onSettingsKeyDown);
    this.bagButton.removeEventListener('pointerdown', this.onBagPointerDown);
    this.bagButton.removeEventListener('keydown', this.onBagKeyDown);
    this.mapButton.removeEventListener('pointerdown', this.onMapPointerDown);
    this.mapButton.removeEventListener('keydown', this.onMapKeyDown);

    this.binocularOverlay.remove();
    this.topLeftContainer.remove();
    this.topRightContainer.remove();
    this.zoneBannerElement.remove();
    this.hintElement.remove();
    this.photoHintElement.remove();

    this.lastRenderedFps = null;
    this.lastRenderedZone = null;
  }

  private wakeObjectiveHint(): void {
    if (this.objectiveIdleTimeoutId !== null) {
      window.clearTimeout(this.objectiveIdleTimeoutId);
    }
    this.objectiveBar.classList.remove('is-idle');
    this.objectiveIdleTimeoutId = window.setTimeout(() => {
      this.objectiveBar.classList.add('is-idle');
      this.objectiveIdleTimeoutId = null;
    }, OBJECTIVE_IDLE_DELAY_MS);
  }

  private createBarItem(iconText: string, variantClass: string, label: string): BarDomState {
    const item = document.createElement('div');
    item.className = `hud-bar-item ${variantClass}`;
    item.setAttribute('aria-label', label);

    const icon = document.createElement('span');
    icon.className = 'hud-bar-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = iconText;

    const track = document.createElement('div');
    track.className = 'hud-bar-track';

    const fill = document.createElement('span');
    fill.className = 'hud-bar-fill';
    fill.style.transform = 'scaleX(1)';

    track.append(fill);
    item.append(icon, track);

    return {
      fill,
      item,
      lastScale: 1,
      lastLow: false,
    };
  }

  private applyBarUpdate(bar: BarDomState, pct: number, isLow: boolean): void {
    const clamped = Math.max(0, Math.min(100, pct));
    const quantizedScale = Math.round(clamped * 2) / 200;
    if (quantizedScale !== bar.lastScale) {
      bar.lastScale = quantizedScale;
      bar.fill.style.transform = `scaleX(${quantizedScale.toFixed(3)})`;
    }
    if (isLow !== bar.lastLow) {
      bar.lastLow = isLow;
      bar.item.classList.toggle('is-low', isLow);
    }
  }

  private showZoneBanner(zone: ZoneName): void {
    if (this.zoneBannerTimeoutId !== null) {
      window.clearTimeout(this.zoneBannerTimeoutId);
      this.zoneBannerTimeoutId = null;
    }

    this.zoneBannerKicker.textContent = `ZONE DISCOVERED • ${this.discoveredZones.size}/${TOTAL_NAMED_ZONES}`;
    this.zoneBannerTitle.textContent = zone;
    this.zoneBannerElement.classList.add('is-visible');

    this.zoneBannerTimeoutId = window.setTimeout(() => {
      this.zoneBannerElement.classList.remove('is-visible');
      this.zoneBannerTimeoutId = null;
    }, ZONE_BANNER_HOLD_MS);
  }

  private readonly onBinocularsPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onToggleBinoculars?.();
  };

  private readonly onBinocularsKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onToggleBinoculars?.();
    }
  };

  private readonly onCameraModePointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onToggleCameraView?.();
  };

  private readonly onCameraModeKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onToggleCameraView?.();
    }
  };

  private readonly onSettingsPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onOpenSettings?.();
  };

  private readonly onSettingsKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onOpenSettings?.();
    }
  };

  private readonly onBagPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onOpenBackpack?.();
  };

  private readonly onBagKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onOpenBackpack?.();
    }
  };

  private readonly onMapPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onOpenMap?.();
  };

  private readonly onMapKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onOpenMap?.();
    }
  };
}
