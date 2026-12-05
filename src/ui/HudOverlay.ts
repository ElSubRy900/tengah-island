import type { ZoneName } from '../world/Terrain';

const HINT_FADE_DELAY_MS = 5500;

export class HudOverlay {
  private readonly badgeElement: HTMLElement;
  private readonly zoneElement: HTMLSpanElement;
  private readonly fpsElement: HTMLSpanElement;
  private readonly hintElement: HTMLElement;

  private lastRenderedFps: number | null = null;
  private lastRenderedZone: ZoneName | null = null;
  private hintFadeTimeoutId: number | null = null;

  constructor(root: HTMLElement) {
    this.badgeElement = document.createElement('header');
    this.badgeElement.id = 'hud-status-badge';
    this.badgeElement.className = 'hud-status-badge';
    this.badgeElement.setAttribute('aria-label', 'Game status');

    const titleElement = document.createElement('h1');
    titleElement.className = 'hud-title';
    titleElement.textContent = 'TENGAH ISLAND • v0.2.0 WALKABLE CORE';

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

    this.hintElement = document.createElement('aside');
    this.hintElement.id = 'hud-controls-hint';
    this.hintElement.className = 'hud-controls-hint';
    this.hintElement.textContent =
      'Left thumb: Move • Right drag: Look • WASD + Space + Shift';

    root.append(this.badgeElement, this.hintElement);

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

  public dispose(): void {
    if (this.hintFadeTimeoutId !== null) {
      window.clearTimeout(this.hintFadeTimeoutId);
      this.hintFadeTimeoutId = null;
    }
    this.badgeElement.remove();
    this.hintElement.remove();
    this.lastRenderedFps = null;
    this.lastRenderedZone = null;
  }
}
