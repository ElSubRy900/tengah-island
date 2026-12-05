export class HudOverlay {
  private readonly badgeElement: HTMLElement;
  private readonly fpsElement: HTMLSpanElement;
  private readonly hintElement: HTMLElement;
  private lastRenderedFps: number | null = null;

  constructor(root: HTMLElement) {
    this.badgeElement = document.createElement('header');
    this.badgeElement.id = 'hud-status-badge';
    this.badgeElement.className = 'hud-status-badge';
    this.badgeElement.setAttribute('aria-label', 'Engine status');

    const titleElement = document.createElement('h1');
    titleElement.className = 'hud-title';
    titleElement.textContent = 'TENGAH ISLAND • v0.1.0 ENGINE ONLINE';

    const dividerElement = document.createElement('span');
    dividerElement.className = 'hud-divider';
    dividerElement.setAttribute('aria-hidden', 'true');

    this.fpsElement = document.createElement('span');
    this.fpsElement.id = 'hud-fps';
    this.fpsElement.className = 'hud-fps';
    this.fpsElement.setAttribute('aria-live', 'off');
    this.fpsElement.textContent = '-- FPS';

    this.badgeElement.append(titleElement, dividerElement, this.fpsElement);

    this.hintElement = document.createElement('aside');
    this.hintElement.id = 'hud-controls-hint';
    this.hintElement.className = 'hud-controls-hint';
    this.hintElement.textContent = 'Drag with 1 finger to look around • Pinch to zoom';

    root.append(this.badgeElement, this.hintElement);
  }

  public setFps(fps: number): void {
    const rounded = Math.max(0, Math.round(fps));
    if (rounded === this.lastRenderedFps) {
      return;
    }
    this.lastRenderedFps = rounded;
    this.fpsElement.textContent = `${rounded} FPS`;
  }

  public dispose(): void {
    this.badgeElement.remove();
    this.hintElement.remove();
    this.lastRenderedFps = null;
  }
}
