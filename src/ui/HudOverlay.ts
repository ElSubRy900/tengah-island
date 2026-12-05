import type { FxMode } from '../core/Engine';
import type { TimePreset } from '../world/AtmosphereSystem';
import type { ZoneName } from '../world/Terrain';
import type { WeatherMode } from '../world/WeatherSystem';

export interface HudCallbacks {
  onCycleTime?: () => void;
  onCycleWeather?: () => void;
  onToggleFx?: () => void;
  onToggleMute?: () => void;
  onTogglePhotoMode?: () => void;
  onOpenBackpack?: () => void;
  onOpenMap?: () => void;
  onOpenSettings?: () => void;
  onZoneDiscovered?: (zone: ZoneName) => void;
}

const HINT_FADE_DELAY_MS = 5500;
const PHOTO_HINT_FADE_DELAY_MS = 1500;
const ZONE_BANNER_HOLD_MS = 1650;
const TOTAL_NAMED_ZONES = 6;
const SURVIVAL_HUD_INTERVAL_SEC = 0.1;

const TIME_PRESET_LABELS: Record<TimePreset, string> = {
  sunset: '🌅 Sunset',
  dusk: '🌆 Dusk',
  night: '🌌 Night',
  day: '☀️ Day',
  auto: '⏱ Auto',
};

const WEATHER_MODE_LABELS: Record<WeatherMode, string> = {
  clear: '☀️ Clear',
  overcast: '☁️ Overcast',
  rain: '🌧️ Rain',
  storm: '⛈️ Storm',
  auto: '🌦️ Auto',
};

const FX_MODE_LABELS: Record<FxMode, string> = {
  '120hz': '⚡ FX: 120Hz',
  ultra: '✨ FX: ULTRA',
  bloom: '🌟 FX: BLOOM',
};

interface BarDomState {
  fill: HTMLSpanElement;
  item: HTMLDivElement;
  lastScale: number;
  lastLow: boolean;
}

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export class HudOverlay {
  private readonly topLeftContainer: HTMLDivElement;
  private readonly badgeElement: HTMLElement;
  private readonly objectiveBar: HTMLDivElement;
  private readonly objectiveTextEl: HTMLSpanElement;
  private readonly zoneElement: HTMLSpanElement;
  private readonly fpsElement: HTMLSpanElement;
  private readonly survivalPanel: HTMLDivElement;
  private readonly bagButton: HTMLButtonElement;
  private readonly bagSuppliesText: HTMLSpanElement;
  private readonly bagNotesBadge: HTMLSpanElement;
  private readonly mapButton: HTMLButtonElement;
  private readonly mapPinDot: HTMLSpanElement;
  private readonly shelterTagElement: HTMLSpanElement;

  private readonly staminaBar: BarDomState;
  private readonly hydrationBar: BarDomState;
  private readonly energyBar: BarDomState;
  private readonly batteryBar: BarDomState;

  private readonly hintElement: HTMLElement;
  private readonly photoHintElement: HTMLElement;
  private readonly quickControlsElement: HTMLElement;
  private readonly timeButton: HTMLButtonElement;
  private readonly weatherButton: HTMLButtonElement;
  private readonly fxButton: HTMLButtonElement;
  private readonly muteButton: HTMLButtonElement;
  private readonly photoButton: HTMLButtonElement;
  private readonly fullscreenButton: HTMLButtonElement;
  private readonly settingsButton: HTMLButtonElement;

  private readonly zoneBannerElement: HTMLElement;
  private readonly zoneBannerKicker: HTMLSpanElement;
  private readonly zoneBannerTitle: HTMLSpanElement;

  private readonly callbacks: HudCallbacks;
  private readonly discoveredZones = new Set<ZoneName>(['Harbor Pier']);

  private lastRenderedFps: number | null = null;
  private lastRenderedZone: ZoneName | null = null;
  private lastObjectiveText = '';
  private lastObjectiveComplete = false;
  private lastTimePreset: TimePreset = 'sunset';
  private lastWeatherMode: WeatherMode = 'clear';
  private lastShelteredVisible = false;
  private lastFxMode: FxMode = '120hz';
  private lastAudioMuted = false;
  private lastHasWaypoint = false;
  private lastBagSupplies = 0;
  private lastBagNotesRead = 0;
  private lastBagNotesTotal = 6;
  private lastNotesComplete = false;
  private lastStatsUpdateSec = -1;
  private hintStarted = false;
  private hintFadeTimeoutId: number | null = null;
  private photoHintTimeoutId: number | null = null;
  private zoneBannerTimeoutId: number | null = null;

  constructor(root: HTMLElement, callbacks: HudCallbacks = {}) {
    this.callbacks = callbacks;

    this.topLeftContainer = document.createElement('div');
    this.topLeftContainer.className = 'hud-top-left';

    this.badgeElement = document.createElement('header');
    this.badgeElement.id = 'hud-status-badge';
    this.badgeElement.className = 'hud-status-badge';
    this.badgeElement.setAttribute('aria-label', 'Game status');

    const titleElement = document.createElement('h1');
    titleElement.className = 'hud-title';
    titleElement.textContent = 'TENGAH ISLAND • v1.0.0';

    const metaRow = document.createElement('div');
    metaRow.className = 'hud-meta-row';

    const zoneWrapper = document.createElement('span');
    zoneWrapper.className = 'hud-zone-wrap';

    const zoneDot = document.createElement('span');
    zoneDot.className = 'hud-zone-dot';
    zoneDot.setAttribute('aria-hidden', 'true');

    this.zoneElement = document.createElement('span');
    this.zoneElement.id = 'hud-zone';
    this.zoneElement.className = 'hud-zone';
    this.zoneElement.textContent = 'Harbor Pier';
    this.lastRenderedZone = 'Harbor Pier';

    zoneWrapper.append(zoneDot, this.zoneElement);

    const dividerElement = document.createElement('span');
    dividerElement.className = 'hud-divider';
    dividerElement.setAttribute('aria-hidden', 'true');

    this.fpsElement = document.createElement('span');
    this.fpsElement.id = 'hud-fps';
    this.fpsElement.className = 'hud-fps';
    this.fpsElement.setAttribute('aria-live', 'off');
    this.fpsElement.textContent = '-- FPS';

    metaRow.append(zoneWrapper, dividerElement, this.fpsElement);
    this.badgeElement.append(titleElement, metaRow);

    this.objectiveBar = document.createElement('div');
    this.objectiveBar.id = 'hud-objective-bar';
    this.objectiveBar.className = 'hud-objective-bar';
    this.objectiveBar.setAttribute('aria-live', 'polite');

    this.objectiveTextEl = document.createElement('span');
    this.objectiveTextEl.className = 'hud-objective-text';
    this.objectiveTextEl.textContent = '⚡ Collect 3 Relay Fuses (0/3)';
    this.lastObjectiveText = '⚡ Collect 3 Relay Fuses (0/3)';

    this.objectiveBar.append(this.objectiveTextEl);

    // Compact GPU-composited (transform: scaleX) survival micro-bars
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

    // Compact Backpack, World Map & Roof Shelter indicator
    const bagRow = document.createElement('div');
    bagRow.className = 'hud-bag-row';

    this.bagButton = document.createElement('button');
    this.bagButton.id = 'hud-bag-btn';
    this.bagButton.type = 'button';
    this.bagButton.className = 'hud-bag-btn touch-control-interactive';
    this.bagButton.setAttribute('aria-label', 'Open backpack and island lore journal');

    this.bagSuppliesText = document.createElement('span');
    this.bagSuppliesText.className = 'hud-bag-text';
    this.bagSuppliesText.textContent = '🎒 BAG • 0';

    const bagSep = document.createElement('span');
    bagSep.className = 'hud-bag-sep';
    bagSep.setAttribute('aria-hidden', 'true');
    bagSep.textContent = '|';

    this.bagNotesBadge = document.createElement('span');
    this.bagNotesBadge.className = 'hud-bag-notes';
    this.bagNotesBadge.textContent = '📄 0/6';

    this.bagButton.append(this.bagSuppliesText, bagSep, this.bagNotesBadge);

    this.mapButton = document.createElement('button');
    this.mapButton.id = 'hud-map-btn';
    this.mapButton.type = 'button';
    this.mapButton.className = 'hud-bag-btn hud-map-btn touch-control-interactive';
    this.mapButton.setAttribute('aria-label', 'Open interactive island map (M)');

    const mapText = document.createElement('span');
    mapText.textContent = '🗺️ MAP';

    this.mapPinDot = document.createElement('span');
    this.mapPinDot.className = 'hud-map-pin-dot';
    this.mapPinDot.textContent = '📍';
    this.mapPinDot.hidden = true;

    this.mapButton.append(mapText, this.mapPinDot);

    this.shelterTagElement = document.createElement('span');
    this.shelterTagElement.id = 'hud-shelter-tag';
    this.shelterTagElement.className = 'hud-shelter-tag';
    this.shelterTagElement.setAttribute('aria-live', 'polite');
    this.shelterTagElement.textContent = '🏠 Sheltered';

    bagRow.append(this.bagButton, this.mapButton, this.shelterTagElement);

    this.topLeftContainer.append(
      this.badgeElement,
      this.objectiveBar,
      this.survivalPanel,
      bagRow,
    );

    // Top-right Atmosphere, Weather, Graphics & Icon Quick Pill
    this.quickControlsElement = document.createElement('nav');
    this.quickControlsElement.id = 'hud-quick-controls';
    this.quickControlsElement.className = 'hud-quick-controls';
    this.quickControlsElement.setAttribute(
      'aria-label',
      'Atmosphere, weather, graphics, audio, fullscreen, and settings controls',
    );

    this.timeButton = document.createElement('button');
    this.timeButton.id = 'hud-time-btn';
    this.timeButton.type = 'button';
    this.timeButton.className = 'hud-pill-btn touch-control-interactive';
    this.timeButton.setAttribute('aria-label', 'Cycle time of day preset');
    this.timeButton.textContent = TIME_PRESET_LABELS[this.lastTimePreset];

    const pillDividerWeather = document.createElement('span');
    pillDividerWeather.className = 'hud-pill-divider';
    pillDividerWeather.setAttribute('aria-hidden', 'true');

    this.weatherButton = document.createElement('button');
    this.weatherButton.id = 'hud-weather-btn';
    this.weatherButton.type = 'button';
    this.weatherButton.className = 'hud-pill-btn hud-weather-btn touch-control-interactive';
    this.weatherButton.setAttribute('aria-label', 'Cycle tropical weather mode');
    this.weatherButton.textContent = WEATHER_MODE_LABELS[this.lastWeatherMode];

    const pillDivider1 = document.createElement('span');
    pillDivider1.className = 'hud-pill-divider';
    pillDivider1.setAttribute('aria-hidden', 'true');

    this.fxButton = document.createElement('button');
    this.fxButton.id = 'hud-fx-btn';
    this.fxButton.type = 'button';
    this.fxButton.className = 'hud-pill-btn hud-fx-btn is-120hz touch-control-interactive';
    this.fxButton.setAttribute('aria-label', 'Cycle graphics performance and bloom mode');
    this.fxButton.setAttribute('aria-pressed', 'false');
    this.fxButton.textContent = FX_MODE_LABELS[this.lastFxMode];

    const pillDivider2 = document.createElement('span');
    pillDivider2.className = 'hud-pill-divider';
    pillDivider2.setAttribute('aria-hidden', 'true');

    const iconGroup = document.createElement('div');
    iconGroup.className = 'hud-pill-icon-group';

    this.muteButton = document.createElement('button');
    this.muteButton.id = 'hud-mute-btn';
    this.muteButton.type = 'button';
    this.muteButton.className = 'hud-pill-btn hud-pill-icon-btn hud-mute-btn touch-control-interactive';
    this.muteButton.setAttribute('aria-label', 'Toggle audio mute');
    this.muteButton.setAttribute('aria-pressed', 'false');
    this.muteButton.textContent = '🔊';

    this.photoButton = document.createElement('button');
    this.photoButton.id = 'hud-photo-btn';
    this.photoButton.type = 'button';
    this.photoButton.className =
      'hud-pill-btn hud-pill-icon-btn hud-photo-btn touch-control-interactive';
    this.photoButton.setAttribute('aria-label', 'Enter Photo Mode (P)');
    this.photoButton.textContent = '📷';

    this.fullscreenButton = document.createElement('button');
    this.fullscreenButton.id = 'hud-fullscreen-btn';
    this.fullscreenButton.type = 'button';
    this.fullscreenButton.className =
      'hud-pill-btn hud-pill-icon-btn hud-fullscreen-btn touch-control-interactive';
    this.fullscreenButton.setAttribute('aria-label', 'Toggle fullscreen display');
    this.fullscreenButton.setAttribute('aria-pressed', 'false');
    this.fullscreenButton.textContent = '⛶';

    this.settingsButton = document.createElement('button');
    this.settingsButton.id = 'hud-settings-btn';
    this.settingsButton.type = 'button';
    this.settingsButton.className =
      'hud-pill-btn hud-pill-icon-btn hud-settings-btn touch-control-interactive';
    this.settingsButton.setAttribute('aria-label', 'Open game settings');
    this.settingsButton.textContent = '⚙️';

    iconGroup.append(
      this.muteButton,
      this.photoButton,
      this.fullscreenButton,
      this.settingsButton,
    );

    this.quickControlsElement.append(
      this.timeButton,
      pillDividerWeather,
      this.weatherButton,
      pillDivider1,
      this.fxButton,
      pillDivider2,
      iconGroup,
    );

    // First-visit zone discovery banner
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

    this.hintElement = document.createElement('aside');
    this.hintElement.id = 'hud-controls-hint';
    this.hintElement.className = 'hud-controls-hint';
    this.hintElement.textContent =
      'Left thumb: Move • Right drag: Look • E Interact • M Map • B Bag • F Torch • P Photo';

    this.photoHintElement = document.createElement('aside');
    this.photoHintElement.id = 'hud-photo-hint';
    this.photoHintElement.className = 'hud-photo-hint';
    this.photoHintElement.setAttribute('aria-live', 'polite');
    this.photoHintElement.textContent = 'Tap anywhere to exit Photo Mode';

    root.append(
      this.topLeftContainer,
      this.quickControlsElement,
      this.zoneBannerElement,
      this.hintElement,
      this.photoHintElement,
    );

    this.timeButton.addEventListener('pointerdown', this.onTimePointerDown);
    this.timeButton.addEventListener('keydown', this.onTimeKeyDown);
    this.weatherButton.addEventListener('pointerdown', this.onWeatherPointerDown);
    this.weatherButton.addEventListener('keydown', this.onWeatherKeyDown);
    this.fxButton.addEventListener('pointerdown', this.onFxPointerDown);
    this.fxButton.addEventListener('keydown', this.onFxKeyDown);
    this.muteButton.addEventListener('pointerdown', this.onMutePointerDown);
    this.muteButton.addEventListener('keydown', this.onMuteKeyDown);
    this.photoButton.addEventListener('pointerdown', this.onPhotoPointerDown);
    this.photoButton.addEventListener('keydown', this.onPhotoKeyDown);
    this.fullscreenButton.addEventListener('pointerdown', this.onFullscreenPointerDown);
    this.fullscreenButton.addEventListener('keydown', this.onFullscreenKeyDown);
    this.settingsButton.addEventListener('pointerdown', this.onSettingsPointerDown);
    this.settingsButton.addEventListener('keydown', this.onSettingsKeyDown);
    this.bagButton.addEventListener('pointerdown', this.onBagPointerDown);
    this.bagButton.addEventListener('keydown', this.onBagKeyDown);
    this.mapButton.addEventListener('pointerdown', this.onMapPointerDown);
    this.mapButton.addEventListener('keydown', this.onMapKeyDown);

    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', this.onFullscreenChange);
    this.onFullscreenChange();
  }

  public setVisible(visible: boolean): void {
    const hidden = !visible;
    this.topLeftContainer.classList.toggle('is-hud-hidden', hidden);
    this.quickControlsElement.classList.toggle('is-hud-hidden', hidden);
    this.zoneBannerElement.classList.toggle('is-hud-hidden', hidden);
    this.hintElement.classList.toggle('is-hud-hidden', hidden);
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
    if (this.hintStarted) {
      return;
    }
    this.hintStarted = true;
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
    if (text !== this.lastObjectiveText) {
      this.lastObjectiveText = text;
      this.objectiveTextEl.textContent = text;
    }
    if (isComplete !== this.lastObjectiveComplete) {
      this.lastObjectiveComplete = isComplete;
      this.objectiveBar.classList.toggle('is-complete', isComplete);
    }
  }

  public setFps(fps: number): void {
    const rounded = Math.max(0, Math.round(fps));
    if (rounded === this.lastRenderedFps) {
      return;
    }
    this.lastRenderedFps = rounded;
    this.fpsElement.textContent = `${rounded} FPS`;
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
    this.zoneElement.textContent = zone;

    if (zone !== 'Coastal Shoreline' && !this.discoveredZones.has(zone)) {
      this.discoveredZones.add(zone);
      this.callbacks.onZoneDiscovered?.(zone);
      this.showZoneBanner(zone);
    }
  }

  public setTimePreset(preset: TimePreset): void {
    if (preset === this.lastTimePreset) {
      return;
    }
    this.lastTimePreset = preset;
    this.timeButton.textContent = TIME_PRESET_LABELS[preset];
  }

  public setWeatherMode(mode: WeatherMode): void {
    if (mode === this.lastWeatherMode) {
      return;
    }
    this.lastWeatherMode = mode;
    this.weatherButton.textContent = WEATHER_MODE_LABELS[mode];
    this.weatherButton.classList.toggle('is-overcast', mode === 'overcast');
    this.weatherButton.classList.toggle('is-rain', mode === 'rain');
    this.weatherButton.classList.toggle('is-storm', mode === 'storm');
    this.weatherButton.classList.toggle('is-auto', mode === 'auto');
  }

  public setSheltered(visible: boolean): void {
    if (visible === this.lastShelteredVisible) {
      return;
    }
    this.lastShelteredVisible = visible;
    this.shelterTagElement.classList.toggle('is-visible', visible);
  }

  public setFxMode(mode: FxMode): void {
    if (mode === this.lastFxMode) {
      return;
    }
    this.lastFxMode = mode;
    this.fxButton.classList.toggle('is-120hz', mode === '120hz');
    this.fxButton.classList.toggle('is-ultra', mode === 'ultra');
    this.fxButton.classList.toggle('is-bloom', mode === 'bloom');
    this.fxButton.setAttribute('aria-pressed', mode === 'bloom' ? 'true' : 'false');
    this.fxButton.textContent = FX_MODE_LABELS[mode];
  }

  public setAudioMuted(muted: boolean): void {
    if (muted === this.lastAudioMuted) {
      return;
    }
    this.lastAudioMuted = muted;
    this.muteButton.textContent = muted ? '🔇' : '🔊';
    this.muteButton.classList.toggle('is-muted', muted);
    this.muteButton.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  public setBagCounts(supplyCount: number, notesRead: number, notesTotal: number): void {
    if (supplyCount !== this.lastBagSupplies) {
      this.lastBagSupplies = supplyCount;
      this.bagSuppliesText.textContent = `🎒 BAG • ${supplyCount}`;
    }

    if (notesRead !== this.lastBagNotesRead || notesTotal !== this.lastBagNotesTotal) {
      this.lastBagNotesRead = notesRead;
      this.lastBagNotesTotal = notesTotal;
      this.bagNotesBadge.textContent = `📄 ${notesRead}/${notesTotal}`;
    }

    const allNotesFound = notesTotal > 0 && notesRead >= notesTotal;
    if (allNotesFound !== this.lastNotesComplete) {
      this.lastNotesComplete = allNotesFound;
      this.bagButton.classList.toggle('is-complete', allNotesFound);
      this.bagNotesBadge.classList.toggle('is-complete', allNotesFound);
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
    if (this.zoneBannerTimeoutId !== null) {
      window.clearTimeout(this.zoneBannerTimeoutId);
      this.zoneBannerTimeoutId = null;
    }

    this.timeButton.removeEventListener('pointerdown', this.onTimePointerDown);
    this.timeButton.removeEventListener('keydown', this.onTimeKeyDown);
    this.weatherButton.removeEventListener('pointerdown', this.onWeatherPointerDown);
    this.weatherButton.removeEventListener('keydown', this.onWeatherKeyDown);
    this.fxButton.removeEventListener('pointerdown', this.onFxPointerDown);
    this.fxButton.removeEventListener('keydown', this.onFxKeyDown);
    this.muteButton.removeEventListener('pointerdown', this.onMutePointerDown);
    this.muteButton.removeEventListener('keydown', this.onMuteKeyDown);
    this.photoButton.removeEventListener('pointerdown', this.onPhotoPointerDown);
    this.photoButton.removeEventListener('keydown', this.onPhotoKeyDown);
    this.fullscreenButton.removeEventListener('pointerdown', this.onFullscreenPointerDown);
    this.fullscreenButton.removeEventListener('keydown', this.onFullscreenKeyDown);
    this.settingsButton.removeEventListener('pointerdown', this.onSettingsPointerDown);
    this.settingsButton.removeEventListener('keydown', this.onSettingsKeyDown);
    this.bagButton.removeEventListener('pointerdown', this.onBagPointerDown);
    this.bagButton.removeEventListener('keydown', this.onBagKeyDown);
    this.mapButton.removeEventListener('pointerdown', this.onMapPointerDown);
    this.mapButton.removeEventListener('keydown', this.onMapKeyDown);

    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', this.onFullscreenChange);

    this.topLeftContainer.remove();
    this.quickControlsElement.remove();
    this.zoneBannerElement.remove();
    this.hintElement.remove();
    this.photoHintElement.remove();

    this.lastRenderedFps = null;
    this.lastRenderedZone = null;
  }

  private toggleFullscreen(): void {
    const doc = document as FullscreenDocument;
    const rootEl = document.documentElement as FullscreenElement;
    const isFullscreen = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);

    try {
      if (isFullscreen) {
        if (typeof doc.exitFullscreen === 'function') {
          void Promise.resolve(doc.exitFullscreen()).catch(() => {});
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
        }
      } else if (typeof rootEl.requestFullscreen === 'function') {
        void Promise.resolve(rootEl.requestFullscreen({ navigationUI: 'hide' })).catch(() => {});
      } else if (typeof rootEl.webkitRequestFullscreen === 'function') {
        void Promise.resolve(rootEl.webkitRequestFullscreen()).catch(() => {});
      }
    } catch {
      // Ignore fullscreen rejection on unsupported browsers
    }
  }

  private readonly onFullscreenChange = (): void => {
    const doc = document as FullscreenDocument;
    const isFullscreen = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
    this.fullscreenButton.classList.toggle('is-active', isFullscreen);
    this.fullscreenButton.setAttribute('aria-pressed', isFullscreen ? 'true' : 'false');
  };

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

  private readonly onTimePointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onCycleTime?.();
  };

  private readonly onTimeKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onCycleTime?.();
    }
  };

  private readonly onWeatherPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onCycleWeather?.();
  };

  private readonly onWeatherKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onCycleWeather?.();
    }
  };

  private readonly onFxPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onToggleFx?.();
  };

  private readonly onFxKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onToggleFx?.();
    }
  };

  private readonly onMutePointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onToggleMute?.();
  };

  private readonly onMuteKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onToggleMute?.();
    }
  };

  private readonly onPhotoPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onTogglePhotoMode?.();
  };

  private readonly onPhotoKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onTogglePhotoMode?.();
    }
  };

  private readonly onFullscreenPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.toggleFullscreen();
  };

  private readonly onFullscreenKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      this.toggleFullscreen();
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
