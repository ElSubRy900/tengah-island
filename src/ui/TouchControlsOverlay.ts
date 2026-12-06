const JOYSTICK_DEADZONE = 0.12;

export interface InteractPromptInfo {
  id: string;
  text: string;
  isNote: boolean;
  isMission?: boolean;
  isBoat?: boolean;
  isRover?: boolean;
  isCampfire?: boolean;
  isFishing?: boolean;
  isFishingBite?: boolean;
}

export class TouchControlsOverlay {
  private readonly container: HTMLDivElement;

  private readonly joystickZone: HTMLDivElement;
  private readonly joystickBase: HTMLDivElement;
  private readonly joystickKnob: HTMLDivElement;

  private readonly interactCaption: HTMLDivElement;
  private readonly interactButton: HTMLButtonElement;
  private readonly sprintButton: HTMLButtonElement;
  private readonly torchButton: HTMLButtonElement;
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
  private lastPromptText = '';

  private sprintPointerId: number | null = null;
  private sprintToggled = false;
  private sprintExhaustedVisual = false;

  private torchPointerId: number | null = null;
  private torchToggleQueuedValue = false;
  private torchActiveVisual = false;

  private jumpPointerId: number | null = null;
  private jumpHeldValue = false;
  private jumpQueuedValue = false;

  private readonly placementBar: HTMLDivElement;
  private readonly placementStatusPill: HTMLSpanElement;
  private readonly placementConfirmBtn: HTMLButtonElement;
  private readonly placementCancelBtn: HTMLButtonElement;
  private onPlacementConfirm: (() => void) | null = null;
  private onPlacementCancel: (() => void) | null = null;
  private lastPlacementActive = false;
  private lastPlacementValid = false;
  private lastPlacementText = '';

  private readonly cookingBar: HTMLDivElement;
  private readonly cookingLabelEl: HTMLSpanElement;
  private readonly cookingFillEl: HTMLDivElement;
  private readonly cookingCancelBtn: HTMLButtonElement;
  private onCookingCancel: (() => void) | null = null;
  private lastCookingActive = false;
  private lastCookingLabel = '';
  private lastCookingPct = -1;

  constructor(root: HTMLElement) {
    this.container = document.createElement('div');
    this.container.className = 'touch-controls-layer';

    // Bottom-left Floating Virtual Analog Thumbstick (invisible at rest)
    this.joystickZone = document.createElement('div');
    this.joystickZone.className = 'touch-joystick-zone';
    this.joystickZone.setAttribute('aria-label', 'Movement thumbstick');

    this.joystickBase = document.createElement('div');
    this.joystickBase.className = 'touch-joystick-base';

    const ringElement = document.createElement('div');
    ringElement.className = 'touch-joystick-ring';

    this.joystickKnob = document.createElement('div');
    this.joystickKnob.className = 'touch-joystick-knob';

    this.joystickBase.append(ringElement, this.joystickKnob);
    this.joystickZone.append(this.joystickBase);

    // Floating compact context caption above the 4-icon right-thumb action arc
    this.interactCaption = document.createElement('div');
    this.interactCaption.id = 'touch-interact-caption';
    this.interactCaption.className = 'touch-interact-caption';
    this.interactCaption.setAttribute('aria-live', 'polite');
    this.interactCaption.setAttribute('aria-hidden', 'true');

    // Bottom-right Circular 4-Icon Action Arc (↑ Jump, ✋ Interact, » Sprint, 🔦 Torch)
    const actionArc = document.createElement('div');
    actionArc.className = 'touch-action-arc';

    this.interactButton = document.createElement('button');
    this.interactButton.id = 'touch-interact-btn';
    this.interactButton.type = 'button';
    this.interactButton.className = 'touch-action-btn touch-btn-interact touch-control-interactive';
    this.interactButton.setAttribute('aria-label', 'Interact');
    this.interactButton.setAttribute('aria-disabled', 'true');
    this.interactButton.disabled = true;
    this.interactButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 11.5V6a1.5 1.5 0 00-3 0v4.5M15 10V4.5a1.5 1.5 0 00-3 0V10M12 10V5.5a1.5 1.5 0 00-3 0V11M9 11V8a1.5 1.5 0 00-3 0v6a6 6 0 006 6h1.5a4.5 4.5 0 004.5-4.5v-4z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    this.torchButton = document.createElement('button');
    this.torchButton.type = 'button';
    this.torchButton.className = 'touch-action-btn touch-btn-torch touch-control-interactive';
    this.torchButton.setAttribute('aria-label', 'Toggle flashlight');
    this.torchButton.setAttribute('aria-pressed', 'false');
    this.torchButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 22h4M12 2v3M4.9 4.9l2.1 2.1M19.1 4.9l-2.1 2.1M8 14a4 4 0 118 0c0 1.4-.7 2.6-1.5 3.4-.3.3-.5.6-.5.6h-4s-.2-.3-.5-.6C8.7 16.6 8 15.4 8 14z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    this.sprintButton = document.createElement('button');
    this.sprintButton.type = 'button';
    this.sprintButton.className = 'touch-action-btn touch-btn-sprint touch-control-interactive';
    this.sprintButton.setAttribute('aria-label', 'Toggle sprint');
    this.sprintButton.setAttribute('aria-pressed', 'false');
    this.sprintButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 5l6 7-6 7M6 5l6 7-6 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    this.jumpButton = document.createElement('button');
    this.jumpButton.type = 'button';
    this.jumpButton.className = 'touch-action-btn touch-btn-jump touch-control-interactive';
    this.jumpButton.setAttribute('aria-label', 'Jump');
    this.jumpButton.innerHTML =
      '<svg class="touch-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m0 0l-6 6m6-6l6 6" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    actionArc.append(this.torchButton, this.sprintButton, this.interactButton, this.jumpButton);

    // Compact bottom-center 3D Ghost Placement Bar
    this.placementBar = document.createElement('div');
    this.placementBar.id = 'placement-preview-bar';
    this.placementBar.className = 'placement-preview-bar touch-control-interactive';
    this.placementBar.hidden = true;
    this.placementBar.setAttribute('aria-hidden', 'true');

    this.placementStatusPill = document.createElement('span');
    this.placementStatusPill.className = 'placement-status-pill';

    const placementBtnsRow = document.createElement('div');
    placementBtnsRow.className = 'placement-actions-row';

    this.placementConfirmBtn = document.createElement('button');
    this.placementConfirmBtn.id = 'placement-confirm-btn';
    this.placementConfirmBtn.type = 'button';
    this.placementConfirmBtn.className = 'placement-btn is-confirm touch-control-interactive';
    this.placementConfirmBtn.textContent = '✓ PLACE HERE';

    this.placementCancelBtn = document.createElement('button');
    this.placementCancelBtn.id = 'placement-cancel-btn';
    this.placementCancelBtn.type = 'button';
    this.placementCancelBtn.className = 'placement-btn is-cancel touch-control-interactive';
    this.placementCancelBtn.textContent = '✕ CANCEL';

    placementBtnsRow.append(this.placementConfirmBtn, this.placementCancelBtn);
    this.placementBar.append(this.placementStatusPill, placementBtnsRow);

    // Sleek bottom-center 5s Live Campfire Roasting Progress Pill
    this.cookingBar = document.createElement('div');
    this.cookingBar.id = 'cooking-progress-bar';
    this.cookingBar.className = 'cooking-progress-bar touch-control-interactive';
    this.cookingBar.hidden = true;
    this.cookingBar.setAttribute('aria-hidden', 'true');

    const cookHeaderRow = document.createElement('div');
    cookHeaderRow.className = 'cooking-progress-header';

    this.cookingLabelEl = document.createElement('span');
    this.cookingLabelEl.className = 'cooking-progress-label';

    this.cookingCancelBtn = document.createElement('button');
    this.cookingCancelBtn.id = 'cooking-cancel-btn';
    this.cookingCancelBtn.type = 'button';
    this.cookingCancelBtn.className = 'cooking-cancel-btn touch-control-interactive';
    this.cookingCancelBtn.textContent = '✕ Cancel';

    cookHeaderRow.append(this.cookingLabelEl, this.cookingCancelBtn);

    const cookTrack = document.createElement('div');
    cookTrack.className = 'cooking-progress-track';
    this.cookingFillEl = document.createElement('div');
    this.cookingFillEl.className = 'cooking-progress-fill';
    cookTrack.append(this.cookingFillEl);

    this.cookingBar.append(cookHeaderRow, cookTrack);

    this.container.append(
      this.joystickZone,
      this.placementBar,
      this.cookingBar,
      this.interactCaption,
      actionArc,
    );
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
    const baseW = this.joystickBase.offsetWidth || 108;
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
    const nextText = prompt ? prompt.text : '';
    if (nextId === this.lastPromptId && nextText === this.lastPromptText) {
      return;
    }
    this.lastPromptId = nextId;
    this.lastPromptText = nextText;

    if (!prompt) {
      this.interactPointerId = null;
      this.interactButton.disabled = true;
      this.interactButton.setAttribute('aria-disabled', 'true');
      this.interactButton.setAttribute('aria-label', 'Interact');
      this.interactButton.classList.remove(
        'is-ready',
        'is-note',
        'is-mission',
        'is-boat',
        'is-rover',
        'is-campfire',
        'is-fishing',
        'is-fishing-bite',
        'is-pressed',
      );
      this.interactCaption.classList.remove(
        'is-visible',
        'is-note',
        'is-mission',
        'is-boat',
        'is-rover',
        'is-campfire',
        'is-fishing',
        'is-fishing-bite',
      );
      this.interactCaption.setAttribute('aria-hidden', 'true');
      return;
    }

    this.interactButton.disabled = false;
    this.interactButton.setAttribute('aria-disabled', 'false');
    this.interactButton.setAttribute('aria-label', prompt.text);
    this.interactButton.classList.add('is-ready');
    this.interactButton.classList.toggle('is-note', prompt.isNote);
    this.interactButton.classList.toggle('is-mission', prompt.isMission === true);
    this.interactButton.classList.toggle('is-boat', prompt.isBoat === true);
    this.interactButton.classList.toggle('is-rover', prompt.isRover === true);
    this.interactButton.classList.toggle('is-campfire', prompt.isCampfire === true);
    this.interactButton.classList.toggle('is-fishing', prompt.isFishing === true);
    this.interactButton.classList.toggle('is-fishing-bite', prompt.isFishingBite === true);

    this.interactCaption.textContent = prompt.text;
    this.interactCaption.classList.toggle('is-note', prompt.isNote);
    this.interactCaption.classList.toggle('is-mission', prompt.isMission === true);
    this.interactCaption.classList.toggle('is-boat', prompt.isBoat === true);
    this.interactCaption.classList.toggle('is-rover', prompt.isRover === true);
    this.interactCaption.classList.toggle('is-campfire', prompt.isCampfire === true);
    this.interactCaption.classList.toggle('is-fishing', prompt.isFishing === true);
    this.interactCaption.classList.toggle('is-fishing-bite', prompt.isFishingBite === true);
    this.interactCaption.classList.add('is-visible');
    this.interactCaption.setAttribute('aria-hidden', 'false');
  }

  public setSprintToggled(active: boolean): void {
    if (this.sprintToggled === active) {
      return;
    }
    this.sprintToggled = active;
    this.updateSprintVisualState();
  }

  public setPilotingBoat(piloting: boolean): void {
    this.jumpButton.disabled = piloting;
    this.jumpButton.setAttribute('aria-disabled', piloting ? 'true' : 'false');
    this.jumpButton.classList.toggle('is-boat-disabled', piloting);
    this.sprintButton.setAttribute('aria-label', piloting ? 'Toggle boat boost' : 'Toggle sprint');
    if (piloting) {
      this.jumpPointerId = null;
      this.jumpHeldValue = false;
      this.jumpQueuedValue = false;
      this.jumpButton.classList.remove('is-active');
    }
  }

  public setDrivingRover(driving: boolean): void {
    this.jumpButton.disabled = driving;
    this.jumpButton.setAttribute('aria-disabled', driving ? 'true' : 'false');
    this.jumpButton.classList.toggle('is-boat-disabled', driving);
    this.sprintButton.setAttribute('aria-label', driving ? 'Toggle rover boost' : 'Toggle sprint');
    if (driving) {
      this.jumpPointerId = null;
      this.jumpHeldValue = false;
      this.jumpQueuedValue = false;
      this.jumpButton.classList.remove('is-active');
    }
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
  }

  public setPlacementCallbacks(onConfirm: () => void, onCancel: () => void): void {
    this.onPlacementConfirm = onConfirm;
    this.onPlacementCancel = onCancel;
  }

  public setCookingCancelCallback(onCancel: () => void): void {
    this.onCookingCancel = onCancel;
  }

  public setCookingBarState(active: boolean, label = '', progress = 0): void {
    const clampedPct = active
      ? Math.max(0, Math.min(100, Math.round(progress * 100)))
      : -1;
    if (
      active === this.lastCookingActive &&
      label === this.lastCookingLabel &&
      clampedPct === this.lastCookingPct
    ) {
      return;
    }

    this.lastCookingActive = active;
    this.lastCookingLabel = label;
    this.lastCookingPct = clampedPct;

    this.cookingBar.hidden = !active;
    this.cookingBar.classList.toggle('is-open', active);
    this.cookingBar.setAttribute('aria-hidden', active ? 'false' : 'true');
    if (!active) {
      return;
    }

    this.cookingLabelEl.textContent = label;
    this.cookingFillEl.style.transform = `scaleX(${(clampedPct / 100).toFixed(3)})`;
  }

  public setPlacementBarState(
    active: boolean,
    label = '',
    canPlace = false,
    reason = '',
  ): void {
    const statusText =
      label.length > 0 && reason.length > 0 ? `${label} — ${reason}` : reason || label;
    if (
      active === this.lastPlacementActive &&
      canPlace === this.lastPlacementValid &&
      statusText === this.lastPlacementText
    ) {
      return;
    }
    this.lastPlacementActive = active;
    this.lastPlacementValid = canPlace;
    this.lastPlacementText = statusText;

    this.placementBar.hidden = !active;
    this.placementBar.classList.toggle('is-open', active);
    this.placementBar.setAttribute('aria-hidden', active ? 'false' : 'true');
    if (!active) {
      return;
    }

    this.placementStatusPill.textContent = statusText;
    this.placementStatusPill.classList.toggle('is-valid', canPlace);
    this.placementStatusPill.classList.toggle('is-blocked', !canPlace);
    this.placementConfirmBtn.disabled = !canPlace;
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

    this.placementBar.removeEventListener('pointerdown', this.stopPlacementPointer);
    this.placementConfirmBtn.removeEventListener('click', this.onPlacementConfirmClick);
    this.placementCancelBtn.removeEventListener('click', this.onPlacementCancelClick);

    this.cookingBar.removeEventListener('pointerdown', this.stopPlacementPointer);
    this.cookingCancelBtn.removeEventListener('click', this.onCookingCancelClick);

    this.container.remove();
  }

  private bindEvents(): void {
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

    this.placementBar.addEventListener('pointerdown', this.stopPlacementPointer);
    this.placementConfirmBtn.addEventListener('click', this.onPlacementConfirmClick);
    this.placementCancelBtn.addEventListener('click', this.onPlacementCancelClick);

    this.cookingBar.addEventListener('pointerdown', this.stopPlacementPointer);
    this.cookingCancelBtn.addEventListener('click', this.onCookingCancelClick);
  }

  private readonly stopPlacementPointer = (e: PointerEvent): void => {
    e.stopPropagation();
  };

  private readonly onPlacementConfirmClick = (e: MouseEvent): void => {
    e.stopPropagation();
    if (!this.placementConfirmBtn.disabled) {
      this.onPlacementConfirm?.();
    }
  };

  private readonly onPlacementCancelClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.onPlacementCancel?.();
  };

  private readonly onCookingCancelClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.onCookingCancel?.();
  };

  private readonly onInteractDown = (e: PointerEvent): void => {
    if (
      this.lastPromptId === null ||
      this.interactPointerId !== null ||
      this.interactButton.disabled
    ) {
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
