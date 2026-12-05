import type { FxMode } from '../core/Engine';
import type { TimePreset } from '../world/AtmosphereSystem';
import type { ZoneName } from '../world/Terrain';

export interface HudCallbacks {
  onCycleTime?: () => void;
  onToggleFx?: () => void;
}

const HINT_FADE_DELAY_MS = 5500;
const ZONE_BANNER_HOLD_MS = 1650;
const TOTAL_NAMED_ZONES = 6;

const TIME_PRESET_LABELS: Record<TimePreset, string> = {
  sunset: '🌅 Sunset',
  dusk: '🌆 Dusk',
  night: '🌌 Night',
  day: '☀️ Day',
  auto: '⏱ Auto',
};

const FX_MODE_LABELS: Record<FxMode, string> = {
  '120hz': '⚡ FX: 120Hz',
  ultra: '✨ FX: ULTRA',
  bloom: '🌟 FX: BLOOM',
};

export class HudOverlay {
  private readonly badgeElement: HTMLElement;
  private readonly zoneElement: HTMLSpanElement;
  private readonly fpsElement: HTMLSpanElement;
  private readonly hintElement: HTMLElement;
  private readonly quickControlsElement: HTMLElement;
  private readonly timeButton: HTMLButtonElement;
  private readonly fxButton: HTMLButtonElement;

  private readonly zoneBannerElement: HTMLElement;
  private readonly zoneBannerKicker: HTMLSpanElement;
  private readonly zoneBannerTitle: HTMLSpanElement;

  private readonly callbacks: HudCallbacks;
  private readonly discoveredZones = new Set<ZoneName>(['Harbor Pier']);

  private lastRenderedFps: number | null = null;
  private lastRenderedZone: ZoneName | null = null;
  private lastTimePreset: TimePreset = 'sunset';
  private lastFxMode: FxMode = '120hz';
  private hintFadeTimeoutId: number | null = null;
  private zoneBannerTimeoutId: number | null = null;

  constructor(root: HTMLElement, callbacks: HudCallbacks = {}) {
    this.callbacks = callbacks;

    this.badgeElement = document.createElement('header');
    this.badgeElement.id = 'hud-status-badge';
    this.badgeElement.className = 'hud-status-badge';
    this.badgeElement.setAttribute('aria-label', 'Game status');

    const titleElement = document.createElement('h1');
    titleElement.className = 'hud-title';
    titleElement.textContent = 'TENGAH ISLAND • v0.5.0 VISUAL UPGRADE';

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

    // Top-right Atmosphere & Graphics Mode Quick Pill
    this.quickControlsElement = document.createElement('nav');
    this.quickControlsElement.id = 'hud-quick-controls';
    this.quickControlsElement.className = 'hud-quick-controls touch-control-interactive';
    this.quickControlsElement.setAttribute('aria-label', 'Atmosphere and graphics controls');

    this.timeButton = document.createElement('button');
    this.timeButton.id = 'hud-time-btn';
    this.timeButton.type = 'button';
    this.timeButton.className = 'hud-pill-btn touch-control-interactive';
    this.timeButton.setAttribute('aria-label', 'Cycle time of day preset');
    this.timeButton.textContent = TIME_PRESET_LABELS[this.lastTimePreset];

    const pillDivider = document.createElement('span');
    pillDivider.className = 'hud-pill-divider';
    pillDivider.setAttribute('aria-hidden', 'true');

    this.fxButton = document.createElement('button');
    this.fxButton.id = 'hud-fx-btn';
    this.fxButton.type = 'button';
    this.fxButton.className = 'hud-pill-btn hud-fx-btn is-120hz touch-control-interactive';
    this.fxButton.setAttribute('aria-label', 'Cycle graphics performance and bloom mode');
    this.fxButton.setAttribute('aria-pressed', 'false');
    this.fxButton.textContent = FX_MODE_LABELS[this.lastFxMode];

    this.quickControlsElement.append(this.timeButton, pillDivider, this.fxButton);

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
      'Left thumb: Move • Right drag: Look • WASD + Space + Shift + F Torch';

    root.append(
      this.badgeElement,
      this.quickControlsElement,
      this.zoneBannerElement,
      this.hintElement,
    );

    this.timeButton.addEventListener('pointerdown', this.onTimePointerDown);
    this.timeButton.addEventListener('keydown', this.onTimeKeyDown);
    this.fxButton.addEventListener('pointerdown', this.onFxPointerDown);
    this.fxButton.addEventListener('keydown', this.onFxKeyDown);

    this.hintFadeTimeoutId = window.setTimeout(() => {
      this.hintElement.classList.add('is-faded');
      this.hintFadeTimeoutId = null;
    }, HINT_FADE_DELAY_MS);
  }

  public setFps(fps: number): void {
    const rounded = Math.max(0, Math.round(fps));
    if (rounded === this.lastRenderedFps) {
      return;
    }
    this.lastRenderedFps = rounded;
    this.fpsElement.textContent = `${rounded} FPS`;
  }

  public setZone(zone: ZoneName): void {
    if (zone === this.lastRenderedZone) {
      return;
    }
    this.lastRenderedZone = zone;
    this.zoneElement.textContent = zone;

    if (zone !== 'Coastal Shoreline' && !this.discoveredZones.has(zone)) {
      this.discoveredZones.add(zone);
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

  public dispose(): void {
    if (this.hintFadeTimeoutId !== null) {
      window.clearTimeout(this.hintFadeTimeoutId);
      this.hintFadeTimeoutId = null;
    }
    if (this.zoneBannerTimeoutId !== null) {
      window.clearTimeout(this.zoneBannerTimeoutId);
      this.zoneBannerTimeoutId = null;
    }

    this.timeButton.removeEventListener('pointerdown', this.onTimePointerDown);
    this.timeButton.removeEventListener('keydown', this.onTimeKeyDown);
    this.fxButton.removeEventListener('pointerdown', this.onFxPointerDown);
    this.fxButton.removeEventListener('keydown', this.onFxKeyDown);

    this.badgeElement.remove();
    this.quickControlsElement.remove();
    this.zoneBannerElement.remove();
    this.hintElement.remove();

    this.lastRenderedFps = null;
    this.lastRenderedZone = null;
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
}
