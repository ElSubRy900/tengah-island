export interface InputState {
  moveX: number;
  moveY: number;
  moveMagnitude: number;
  sprint: boolean;
  jumpQueued: boolean;
  jumpHeld: boolean;
  torchToggleQueued: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  zoomDelta: number;
}
