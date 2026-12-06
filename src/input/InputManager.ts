import type { TouchControlsOverlay } from '../ui/TouchControlsOverlay';
import type { InputState } from './InputState';

export interface InputCallbacks {
  onToggleBackpack?: () => void;
  onToggleMap?: () => void;
  onToggleMute?: () => void;
  onTogglePhotoMode?: () => void;
  onPhotoModeTapExit?: () => void;
  onToggleCameraView?: () => void;
  onToggleBinoculars?: () => void;
  onEscape?: () => void;
}

export class InputManager {
  private readonly lookSurface: HTMLElement;
  private readonly touchControls: TouchControlsOverlay;
  private readonly callbacks: InputCallbacks;

  private readonly keysDown = new Set<string>();
  private kbJumpQueued = false;
  private kbTorchToggleQueued = false;
  private kbInteractQueued = false;
  private gameplayPaused = false;
  private photoModeActive = false;
  private photoEnteredAtMs = 0;

  private lookPointerId: number | null = null;
  private lookPointerType = '';
  private lastLookX = 0;
  private lastLookY = 0;
  private lookDownTimeMs = 0;
  private lookMovedDist = 0;
  private lookStartedInPhotoMode = false;
  private pendingLookDeltaX = 0;
  private pendingLookDeltaY = 0;
  private pendingZoomDelta = 0;

  constructor(
    lookSurface: HTMLElement,
    touchControls: TouchControlsOverlay,
    callbacks: InputCallbacks = {},
  ) {
    this.lookSurface = lookSurface;
    this.touchControls = touchControls;
    this.callbacks = callbacks;

    this.lookSurface.addEventListener('pointerdown', this.onLookPointerDown);
    this.lookSurface.addEventListener('pointermove', this.onLookPointerMove, { passive: true });
    this.lookSurface.addEventListener('pointerup', this.onLookPointerUp, { passive: true });
    this.lookSurface.addEventListener('pointercancel', this.onLookPointerUp, { passive: true });
    this.lookSurface.addEventListener('lostpointercapture', this.onLookPointerUp, { passive: true });
    this.lookSurface.addEventListener('wheel', this.onWheel, { passive: true });
    this.lookSurface.addEventListener('contextmenu', this.onContextMenu);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  public setGameplayPaused(paused: boolean): void {
    if (this.gameplayPaused === paused) {
      return;
    }
    this.gameplayPaused = paused;
    if (paused) {
      this.clearAllInputs();
    }
  }

  public setPhotoMode(active: boolean): void {
    if (this.photoModeActive === active) {
      return;
    }
    this.photoModeActive = active;
    if (active) {
      this.photoEnteredAtMs = performance.now();
      this.keysDown.clear();
      this.kbJumpQueued = false;
      this.kbTorchToggleQueued = false;
      this.kbInteractQueued = false;
      this.touchControls.reset();
    } else {
      this.lookStartedInPhotoMode = false;
    }
  }

  public updateAndRead(out: InputState): void {
    if (this.gameplayPaused) {
      this.kbJumpQueued = false;
      this.kbTorchToggleQueued = false;
      this.kbInteractQueued = false;
      this.pendingLookDeltaX = 0;
      this.pendingLookDeltaY = 0;
      this.pendingZoomDelta = 0;
      this.touchControls.consumeJumpQueued();
      this.touchControls.consumeTorchToggleQueued();
      this.touchControls.consumeInteractQueued();

      out.moveX = 0;
      out.moveY = 0;
      out.moveMagnitude = 0;
      out.sprint = false;
      out.jumpQueued = false;
      out.jumpHeld = false;
      out.torchToggleQueued = false;
      out.interactQueued = false;
      out.lookDeltaX = 0;
      out.lookDeltaY = 0;
      out.zoomDelta = 0;
      return;
    }

    if (this.photoModeActive) {
      this.kbJumpQueued = false;
      this.kbTorchToggleQueued = false;
      this.kbInteractQueued = false;
      this.touchControls.consumeJumpQueued();
      this.touchControls.consumeTorchToggleQueued();
      this.touchControls.consumeInteractQueued();

      out.moveX = 0;
      out.moveY = 0;
      out.moveMagnitude = 0;
      out.sprint = false;
      out.jumpQueued = false;
      out.jumpHeld = false;
      out.torchToggleQueued = false;
      out.interactQueued = false;
      out.lookDeltaX = this.pendingLookDeltaX;
      out.lookDeltaY = this.pendingLookDeltaY;
      out.zoomDelta = this.pendingZoomDelta;

      this.pendingLookDeltaX = 0;
      this.pendingLookDeltaY = 0;
      this.pendingZoomDelta = 0;
      return;
    }

    let kbX = 0;
    let kbY = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) kbX -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) kbX += 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) kbY += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) kbY -= 1;

    const kbLen = Math.hypot(kbX, kbY);
    if (kbLen > 1e-4) {
      kbX /= kbLen;
      kbY /= kbLen;
    }
    const kbMag = kbLen > 1e-4 ? 1 : 0;

    const touchMag = this.touchControls.moveMagnitude;
    const touchX = this.touchControls.moveX * touchMag;
    const touchY = this.touchControls.moveY * touchMag;

    let combinedX = kbX * kbMag + touchX;
    let combinedY = kbY * kbMag + touchY;
    const combinedMag = Math.hypot(combinedX, combinedY);

    if (combinedMag > 1e-4) {
      combinedX /= combinedMag;
      combinedY /= combinedMag;
    } else {
      combinedX = 0;
      combinedY = 0;
    }

    const kbSprint =
      this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');

    out.moveX = combinedX;
    out.moveY = combinedY;
    out.moveMagnitude = Math.min(1, combinedMag);
    out.sprint = kbSprint || this.touchControls.isSprintActive;

    const touchJumpQueued = this.touchControls.consumeJumpQueued();
    out.jumpQueued = this.kbJumpQueued || touchJumpQueued;
    this.kbJumpQueued = false;
    out.jumpHeld =
      this.keysDown.has('Space') || this.touchControls.isJumpHeld;

    const touchTorchQueued = this.touchControls.consumeTorchToggleQueued();
    out.torchToggleQueued = this.kbTorchToggleQueued || touchTorchQueued;
    this.kbTorchToggleQueued = false;

    const touchInteractQueued = this.touchControls.consumeInteractQueued();
    out.interactQueued = this.kbInteractQueued || touchInteractQueued;
    this.kbInteractQueued = false;

    out.lookDeltaX = this.pendingLookDeltaX;
    out.lookDeltaY = this.pendingLookDeltaY;
    out.zoomDelta = this.pendingZoomDelta;

    this.pendingLookDeltaX = 0;
    this.pendingLookDeltaY = 0;
    this.pendingZoomDelta = 0;
  }

  public dispose(): void {
    this.lookSurface.removeEventListener('pointerdown', this.onLookPointerDown);
    this.lookSurface.removeEventListener('pointermove', this.onLookPointerMove);
    this.lookSurface.removeEventListener('pointerup', this.onLookPointerUp);
    this.lookSurface.removeEventListener('pointercancel', this.onLookPointerUp);
    this.lookSurface.removeEventListener('lostpointercapture', this.onLookPointerUp);
    this.lookSurface.removeEventListener('wheel', this.onWheel);
    this.lookSurface.removeEventListener('contextmenu', this.onContextMenu);

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);

    this.keysDown.clear();
  }

  private readonly onLookPointerDown = (e: PointerEvent): void => {
    if (this.gameplayPaused) {
      return;
    }

    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) {
      return;
    }

    if (!this.photoModeActive) {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.touch-control-interactive')) {
        return;
      }

      // Floating left-half zone (< 48% viewport width): snap dynamic joystick immediately to thumb origin
      if (e.pointerType !== 'mouse') {
        const splitX = (window.innerWidth || 1) * 0.48;
        if (e.clientX < splitX) {
          this.touchControls.startFloatingJoystick(e, this.lookSurface);
          return;
        }
      }
    }

    if (
      this.lookPointerId !== null ||
      (!this.photoModeActive && e.pointerId === this.touchControls.activeJoystickPointerId)
    ) {
      return;
    }

    e.preventDefault();
    this.lookPointerId = e.pointerId;
    this.lookPointerType = e.pointerType;
    this.lastLookX = e.clientX;
    this.lastLookY = e.clientY;
    this.lookDownTimeMs = performance.now();
    this.lookMovedDist = 0;
    this.lookStartedInPhotoMode = this.photoModeActive;

    try {
      this.lookSurface.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointers
    }
  };

  private readonly onLookPointerMove = (e: PointerEvent): void => {
    if (this.gameplayPaused) {
      return;
    }
    if (e.pointerId === this.touchControls.activeJoystickPointerId) {
      this.touchControls.moveFloatingJoystick(e);
      return;
    }
    if (e.pointerId !== this.lookPointerId) {
      return;
    }
    let dx = e.clientX - this.lastLookX;
    let dy = e.clientY - this.lastLookY;
    this.lastLookX = e.clientX;
    this.lastLookY = e.clientY;

    if (
      this.lookPointerType === 'mouse' &&
      dx === 0 &&
      dy === 0 &&
      (e.movementX !== 0 || e.movementY !== 0)
    ) {
      dx = e.movementX;
      dy = e.movementY;
    }

    this.lookMovedDist += Math.hypot(dx, dy);
    this.pendingLookDeltaX += dx;
    this.pendingLookDeltaY += dy;
  };

  private readonly onLookPointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.touchControls.activeJoystickPointerId) {
      this.touchControls.endFloatingJoystick(e);
      return;
    }
    if (e.pointerId !== this.lookPointerId) {
      return;
    }
    const wasTapInPhotoMode =
      e.type === 'pointerup' &&
      this.photoModeActive &&
      this.lookStartedInPhotoMode &&
      this.lookMovedDist <= 10 &&
      performance.now() - this.lookDownTimeMs <= 420 &&
      performance.now() - this.photoEnteredAtMs > 180;

    this.lookPointerId = null;
    this.lookPointerType = '';
    this.lookStartedInPhotoMode = false;

    if (wasTapInPhotoMode) {
      this.callbacks.onPhotoModeTapExit?.();
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.gameplayPaused) {
      return;
    }
    this.pendingZoomDelta += e.deltaY;
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) {
      return;
    }

    if (!e.repeat) {
      if (e.code === 'Escape') {
        this.callbacks.onEscape?.();
        return;
      }
      if (e.code === 'KeyP') {
        e.preventDefault();
        this.callbacks.onTogglePhotoMode?.();
        return;
      }
      if (e.code === 'KeyB' || e.code === 'KeyI') {
        e.preventDefault();
        this.callbacks.onToggleBackpack?.();
        return;
      }
      if (e.code === 'KeyM') {
        e.preventDefault();
        this.callbacks.onToggleMap?.();
        return;
      }
      if (e.code === 'KeyU') {
        this.callbacks.onToggleMute?.();
        return;
      }
    }

    if (this.gameplayPaused || this.photoModeActive) {
      return;
    }

    if (!e.repeat) {
      if (e.code === 'KeyV') {
        e.preventDefault();
        this.callbacks.onToggleCameraView?.();
        return;
      }
      if (e.code === 'KeyZ') {
        e.preventDefault();
        this.callbacks.onToggleBinoculars?.();
        return;
      }
    }

    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (e.code === 'Space' && !e.repeat) {
      this.kbJumpQueued = true;
    }
    if (e.code === 'KeyF' && !e.repeat) {
      this.kbTorchToggleQueued = true;
    }
    if (e.code === 'KeyE' && !e.repeat) {
      this.kbInteractQueued = true;
    }
    this.keysDown.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private readonly onWindowBlur = (): void => {
    this.clearAllInputs();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.clearAllInputs();
    }
  };

  private clearAllInputs(): void {
    this.keysDown.clear();
    this.kbJumpQueued = false;
    this.kbTorchToggleQueued = false;
    this.kbInteractQueued = false;
    this.lookPointerId = null;
    this.lookPointerType = '';
    this.pendingLookDeltaX = 0;
    this.pendingLookDeltaY = 0;
    this.pendingZoomDelta = 0;
    this.touchControls.reset();
  }
}
