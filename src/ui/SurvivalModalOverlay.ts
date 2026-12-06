import type { SurvivalState } from '../gameplay/SurvivalState';
import {
  CONSUMABLE_META,
  CONSUMABLE_ORDER,
  type ConsumableType,
  CRAFTING_MATERIAL_META,
  LORE_NOTES,
  type LoreNoteDef,
} from '../gameplay/SurvivalTypes';

export interface CampfireCraftStatus {
  canPlace: boolean;
  reason: string;
  placedCount: number;
  maxPlaced: number;
}

export interface SurvivalModalCallbacks {
  onUseConsumable: (type: ConsumableType) => void;
  onCraftCampfire?: () => void;
  getCampfireCraftStatus?: () => CampfireCraftStatus;
  onResetProgress: () => void;
  onPauseChange: (paused: boolean) => void;
}

type ModalTab = 'supplies' | 'notes';

export class SurvivalModalOverlay {
  private readonly callbacks: SurvivalModalCallbacks;

  private readonly toastElement: HTMLDivElement;
  private readonly backdropElement: HTMLDivElement;

  // Backpack & Journal Modal
  private readonly bagModal: HTMLElement;
  private readonly tabSuppliesBtn: HTMLButtonElement;
  private readonly tabNotesBtn: HTMLButtonElement;
  private readonly suppliesPane: HTMLDivElement;
  private readonly notesPane: HTMLDivElement;
  private readonly statusPillsEl: HTMLDivElement;
  private readonly supplyRowsEl: HTMLDivElement;
  private readonly craftingPlacedBadgeEl: HTMLSpanElement;
  private readonly craftingMatsEl: HTMLDivElement;
  private readonly craftCampfireBtn: HTMLButtonElement;
  private readonly craftHintEl: HTMLSpanElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly closeBagBtn: HTMLButtonElement;

  // Lore Reader Card
  private readonly loreCard: HTMLElement;
  private readonly loreZoneEl: HTMLSpanElement;
  private readonly loreMetaEl: HTMLSpanElement;
  private readonly loreTitleEl: HTMLHeadingElement;
  private readonly loreBodyEl: HTMLDivElement;
  private readonly loreProgressEl: HTMLSpanElement;
  private readonly closeLoreBtn: HTMLButtonElement;

  private bagOpen = false;
  private loreOpen = false;
  private returnToBagOnLoreClose = false;
  private lastPausedEmitted = false;
  private resetArmed = false;

  private toastTimerId: number | null = null;
  private resetArmTimerId: number | null = null;
  private lastStateRef: SurvivalState | null = null;

  constructor(root: HTMLElement, callbacks: SurvivalModalCallbacks) {
    this.callbacks = callbacks;

    // Non-blocking feedback toast
    this.toastElement = document.createElement('div');
    this.toastElement.id = 'hud-toast';
    this.toastElement.className = 'hud-toast';
    this.toastElement.setAttribute('aria-live', 'polite');

    // Shared modal backdrop (absorbs pointer events only when open)
    this.backdropElement = document.createElement('div');
    this.backdropElement.className = 'modal-backdrop';
    this.backdropElement.hidden = true;
    this.backdropElement.setAttribute('aria-hidden', 'true');

    // 1. Backpack & Lore Journal Modal
    this.bagModal = document.createElement('section');
    this.bagModal.id = 'backpack-modal';
    this.bagModal.className = 'backpack-modal touch-control-interactive';
    this.bagModal.hidden = true;
    this.bagModal.setAttribute('role', 'dialog');
    this.bagModal.setAttribute('aria-modal', 'true');
    this.bagModal.setAttribute('aria-label', 'Survivor Backpack and Island Journal');

    const bagHeader = document.createElement('header');
    bagHeader.className = 'modal-header';

    const bagTitle = document.createElement('h2');
    bagTitle.className = 'modal-title';
    bagTitle.textContent = 'SURVIVOR PACK & JOURNAL';

    this.closeBagBtn = document.createElement('button');
    this.closeBagBtn.type = 'button';
    this.closeBagBtn.className = 'modal-close-btn touch-control-interactive';
    this.closeBagBtn.setAttribute('aria-label', 'Close backpack');
    this.closeBagBtn.textContent = '✕';

    bagHeader.append(bagTitle, this.closeBagBtn);

    const tabsRow = document.createElement('div');
    tabsRow.className = 'modal-tabs';

    this.tabSuppliesBtn = document.createElement('button');
    this.tabSuppliesBtn.type = 'button';
    this.tabSuppliesBtn.className = 'modal-tab-btn is-active touch-control-interactive';
    this.tabSuppliesBtn.textContent = '🎒 Supplies';

    this.tabNotesBtn = document.createElement('button');
    this.tabNotesBtn.type = 'button';
    this.tabNotesBtn.className = 'modal-tab-btn touch-control-interactive';
    this.tabNotesBtn.textContent = `📖 Island Notes (0/${LORE_NOTES.length})`;

    tabsRow.append(this.tabSuppliesBtn, this.tabNotesBtn);

    const modalBody = document.createElement('div');
    modalBody.className = 'modal-body';

    this.suppliesPane = document.createElement('div');
    this.suppliesPane.className = 'modal-pane';

    this.statusPillsEl = document.createElement('div');
    this.statusPillsEl.className = 'modal-status-pills';

    this.supplyRowsEl = document.createElement('div');
    this.supplyRowsEl.className = 'supply-list';

    const craftSection = document.createElement('div');
    craftSection.className = 'crafting-section';

    const craftHeader = document.createElement('div');
    craftHeader.className = 'crafting-header';

    const craftTitle = document.createElement('span');
    craftTitle.className = 'crafting-title';
    craftTitle.textContent = '🔥 FIELD CRAFTING';

    this.craftingPlacedBadgeEl = document.createElement('span');
    this.craftingPlacedBadgeEl.className = 'crafting-placed-badge';
    this.craftingPlacedBadgeEl.textContent = '0/3 placed';

    craftHeader.append(craftTitle, this.craftingPlacedBadgeEl);

    this.craftingMatsEl = document.createElement('div');
    this.craftingMatsEl.className = 'crafting-materials-row';

    this.craftCampfireBtn = document.createElement('button');
    this.craftCampfireBtn.id = 'bag-craft-campfire-btn';
    this.craftCampfireBtn.type = 'button';
    this.craftCampfireBtn.className = 'craft-campfire-btn touch-control-interactive';
    this.craftCampfireBtn.textContent = '🔥 Craft & Place Campfire (2 Driftwood + 1 Flint)';

    this.craftHintEl = document.createElement('span');
    this.craftHintEl.className = 'craft-status-hint';
    this.craftHintEl.textContent = 'Gather Driftwood & Flint along beaches and valley banks.';

    craftSection.append(
      craftHeader,
      this.craftingMatsEl,
      this.craftCampfireBtn,
      this.craftHintEl,
    );

    this.suppliesPane.append(this.statusPillsEl, this.supplyRowsEl, craftSection);

    this.notesPane = document.createElement('div');
    this.notesPane.className = 'modal-pane note-list';
    this.notesPane.hidden = true;

    modalBody.append(this.suppliesPane, this.notesPane);

    const bagFooter = document.createElement('footer');
    bagFooter.className = 'modal-footer';

    const saveStatus = document.createElement('span');
    saveStatus.className = 'modal-save-hint';
    saveStatus.textContent = 'Auto-saved locally';

    this.resetButton = document.createElement('button');
    this.resetButton.type = 'button';
    this.resetButton.className = 'modal-reset-btn touch-control-interactive';
    this.resetButton.textContent = 'Reset Progress';

    bagFooter.append(saveStatus, this.resetButton);
    this.bagModal.append(bagHeader, tabsRow, modalBody, bagFooter);

    // 2. Lore Note Reader Card
    this.loreCard = document.createElement('article');
    this.loreCard.id = 'lore-card';
    this.loreCard.className = 'lore-card touch-control-interactive';
    this.loreCard.hidden = true;
    this.loreCard.setAttribute('role', 'dialog');
    this.loreCard.setAttribute('aria-modal', 'true');
    this.loreCard.setAttribute('aria-label', 'Island Lore Note');

    const loreHeader = document.createElement('header');
    loreHeader.className = 'lore-card-header';

    const loreBadges = document.createElement('div');
    loreBadges.className = 'lore-card-badges';

    this.loreZoneEl = document.createElement('span');
    this.loreZoneEl.className = 'lore-zone-pill';

    this.loreMetaEl = document.createElement('span');
    this.loreMetaEl.className = 'lore-meta-line';

    loreBadges.append(this.loreZoneEl, this.loreMetaEl);

    this.closeLoreBtn = document.createElement('button');
    this.closeLoreBtn.type = 'button';
    this.closeLoreBtn.className = 'modal-close-btn touch-control-interactive';
    this.closeLoreBtn.setAttribute('aria-label', 'Close note');
    this.closeLoreBtn.textContent = '✕';

    loreHeader.append(loreBadges, this.closeLoreBtn);

    this.loreTitleEl = document.createElement('h2');
    this.loreTitleEl.className = 'lore-card-title';

    this.loreBodyEl = document.createElement('div');
    this.loreBodyEl.className = 'lore-card-body';

    const loreFooter = document.createElement('footer');
    loreFooter.className = 'lore-card-footer';

    this.loreProgressEl = document.createElement('span');
    this.loreProgressEl.className = 'lore-progress-text';

    const loreDoneBtn = document.createElement('button');
    loreDoneBtn.type = 'button';
    loreDoneBtn.className = 'lore-done-btn touch-control-interactive';
    loreDoneBtn.textContent = 'CLOSE';

    loreFooter.append(this.loreProgressEl, loreDoneBtn);
    this.loreCard.append(loreHeader, this.loreTitleEl, this.loreBodyEl, loreFooter);

    this.backdropElement.append(this.bagModal, this.loreCard);
    root.append(this.toastElement, this.backdropElement);

    // Event wiring (pointerdown & click isolation so touches never bleed to canvas)
    this.backdropElement.addEventListener('pointerdown', this.onBackdropPointerDown);
    this.backdropElement.addEventListener('click', this.onBackdropClick);
    this.bagModal.addEventListener('pointerdown', this.stopPointerPropagation);
    this.loreCard.addEventListener('pointerdown', this.stopPointerPropagation);

    this.closeBagBtn.addEventListener('click', this.onCloseBagClick);
    this.tabSuppliesBtn.addEventListener('click', this.onTabSuppliesClick);
    this.tabNotesBtn.addEventListener('click', this.onTabNotesClick);
    this.resetButton.addEventListener('click', this.onResetClick);
    this.supplyRowsEl.addEventListener('click', this.onSupplyListClick);
    this.craftCampfireBtn.addEventListener('click', this.onCraftCampfireClick);
    this.notesPane.addEventListener('click', this.onNotesListClick);

    this.closeLoreBtn.addEventListener('click', this.onCloseLoreClick);
    loreDoneBtn.addEventListener('click', this.onCloseLoreClick);
    this.loreDoneBtnRef = loreDoneBtn;
  }

  private readonly loreDoneBtnRef: HTMLButtonElement;

  public get isOpen(): boolean {
    return this.bagOpen || this.loreOpen;
  }

  public setToastHidden(hidden: boolean): void {
    this.toastElement.classList.toggle('is-hud-hidden', hidden);
  }

  public showToast(
    message: string,
    options?: { celebration?: boolean; durationMs?: number },
  ): void {
    if (this.toastTimerId !== null) {
      window.clearTimeout(this.toastTimerId);
      this.toastTimerId = null;
    }
    const isCelebration = options?.celebration === true;
    const duration = options?.durationMs ?? 1900;
    this.toastElement.classList.toggle('is-celebration', isCelebration);
    this.toastElement.textContent = message;
    this.toastElement.classList.add('is-visible');
    this.toastTimerId = window.setTimeout(() => {
      this.toastElement.classList.remove('is-visible', 'is-celebration');
      this.toastTimerId = null;
    }, duration);
  }

  public openBackpack(state: SurvivalState, tab?: ModalTab): void {
    this.lastStateRef = state;
    if (tab) {
      this.setActiveTab(tab);
    }
    this.loreOpen = false;
    this.bagOpen = true;
    this.returnToBagOnLoreClose = false;
    this.disarmReset();
    this.renderBackpack(state);
    this.syncVisibility();
  }

  public toggleBackpack(state: SurvivalState): void {
    if (this.bagOpen) {
      this.closeAll();
      return;
    }
    if (this.loreOpen) {
      this.loreOpen = false;
      this.openBackpack(state);
      return;
    }
    this.openBackpack(state);
  }

  public openLoreNote(
    note: LoreNoteDef,
    notesReadCount: number,
    returnToBag = false,
  ): void {
    this.returnToBagOnLoreClose = returnToBag;
    this.bagOpen = false;
    this.loreOpen = true;

    this.loreZoneEl.textContent = note.zoneLabel.toUpperCase();
    this.loreMetaEl.textContent = `${note.timestamp} • ${note.source}`;
    this.loreTitleEl.textContent = note.title;
    this.loreProgressEl.textContent = `Lore Recorded • ${notesReadCount}/${LORE_NOTES.length}`;

    this.loreBodyEl.replaceChildren();
    for (let i = 0; i < note.paragraphs.length; i += 1) {
      const p = document.createElement('p');
      p.textContent = note.paragraphs[i];
      this.loreBodyEl.append(p);
    }

    this.syncVisibility();
  }

  public refreshIfOpen(state: SurvivalState): void {
    this.lastStateRef = state;
    if (this.bagOpen) {
      this.renderBackpack(state);
    }
  }

  public closeTopModal(): boolean {
    if (this.loreOpen) {
      this.closeLoreCard();
      return true;
    }
    if (this.bagOpen) {
      this.closeAll();
      return true;
    }
    return false;
  }

  public closeAll(): void {
    this.bagOpen = false;
    this.loreOpen = false;
    this.returnToBagOnLoreClose = false;
    this.disarmReset();
    this.syncVisibility();
  }

  public dispose(): void {
    if (this.toastTimerId !== null) {
      window.clearTimeout(this.toastTimerId);
      this.toastTimerId = null;
    }
    this.disarmReset();

    this.backdropElement.removeEventListener('pointerdown', this.onBackdropPointerDown);
    this.backdropElement.removeEventListener('click', this.onBackdropClick);
    this.bagModal.removeEventListener('pointerdown', this.stopPointerPropagation);
    this.loreCard.removeEventListener('pointerdown', this.stopPointerPropagation);

    this.closeBagBtn.removeEventListener('click', this.onCloseBagClick);
    this.tabSuppliesBtn.removeEventListener('click', this.onTabSuppliesClick);
    this.tabNotesBtn.removeEventListener('click', this.onTabNotesClick);
    this.resetButton.removeEventListener('click', this.onResetClick);
    this.supplyRowsEl.removeEventListener('click', this.onSupplyListClick);
    this.craftCampfireBtn.removeEventListener('click', this.onCraftCampfireClick);
    this.notesPane.removeEventListener('click', this.onNotesListClick);
    this.closeLoreBtn.removeEventListener('click', this.onCloseLoreClick);
    this.loreDoneBtnRef.removeEventListener('click', this.onCloseLoreClick);

    this.toastElement.remove();
    this.backdropElement.remove();
    this.lastStateRef = null;
  }

  private setActiveTab(tab: ModalTab): void {
    this.tabSuppliesBtn.classList.toggle('is-active', tab === 'supplies');
    this.tabNotesBtn.classList.toggle('is-active', tab === 'notes');
    this.suppliesPane.hidden = tab !== 'supplies';
    this.notesPane.hidden = tab !== 'notes';
  }

  private renderBackpack(state: SurvivalState): void {
    const readCount = state.getReadNoteCount();
    this.tabNotesBtn.textContent = `📖 Island Notes (${readCount}/${LORE_NOTES.length})`;
    this.tabNotesBtn.classList.toggle('is-complete', readCount >= LORE_NOTES.length);

    // Status pills
    const pills: ReadonlyArray<[string, number]> = [
      ['⚡ Stamina', state.stamina],
      ['💧 Hydration', state.hydration],
      ['🥫 Energy', state.energy],
      ['🔦 Torch', state.torchBattery],
    ];
    this.statusPillsEl.replaceChildren();
    for (let i = 0; i < pills.length; i += 1) {
      const [label, val] = pills[i];
      const pill = document.createElement('span');
      pill.className = 'modal-status-pill';
      pill.textContent = `${label} ${Math.round(val)}%`;
      this.statusPillsEl.append(pill);
    }

    // Supply rows
    this.supplyRowsEl.replaceChildren();
    for (let i = 0; i < CONSUMABLE_ORDER.length; i += 1) {
      const type = CONSUMABLE_ORDER[i];
      const meta = CONSUMABLE_META[type];
      const count = state.inventory[type];

      const row = document.createElement('div');
      row.className = count > 0 ? 'supply-row' : 'supply-row is-empty';

      const info = document.createElement('div');
      info.className = 'supply-info';

      const titleLine = document.createElement('div');
      titleLine.className = 'supply-title-line';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'supply-name';
      nameSpan.textContent = `${meta.icon} ${meta.name}`;

      const countSpan = document.createElement('span');
      countSpan.className = 'supply-count';
      countSpan.textContent = `×${count}`;

      titleLine.append(nameSpan, countSpan);

      const effectSpan = document.createElement('span');
      effectSpan.className = 'supply-effect';
      effectSpan.textContent = meta.shortEffect;

      info.append(titleLine, effectSpan);

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'supply-use-btn touch-control-interactive';
      useBtn.dataset.useType = type;
      useBtn.textContent = 'USE';
      useBtn.disabled = count <= 0;

      row.append(info, useBtn);
      this.supplyRowsEl.append(row);
    }

    // Field Crafting Materials & Campfire Placement
    this.craftingMatsEl.replaceChildren();
    const dwPill = document.createElement('span');
    dwPill.className =
      state.materials.driftwood >= 2 ? 'crafting-mat-pill is-ready' : 'crafting-mat-pill';
    dwPill.textContent = `${CRAFTING_MATERIAL_META.driftwood.icon} ${CRAFTING_MATERIAL_META.driftwood.name} ×${state.materials.driftwood}`;

    const flPill = document.createElement('span');
    flPill.className =
      state.materials.flint >= 1 ? 'crafting-mat-pill is-ready' : 'crafting-mat-pill';
    flPill.textContent = `${CRAFTING_MATERIAL_META.flint.icon} ${CRAFTING_MATERIAL_META.flint.name} ×${state.materials.flint}`;

    this.craftingMatsEl.append(dwPill, flPill);

    const craftStatus: CampfireCraftStatus = this.callbacks.getCampfireCraftStatus
      ? this.callbacks.getCampfireCraftStatus()
      : {
          canPlace: state.canCraftCampfire(),
          reason: state.canCraftCampfire()
            ? 'Ready to build campfire ahead.'
            : 'Requires 2 Driftwood + 1 Flint Stone.',
          placedCount: state.placedCampfires.length,
          maxPlaced: 3,
        };

    this.craftingPlacedBadgeEl.textContent = `${craftStatus.placedCount}/${craftStatus.maxPlaced} placed`;
    this.craftCampfireBtn.disabled = !craftStatus.canPlace;
    this.craftHintEl.textContent = craftStatus.reason;
    this.craftHintEl.classList.toggle('is-ready', craftStatus.canPlace);

    // Island lore notes list
    this.notesPane.replaceChildren();
    for (let i = 0; i < LORE_NOTES.length; i += 1) {
      const note = LORE_NOTES[i];
      const discovered = state.readNoteIds.has(note.id);

      const card = document.createElement('div');
      card.className = discovered ? 'note-row' : 'note-row is-locked';

      const info = document.createElement('div');
      info.className = 'note-info';

      const headerLine = document.createElement('div');
      headerLine.className = 'note-header-line';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'note-title';
      titleSpan.textContent = discovered
        ? `${note.index}. ${note.title}`
        : `${note.index}. Undiscovered Note`;

      const zoneSpan = document.createElement('span');
      zoneSpan.className = 'note-zone';
      zoneSpan.textContent = note.zoneLabel;

      headerLine.append(titleSpan, zoneSpan);

      const descSpan = document.createElement('span');
      descSpan.className = 'note-excerpt';
      descSpan.textContent = discovered
        ? `${note.timestamp} — ${note.paragraphs[0]}`
        : `Explore ${note.hintLocation} to recover this record.`;

      info.append(headerLine, descSpan);

      if (discovered) {
        const readBtn = document.createElement('button');
        readBtn.type = 'button';
        readBtn.className = 'note-read-btn touch-control-interactive';
        readBtn.dataset.noteId = note.id;
        readBtn.textContent = 'READ';
        card.append(info, readBtn);
      } else {
        card.append(info);
      }

      this.notesPane.append(card);
    }
  }

  private syncVisibility(): void {
    const anyOpen = this.isOpen;
    this.backdropElement.hidden = !anyOpen;
    this.backdropElement.classList.toggle('is-open', anyOpen);
    this.backdropElement.setAttribute('aria-hidden', anyOpen ? 'false' : 'true');
    this.bagModal.hidden = !this.bagOpen;
    this.loreCard.hidden = !this.loreOpen;

    if (anyOpen !== this.lastPausedEmitted) {
      this.lastPausedEmitted = anyOpen;
      this.callbacks.onPauseChange(anyOpen);
    }
  }

  private closeLoreCard(): void {
    this.loreOpen = false;
    if (this.returnToBagOnLoreClose && this.lastStateRef) {
      this.returnToBagOnLoreClose = false;
      this.openBackpack(this.lastStateRef, 'notes');
      return;
    }
    this.returnToBagOnLoreClose = false;
    this.syncVisibility();
  }

  private disarmReset(): void {
    if (this.resetArmTimerId !== null) {
      window.clearTimeout(this.resetArmTimerId);
      this.resetArmTimerId = null;
    }
    this.resetArmed = false;
    this.resetButton.classList.remove('is-armed');
    this.resetButton.textContent = 'Reset Progress';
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
    // Lore notes must NEVER close on outside tap—only explicit ✕, CLOSE, or Escape
    if (this.loreOpen) {
      return;
    }
    this.closeAll();
  };

  private readonly onBackdropClick = (e: MouseEvent): void => {
    if (e.target !== this.backdropElement) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  private readonly onCloseBagClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.closeAll();
  };

  private readonly onCloseLoreClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.closeLoreCard();
  };

  private readonly onTabSuppliesClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.setActiveTab('supplies');
  };

  private readonly onTabNotesClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.setActiveTab('notes');
  };

  private readonly onSupplyListClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button[data-use-type]');
    if (!btn || btn.disabled) {
      return;
    }
    e.stopPropagation();
    const rawType = btn.dataset.useType as ConsumableType | undefined;
    if (rawType) {
      this.callbacks.onUseConsumable(rawType);
    }
  };

  private readonly onCraftCampfireClick = (e: MouseEvent): void => {
    if (this.craftCampfireBtn.disabled) {
      return;
    }
    e.stopPropagation();
    this.callbacks.onCraftCampfire?.();
  };

  private readonly onNotesListClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button[data-note-id]');
    if (!btn || !this.lastStateRef) {
      return;
    }
    e.stopPropagation();
    const noteId = btn.dataset.noteId;
    const note = LORE_NOTES.find((n) => n.id === noteId);
    if (note) {
      this.openLoreNote(note, this.lastStateRef.getReadNoteCount(), true);
    }
  };

  private readonly onResetClick = (e: MouseEvent): void => {
    e.stopPropagation();
    if (!this.resetArmed) {
      this.resetArmed = true;
      this.resetButton.classList.add('is-armed');
      this.resetButton.textContent = 'Confirm Reset?';
      this.resetArmTimerId = window.setTimeout(() => {
        this.disarmReset();
      }, 4000);
      return;
    }

    this.disarmReset();
    this.callbacks.onResetProgress();
  };
}
