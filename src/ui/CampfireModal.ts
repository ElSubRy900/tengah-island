import type { SurvivalState } from '../gameplay/SurvivalState';

export type RestModalMode = 'campfire' | 'cot';

export interface CampfireModalCallbacks {
  onCook: () => void;
  onGrillFish?: () => void;
  onSleep: () => void;
  onSit?: () => void;
  onPackUp?: () => void;
  onPauseChange: (paused: boolean) => void;
}

const SLEEP_MIDPOINT_MS = 620;
const SLEEP_FADE_IN_MS = 780;
const SLEEP_TOTAL_MS = 1400;

export class CampfireModal {
  private readonly callbacks: CampfireModalCallbacks;

  private readonly backdropElement: HTMLDivElement;
  private readonly modalElement: HTMLElement;
  private readonly kickerEl: HTMLSpanElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly closeHeaderBtn: HTMLButtonElement;
  private readonly statusPillsEl: HTMLDivElement;
  private readonly cookBtn: HTMLButtonElement;
  private readonly cookTitleEl: HTMLSpanElement;
  private readonly cookDescEl: HTMLSpanElement;
  private readonly grillFishBtn: HTMLButtonElement;
  private readonly grillFishTitleEl: HTMLSpanElement;
  private readonly grillFishDescEl: HTMLSpanElement;
  private readonly sitBtn: HTMLButtonElement;
  private readonly sitTitleEl: HTMLSpanElement;
  private readonly sitDescEl: HTMLSpanElement;
  private readonly sleepBtn: HTMLButtonElement;
  private readonly sleepTitleEl: HTMLSpanElement;
  private readonly sleepDescEl: HTMLSpanElement;
  private readonly packUpBtn: HTMLButtonElement;
  private readonly closeFooterBtn: HTMLButtonElement;

  private readonly sleepOverlay: HTMLDivElement;
  private readonly sleepCaption: HTMLSpanElement;

  private isOpenState = false;
  private isSleepingState = false;
  private canPackUpState = false;
  private modeValue: RestModalMode = 'campfire';
  private sleepTimers: number[] = [];

  constructor(root: HTMLElement, callbacks: CampfireModalCallbacks) {
    this.callbacks = callbacks;

    this.backdropElement = document.createElement('div');
    this.backdropElement.id = 'campfire-modal-backdrop';
    this.backdropElement.className = 'modal-backdrop campfire-backdrop';
    this.backdropElement.hidden = true;
    this.backdropElement.setAttribute('aria-hidden', 'true');

    this.modalElement = document.createElement('section');
    this.modalElement.id = 'campfire-modal';
    this.modalElement.className = 'campfire-modal touch-control-interactive';
    this.modalElement.setAttribute('role', 'dialog');
    this.modalElement.setAttribute('aria-modal', 'true');
    this.modalElement.setAttribute('aria-label', 'Campfire and Rest');

    const header = document.createElement('header');
    header.className = 'modal-header campfire-modal-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'campfire-header-meta';

    this.kickerEl = document.createElement('span');
    this.kickerEl.className = 'campfire-kicker';
    this.kickerEl.textContent = '🔥 CRACKLING CAMPFIRE';

    this.titleEl = document.createElement('h2');
    this.titleEl.className = 'modal-title';
    this.titleEl.textContent = 'CAMP & REST';

    titleWrap.append(this.kickerEl, this.titleEl);

    this.closeHeaderBtn = document.createElement('button');
    this.closeHeaderBtn.type = 'button';
    this.closeHeaderBtn.className = 'modal-close-btn touch-control-interactive';
    this.closeHeaderBtn.setAttribute('aria-label', 'Close campfire menu');
    this.closeHeaderBtn.textContent = '✕';

    header.append(titleWrap, this.closeHeaderBtn);

    const body = document.createElement('div');
    body.className = 'campfire-body';

    this.statusPillsEl = document.createElement('div');
    this.statusPillsEl.className = 'modal-status-pills';

    const actions = document.createElement('div');
    actions.className = 'campfire-actions';

    // 1. Warm & Cook Ration Button
    this.cookBtn = document.createElement('button');
    this.cookBtn.id = 'campfire-cook-btn';
    this.cookBtn.type = 'button';
    this.cookBtn.className = 'campfire-action-btn is-cook touch-control-interactive';

    const cookTextWrap = document.createElement('span');
    cookTextWrap.className = 'campfire-btn-text';

    this.cookTitleEl = document.createElement('span');
    this.cookTitleEl.className = 'campfire-btn-title';
    this.cookTitleEl.textContent = '🍲 Warm & Cook Ration';

    this.cookDescEl = document.createElement('span');
    this.cookDescEl.className = 'campfire-btn-desc';
    this.cookDescEl.textContent =
      'Heat over flames (5s) — Uses 1 Ration/Water (+65% Energy, +50% Hydration, Full Stamina)';

    cookTextWrap.append(this.cookTitleEl, this.cookDescEl);
    this.cookBtn.append(cookTextWrap);

    // 1b. Grill Fresh Fish Button
    this.grillFishBtn = document.createElement('button');
    this.grillFishBtn.id = 'campfire-grill-fish-btn';
    this.grillFishBtn.type = 'button';
    this.grillFishBtn.className = 'campfire-action-btn is-grill touch-control-interactive';

    const grillTextWrap = document.createElement('span');
    grillTextWrap.className = 'campfire-btn-text';

    this.grillFishTitleEl = document.createElement('span');
    this.grillFishTitleEl.className = 'campfire-btn-title';
    this.grillFishTitleEl.textContent = '🍳 Grill Fresh Fish';

    this.grillFishDescEl = document.createElement('span');
    this.grillFishDescEl.className = 'campfire-btn-desc';
    this.grillFishDescEl.textContent =
      'Roast 1 Raw Fish over flames (5s) -> 1 🍖 Grilled Island Fish (+80% Energy, +25% Hydration)';

    grillTextWrap.append(this.grillFishTitleEl, this.grillFishDescEl);
    this.grillFishBtn.append(grillTextWrap);

    // 2. Sit by Fire / Rest on Cot Button
    this.sitBtn = document.createElement('button');
    this.sitBtn.id = 'campfire-sit-btn';
    this.sitBtn.type = 'button';
    this.sitBtn.className = 'campfire-action-btn is-sit touch-control-interactive';

    const sitTextWrap = document.createElement('span');
    sitTextWrap.className = 'campfire-btn-text';

    this.sitTitleEl = document.createElement('span');
    this.sitTitleEl.className = 'campfire-btn-title';
    this.sitTitleEl.textContent = '🪑 Sit by Fire';

    this.sitDescEl = document.createElement('span');
    this.sitDescEl.className = 'campfire-btn-desc';
    this.sitDescEl.textContent =
      'Take a seat, orbit the camera freely & regenerate Stamina faster';

    sitTextWrap.append(this.sitTitleEl, this.sitDescEl);
    this.sitBtn.append(sitTextWrap);

    // 3. Sleep Until Morning Button
    this.sleepBtn = document.createElement('button');
    this.sleepBtn.id = 'campfire-sleep-btn';
    this.sleepBtn.type = 'button';
    this.sleepBtn.className = 'campfire-action-btn is-sleep touch-control-interactive';

    const sleepTextWrap = document.createElement('span');
    sleepTextWrap.className = 'campfire-btn-text';

    this.sleepTitleEl = document.createElement('span');
    this.sleepTitleEl.className = 'campfire-btn-title';
    this.sleepTitleEl.textContent = '🌅 Sleep Until Morning';

    this.sleepDescEl = document.createElement('span');
    this.sleepDescEl.className = 'campfire-btn-desc';
    this.sleepDescEl.textContent =
      'Rest till Golden Morning, clear Rain/Storm, restore 100% Stamina & +40% Energy';

    sleepTextWrap.append(this.sleepTitleEl, this.sleepDescEl);
    this.sleepBtn.append(sleepTextWrap);

    // 4. Pack Up Placed Campfire Button
    this.packUpBtn = document.createElement('button');
    this.packUpBtn.id = 'campfire-packup-btn';
    this.packUpBtn.type = 'button';
    this.packUpBtn.className = 'campfire-action-btn is-packup touch-control-interactive';

    const packTextWrap = document.createElement('span');
    packTextWrap.className = 'campfire-btn-text';

    const packTitleEl = document.createElement('span');
    packTitleEl.className = 'campfire-btn-title';
    packTitleEl.textContent = '🪵 Pack Up Fire';

    const packDescEl = document.createElement('span');
    packDescEl.className = 'campfire-btn-desc';
    packDescEl.textContent =
      'Dismantle this placed campfire and refund +1 Driftwood to your pack';

    packTextWrap.append(packTitleEl, packDescEl);
    this.packUpBtn.append(packTextWrap);

    actions.append(this.cookBtn, this.grillFishBtn, this.sitBtn, this.sleepBtn, this.packUpBtn);
    body.append(this.statusPillsEl, actions);

    const footer = document.createElement('footer');
    footer.className = 'modal-footer campfire-footer';

    const hintEl = document.createElement('span');
    hintEl.className = 'modal-save-hint';
    hintEl.textContent = 'Auto-saved on rest';

    this.closeFooterBtn = document.createElement('button');
    this.closeFooterBtn.id = 'campfire-close-btn';
    this.closeFooterBtn.type = 'button';
    this.closeFooterBtn.className = 'lore-done-btn touch-control-interactive';
    this.closeFooterBtn.textContent = 'CLOSE';

    footer.append(hintEl, this.closeFooterBtn);
    this.modalElement.append(header, body, footer);
    this.backdropElement.append(this.modalElement);

    // Full-screen 1.4s cinematic sleep fade overlay
    this.sleepOverlay = document.createElement('div');
    this.sleepOverlay.id = 'sleep-fade-overlay';
    this.sleepOverlay.className = 'sleep-fade-overlay';
    this.sleepOverlay.hidden = true;
    this.sleepOverlay.setAttribute('aria-hidden', 'true');

    this.sleepCaption = document.createElement('span');
    this.sleepCaption.className = 'sleep-fade-caption';
    this.sleepCaption.textContent = '🌅 Resting until sunrise…';
    this.sleepOverlay.append(this.sleepCaption);

    root.append(this.backdropElement, this.sleepOverlay);

    // Explicitly block backdrop tap-to-close so only CLOSE / ✕ / Escape closes the modal
    this.backdropElement.addEventListener('pointerdown', this.onBackdropPointerDown);
    this.backdropElement.addEventListener('click', this.onBackdropClick);
    this.modalElement.addEventListener('pointerdown', this.stopPointerPropagation);
    this.closeHeaderBtn.addEventListener('click', this.onCloseClick);
    this.closeFooterBtn.addEventListener('click', this.onCloseClick);
    this.cookBtn.addEventListener('click', this.onCookClick);
    this.grillFishBtn.addEventListener('click', this.onGrillFishClick);
    this.sitBtn.addEventListener('click', this.onSitClick);
    this.sleepBtn.addEventListener('click', this.onSleepClick);
    this.packUpBtn.addEventListener('click', this.onPackUpClick);
  }

  public get isOpen(): boolean {
    return this.isOpenState;
  }

  public get isSleeping(): boolean {
    return this.isSleepingState;
  }

  public open(mode: RestModalMode, state: SurvivalState, canPackUp = false): void {
    if (this.isSleepingState) {
      return;
    }
    this.modeValue = mode;
    this.canPackUpState = canPackUp;
    this.isOpenState = true;
    this.render(state);
    this.backdropElement.hidden = false;
    this.backdropElement.classList.add('is-open');
    this.backdropElement.setAttribute('aria-hidden', 'false');
    this.callbacks.onPauseChange(true);
  }

  public refresh(state: SurvivalState): void {
    if (!this.isOpenState) {
      return;
    }
    this.render(state);
  }

  public close(): boolean {
    if (!this.isOpenState) {
      return false;
    }
    this.isOpenState = false;
    this.backdropElement.classList.remove('is-open');
    this.backdropElement.setAttribute('aria-hidden', 'true');
    this.backdropElement.hidden = true;
    this.callbacks.onPauseChange(false);
    return true;
  }

  public startSleepTransition(
    onMidpoint: () => void,
    onFadeInStart: () => void,
    onComplete: () => void,
    customCaption?: string,
  ): void {
    if (this.isSleepingState) {
      return;
    }

    this.clearSleepTimers();
    if (this.isOpenState) {
      this.isOpenState = false;
      this.backdropElement.classList.remove('is-open');
      this.backdropElement.setAttribute('aria-hidden', 'true');
      this.backdropElement.hidden = true;
    }

    this.isSleepingState = true;
    this.callbacks.onPauseChange(true);

    this.sleepCaption.textContent =
      customCaption ??
      (this.modeValue === 'cot'
        ? '🛏️ Resting in Watchtower Shelter…'
        : '🔥 Resting by the Campfire…');
    this.sleepOverlay.hidden = false;
    this.sleepOverlay.setAttribute('aria-hidden', 'false');
    this.sleepOverlay.classList.remove('is-active');
    void this.sleepOverlay.offsetWidth;
    this.sleepOverlay.classList.add('is-active');

    const tMid = window.setTimeout(() => {
      onMidpoint();
      this.sleepCaption.textContent = '🌅 Golden Morning…';
    }, SLEEP_MIDPOINT_MS);

    const tFadeIn = window.setTimeout(() => {
      this.sleepOverlay.classList.remove('is-active');
      onFadeInStart();
    }, SLEEP_FADE_IN_MS);

    const tDone = window.setTimeout(() => {
      this.sleepOverlay.hidden = true;
      this.sleepOverlay.setAttribute('aria-hidden', 'true');
      this.isSleepingState = false;
      this.clearSleepTimers();
      this.callbacks.onPauseChange(false);
      onComplete();
    }, SLEEP_TOTAL_MS);

    this.sleepTimers.push(tMid, tFadeIn, tDone);
  }

  public dispose(): void {
    this.clearSleepTimers();
    this.backdropElement.removeEventListener('pointerdown', this.onBackdropPointerDown);
    this.backdropElement.removeEventListener('click', this.onBackdropClick);
    this.modalElement.removeEventListener('pointerdown', this.stopPointerPropagation);
    this.closeHeaderBtn.removeEventListener('click', this.onCloseClick);
    this.closeFooterBtn.removeEventListener('click', this.onCloseClick);
    this.cookBtn.removeEventListener('click', this.onCookClick);
    this.grillFishBtn.removeEventListener('click', this.onGrillFishClick);
    this.sitBtn.removeEventListener('click', this.onSitClick);
    this.sleepBtn.removeEventListener('click', this.onSleepClick);
    this.packUpBtn.removeEventListener('click', this.onPackUpClick);

    this.backdropElement.remove();
    this.sleepOverlay.remove();
  }

  private render(state: SurvivalState): void {
    const isCot = this.modeValue === 'cot';
    this.kickerEl.textContent = isCot
      ? '🛏️ SHELTERED BUNKER COT'
      : '🔥 CRACKLING CAMPFIRE';
    this.titleEl.textContent = isCot ? 'WATCHTOWER SHELTER' : 'CAMPFIRE & REST';
    this.cookBtn.hidden = isCot;
    this.grillFishBtn.hidden = isCot;
    this.sitBtn.hidden = !this.callbacks.onSit;
    this.packUpBtn.hidden = isCot || !this.canPackUpState || !this.callbacks.onPackUp;
    this.sitTitleEl.textContent = isCot ? '🪑 Sit on Cot' : '🪑 Sit by Fire';
    this.sitDescEl.textContent = isCot
      ? 'Sit on the sheltered cot, orbit camera & recover Stamina faster'
      : 'Sit on the rustic log facing the flames & recover Stamina faster';

    const pills: ReadonlyArray<[string, number]> = [
      ['⚡ Stamina', state.stamina],
      ['💧 Hydration', state.hydration],
      ['🥫 Energy', state.energy],
    ];
    this.statusPillsEl.replaceChildren();
    for (let i = 0; i < pills.length; i += 1) {
      const [label, val] = pills[i];
      const pill = document.createElement('span');
      pill.className = 'modal-status-pill';
      pill.textContent = `${label} ${Math.round(val)}%`;
      this.statusPillsEl.append(pill);
    }

    if (!isCot) {
      const rations = state.inventory.ration;
      const water = state.inventory.water;
      if (rations > 0) {
        this.cookTitleEl.textContent = `🍲 Warm & Cook Ration (${rations} in pack)`;
        this.cookDescEl.textContent =
          'Heat over flames (5s) — Consumes 1 Ration (+65% Energy, +50% Hydration, Full Stamina)';
      } else if (water > 0) {
        this.cookTitleEl.textContent = `🍲 Warm & Cook Ration (${water} Water)`;
        this.cookDescEl.textContent =
          'Boil over flames (5s) — Uses 1 Water (+65% Energy, +50% Hydration, Full Stamina)';
      } else {
        this.cookTitleEl.textContent = '🍲 Warm by the Fire';
        this.cookDescEl.textContent =
          'Sit & warm by the flames (5s) — +35% Energy, +20% Hydration, Full Stamina';
      }
      this.cookBtn.disabled =
        state.energy >= 99.5 &&
        state.hydration >= 99.5 &&
        state.stamina >= 99.5 &&
        !state.isSprintExhausted;

      const rawFish = state.rawFishCount;
      this.grillFishTitleEl.textContent =
        rawFish > 0
          ? `🍳 Grill Fresh Fish (${rawFish} Raw Fish)`
          : '🍳 Grill Fresh Fish (0 Raw Fish)';
      this.grillFishDescEl.textContent =
        'Roast 1 Raw Fish over flames (5s) -> 1 🍖 Grilled Island Fish (+80% Energy, +25% Hydration)';
      this.grillFishBtn.disabled = rawFish <= 0 || this.isSleepingState;
    }

    this.sitBtn.disabled = this.isSleepingState;
    this.sleepBtn.disabled = this.isSleepingState;
    this.packUpBtn.disabled = this.isSleepingState;
  }

  private clearSleepTimers(): void {
    for (let i = 0; i < this.sleepTimers.length; i += 1) {
      window.clearTimeout(this.sleepTimers[i]);
    }
    this.sleepTimers.length = 0;
  }

  private readonly stopPointerPropagation = (e: PointerEvent): void => {
    e.stopPropagation();
  };

  private readonly onBackdropPointerDown = (e: PointerEvent): void => {
    if (e.target !== this.backdropElement) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  private readonly onBackdropClick = (e: MouseEvent): void => {
    if (e.target !== this.backdropElement) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  private readonly onCloseClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.close();
  };

  private readonly onCookClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onCook();
  };

  private readonly onGrillFishClick = (e: MouseEvent): void => {
    e.stopPropagation();
    if (!this.grillFishBtn.disabled) {
      this.callbacks.onGrillFish?.();
    }
  };

  private readonly onSitClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onSit?.();
  };

  private readonly onSleepClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onSleep();
  };

  private readonly onPackUpClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onPackUp?.();
  };
}
