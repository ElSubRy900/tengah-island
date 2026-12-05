const JOYSTICK_DEADZONE = 0.12;

export interface InteractPromptInfo {
  id: string;
  text: string;
  isNote: boolean;
  isMission?: boolean;
}

export class TouchControlsOverlay {
  private readonly container: HTMLDivElement;

  private readonly joystickZone: HTMLDivElement;
  private readonly joystickBase: HTMLDivElement;
  private readonly joystickKnob: HTMLDivElement;

  private readonly interactButton: HTMLButtonElement;
  private readonly sprintButton: HTMLButtonElement;
  private readonly sprintLabel: HTMLSpanElement;
  private readonly torchButton: HTMLButtonElement;
  private readonly torchLabel: HTMLSpanElement;
  private readonly jumpButton: HTMLButtonElement;

  private joystickPointerId: number | null = null;
  private joystickCaptureEl: HTMLElement | null = null;
  private joystickCenterX = 0;
  private joystickCenterY = 0;
  private joystickMaxRadius = 48;

  private moveXValue = 0;
  private moveYValue = 0;
  private moveMagnitudeValue = 0;
  private joystickSprintVisual = false;

  private interactPointerId: number | null = null;
  private interactQueuedValue = false;
  private lastPromptId: string | null = null;

  private sprintPointerId: number | null = null;
  private sprintToggled = false;
  private sprintExhaustedVisual = false;

  private torchPointerId: number | null = null;
  private torchToggleQueuedValue = false;
  private torchActiveVisual = false;

  private jumpPointerId: number | null = null;
  private jumpHeldValue = false;
  private jumpQueuedValue = false;

  constructor(root: HTMLElement) {
    this.container = document.createElement('div');
    this.container.className = 'touch-controls-layer';

    // Bottom-left Floating Virtual Analog Thumbstick anchor
    this.joystickZone = document.createElement('div');
    this.joystickZone.className = 'touch-joystick-zone';
    this.joystickZone.setAttribute('aria-label', 'Movement thumbstick');

    this.joystickBase = document.createElement('div');
    this.joystickBase.className = 'touch-joystick-base touch-control-interactive';

    const ringElement = document.createElement('div');
    ringElement.className = 'touch-joystick-ring';

    this.joystickKnob = document.createElement('div');
    this.joystickKnob.className = 'touch-joystick-knob';

    this.joystickBase.append(ringElement, this.joystickKnob);
    this.joystickZone.append(this.joystickBase);

    // Contextual right-side Interact button (shown only within 2.4m of pickup/lore note)
    this.interactButton = document.createElement('button');
    this.interactButton.id = 'touch-interact-btn';
    this.interactButton.type = 'button';
    this.interactButton.className = 'touch-interact-btn touch-control-interactive';
    this.interactButton.setAttribute('aria-hidden', 'true');
    this.interactButton.textContent = '';

    // Bottom-right Action Arc (TORCH Toggle + SPRINT Toggle + JUMP)
    const actionArc = document.createElement('div');
    actionArc.className = 'touch-action-arc';

    this.torchButton = document.createElement('button');
    this.torchButton.type = 'button';
    this.torchButton.className = 'touch-action-btn touch-btn-torch touch-control-interactive';
    this.torchButton.setAttribute('aria-label', 'Toggle flashlight');
    this.torchButton.setAttribute('aria-pressed', 'false');
    this.torchButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 22h4M12 2v3M4.9 4.9l2.1 2.1M19.1 4.9l-2.1 2.1M8 14a4 4 0 118 0c0 1.4-.7 2.6-1.5 3.4-.3.3-.5.6-.5.6h-4s-.2-.3-.5-.6C8.7 16.6 8 15.4 8 14z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    this.torchLabel = document.createElement('span');
    this.torchLabel.className = 'touch-btn-label';
    this.torchLabel.textContent = 'TORCH: OFF';
    this.torchButton.append(this.torchLabel);

    this.sprintButton = document.createElement('button');
    this.sprintButton.type = 'button';
    this.sprintButton.className = 'touch-action-btn touch-btn-sprint touch-control-interactive';
    this.sprintButton.setAttribute('aria-label', 'Toggle sprint');
    this.sprintButton.setAttribute('aria-pressed', 'false');
    this.sprintButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 4l5 8-5 8M6 4l5 8-5 8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    this.sprintLabel = document.createElement('span');
    this.sprintLabel.className = 'touch-btn-label';
    this.sprintLabel.textContent = 'SPRINT: OFF';
    this.sprintButton.append(this.sprintLabel);

    this.jumpButton = document.createElement('button');
    this.jumpButton.type = 'button';
    this.jumpButton.className = 'touch-action-btn touch-btn-jump touch-control-interactive';
    this.jumpButton.setAttribute('aria-label', 'Jump');
    this.jumpButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m0 0l-6 6m6-6l6 6" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="touch-btn-label">JUMP</span>';

    actionArc.append(this.torchButton, this.sprintButton, this.jumpButton);
    this.container.append(this.joystickZone, this.interactButton, actionArc);
    root.append(this.container);

    this.bindEvents();
  }

  public get moveX(): number {
    return this.moveXValue;
  }

  public get moveY(): number {
    return this.moveYValue;
  }

  public get moveMagnitude(): number {
    return this.moveMagnitudeValue;
  }

  public get activeJoystickPointerId(): number | null {
    return this.joystickPointerId;
  }

  public get isSprintActive(): boolean {
    return this.sprintToggled;
  }

  public get isJumpHeld(): boolean {
    return this.jumpHeldValue;
  }

  public startFloatingJoystick(e: PointerEvent, captureTarget: HTMLElement): boolean {
    if (this.joystickPointerId !== null) {
      return false;
    }
    e.preventDefault();

    this.joystickPointerId = e.pointerId;
    this.joystickCaptureEl = captureTarget;
    try {
      captureTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events without capture support
    }

    const zoneRect = this.joystickZone.getBoundingClientRect();
    const restX = zoneRect.left + zoneRect.width * 0.5;
    const restY = zoneRect.top + zoneRect.height * 0.5;
    const baseW = this.joystickBase.offsetWidth || 112;
    this.joystickMaxRadius = Math.max(32, baseW * 0.42);

    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const pad = baseW * 0.5 + 8;
    const visualX = Math.max(pad, Math.min(vw * 0.54, e.clientX));
    const visualY = Math.max(pad, Math.min(vh - pad, e.clientY));

    this.joystickCenterX = e.clientX;
    this.joystickCenterY = e.clientY;

    this.joystickBase.classList.add('is-active');
    this.joystickBase.style.transform = `translate3d(${(visualX - restX).toFixed(1)}px, ${(visualY - restY).toFixed(1)}px, 0)`;
    this.updateJoystickFromPointer(e.clientX, e.clientY);
    return true;
  }

  public moveFloatingJoystick(e: PointerEvent): void {
    if (e.pointerId !== this.joystickPointerId) {
      return;
    }
    this.updateJoystickFromPointer(e.clientX, e.clientY);
  }

  public endFloatingJoystick(e: PointerEvent): void {
    if (e.pointerId !== this.joystickPointerId) {
      return;
    }
    this.releaseJoystick();
  }

  public consumeJumpQueued(): boolean {
    const queued = this.jumpQueuedValue;
    this.jumpQueuedValue = false;
    return queued;
  }

  public consumeTorchToggleQueued(): boolean {
    const queued = this.torchToggleQueuedValue;
    this.torchToggleQueuedValue = false;
    return queued;
  }

  public consumeInteractQueued(): boolean {
    const queued = this.interactQueuedValue;
    this.interactQueuedValue = false;
    return queued;
  }

  public setInteractPrompt(prompt: InteractPromptInfo | null): void {
    const nextId = prompt ? prompt.id : null;
    if (nextId === this.lastPromptId) {
      return;
    }
    this.lastPromptId = nextId;

    if (!prompt) {
      this.interactPointerId = null;
      this.interactButton.classList.remove('is-visible', 'is-note', 'is-mission', 'is-pressed');
      this.interactButton.setAttribute('aria-hidden', 'true');
      return;
    }

    this.interactButton.textContent = prompt.text;
    this.interactButton.classList.toggle('is-note', prompt.isNote);
    this.interactButton.classList.toggle('is-mission', prompt.isMission === true);
    this.interactButton.classList.add('is-visible');
    this.interactButton.setAttribute('aria-hidden', 'false');
    this.interactButton.setAttribute('aria-label', prompt.text);
  }

  public setSprintExhausted(exhausted: boolean): void {
    if (exhausted === this.sprintExhaustedVisual) {
      return;
    }
    this.sprintExhaustedVisual = exhausted;
    this.updateSprintVisualState();
  }

  public setTorchVisualState(enabled: boolean): void {
    if (enabled === this.torchActiveVisual) {
      return;
    }
    this.torchActiveVisual = enabled;
    this.torchButton.classList.toggle('is-toggled', enabled);
    this.torchButton.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    this.torchLabel.textContent = enabled ? 'TORCH: ON' : 'TORCH: OFF';
  }

  public setVisible(visible: boolean): void {
    if (!visible) {
      this.reset();
    }
    this.container.hidden = !visible;
    this.container.classList.toggle('is-hidden', !visible);
  }

  public reset(): void {
    this.releaseJoystick();

    this.interactPointerId = null;
    this.interactQueuedValue = false;
    this.interactButton.classList.remove('is-pressed');

    this.sprintPointerId = null;
    this.sprintToggled = false;
    this.sprintButton.classList.remove('is-pressed');
    this.updateSprintVisualState();

    this.torchPointerId = null;
    this.torchToggleQueuedValue = false;
    this.torchButton.classList.remove('is-pressed');

    this.jumpPointerId = null;
    this.jumpHeldValue = false;
    this.jumpQueuedValue = false;
    this.jumpButton.classList.remove('is-active');
  }

  public dispose(): void {
    this.joystickBase.removeEventListener('pointerdown', this.onJoystickDown);
    this.joystickBase.removeEventListener('pointermove', this.onJoystickMove);
    this.joystickBase.removeEventListener('pointerup', this.onJoystickUp);
    this.joystickBase.removeEventListener('pointercancel', this.onJoystickUp);
    this.joystickBase.removeEventListener('lostpointercapture', this.onJoystickUp);

    this.interactButton.removeEventListener('pointerdown', this.onInteractDown);
    this.interactButton.removeEventListener('pointerup', this.onInteractUp);
    this.interactButton.removeEventListener('pointercancel', this.onInteractUp);
    this.interactButton.removeEventListener('lostpointercapture', this.onInteractUp);

    this.torchButton.removeEventListener('pointerdown', this.onTorchDown);
    this.torchButton.removeEventListener('pointerup', this.onTorchUp);
    this.torchButton.removeEventListener('pointercancel', this.onTorchUp);
    this.torchButton.removeEventListener('lostpointercapture', this.onTorchUp);

    this.sprintButton.removeEventListener('pointerdown', this.onSprintDown);
    this.sprintButton.removeEventListener('pointerup', this.onSprintUp);
    this.sprintButton.removeEventListener('pointercancel', this.onSprintUp);
    this.sprintButton.removeEventListener('lostpointercapture', this.onSprintUp);

    this.jumpButton.removeEventListener('pointerdown', this.onJumpDown);
    this.jumpButton.removeEventListener('pointerup', this.onJumpUp);
    this.jumpButton.removeEventListener('pointercancel', this.onJumpUp);
    this.jumpButton.removeEventListener('lostpointercapture', this.onJumpUp);

    this.container.remove();
  }

  private bindEvents(): void {
    this.joystickBase.addEventListener('pointerdown', this.onJoystickDown);
    this.joystickBase.addEventListener('pointermove', this.onJoystickMove, { passive: true });
    this.joystickBase.addEventListener('pointerup', this.onJoystickUp, { passive: true });
    this.joystickBase.addEventListener('pointercancel', this.onJoystickUp, { passive: true });
    this.joystickBase.addEventListener('lostpointercapture', this.onJoystickUp, { passive: true });

    this.interactButton.addEventListener('pointerdown', this.onInteractDown);
    this.interactButton.addEventListener('pointerup', this.onInteractUp);
    this.interactButton.addEventListener('pointercancel', this.onInteractUp);
    this.interactButton.addEventListener('lostpointercapture', this.onInteractUp);

    this.torchButton.addEventListener('pointerdown', this.onTorchDown);
    this.torchButton.addEventListener('pointerup', this.onTorchUp);
    this.torchButton.addEventListener('pointercancel', this.onTorchUp);
    this.torchButton.addEventListener('lostpointercapture', this.onTorchUp);

    this.sprintButton.addEventListener('pointerdown', this.onSprintDown);
    this.sprintButton.addEventListener('pointerup', this.onSprintUp);
    this.sprintButton.addEventListener('pointercancel', this.onSprintUp);
    this.sprintButton.addEventListener('lostpointercapture', this.onSprintUp);

    this.jumpButton.addEventListener('pointerdown', this.onJumpDown);
    this.jumpButton.addEventListener('pointerup', this.onJumpUp);
    this.jumpButton.addEventListener('pointercancel', this.onJumpUp);
    this.jumpButton.addEventListener('lostpointercapture', this.onJumpUp);
  }

  private readonly onInteractDown = (e: PointerEvent): void => {
    if (this.lastPromptId === null || this.interactPointerId !== null) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    this.interactPointerId = e.pointerId;
    this.interactQueuedValue = true;
    this.interactButton.classList.add('is-pressed');

    try {
      this.interactButton.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }
  };

  private readonly onInteractUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.interactPointerId) {
      return;
    }
    e.stopPropagation();
    this.interactPointerId = null;
    this.interactButton.classList.remove('is-pressed');
  };

  private readonly onJoystickDown = (e: PointerEvent): void => {
    if (this.joystickPointerId !== null) {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    if (e.pointerType !== 'mouse') {
      this.startFloatingJoystick(e, this.joystickBase);
      return;
    }

    // Desktop mouse fallback: drag directly from the resting bottom-left widget
    this.joystickPointerId = e.pointerId;
    this.joystickCaptureEl = this.joystickBase;
    try {
      this.joystickBase.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events without capture support
    }

    const zoneRect = this.joystickZone.getBoundingClientRect();
    this.joystickCenterX = zoneRect.left + zoneRect.width * 0.5;
    this.joystickCenterY = zoneRect.top + zoneRect.height * 0.5;
    const baseW = this.joystickBase.offsetWidth || 112;
    this.joystickMaxRadius = Math.max(32, baseW * 0.42);

    this.joystickBase.classList.add('is-active');
    this.updateJoystickFromPointer(e.clientX, e.clientY);
  };

  private readonly onJoystickMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.joystickPointerId) {
      return;
    }
    this.updateJoystickFromPointer(e.clientX, e.clientY);
  };

  private readonly onJoystickUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.joystickPointerId) {
      return;
    }
    this.releaseJoystick();
  };

  private updateJoystickFromPointer(clientX: number, clientY: number): void {
    const dx = clientX - this.joystickCenterX;
    const dy = this.joystickCenterY - clientY; // Up on screen = +moveY forward
    const rawDist = Math.hypot(dx, dy);
    const maxR = this.joystickMaxRadius;

    const clampedDist = Math.min(rawDist, maxR);
    const normDist = clampedDist / maxR;

    let dirX = 0;
    let dirY = 0;
    if (rawDist > 1e-4) {
      dirX = dx / rawDist;
      dirY = dy / rawDist;
    }

    const knobOffsetX = dirX * clampedDist;
    const knobOffsetY = -dirY * clampedDist;
    this.joystickKnob.style.transform = `translate3d(${knobOffsetX.toFixed(1)}px, ${knobOffsetY.toFixed(1)}px, 0)`;

    if (normDist <= JOYSTICK_DEADZONE) {
      this.moveXValue = 0;
      this.moveYValue = 0;
      this.moveMagnitudeValue = 0;
      if (this.joystickSprintVisual) {
        this.joystickSprintVisual = false;
        this.joystickBase.classList.remove('is-sprinting');
      }
      return;
    }

    const scaledMag = (normDist - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
    this.moveMagnitudeValue = Math.min(1, scaledMag);
    this.moveXValue = dirX;
    this.moveYValue = dirY;

    const nextSprintVisual =
      this.sprintToggled && !this.sprintExhaustedVisual && this.moveMagnitudeValue > 0;
    if (nextSprintVisual !== this.joystickSprintVisual) {
      this.joystickSprintVisual = nextSprintVisual;
      this.joystickBase.classList.toggle('is-sprinting', nextSprintVisual);
    }
  }

  private releaseJoystick(): void {
    const activeId = this.joystickPointerId;
    const captureEl = this.joystickCaptureEl;
    if (activeId !== null && captureEl) {
      try {
        if (captureEl.hasPointerCapture(activeId)) {
          captureEl.releasePointerCapture(activeId);
        }
      } catch {
        // Ignore already released capture
      }
    }

    this.joystickPointerId = null;
    this.joystickCaptureEl = null;
    this.moveXValue = 0;
    this.moveYValue = 0;
    this.moveMagnitudeValue = 0;
    this.joystickKnob.style.transform = 'translate3d(0px, 0px, 0)';
    this.joystickSprintVisual = false;
    this.joystickBase.classList.remove('is-active', 'is-sprinting');
    this.joystickBase.style.transform = 'translate3d(0px, 0px, 0)';
  }

  private readonly onTorchDown = (e: PointerEvent): void => {
    if (this.torchPointerId !== null) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    this.torchPointerId = e.pointerId;
    this.torchToggleQueuedValue = true;
    this.torchButton.classList.add('is-pressed');

    try {
      this.torchButton.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }
  };

  private readonly onTorchUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.torchPointerId) {
      return;
    }
    e.stopPropagation();
    this.torchPointerId = null;
    this.torchButton.classList.remove('is-pressed');
  };

  private readonly onSprintDown = (e: PointerEvent): void => {
    if (this.sprintPointerId !== null) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    this.sprintPointerId = e.pointerId;
    this.sprintToggled = !this.sprintToggled;
    this.sprintButton.classList.add('is-pressed');

    try {
      this.sprintButton.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }

    this.updateSprintVisualState();
  };

  private readonly onSprintUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.sprintPointerId) {
      return;
    }
    e.stopPropagation();
    this.sprintPointerId = null;
    this.sprintButton.classList.remove('is-pressed');
  };

  private updateSprintVisualState(): void {
    const active = this.sprintToggled && !this.sprintExhaustedVisual;
    this.sprintButton.classList.toggle('is-toggled', active);
    this.sprintButton.classList.toggle('is-exhausted', this.sprintExhaustedVisual);
    this.sprintButton.setAttribute('aria-pressed', this.sprintToggled ? 'true' : 'false');
    if (this.sprintExhaustedVisual) {
      this.sprintLabel.textContent = 'RECOVERING';
    } else {
      this.sprintLabel.textContent = this.sprintToggled ? 'SPRINT: ON' : 'SPRINT: OFF';
    }
    const nextSprintVisual = active && this.moveMagnitudeValue > 0;
    if (nextSprintVisual !== this.joystickSprintVisual) {
      this.joystickSprintVisual = nextSprintVisual;
      this.joystickBase.classList.toggle('is-sprinting', nextSprintVisual);
    }
  }

  private readonly onJumpDown = (e: PointerEvent): void => {
    if (this.jumpPointerId !== null) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    this.jumpPointerId = e.pointerId;
    this.jumpHeldValue = true;
    this.jumpQueuedValue = true;

    try {
      this.jumpButton.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }

    this.jumpButton.classList.add('is-active');
  };

  private readonly onJumpUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.jumpPointerId) {
      return;
    }
    e.stopPropagation();
    this.jumpPointerId = null;
    this.jumpHeldValue = false;
    this.jumpButton.classList.remove('is-active');
  };
}
