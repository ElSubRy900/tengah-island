import type { SurvivalState } from '../gameplay/SurvivalState';
import {
  CLASSIFIED_BUNKER_DOSSIER,
  CLINIC_MEDICAL_LOG,
  CONSUMABLE_META,
  CONSUMABLE_ORDER,
  type ConsumableType,
  CRAFTING_MATERIAL_META,
  LORE_NOTES,
  type LoreNoteDef,
} from '../gameplay/SurvivalTypes';

export interface CraftPlacementStatus {
  canPlace: boolean;
  reason: string;
  placedCount: number;
  maxPlaced: number;
}

export type CampfireCraftStatus = CraftPlacementStatus;

export interface SurvivalModalCallbacks {
  onUseConsumable: (type: ConsumableType) => void;
  onCraftFishingRod?: () => void;
  onCraftCampfire?: () => void;
  getCampfireCraftStatus?: () => CraftPlacementStatus;
  onCraftTorch?: () => void;
  getTorchCraftStatus?: () => CraftPlacementStatus;
  onResetProgress: () => void;
  onPauseChange: (paused: boolean) => void;
}

type ModalTab = 'supplies' | 'craft' | 'notes';

export class SurvivalModalOverlay {
  private readonly callbacks: SurvivalModalCallbacks;

  private readonly toastElement: HTMLDivElement;
  private readonly backdropElement: HTMLDivElement;

  // Backpack & Journal Modal
  private readonly bagModal: HTMLElement;
  private readonly tabSuppliesBtn: HTMLButtonElement;
  private readonly tabCraftBtn: HTMLButtonElement;
  private readonly tabNotesBtn: HTMLButtonElement;
  private readonly suppliesPane: HTMLDivElement;
  private readonly craftPane: HTMLDivElement;
  private readonly notesPane: HTMLDivElement;
  private readonly statusPillsEl: HTMLDivElement;
  private readonly supplyRowsEl: HTMLDivElement;
  private readonly rodStatusBadgeEl: HTMLSpanElement;
  private readonly craftRodBtn: HTMLButtonElement;
  private readonly rodHintEl: HTMLSpanElement;
  private readonly craftingPlacedBadgeEl: HTMLSpanElement;
  private readonly craftingMatsEl: HTMLDivElement;
  private readonly craftCampfireBtn: HTMLButtonElement;
  private readonly craftHintEl: HTMLSpanElement;
  private readonly torchPlacedBadgeEl: HTMLSpanElement;
  private readonly craftTorchBtn: HTMLButtonElement;
  private readonly torchHintEl: HTMLSpanElement;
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
    this.bagModal.setAttribute('aria-label', 'Survivor Backpack, Crafting and Journal');

    const bagHeader = document.createElement('header');
    bagHeader.className = 'modal-header';

    const bagTitle = document.createElement('h2');
    bagTitle.className = 'modal-title';
    bagTitle.textContent = 'SURVIVOR PACK & CRAFT';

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

    this.tabCraftBtn = document.createElement('button');
    this.tabCraftBtn.id = 'bag-tab-craft';
    this.tabCraftBtn.type = 'button';
    this.tabCraftBtn.className = 'modal-tab-btn touch-control-interactive';
    this.tabCraftBtn.textContent = '🔨 Craft';

    this.tabNotesBtn = document.createElement('button');
    this.tabNotesBtn.type = 'button';
    this.tabNotesBtn.className = 'modal-tab-btn touch-control-interactive';
    this.tabNotesBtn.textContent = `📖 Notes (0/${LORE_NOTES.length})`;

    tabsRow.append(this.tabSuppliesBtn, this.tabCraftBtn, this.tabNotesBtn);

    const modalBody = document.createElement('div');
    modalBody.className = 'modal-body';

    this.suppliesPane = document.createElement('div');
    this.suppliesPane.className = 'modal-pane';

    this.statusPillsEl = document.createElement('div');
    this.statusPillsEl.className = 'modal-status-pills';

    this.supplyRowsEl = document.createElement('div');
    this.supplyRowsEl.className = 'supply-list';

    this.suppliesPane.append(this.statusPillsEl, this.supplyRowsEl);

    // Dedicated Craft Tab Pane
    this.craftPane = document.createElement('div');
    this.craftPane.className = 'modal-pane craft-pane';
    this.craftPane.hidden = true;

    const matsBanner = document.createElement('div');
    matsBanner.className = 'craft-materials-banner';

    const matsHeader = document.createElement('div');
    matsHeader.className = 'crafting-header';

    const matsTitle = document.createElement('span');
    matsTitle.className = 'crafting-title';
    matsTitle.textContent = 'GATHERED MATERIALS';

    matsHeader.append(matsTitle);

    this.craftingMatsEl = document.createElement('div');
    this.craftingMatsEl.className = 'crafting-materials-row';

    const respawnHint = document.createElement('span');
    respawnHint.className = 'craft-respawn-hint';
    respawnHint.textContent =
      'Driftwood & Flint respawn along beaches and streams when you sleep until morning.';

    matsBanner.append(matsHeader, this.craftingMatsEl, respawnHint);

    // Recipe 1: Bamboo Fishing Rod (1-Time Tool)
    const rodCard = document.createElement('div');
    rodCard.className = 'craft-recipe-card is-rod';

    const rodHead = document.createElement('div');
    rodHead.className = 'craft-recipe-head';

    const rodTitle = document.createElement('span');
    rodTitle.className = 'craft-recipe-title';
    rodTitle.textContent = '🎣 Bamboo Fishing Rod';

    this.rodStatusBadgeEl = document.createElement('span');
    this.rodStatusBadgeEl.className = 'crafting-placed-badge';
    this.rodStatusBadgeEl.textContent = '1-Time Tool';

    rodHead.append(rodTitle, this.rodStatusBadgeEl);

    const rodCost = document.createElement('span');
    rodCost.className = 'craft-recipe-cost';
    rodCost.textContent = 'Recipe: 1🪵 Driftwood';

    const rodDesc = document.createElement('p');
    rodDesc.className = 'craft-recipe-desc';
    rodDesc.textContent =
      'Cast from Harbor Pier, Rainforest Bridge, ocean/stream shorelines, or while idling aboard the Coastal Boat.';

    this.craftRodBtn = document.createElement('button');
    this.craftRodBtn.id = 'bag-craft-rod-btn';
    this.craftRodBtn.type = 'button';
    this.craftRodBtn.className = 'craft-campfire-btn touch-control-interactive';
    this.craftRodBtn.textContent = '🎣 Craft Fishing Rod';

    this.rodHintEl = document.createElement('span');
    this.rodHintEl.className = 'craft-status-hint';
    this.rodHintEl.textContent = 'Requires 1 Driftwood.';

    rodCard.append(rodHead, rodCost, rodDesc, this.craftRodBtn, this.rodHintEl);

    // Recipe 2: Crackling Campfire
    const campfireCard = document.createElement('div');
    campfireCard.className = 'craft-recipe-card';

    const campfireHead = document.createElement('div');
    campfireHead.className = 'craft-recipe-head';

    const campfireTitle = document.createElement('span');
    campfireTitle.className = 'craft-recipe-title';
    campfireTitle.textContent = '🔥 Crackling Campfire & Log';

    this.craftingPlacedBadgeEl = document.createElement('span');
    this.craftingPlacedBadgeEl.className = 'crafting-placed-badge';
    this.craftingPlacedBadgeEl.textContent = '0/10 placed';

    campfireHead.append(campfireTitle, this.craftingPlacedBadgeEl);

    const campfireCost = document.createElement('span');
    campfireCost.className = 'craft-recipe-cost';
    campfireCost.textContent = 'Recipe: 1🪵 Driftwood + 1🪨 Flint Stone';

    const campfireDesc = document.createElement('p');
    campfireDesc.className = 'craft-recipe-desc';
    campfireDesc.textContent =
      'Aim a green ghost outdoors on land, beach, road, or pier. Includes sitting log, cooking & sleep.';

    this.craftCampfireBtn = document.createElement('button');
    this.craftCampfireBtn.id = 'bag-craft-campfire-btn';
    this.craftCampfireBtn.type = 'button';
    this.craftCampfireBtn.className = 'craft-campfire-btn touch-control-interactive';
    this.craftCampfireBtn.textContent = '🔥 Place Campfire';

    this.craftHintEl = document.createElement('span');
    this.craftHintEl.className = 'craft-status-hint';
    this.craftHintEl.textContent = 'Gather Driftwood & Flint along beaches, roads, and valley banks.';

    campfireCard.append(
      campfireHead,
      campfireCost,
      campfireDesc,
      this.craftCampfireBtn,
      this.craftHintEl,
    );

    // Recipe 3: Coastal Trail Torch
    const torchCard = document.createElement('div');
    torchCard.className = 'craft-recipe-card is-torch';

    const torchHead = document.createElement('div');
    torchHead.className = 'craft-recipe-head';

    const torchTitle = document.createElement('span');
    torchTitle.className = 'craft-recipe-title';
    torchTitle.textContent = '🎋 Coastal Trail Torch';

    this.torchPlacedBadgeEl = document.createElement('span');
    this.torchPlacedBadgeEl.className = 'crafting-placed-badge';
    this.torchPlacedBadgeEl.textContent = '0/24 placed';

    torchHead.append(torchTitle, this.torchPlacedBadgeEl);

    const torchCost = document.createElement('span');
    torchCost.className = 'craft-recipe-cost';
    torchCost.textContent = 'Recipe: 1🪵 Driftwood';

    const torchDesc = document.createElement('p');
    torchDesc.className = 'craft-recipe-desc';
    torchDesc.textContent =
      'Aim & plant a standing timber trail torch outdoors to mark paths and light up campsites.';

    this.craftTorchBtn = document.createElement('button');
    this.craftTorchBtn.id = 'bag-craft-torch-btn';
    this.craftTorchBtn.type = 'button';
    this.craftTorchBtn.className = 'craft-campfire-btn touch-control-interactive';
    this.craftTorchBtn.textContent = '🎋 Place Trail Torch';

    this.torchHintEl = document.createElement('span');
    this.torchHintEl.className = 'craft-status-hint';
    this.torchHintEl.textContent = 'Requires 1 Driftwood.';

    torchCard.append(torchHead, torchCost, torchDesc, this.craftTorchBtn, this.torchHintEl);

    this.craftPane.append(matsBanner, rodCard, campfireCard, torchCard);

    this.notesPane = document.createElement('div');
    this.notesPane.className = 'modal-pane note-list';
    this.notesPane.hidden = true;

    modalBody.append(this.suppliesPane, this.craftPane, this.notesPane);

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
    this.tabCraftBtn.addEventListener('click', this.onTabCraftClick);
    this.tabNotesBtn.addEventListener('click', this.onTabNotesClick);
    this.resetButton.addEventListener('click', this.onResetClick);
    this.supplyRowsEl.addEventListener('click', this.onSupplyListClick);
    this.craftRodBtn.addEventListener('click', this.onCraftRodClick);
    this.craftCampfireBtn.addEventListener('click', this.onCraftCampfireClick);
    this.craftTorchBtn.addEventListener('click', this.onCraftTorchClick);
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

  public openClassifiedDossier(dossier: LoreNoteDef, returnToBag = false): void {
    this.openBonusDocument(
      dossier,
      'SIGNAL BUNKER 04 • CLASSIFIED',
      '🔐 CLASSIFIED ARCHIVE • BONUS DOSSIER',
      returnToBag,
    );
  }

  public openClinicMedicalLog(logDoc: LoreNoteDef, returnToBag = false): void {
    this.openBonusDocument(
      logDoc,
      'TENGAH ISLAND CLINIC • TOWN CROSSROADS',
      '🏥 MEDICAL RECORD • BONUS LOG',
      returnToBag,
    );
  }

  private openBonusDocument(
    doc: LoreNoteDef,
    zoneLabel: string,
    progressLabel: string,
    returnToBag = false,
  ): void {
    this.returnToBagOnLoreClose = returnToBag;
    this.bagOpen = false;
    this.loreOpen = true;

    this.loreZoneEl.textContent = zoneLabel;
    this.loreMetaEl.textContent = `${doc.timestamp} • ${doc.source}`;
    this.loreTitleEl.textContent = doc.title;
    this.loreProgressEl.textContent = progressLabel;

    this.loreBodyEl.replaceChildren();
    for (let i = 0; i < doc.paragraphs.length; i += 1) {
      const p = document.createElement('p');
      p.textContent = doc.paragraphs[i];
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
    this.tabCraftBtn.removeEventListener('click', this.onTabCraftClick);
    this.tabNotesBtn.removeEventListener('click', this.onTabNotesClick);
    this.resetButton.removeEventListener('click', this.onResetClick);
    this.supplyRowsEl.removeEventListener('click', this.onSupplyListClick);
    this.craftRodBtn.removeEventListener('click', this.onCraftRodClick);
    this.craftCampfireBtn.removeEventListener('click', this.onCraftCampfireClick);
    this.craftTorchBtn.removeEventListener('click', this.onCraftTorchClick);
    this.notesPane.removeEventListener('click', this.onNotesListClick);
    this.closeLoreBtn.removeEventListener('click', this.onCloseLoreClick);
    this.loreDoneBtnRef.removeEventListener('click', this.onCloseLoreClick);

    this.toastElement.remove();
    this.backdropElement.remove();
    this.lastStateRef = null;
  }

  private setActiveTab(tab: ModalTab): void {
    this.tabSuppliesBtn.classList.toggle('is-active', tab === 'supplies');
    this.tabCraftBtn.classList.toggle('is-active', tab === 'craft');
    this.tabNotesBtn.classList.toggle('is-active', tab === 'notes');
    this.suppliesPane.hidden = tab !== 'supplies';
    this.craftPane.hidden = tab !== 'craft';
    this.notesPane.hidden = tab !== 'notes';
  }

  private renderBackpack(state: SurvivalState): void {
    const readCount = state.getReadNoteCount();
    this.tabNotesBtn.textContent = `📖 Notes (${readCount}/${LORE_NOTES.length})`;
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

    // Raw Island Fish Counter Row (cooked at any active Campfire)
    const rawFishRow = document.createElement('div');
    rawFishRow.className =
      state.rawFishCount > 0 ? 'supply-row is-raw-fish' : 'supply-row is-raw-fish is-empty';

    const rawInfo = document.createElement('div');
    rawInfo.className = 'supply-info';

    const rawTitleLine = document.createElement('div');
    rawTitleLine.className = 'supply-title-line';

    const rawName = document.createElement('span');
    rawName.className = 'supply-name';
    rawName.textContent = '🐟 Raw Island Fish';

    const rawCount = document.createElement('span');
    rawCount.className = 'supply-count';
    rawCount.textContent = `×${state.rawFishCount}`;

    rawTitleLine.append(rawName, rawCount);

    const rawEffect = document.createElement('span');
    rawEffect.className = 'supply-effect';
    rawEffect.textContent =
      'Fresh island catch — grill at any active Campfire (+80% Energy, +25% Hydration, Full Stamina)';

    rawInfo.append(rawTitleLine, rawEffect);

    const rawBadge = document.createElement('span');
    rawBadge.className = 'supply-badge-pill';
    rawBadge.textContent = '🔥 Grill at Fire';

    rawFishRow.append(rawInfo, rawBadge);
    this.supplyRowsEl.append(rawFishRow);

    // Dedicated Craft Tab Materials & Recipes
    this.craftingMatsEl.replaceChildren();
    const dwPill = document.createElement('span');
    dwPill.className =
      state.materials.driftwood >= 1 ? 'crafting-mat-pill is-ready' : 'crafting-mat-pill';
    dwPill.textContent = `${CRAFTING_MATERIAL_META.driftwood.icon} ${CRAFTING_MATERIAL_META.driftwood.name} ×${state.materials.driftwood}`;

    const flPill = document.createElement('span');
    flPill.className =
      state.materials.flint >= 1 ? 'crafting-mat-pill is-ready' : 'crafting-mat-pill';
    flPill.textContent = `${CRAFTING_MATERIAL_META.flint.icon} ${CRAFTING_MATERIAL_META.flint.name} ×${state.materials.flint}`;

    this.craftingMatsEl.append(dwPill, flPill);
    if (state.hasFishingRod || state.rawFishCount > 0) {
      const fishPill = document.createElement('span');
      fishPill.className =
        state.rawFishCount >= 1 ? 'crafting-mat-pill is-ready' : 'crafting-mat-pill';
      fishPill.textContent = `🐟 Raw Fish ×${state.rawFishCount}`;
      this.craftingMatsEl.append(fishPill);
    }

    if (state.hasFishingRod) {
      this.rodStatusBadgeEl.textContent = '✓ Crafted';
      this.rodStatusBadgeEl.classList.add('is-crafted');
      this.craftRodBtn.disabled = true;
      this.craftRodBtn.classList.add('is-crafted');
      this.craftRodBtn.textContent = '✓ Crafted';
      this.rodHintEl.textContent =
        'Owned permanently — press ✋ near water or while idling in the Boat to cast!';
      this.rodHintEl.classList.add('is-ready');
    } else {
      const canCraftRod = state.canCraftFishingRod();
      this.rodStatusBadgeEl.textContent = '1-Time Tool';
      this.rodStatusBadgeEl.classList.remove('is-crafted');
      this.craftRodBtn.disabled = !canCraftRod;
      this.craftRodBtn.classList.remove('is-crafted');
      this.craftRodBtn.textContent = '🎣 Craft Fishing Rod';
      this.rodHintEl.textContent = canCraftRod
        ? 'Ready to craft! (1 Driftwood)'
        : 'Requires 1 Driftwood.';
      this.rodHintEl.classList.toggle('is-ready', canCraftRod);
    }

    const craftStatus: CraftPlacementStatus = this.callbacks.getCampfireCraftStatus
      ? this.callbacks.getCampfireCraftStatus()
      : {
          canPlace: state.canCraftCampfire(),
          reason: state.canCraftCampfire()
            ? 'Tap to preview & aim spot outdoors.'
            : 'Requires 1 Driftwood + 1 Flint Stone.',
          placedCount: state.placedCampfires.length,
          maxPlaced: 10,
        };

    this.craftingPlacedBadgeEl.textContent = `${craftStatus.placedCount}/${craftStatus.maxPlaced} placed`;
    this.craftCampfireBtn.disabled = !craftStatus.canPlace;
    this.craftHintEl.textContent = craftStatus.reason;
    this.craftHintEl.classList.toggle('is-ready', craftStatus.canPlace);

    const torchStatus: CraftPlacementStatus = this.callbacks.getTorchCraftStatus
      ? this.callbacks.getTorchCraftStatus()
      : {
          canPlace: state.canCraftTrailTorch(),
          reason: state.canCraftTrailTorch()
            ? 'Tap to preview & aim spot outdoors.'
            : 'Requires 1 Driftwood.',
          placedCount: state.placedTorches.length,
          maxPlaced: 24,
        };

    this.torchPlacedBadgeEl.textContent = `${torchStatus.placedCount}/${torchStatus.maxPlaced} placed`;
    this.craftTorchBtn.disabled = !torchStatus.canPlace;
    this.torchHintEl.textContent = torchStatus.reason;
    this.torchHintEl.classList.toggle('is-ready', torchStatus.canPlace);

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

    if (state.bunkerArchiveRead) {
      const bonusCard = document.createElement('div');
      bonusCard.className = 'note-row';

      const bonusInfo = document.createElement('div');
      bonusInfo.className = 'note-info';

      const bonusHeader = document.createElement('div');
      bonusHeader.className = 'note-header-line';

      const bonusTitle = document.createElement('span');
      bonusTitle.className = 'note-title';
      bonusTitle.textContent = `🔐 ${CLASSIFIED_BUNKER_DOSSIER.title}`;

      const bonusZone = document.createElement('span');
      bonusZone.className = 'note-zone';
      bonusZone.textContent = 'Bonus Dossier';

      bonusHeader.append(bonusTitle, bonusZone);

      const bonusDesc = document.createElement('span');
      bonusDesc.className = 'note-excerpt';
      bonusDesc.textContent = `${CLASSIFIED_BUNKER_DOSSIER.timestamp} — ${CLASSIFIED_BUNKER_DOSSIER.paragraphs[0]}`;

      bonusInfo.append(bonusHeader, bonusDesc);

      const readBonusBtn = document.createElement('button');
      readBonusBtn.type = 'button';
      readBonusBtn.className = 'note-read-btn touch-control-interactive';
      readBonusBtn.dataset.noteId = CLASSIFIED_BUNKER_DOSSIER.id;
      readBonusBtn.textContent = 'READ';

      bonusCard.append(bonusInfo, readBonusBtn);
      this.notesPane.append(bonusCard);
    }

    if (state.clinicLogRead) {
      const clinicCard = document.createElement('div');
      clinicCard.className = 'note-row';

      const clinicInfo = document.createElement('div');
      clinicInfo.className = 'note-info';

      const clinicHeader = document.createElement('div');
      clinicHeader.className = 'note-header-line';

      const clinicTitle = document.createElement('span');
      clinicTitle.className = 'note-title';
      clinicTitle.textContent = `🏥 ${CLINIC_MEDICAL_LOG.title}`;

      const clinicZone = document.createElement('span');
      clinicZone.className = 'note-zone';
      clinicZone.textContent = 'Clinic Log';

      clinicHeader.append(clinicTitle, clinicZone);

      const clinicDesc = document.createElement('span');
      clinicDesc.className = 'note-excerpt';
      clinicDesc.textContent = `${CLINIC_MEDICAL_LOG.timestamp} — ${CLINIC_MEDICAL_LOG.paragraphs[0]}`;

      clinicInfo.append(clinicHeader, clinicDesc);

      const readClinicBtn = document.createElement('button');
      readClinicBtn.type = 'button';
      readClinicBtn.className = 'note-read-btn touch-control-interactive';
      readClinicBtn.dataset.noteId = CLINIC_MEDICAL_LOG.id;
      readClinicBtn.textContent = 'READ';

      clinicCard.append(clinicInfo, readClinicBtn);
      this.notesPane.append(clinicCard);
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

  private readonly onTabCraftClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.setActiveTab('craft');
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

  private readonly onCraftRodClick = (e: MouseEvent): void => {
    if (this.craftRodBtn.disabled) {
      return;
    }
    e.stopPropagation();
    this.callbacks.onCraftFishingRod?.();
  };

  private readonly onCraftCampfireClick = (e: MouseEvent): void => {
    if (this.craftCampfireBtn.disabled) {
      return;
    }
    e.stopPropagation();
    this.callbacks.onCraftCampfire?.();
  };

  private readonly onCraftTorchClick = (e: MouseEvent): void => {
    if (this.craftTorchBtn.disabled) {
      return;
    }
    e.stopPropagation();
    this.callbacks.onCraftTorch?.();
  };

  private readonly onNotesListClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button[data-note-id]');
    if (!btn || !this.lastStateRef) {
      return;
    }
    e.stopPropagation();
    const noteId = btn.dataset.noteId;
    if (noteId === CLASSIFIED_BUNKER_DOSSIER.id) {
      this.openClassifiedDossier(CLASSIFIED_BUNKER_DOSSIER, true);
      return;
    }
    if (noteId === CLINIC_MEDICAL_LOG.id) {
      this.openClinicMedicalLog(CLINIC_MEDICAL_LOG, true);
      return;
    }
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
