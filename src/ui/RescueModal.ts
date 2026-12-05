export interface RescueSummarySnapshot {
  zonesDiscovered: number;
  zonesTotal: number;
  notesRead: number;
  notesTotal: number;
  suppliesScavenged: number;
  suppliesTotal: number;
}

export interface RescueModalCallbacks {
  onContinueFreeRoam: () => void;
  onNewVoyage: () => void;
  onPauseChange: (paused: boolean) => void;
}

export class RescueModal {
  private readonly callbacks: RescueModalCallbacks;

  private readonly backdropElement: HTMLDivElement;
  private readonly modalElement: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly zonesValueEl: HTMLSpanElement;
  private readonly notesValueEl: HTMLSpanElement;
  private readonly suppliesValueEl: HTMLSpanElement;
  private readonly continueBtn: HTMLButtonElement;
  private readonly newVoyageBtn: HTMLButtonElement;

  private isOpenState = false;
  private newVoyageArmed = false;
  private newVoyageArmTimerId: number | null = null;

  constructor(root: HTMLElement, callbacks: RescueModalCallbacks) {
    this.callbacks = callbacks;

    this.backdropElement = document.createElement('div');
    this.backdropElement.id = 'rescue-modal-backdrop';
    this.backdropElement.className = 'modal-backdrop rescue-backdrop';
    this.backdropElement.hidden = true;
    this.backdropElement.setAttribute('aria-hidden', 'true');

    this.modalElement = document.createElement('section');
    this.modalElement.id = 'rescue-modal';
    this.modalElement.className = 'rescue-modal touch-control-interactive';
    this.modalElement.setAttribute('role', 'dialog');
    this.modalElement.setAttribute('aria-modal', 'true');
    this.modalElement.setAttribute('aria-label', 'Rescue Complete Summary');

    const header = document.createElement('header');
    header.className = 'modal-header rescue-modal-header';

    const headerMeta = document.createElement('div');
    headerMeta.className = 'rescue-header-meta';

    const kicker = document.createElement('span');
    kicker.className = 'rescue-kicker';
    kicker.textContent = '🚢 VESSEL BOARDED • MV MERLION';

    const title = document.createElement('h2');
    title.className = 'rescue-title';
    title.textContent = 'RESCUE COMPLETE';

    headerMeta.append(kicker, title);

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'modal-close-btn touch-control-interactive';
    this.closeBtn.setAttribute('aria-label', 'Continue free-roam');
    this.closeBtn.textContent = '✕';

    header.append(headerMeta, this.closeBtn);

    const body = document.createElement('div');
    body.className = 'rescue-body';

    const subtitle = document.createElement('p');
    subtitle.className = 'rescue-subtitle';
    subtitle.textContent =
      'Tengah Island’s power grid is restored, the coastal lighthouse shines at full strength, and MV Merlion has arrived safely at Harbor Pier.';

    const statsGrid = document.createElement('div');
    statsGrid.className = 'rescue-stats-grid';

    const createStatCard = (
      icon: string,
      label: string,
      initialValue: string,
    ): { card: HTMLDivElement; valueEl: HTMLSpanElement } => {
      const card = document.createElement('div');
      card.className = 'rescue-stat-card';

      const iconEl = document.createElement('span');
      iconEl.className = 'rescue-stat-icon';
      iconEl.setAttribute('aria-hidden', 'true');
      iconEl.textContent = icon;

      const valueEl = document.createElement('span');
      valueEl.className = 'rescue-stat-value';
      valueEl.textContent = initialValue;

      const labelEl = document.createElement('span');
      labelEl.className = 'rescue-stat-label';
      labelEl.textContent = label;

      card.append(iconEl, valueEl, labelEl);
      return { card, valueEl };
    };

    const zonesCard = createStatCard('🗺️', 'Zones Discovered', '1/6');
    const notesCard = createStatCard('📄', 'Lore Notes', '0/6');
    const suppliesCard = createStatCard('🎒', 'Supplies Scavenged', '0/18');

    this.zonesValueEl = zonesCard.valueEl;
    this.notesValueEl = notesCard.valueEl;
    this.suppliesValueEl = suppliesCard.valueEl;

    statsGrid.append(zonesCard.card, notesCard.card, suppliesCard.card);

    const actions = document.createElement('div');
    actions.className = 'rescue-actions';

    this.continueBtn = document.createElement('button');
    this.continueBtn.id = 'rescue-continue-btn';
    this.continueBtn.type = 'button';
    this.continueBtn.className = 'title-primary-btn rescue-primary-btn touch-control-interactive';
    this.continueBtn.textContent = '▶ CONTINUE FREE-ROAM';

    this.newVoyageBtn = document.createElement('button');
    this.newVoyageBtn.id = 'rescue-new-voyage-btn';
    this.newVoyageBtn.type = 'button';
    this.newVoyageBtn.className = 'title-secondary-btn touch-control-interactive';
    this.newVoyageBtn.textContent = '↻ NEW VOYAGE';

    actions.append(this.continueBtn, this.newVoyageBtn);
    body.append(subtitle, statsGrid, actions);

    this.modalElement.append(header, body);
    this.backdropElement.append(this.modalElement);
    root.append(this.backdropElement);

    this.backdropElement.addEventListener('pointerdown', this.onBackdropPointerDown);
    this.modalElement.addEventListener('pointerdown', this.stopPointerPropagation);
    this.closeBtn.addEventListener('click', this.onContinueClick);
    this.continueBtn.addEventListener('click', this.onContinueClick);
    this.newVoyageBtn.addEventListener('click', this.onNewVoyageClick);
  }

  public get isOpen(): boolean {
    return this.isOpenState;
  }

  public open(snapshot: RescueSummarySnapshot): void {
    this.disarmNewVoyage();
    this.zonesValueEl.textContent = `${snapshot.zonesDiscovered}/${snapshot.zonesTotal}`;
    this.notesValueEl.textContent = `${snapshot.notesRead}/${snapshot.notesTotal}`;
    this.suppliesValueEl.textContent = `${snapshot.suppliesScavenged}/${snapshot.suppliesTotal}`;

    this.isOpenState = true;
    this.backdropElement.hidden = false;
    this.backdropElement.classList.add('is-open');
    this.backdropElement.setAttribute('aria-hidden', 'false');
    this.callbacks.onPauseChange(true);
  }

  public close(): boolean {
    if (!this.isOpenState) {
      return false;
    }
    this.disarmNewVoyage();
    this.isOpenState = false;
    this.backdropElement.classList.remove('is-open');
    this.backdropElement.setAttribute('aria-hidden', 'true');
    this.backdropElement.hidden = true;
    this.callbacks.onPauseChange(false);
    return true;
  }

  public dispose(): void {
    this.disarmNewVoyage();
    this.backdropElement.removeEventListener('pointerdown', this.onBackdropPointerDown);
    this.modalElement.removeEventListener('pointerdown', this.stopPointerPropagation);
    this.closeBtn.removeEventListener('click', this.onContinueClick);
    this.continueBtn.removeEventListener('click', this.onContinueClick);
    this.newVoyageBtn.removeEventListener('click', this.onNewVoyageClick);
    this.backdropElement.remove();
  }

  private disarmNewVoyage(): void {
    if (this.newVoyageArmTimerId !== null) {
      window.clearTimeout(this.newVoyageArmTimerId);
      this.newVoyageArmTimerId = null;
    }
    this.newVoyageArmed = false;
    this.newVoyageBtn.classList.remove('is-armed');
    this.newVoyageBtn.textContent = '↻ NEW VOYAGE';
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
    this.close();
    this.callbacks.onContinueFreeRoam();
  };

  private readonly onContinueClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.close();
    this.callbacks.onContinueFreeRoam();
  };

  private readonly onNewVoyageClick = (e: MouseEvent): void => {
    e.stopPropagation();
    if (!this.newVoyageArmed) {
      this.newVoyageArmed = true;
      this.newVoyageBtn.classList.add('is-armed');
      this.newVoyageBtn.textContent = '⚠️ CONFIRM NEW VOYAGE? (OVERWRITES SAVE)';
      this.newVoyageArmTimerId = window.setTimeout(() => {
        this.disarmNewVoyage();
      }, 4000);
      return;
    }

    this.disarmNewVoyage();
    this.close();
    this.callbacks.onNewVoyage();
  };
}
