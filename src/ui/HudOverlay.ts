import type { TimePreset } from '../world/AtmosphereSystem';
import type { ZoneName } from '../world/Terrain';

export interface HudCallbacks {
  onCycleTime?: () => void;
  onToggleFx?: () => void;
}

const HINT_FADE_DELAY_MS = 5500;

const TIME_PRESET_LABELS: Record<TimePreset, string> = {
  sunset: '🌅 Sunset',
  dusk: '🌆 Dusk',
  night: '🌌 Night',
  day: '☀️ Day',
  auto: '⏱ Auto',
};

export class HudOverlay {
  private readonly badgeElement: HTMLElement;
  private readonly zoneElement: HTMLSpanElement;
  private readonly fpsElement: HTMLSpanElement;
  private readonly hintElement: HTMLElement;
  private readonly quickControlsElement: HTMLElement;
  private readonly timeButton: HTMLButtonElement;
  private readonly fxButton: HTMLButtonElement;

  private readonly callbacks: HudCallbacks;

  private lastRenderedFps: number | null = null;
  private lastRenderedZone: ZoneName | null = null;
  private lastTimePreset: TimePreset = 'sunset';
  private lastBloomEnabled = false;
  private hintFadeTimeoutId: number | null = null;

  constructor(root: HTMLElement, callbacks: HudCallbacks = {}) {
    this.callbacks = callbacks;

    this.badgeElement = document.createElement('header');
    this.badgeElement.id = 'hud-status-badge';
    this.badgeElement.className = 'hud-status-badge';
    this.badgeElement.setAttribute('aria-label', 'Game status');

    const titleElement = document.createElement('h1');
    titleElement.className = 'hud-title';
    titleElement.textContent = 'TENGAH ISLAND • v0.3.0 ATMOSPHERE';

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

    // Top-right Atmosphere & Post-Processing Quick Pill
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
    this.fxButton.className = 'hud-pill-btn hud-fx-btn is-fast touch-control-interactive';
    this.fxButton.setAttribute('aria-label', 'Toggle post-processing bloom graphics');
    this.fxButton.setAttribute('aria-pressed', 'false');
    this.fxButton.textContent = '✨ FX: FAST';

    this.quickControlsElement.append(this.timeButton, pillDivider, this.fxButton);

    this.hintElement = document.createElement('aside');
    this.hintElement.id = 'hud-controls-hint';
    this.hintElement.className = 'hud-controls-hint';
    this.hintElement.textContent =
      'Left thumb: Move • Right drag: Look • WASD + Space + Shift + F Torch';

    root.append(this.badgeElement, this.quickControlsElement, this.hintElement);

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
  }

  public setTimePreset(preset: TimePreset): void {
    if (preset === this.lastTimePreset) {
      return;
    }
    this.lastTimePreset = preset;
    this.timeButton.textContent = TIME_PRESET_LABELS[preset];
  }

  public setBloomEnabled(enabled: boolean): void {
    if (enabled === this.lastBloomEnabled) {
      return;
    }
    this.lastBloomEnabled = enabled;
    this.fxButton.classList.toggle('is-bloom', enabled);
    this.fxButton.classList.toggle('is-fast', !enabled);
    this.fxButton.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    this.fxButton.textContent = enabled ? '✨ FX: BLOOM' : '✨ FX: FAST';
  }

  public dispose(): void {
    if (this.hintFadeTimeoutId !== null) {
      window.clearTimeout(this.hintFadeTimeoutId);
      this.hintFadeTimeoutId = null;
    }
    this.timeButton.removeEventListener('pointerdown', this.onTimePointerDown);
    this.timeButton.removeEventListener('keydown', this.onTimeKeyDown);
    this.fxButton.removeEventListener('pointerdown', this.onFxPointerDown);
    this.fxButton.removeEventListener('keydown', this.onFxKeyDown);

    this.badgeElement.remove();
    this.quickControlsElement.remove();
    this.hintElement.remove();

    this.lastRenderedFps = null;
    this.lastRenderedZone = null;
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
