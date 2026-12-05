const JOYSTICK_DEADZONE = 0.12;
const FULL_TILT_SPRINT_THRESHOLD = 0.88;
const SPRINT_TAP_MAX_MS = 260;

export class TouchControlsOverlay {
  private readonly container: HTMLDivElement;

  private readonly joystickZone: HTMLDivElement;
  private readonly joystickBase: HTMLDivElement;
  private readonly joystickKnob: HTMLDivElement;

  private readonly sprintButton: HTMLButtonElement;
  private readonly jumpButton: HTMLButtonElement;

  private joystickPointerId: number | null = null;
  private joystickCenterX = 0;
  private joystickCenterY = 0;
  private joystickMaxRadius = 48;

  private moveXValue = 0;
  private moveYValue = 0;
  private moveMagnitudeValue = 0;

  private sprintPointerId: number | null = null;
  private sprintDownTimeMs = 0;
  private sprintWasToggledOnDown = false;
  private sprintPressed = false;
  private sprintToggled = false;

  private jumpPointerId: number | null = null;
  private jumpHeldValue = false;
  private jumpQueuedValue = false;

  constructor(root: HTMLElement) {
    this.container = document.createElement('div');
    this.container.className = 'touch-controls-layer';

    // Bottom-left Virtual Analog Thumbstick
    this.joystickZone = document.createElement('div');
    this.joystickZone.className = 'touch-joystick-zone touch-control-interactive';
    this.joystickZone.setAttribute('aria-label', 'Movement thumbstick');

    this.joystickBase = document.createElement('div');
    this.joystickBase.className = 'touch-joystick-base';

    const ringElement = document.createElement('div');
    ringElement.className = 'touch-joystick-ring';

    this.joystickKnob = document.createElement('div');
    this.joystickKnob.className = 'touch-joystick-knob';

    this.joystickBase.append(ringElement, this.joystickKnob);
    this.joystickZone.append(this.joystickBase);

    // Bottom-right Action Arc (SPRINT + JUMP)
    const actionArc = document.createElement('div');
    actionArc.className = 'touch-action-arc';

    this.sprintButton = document.createElement('button');
    this.sprintButton.type = 'button';
    this.sprintButton.className = 'touch-action-btn touch-btn-sprint touch-control-interactive';
    this.sprintButton.setAttribute('aria-label', 'Sprint');
    this.sprintButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 4l5 8-5 8M6 4l5 8-5 8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="touch-btn-label">SPRINT</span>';

    this.jumpButton = document.createElement('button');
    this.jumpButton.type = 'button';
    this.jumpButton.className = 'touch-action-btn touch-btn-jump touch-control-interactive';
    this.jumpButton.setAttribute('aria-label', 'Jump');
    this.jumpButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m0 0l-6 6m6-6l6 6" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="touch-btn-label">JUMP</span>';

    actionArc.append(this.sprintButton, this.jumpButton);
    this.container.append(this.joystickZone, actionArc);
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

  public get isSprintActive(): boolean {
    return this.sprintPressed || this.sprintToggled;
  }

  public get isFullTiltSprint(): boolean {
    return this.moveMagnitudeValue >= FULL_TILT_SPRINT_THRESHOLD;
  }

  public get isJumpHeld(): boolean {
    return this.jumpHeldValue;
  }

  public consumeJumpQueued(): boolean {
    const queued = this.jumpQueuedValue;
    this.jumpQueuedValue = false;
    return queued;
  }

  public reset(): void {
    this.releaseJoystick();
    this.sprintPointerId = null;
    this.sprintPressed = false;
    this.updateSprintVisualState();

    this.jumpPointerId = null;
    this.jumpHeldValue = false;
    this.jumpQueuedValue = false;
    this.jumpButton.classList.remove('is-active');
  }

  public dispose(): void {
    this.joystickZone.removeEventListener('pointerdown', this.onJoystickDown);
    this.joystickZone.removeEventListener('pointermove', this.onJoystickMove);
    this.joystickZone.removeEventListener('pointerup', this.onJoystickUp);
    this.joystickZone.removeEventListener('pointercancel', this.onJoystickUp);
    this.joystickZone.removeEventListener('lostpointercapture', this.onJoystickUp);

    this.sprintButton.removeEventListener('pointerdown', this.onSprintDown);
    this.sprintButton.removeEventListener('pointerup', this.onSprintUp);
    this.sprintButton.removeEventListener('pointercancel', this.onSprintCancel);
    this.sprintButton.removeEventListener('lostpointercapture', this.onSprintCancel);

    this.jumpButton.removeEventListener('pointerdown', this.onJumpDown);
    this.jumpButton.removeEventListener('pointerup', this.onJumpUp);
    this.jumpButton.removeEventListener('pointercancel', this.onJumpUp);
    this.jumpButton.removeEventListener('lostpointercapture', this.onJumpUp);

    this.container.remove();
  }

  private bindEvents(): void {
    this.joystickZone.addEventListener('pointerdown', this.onJoystickDown);
    this.joystickZone.addEventListener('pointermove', this.onJoystickMove);
    this.joystickZone.addEventListener('pointerup', this.onJoystickUp);
    this.joystickZone.addEventListener('pointercancel', this.onJoystickUp);
    this.joystickZone.addEventListener('lostpointercapture', this.onJoystickUp);

    this.sprintButton.addEventListener('pointerdown', this.onSprintDown);
    this.sprintButton.addEventListener('pointerup', this.onSprintUp);
    this.sprintButton.addEventListener('pointercancel', this.onSprintCancel);
    this.sprintButton.addEventListener('lostpointercapture', this.onSprintCancel);

    this.jumpButton.addEventListener('pointerdown', this.onJumpDown);
    this.jumpButton.addEventListener('pointerup', this.onJumpUp);
    this.jumpButton.addEventListener('pointercancel', this.onJumpUp);
    this.jumpButton.addEventListener('lostpointercapture', this.onJumpUp);
  }

  private readonly onJoystickDown = (e: PointerEvent): void => {
    if (this.joystickPointerId !== null) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    this.joystickPointerId = e.pointerId;
    try {
      this.joystickZone.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events without capture support
    }

    const rect = this.joystickBase.getBoundingClientRect();
    this.joystickCenterX = rect.left + rect.width * 0.5;
    this.joystickCenterY = rect.top + rect.height * 0.5;
    this.joystickMaxRadius = Math.max(32, rect.width * 0.42);

    this.joystickBase.classList.add('is-active');
    this.updateJoystickFromPointer(e.clientX, e.clientY);
  };

  private readonly onJoystickMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.joystickPointerId) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.updateJoystickFromPointer(e.clientX, e.clientY);
  };

  private readonly onJoystickUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.joystickPointerId) {
      return;
    }
    e.stopPropagation();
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
      this.joystickBase.classList.remove('is-sprinting');
      return;
    }

    const scaledMag = (normDist - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
    this.moveMagnitudeValue = Math.min(1, scaledMag);
    this.moveXValue = dirX;
    this.moveYValue = dirY;

    this.joystickBase.classList.toggle(
      'is-sprinting',
      this.moveMagnitudeValue >= FULL_TILT_SPRINT_THRESHOLD || this.isSprintActive,
    );
  }

  private releaseJoystick(): void {
    this.joystickPointerId = null;
    this.moveXValue = 0;
    this.moveYValue = 0;
    this.moveMagnitudeValue = 0;
    this.joystickKnob.style.transform = 'translate3d(0px, 0px, 0)';
    this.joystickBase.classList.remove('is-active', 'is-sprinting');
  }

  private readonly onSprintDown = (e: PointerEvent): void => {
    if (this.sprintPointerId !== null) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    this.sprintPointerId = e.pointerId;
    this.sprintDownTimeMs = performance.now();
    this.sprintWasToggledOnDown = this.sprintToggled;
    this.sprintPressed = true;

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
    const holdDurationMs = performance.now() - this.sprintDownTimeMs;
    this.sprintPointerId = null;
    this.sprintPressed = false;

    if (holdDurationMs < SPRINT_TAP_MAX_MS) {
      this.sprintToggled = !this.sprintWasToggledOnDown;
    } else {
      this.sprintToggled = false;
    }
    this.updateSprintVisualState();
  };

  private readonly onSprintCancel = (e: PointerEvent): void => {
    if (e.pointerId !== this.sprintPointerId) {
      return;
    }
    this.sprintPointerId = null;
    this.sprintPressed = false;
    this.updateSprintVisualState();
  };

  private updateSprintVisualState(): void {
    const active = this.isSprintActive;
    this.sprintButton.classList.toggle('is-active', this.sprintPressed);
    this.sprintButton.classList.toggle('is-toggled', this.sprintToggled);
    this.sprintButton.setAttribute('aria-pressed', active ? 'true' : 'false');
    if (this.joystickPointerId !== null) {
      this.joystickBase.classList.toggle(
        'is-sprinting',
        this.moveMagnitudeValue >= FULL_TILT_SPRINT_THRESHOLD || active,
      );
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
