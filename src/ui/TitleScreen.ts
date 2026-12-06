import type { FxMode } from '../core/Engine';
import type { CharacterModelMode } from '../player/SurvivorMesh';
import type { CameraViewMode } from '../player/ThirdPersonCamera';
import type { TimePreset } from '../world/AtmosphereSystem';
import type { ZoneName } from '../world/Terrain';
import type { WeatherMode } from '../world/WeatherSystem';

export interface TitleSaveSummary {
  hasSave: boolean;
  zoneName: ZoneName;
  notesRead: number;
  notesTotal: number;
}

export interface SettingsSnapshot {
  lookSensitivity: number;
  audioMuted: boolean;
  musicVolume: number;
  sfxVolume: number;
  customMusicName: string | null;
  fxMode: FxMode;
  timePreset: TimePreset;
  weatherMode: WeatherMode;
  showFps: boolean;
  cameraMode: CameraViewMode;
  characterModel: CharacterModelMode;
}

export interface TitleScreenCallbacks {
  onContinue: () => void;
  onNewVoyage: () => void;
  onBeginFresh: () => void;
  onSensitivityChange: (value: number) => void;
  onToggleMute: () => void;
  onMusicVolumeChange: (value: number) => void;
  onSfxVolumeChange: (value: number) => void;
  onImportCustomMusic: (file: File) => void;
  onResetCustomMusic: () => void;
  onSelectFxMode: (mode: FxMode) => void;
  onSelectTimePreset: (preset: TimePreset) => void;
  onSelectWeatherMode: (mode: WeatherMode) => void;
  onToggleShowFps: () => void;
  onToggleCameraMode: () => void;
  onToggleCharacterModel: () => void;
  onEnterPhotoMode: () => void;
  onReturnToTitle: () => void;
  onSettingsPauseChange: (open: boolean) => void;
}

const FX_OPTIONS: ReadonlyArray<{ mode: FxMode; label: string }> = [
  { mode: '120hz', label: '⚡ 120Hz' },
  { mode: 'ultra', label: '✨ Ultra' },
  { mode: 'bloom', label: '🌟 Bloom' },
];

const TIME_OPTIONS: ReadonlyArray<{ preset: TimePreset; label: string }> = [
  { preset: 'day', label: '☀️ Day' },
  { preset: 'sunset', label: '🌅 Sunset' },
  { preset: 'dusk', label: '🌆 Dusk' },
  { preset: 'night', label: '🌌 Night' },
  { preset: 'auto', label: '⏱ Auto' },
];

const WEATHER_OPTIONS: ReadonlyArray<{ mode: WeatherMode; label: string }> = [
  { mode: 'clear', label: '☀️ Clear' },
  { mode: 'overcast', label: '☁️ Cloudy' },
  { mode: 'rain', label: '🌧️ Rain' },
  { mode: 'storm', label: '⛈️ Storm' },
  { mode: 'auto', label: '🌦️ Auto' },
];

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export class TitleScreen {
  private readonly callbacks: TitleScreenCallbacks;

  private readonly titleOverlay: HTMLElement;
  private readonly primaryBtn: HTMLButtonElement;
  private readonly primaryTitleEl: HTMLSpanElement;
  private readonly primaryMetaEl: HTMLSpanElement;
  private readonly newVoyageBtn: HTMLButtonElement;
  private readonly titleSettingsBtn: HTMLButtonElement;

  private readonly settingsBackdrop: HTMLDivElement;
  private readonly settingsModal: HTMLElement;
  private readonly closeSettingsBtn: HTMLButtonElement;
  private readonly photoModeBtn: HTMLButtonElement;
  private readonly fullscreenBtn: HTMLButtonElement;
  private readonly timeSegmentedRef: HTMLDivElement;
  private readonly weatherSegmentedRef: HTMLDivElement;
  private readonly fxSegmentedRef: HTMLDivElement;
  private readonly timeButtons = new Map<TimePreset, HTMLButtonElement>();
  private readonly weatherButtons = new Map<WeatherMode, HTMLButtonElement>();
  private readonly fxButtons = new Map<FxMode, HTMLButtonElement>();
  private readonly showFpsBtn: HTMLButtonElement;
  private readonly cameraModeBtn: HTMLButtonElement;
  private readonly characterModelBtn: HTMLButtonElement;
  private readonly sensitivitySlider: HTMLInputElement;
  private readonly sensitivityValueEl: HTMLSpanElement;
  private readonly settingsMuteBtn: HTMLButtonElement;
  private readonly musicSlider: HTMLInputElement;
  private readonly musicValueEl: HTMLSpanElement;
  private readonly customMusicStatusEl: HTMLSpanElement;
  private readonly customMusicInput: HTMLInputElement;
  private readonly importCustomMusicBtn: HTMLButtonElement;
  private readonly resetCustomMusicBtn: HTMLButtonElement;
  private readonly sfxSlider: HTMLInputElement;
  private readonly sfxValueEl: HTMLSpanElement;
  private readonly returnToTitleBtn: HTMLButtonElement;

  private titleVisibleState = true;
  private settingsOpenState = false;
  private openedFromGameplay = false;
  private hasSaveState = false;
  private newVoyageArmed = false;
  private newVoyageArmTimerId: number | null = null;
  private fadeTimerId: number | null = null;

  constructor(root: HTMLElement, callbacks: TitleScreenCallbacks) {
    this.callbacks = callbacks;

    // 1. Cinematic Glassmorphism Title Screen Overlay
    this.titleOverlay = document.createElement('section');
    this.titleOverlay.id = 'title-screen-overlay';
    this.titleOverlay.className = 'title-screen-overlay touch-control-interactive';
    this.titleOverlay.setAttribute('aria-label', 'Tengah Island Title Menu');

    const panel = document.createElement('div');
    panel.className = 'title-card';

    const kicker = document.createElement('p');
    kicker.className = 'title-kicker';
    kicker.textContent = 'SOLE SURVIVOR • OPEN WORLD';

    const title = document.createElement('h1');
    title.className = 'title-heading';
    title.textContent = 'TENGAH ISLAND';

    const versionPill = document.createElement('span');
    versionPill.className = 'title-version-pill';
    versionPill.textContent = 'TENGAH ISLAND • v1.7.0';

    const actions = document.createElement('div');
    actions.className = 'title-actions';

    this.primaryBtn = document.createElement('button');
    this.primaryBtn.id = 'title-primary-btn';
    this.primaryBtn.type = 'button';
    this.primaryBtn.className = 'title-primary-btn touch-control-interactive';

    this.primaryTitleEl = document.createElement('span');
    this.primaryTitleEl.className = 'title-primary-label';
    this.primaryTitleEl.textContent = '▶ BEGIN SURVIVAL';

    this.primaryMetaEl = document.createElement('span');
    this.primaryMetaEl.className = 'title-primary-meta';
    this.primaryMetaEl.hidden = true;

    this.primaryBtn.append(this.primaryTitleEl, this.primaryMetaEl);

    this.newVoyageBtn = document.createElement('button');
    this.newVoyageBtn.id = 'title-new-voyage-btn';
    this.newVoyageBtn.type = 'button';
    this.newVoyageBtn.className = 'title-secondary-btn touch-control-interactive';
    this.newVoyageBtn.textContent = '↻ NEW VOYAGE';
    this.newVoyageBtn.hidden = true;

    this.titleSettingsBtn = document.createElement('button');
    this.titleSettingsBtn.id = 'title-settings-btn';
    this.titleSettingsBtn.type = 'button';
    this.titleSettingsBtn.className = 'title-ghost-btn touch-control-interactive';
    this.titleSettingsBtn.textContent = '⚙️ SETTINGS';

    actions.append(this.primaryBtn, this.newVoyageBtn, this.titleSettingsBtn);
    panel.append(kicker, title, versionPill, actions);
    this.titleOverlay.append(panel);

    // 2. Unified Quick-Settings Modal (Title Screen + In-Game)
    this.settingsBackdrop = document.createElement('div');
    this.settingsBackdrop.id = 'settings-modal-backdrop';
    this.settingsBackdrop.className = 'modal-backdrop settings-backdrop';
    this.settingsBackdrop.hidden = true;
    this.settingsBackdrop.setAttribute('aria-hidden', 'true');

    this.settingsModal = document.createElement('section');
    this.settingsModal.id = 'settings-modal';
    this.settingsModal.className = 'settings-modal touch-control-interactive';
    this.settingsModal.setAttribute('role', 'dialog');
    this.settingsModal.setAttribute('aria-modal', 'true');
    this.settingsModal.setAttribute('aria-label', 'Quick Settings');

    const header = document.createElement('header');
    header.className = 'modal-header';

    const headerTitleWrap = document.createElement('div');
    headerTitleWrap.className = 'settings-header-title-wrap';

    const headerTitle = document.createElement('h2');
    headerTitle.className = 'modal-title';
    headerTitle.textContent = '⚙️ QUICK SETTINGS';

    const versionTag = document.createElement('span');
    versionTag.className = 'settings-version-tag';
    versionTag.textContent = 'TENGAH ISLAND • v1.7.0';

    headerTitleWrap.append(headerTitle, versionTag);

    this.closeSettingsBtn = document.createElement('button');
    this.closeSettingsBtn.type = 'button';
    this.closeSettingsBtn.className = 'modal-close-btn touch-control-interactive';
    this.closeSettingsBtn.setAttribute('aria-label', 'Close settings');
    this.closeSettingsBtn.textContent = '✕';

    header.append(headerTitleWrap, this.closeSettingsBtn);

    const body = document.createElement('div');
    body.className = 'settings-body';

    // Quick Action Row: Photo Mode & Fullscreen
    const quickActionRow = document.createElement('div');
    quickActionRow.className = 'settings-quick-actions';

    this.photoModeBtn = document.createElement('button');
    this.photoModeBtn.id = 'settings-photo-btn';
    this.photoModeBtn.type = 'button';
    this.photoModeBtn.className = 'settings-action-btn touch-control-interactive';
    this.photoModeBtn.textContent = '📷 Photo Mode';
    this.photoModeBtn.hidden = true;

    this.fullscreenBtn = document.createElement('button');
    this.fullscreenBtn.id = 'settings-fullscreen-btn';
    this.fullscreenBtn.type = 'button';
    this.fullscreenBtn.className = 'settings-action-btn touch-control-interactive';
    this.fullscreenBtn.textContent = '⛶ Fullscreen';
    this.fullscreenBtn.setAttribute('aria-pressed', 'false');

    quickActionRow.append(this.photoModeBtn, this.fullscreenBtn);

    // Time of Day Selector
    const timeGroup = document.createElement('div');
    timeGroup.className = 'settings-group';

    const timeLabel = document.createElement('span');
    timeLabel.className = 'settings-label';
    timeLabel.textContent = 'Time of Day';

    const timeSegmented = document.createElement('div');
    timeSegmented.className = 'settings-segmented is-5col';

    for (let i = 0; i < TIME_OPTIONS.length; i += 1) {
      const opt = TIME_OPTIONS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn touch-control-interactive';
      btn.dataset.timePreset = opt.preset;
      btn.textContent = opt.label;
      this.timeButtons.set(opt.preset, btn);
      timeSegmented.append(btn);
    }
    timeGroup.append(timeLabel, timeSegmented);
    this.timeSegmentedRef = timeSegmented;

    // Weather Selector
    const weatherGroup = document.createElement('div');
    weatherGroup.className = 'settings-group';

    const weatherLabel = document.createElement('span');
    weatherLabel.className = 'settings-label';
    weatherLabel.textContent = 'Tropical Weather';

    const weatherSegmented = document.createElement('div');
    weatherSegmented.className = 'settings-segmented is-5col';

    for (let i = 0; i < WEATHER_OPTIONS.length; i += 1) {
      const opt = WEATHER_OPTIONS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn touch-control-interactive';
      btn.dataset.weatherMode = opt.mode;
      btn.textContent = opt.label;
      this.weatherButtons.set(opt.mode, btn);
      weatherSegmented.append(btn);
    }
    weatherGroup.append(weatherLabel, weatherSegmented);
    this.weatherSegmentedRef = weatherSegmented;

    // Graphics Mode Selector (120Hz / Ultra / Bloom)
    const fxGroup = document.createElement('div');
    fxGroup.className = 'settings-group';

    const fxLabel = document.createElement('span');
    fxLabel.className = 'settings-label';
    fxLabel.textContent = 'Graphics & Frame Target';

    const fxSegmented = document.createElement('div');
    fxSegmented.className = 'settings-segmented';

    for (let i = 0; i < FX_OPTIONS.length; i += 1) {
      const opt = FX_OPTIONS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn touch-control-interactive';
      btn.dataset.fxMode = opt.mode;
      btn.textContent = opt.label;
      this.fxButtons.set(opt.mode, btn);
      fxSegmented.append(btn);
    }
    fxGroup.append(fxLabel, fxSegmented);
    this.fxSegmentedRef = fxSegmented;

    // Show FPS Telemetry Toggle
    const fpsGroup = document.createElement('div');
    fpsGroup.className = 'settings-group settings-row-between';

    const fpsLabel = document.createElement('span');
    fpsLabel.className = 'settings-label';
    fpsLabel.textContent = 'Show FPS Counter';

    this.showFpsBtn = document.createElement('button');
    this.showFpsBtn.id = 'settings-fps-btn';
    this.showFpsBtn.type = 'button';
    this.showFpsBtn.className = 'settings-toggle-btn is-muted touch-control-interactive';
    this.showFpsBtn.textContent = 'Off';
    this.showFpsBtn.setAttribute('aria-pressed', 'false');

    fpsGroup.append(fpsLabel, this.showFpsBtn);

    // Camera Perspective Toggle (3rd-Person / 1st-Person)
    const cameraModeGroup = document.createElement('div');
    cameraModeGroup.className = 'settings-group settings-row-between';

    const cameraModeLabel = document.createElement('span');
    cameraModeLabel.className = 'settings-label';
    cameraModeLabel.textContent = 'Camera Perspective';

    this.cameraModeBtn = document.createElement('button');
    this.cameraModeBtn.id = 'settings-camera-mode-btn';
    this.cameraModeBtn.type = 'button';
    this.cameraModeBtn.className = 'settings-toggle-btn is-muted touch-control-interactive';
    this.cameraModeBtn.textContent = '🎥 3rd-Person';
    this.cameraModeBtn.setAttribute('aria-pressed', 'false');

    cameraModeGroup.append(cameraModeLabel, this.cameraModeBtn);

    // Character Style Toggle (Casual Civilian / Outdoor Explorer .GLB / Classic Stylized)
    const characterModelGroup = document.createElement('div');
    characterModelGroup.className = 'settings-group settings-row-between';

    const characterModelLabel = document.createElement('span');
    characterModelLabel.className = 'settings-label';
    characterModelLabel.textContent = 'Character Style';

    this.characterModelBtn = document.createElement('button');
    this.characterModelBtn.id = 'settings-character-model-btn';
    this.characterModelBtn.type = 'button';
    this.characterModelBtn.className = 'settings-toggle-btn touch-control-interactive';
    this.characterModelBtn.textContent = '🧍 Casual Civilian';
    this.characterModelBtn.setAttribute('aria-pressed', 'true');

    characterModelGroup.append(characterModelLabel, this.characterModelBtn);

    // Touch Look Sensitivity Slider (0.5x – 2.0x)
    const sensGroup = document.createElement('div');
    sensGroup.className = 'settings-group';

    const sensLabelRow = document.createElement('div');
    sensLabelRow.className = 'settings-label-row';

    const sensLabel = document.createElement('label');
    sensLabel.className = 'settings-label';
    sensLabel.htmlFor = 'settings-sensitivity-slider';
    sensLabel.textContent = 'Camera Look Sensitivity';

    this.sensitivityValueEl = document.createElement('span');
    this.sensitivityValueEl.className = 'settings-value-badge';
    this.sensitivityValueEl.textContent = '1.00x';

    sensLabelRow.append(sensLabel, this.sensitivityValueEl);

    this.sensitivitySlider = document.createElement('input');
    this.sensitivitySlider.id = 'settings-sensitivity-slider';
    this.sensitivitySlider.type = 'range';
    this.sensitivitySlider.min = '0.5';
    this.sensitivitySlider.max = '2.0';
    this.sensitivitySlider.step = '0.05';
    this.sensitivitySlider.value = '1.0';
    this.sensitivitySlider.className = 'settings-slider';

    const sensTicks = document.createElement('div');
    sensTicks.className = 'settings-slider-ticks';
    sensTicks.innerHTML = '<span>0.5x Slow</span><span>1.0x Default</span><span>2.0x Fast</span>';

    sensGroup.append(sensLabelRow, this.sensitivitySlider, sensTicks);

    // Audio Mute Toggle
    const audioGroup = document.createElement('div');
    audioGroup.className = 'settings-group settings-row-between';

    const audioLabel = document.createElement('span');
    audioLabel.className = 'settings-label';
    audioLabel.textContent = 'Island Soundscape';

    this.settingsMuteBtn = document.createElement('button');
    this.settingsMuteBtn.id = 'settings-mute-btn';
    this.settingsMuteBtn.type = 'button';
    this.settingsMuteBtn.className = 'settings-toggle-btn touch-control-interactive';
    this.settingsMuteBtn.textContent = '🔊 Sound On';

    audioGroup.append(audioLabel, this.settingsMuteBtn);

    // Music Volume Slider (0–100%)
    const musicGroup = document.createElement('div');
    musicGroup.className = 'settings-group';

    const musicLabelRow = document.createElement('div');
    musicLabelRow.className = 'settings-label-row';

    const musicLabel = document.createElement('label');
    musicLabel.className = 'settings-label';
    musicLabel.htmlFor = 'settings-music-slider';
    musicLabel.textContent = '🎵 Music Volume';

    this.musicValueEl = document.createElement('span');
    this.musicValueEl.className = 'settings-value-badge';
    this.musicValueEl.textContent = '70%';

    musicLabelRow.append(musicLabel, this.musicValueEl);

    this.musicSlider = document.createElement('input');
    this.musicSlider.id = 'settings-music-slider';
    this.musicSlider.type = 'range';
    this.musicSlider.min = '0';
    this.musicSlider.max = '100';
    this.musicSlider.step = '1';
    this.musicSlider.value = '70';
    this.musicSlider.className = 'settings-slider';

    musicGroup.append(musicLabelRow, this.musicSlider);

    // Custom MP3 / Audio File Soundtrack Loader (stored in IndexedDB)
    const customMusicGroup = document.createElement('div');
    customMusicGroup.className = 'settings-group settings-custom-music';

    this.customMusicStatusEl = document.createElement('span');
    this.customMusicStatusEl.id = 'settings-custom-music-status';
    this.customMusicStatusEl.className = 'settings-custom-music-status';
    this.customMusicStatusEl.textContent = 'Soundtrack: 🎹 Island Piano';

    this.customMusicInput = document.createElement('input');
    this.customMusicInput.id = 'settings-custom-music-input';
    this.customMusicInput.type = 'file';
    this.customMusicInput.accept = 'audio/*';
    this.customMusicInput.hidden = true;

    const customMusicActions = document.createElement('div');
    customMusicActions.className = 'settings-custom-music-actions';

    this.importCustomMusicBtn = document.createElement('button');
    this.importCustomMusicBtn.id = 'settings-import-music-btn';
    this.importCustomMusicBtn.type = 'button';
    this.importCustomMusicBtn.className = 'settings-action-btn touch-control-interactive';
    this.importCustomMusicBtn.textContent = '🎵 Import Custom Music (.MP3 / Audio)';

    this.resetCustomMusicBtn = document.createElement('button');
    this.resetCustomMusicBtn.id = 'settings-reset-music-btn';
    this.resetCustomMusicBtn.type = 'button';
    this.resetCustomMusicBtn.className = 'settings-action-btn touch-control-interactive';
    this.resetCustomMusicBtn.textContent = '🎹 Reset to Island Piano';
    this.resetCustomMusicBtn.disabled = true;

    customMusicActions.append(this.importCustomMusicBtn, this.resetCustomMusicBtn);
    customMusicGroup.append(this.customMusicStatusEl, this.customMusicInput, customMusicActions);

    // SFX Volume Slider (0–100%)
    const sfxGroup = document.createElement('div');
    sfxGroup.className = 'settings-group';

    const sfxLabelRow = document.createElement('div');
    sfxLabelRow.className = 'settings-label-row';

    const sfxLabel = document.createElement('label');
    sfxLabel.className = 'settings-label';
    sfxLabel.htmlFor = 'settings-sfx-slider';
    sfxLabel.textContent = '🔊 SFX Volume';

    this.sfxValueEl = document.createElement('span');
    this.sfxValueEl.className = 'settings-value-badge';
    this.sfxValueEl.textContent = '85%';

    sfxLabelRow.append(sfxLabel, this.sfxValueEl);

    this.sfxSlider = document.createElement('input');
    this.sfxSlider.id = 'settings-sfx-slider';
    this.sfxSlider.type = 'range';
    this.sfxSlider.min = '0';
    this.sfxSlider.max = '100';
    this.sfxSlider.step = '1';
    this.sfxSlider.value = '85';
    this.sfxSlider.className = 'settings-slider';

    sfxGroup.append(sfxLabelRow, this.sfxSlider);

    // Return to Title (visible only when opened in-game)
    this.returnToTitleBtn = document.createElement('button');
    this.returnToTitleBtn.id = 'settings-return-title-btn';
    this.returnToTitleBtn.type = 'button';
    this.returnToTitleBtn.className = 'settings-return-btn touch-control-interactive';
    this.returnToTitleBtn.textContent = '🏝️ Return to Title';
    this.returnToTitleBtn.hidden = true;

    body.append(
      quickActionRow,
      timeGroup,
      weatherGroup,
      fxGroup,
      fpsGroup,
      cameraModeGroup,
      characterModelGroup,
      sensGroup,
      audioGroup,
      musicGroup,
      customMusicGroup,
      sfxGroup,
      this.returnToTitleBtn,
    );
    this.settingsModal.append(header, body);
    this.settingsBackdrop.append(this.settingsModal);

    root.append(this.titleOverlay, this.settingsBackdrop);

    // Event wiring
    this.titleOverlay.addEventListener('pointerdown', this.stopPointerPropagation);
    this.primaryBtn.addEventListener('click', this.onPrimaryClick);
    this.newVoyageBtn.addEventListener('click', this.onNewVoyageClick);
    this.titleSettingsBtn.addEventListener('click', this.onTitleSettingsClick);

    this.settingsBackdrop.addEventListener('pointerdown', this.onSettingsBackdropPointerDown);
    this.settingsModal.addEventListener('pointerdown', this.stopPointerPropagation);
    this.closeSettingsBtn.addEventListener('click', this.onCloseSettingsClick);
    this.photoModeBtn.addEventListener('click', this.onPhotoModeClick);
    this.fullscreenBtn.addEventListener('click', this.onFullscreenClick);
    timeSegmented.addEventListener('click', this.onTimeSegmentClick);
    weatherSegmented.addEventListener('click', this.onWeatherSegmentClick);
    fxSegmented.addEventListener('click', this.onFxSegmentClick);
    this.showFpsBtn.addEventListener('click', this.onShowFpsClick);
    this.cameraModeBtn.addEventListener('click', this.onCameraModeClick);
    this.characterModelBtn.addEventListener('click', this.onCharacterModelClick);
    this.sensitivitySlider.addEventListener('input', this.onSensitivityInput);
    this.settingsMuteBtn.addEventListener('click', this.onSettingsMuteClick);
    this.musicSlider.addEventListener('input', this.onMusicInput);
    this.importCustomMusicBtn.addEventListener('click', this.onImportCustomMusicClick);
    this.customMusicInput.addEventListener('change', this.onCustomMusicInputChange);
    this.resetCustomMusicBtn.addEventListener('click', this.onResetCustomMusicClick);
    this.sfxSlider.addEventListener('input', this.onSfxInput);
    this.returnToTitleBtn.addEventListener('click', this.onReturnToTitleClick);

    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', this.onFullscreenChange);
    this.onFullscreenChange();
  }

  public get isTitleVisible(): boolean {
    return this.titleVisibleState;
  }

  public get isSettingsOpen(): boolean {
    return this.settingsOpenState;
  }

  public show(summary: TitleSaveSummary): void {
    if (this.fadeTimerId !== null) {
      window.clearTimeout(this.fadeTimerId);
      this.fadeTimerId = null;
    }

    this.hasSaveState = summary.hasSave;
    this.disarmNewVoyage();

    if (summary.hasSave) {
      this.primaryTitleEl.textContent = '▶ CONTINUE SURVIVAL';
      this.primaryMetaEl.textContent = `📍 ${summary.zoneName} • 📄 Notes ${summary.notesRead}/${summary.notesTotal}`;
      this.primaryMetaEl.hidden = false;
      this.newVoyageBtn.hidden = false;
    } else {
      this.primaryTitleEl.textContent = '▶ BEGIN SURVIVAL';
      this.primaryMetaEl.hidden = true;
      this.newVoyageBtn.hidden = true;
    }

    this.titleVisibleState = true;
    this.titleOverlay.hidden = false;
    this.titleOverlay.classList.remove('is-hidden', 'is-fading-out');
  }

  public hideWithFade(): void {
    if (!this.titleVisibleState) {
      return;
    }
    this.titleVisibleState = false;
    this.disarmNewVoyage();
    this.closeSettings();
    this.titleOverlay.classList.add('is-fading-out');

    if (this.fadeTimerId !== null) {
      window.clearTimeout(this.fadeTimerId);
    }
    this.fadeTimerId = window.setTimeout(() => {
      this.titleOverlay.classList.add('is-hidden');
      this.titleOverlay.hidden = true;
      this.fadeTimerId = null;
    }, 340);
  }

  public openSettings(snapshot: SettingsSnapshot, fromGameplay: boolean): void {
    this.openedFromGameplay = fromGameplay;
    this.syncSettings(snapshot);
    this.photoModeBtn.hidden = !fromGameplay;
    this.returnToTitleBtn.hidden = !fromGameplay;
    this.settingsOpenState = true;
    this.settingsBackdrop.hidden = false;
    this.settingsBackdrop.classList.add('is-open');
    this.settingsBackdrop.setAttribute('aria-hidden', 'false');
    this.callbacks.onSettingsPauseChange(true);
  }

  public closeSettings(): boolean {
    if (!this.settingsOpenState) {
      return false;
    }
    this.settingsOpenState = false;
    this.settingsBackdrop.classList.remove('is-open');
    this.settingsBackdrop.setAttribute('aria-hidden', 'true');
    this.settingsBackdrop.hidden = true;
    this.callbacks.onSettingsPauseChange(false);
    return true;
  }

  public syncSettings(snapshot: SettingsSnapshot): void {
    const clampedSens = Math.max(0.5, Math.min(2.0, snapshot.lookSensitivity));
    this.sensitivitySlider.value = clampedSens.toFixed(2);
    this.sensitivityValueEl.textContent = `${clampedSens.toFixed(2)}x`;

    this.settingsMuteBtn.textContent = snapshot.audioMuted ? '🔇 Muted' : '🔊 Sound On';
    this.settingsMuteBtn.classList.toggle('is-muted', snapshot.audioMuted);
    this.settingsMuteBtn.setAttribute('aria-pressed', snapshot.audioMuted ? 'true' : 'false');

    const musicPct = Math.round(Math.max(0, Math.min(1, snapshot.musicVolume)) * 100);
    this.musicSlider.value = String(musicPct);
    this.musicValueEl.textContent = `${musicPct}%`;

    const hasCustomMusic = Boolean(
      snapshot.customMusicName && snapshot.customMusicName.length > 0,
    );
    this.customMusicStatusEl.textContent = hasCustomMusic
      ? `🎵 Custom: ${snapshot.customMusicName}`
      : 'Soundtrack: 🎹 Island Piano';
    this.customMusicStatusEl.classList.toggle('is-custom', hasCustomMusic);
    this.resetCustomMusicBtn.disabled = !hasCustomMusic;

    const sfxPct = Math.round(Math.max(0, Math.min(1, snapshot.sfxVolume)) * 100);
    this.sfxSlider.value = String(sfxPct);
    this.sfxValueEl.textContent = `${sfxPct}%`;

    this.showFpsBtn.textContent = snapshot.showFps ? '📊 On' : 'Off';
    this.showFpsBtn.classList.toggle('is-muted', !snapshot.showFps);
    this.showFpsBtn.setAttribute('aria-pressed', snapshot.showFps ? 'true' : 'false');

    const isFirstPerson = snapshot.cameraMode === 'first';
    this.cameraModeBtn.textContent = isFirstPerson ? '👁️ 1st-Person' : '🎥 3rd-Person';
    this.cameraModeBtn.classList.toggle('is-muted', !isFirstPerson);
    this.cameraModeBtn.setAttribute('aria-pressed', isFirstPerson ? 'true' : 'false');

    const modelLabel =
      snapshot.characterModel === 'civilian'
        ? '🧍 Casual Civilian'
        : snapshot.characterModel === 'explorer'
          ? '🧥 Outdoor Explorer (.GLB)'
          : '🧑 Classic Stylized';
    const isGlb = snapshot.characterModel !== 'stylized';
    this.characterModelBtn.textContent = modelLabel;
    this.characterModelBtn.classList.toggle('is-muted', !isGlb);
    this.characterModelBtn.setAttribute('aria-pressed', isGlb ? 'true' : 'false');

    for (const [preset, btn] of this.timeButtons.entries()) {
      const active = preset === snapshot.timePreset;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    for (const [mode, btn] of this.weatherButtons.entries()) {
      const active = mode === snapshot.weatherMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    for (const [mode, btn] of this.fxButtons.entries()) {
      const active = mode === snapshot.fxMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    this.photoModeBtn.hidden = !this.openedFromGameplay;
    this.returnToTitleBtn.hidden = !this.openedFromGameplay;
  }

  public dispose(): void {
    if (this.fadeTimerId !== null) {
      window.clearTimeout(this.fadeTimerId);
      this.fadeTimerId = null;
    }
    this.disarmNewVoyage();

    this.titleOverlay.removeEventListener('pointerdown', this.stopPointerPropagation);
    this.primaryBtn.removeEventListener('click', this.onPrimaryClick);
    this.newVoyageBtn.removeEventListener('click', this.onNewVoyageClick);
    this.titleSettingsBtn.removeEventListener('click', this.onTitleSettingsClick);

    this.settingsBackdrop.removeEventListener('pointerdown', this.onSettingsBackdropPointerDown);
    this.settingsModal.removeEventListener('pointerdown', this.stopPointerPropagation);
    this.closeSettingsBtn.removeEventListener('click', this.onCloseSettingsClick);
    this.photoModeBtn.removeEventListener('click', this.onPhotoModeClick);
    this.fullscreenBtn.removeEventListener('click', this.onFullscreenClick);
    this.timeSegmentedRef.removeEventListener('click', this.onTimeSegmentClick);
    this.weatherSegmentedRef.removeEventListener('click', this.onWeatherSegmentClick);
    this.fxSegmentedRef.removeEventListener('click', this.onFxSegmentClick);
    this.showFpsBtn.removeEventListener('click', this.onShowFpsClick);
    this.cameraModeBtn.removeEventListener('click', this.onCameraModeClick);
    this.characterModelBtn.removeEventListener('click', this.onCharacterModelClick);
    this.sensitivitySlider.removeEventListener('input', this.onSensitivityInput);
    this.settingsMuteBtn.removeEventListener('click', this.onSettingsMuteClick);
    this.musicSlider.removeEventListener('input', this.onMusicInput);
    this.importCustomMusicBtn.removeEventListener('click', this.onImportCustomMusicClick);
    this.customMusicInput.removeEventListener('change', this.onCustomMusicInputChange);
    this.resetCustomMusicBtn.removeEventListener('click', this.onResetCustomMusicClick);
    this.sfxSlider.removeEventListener('input', this.onSfxInput);
    this.returnToTitleBtn.removeEventListener('click', this.onReturnToTitleClick);

    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', this.onFullscreenChange);

    this.titleOverlay.remove();
    this.settingsBackdrop.remove();
    this.timeButtons.clear();
    this.weatherButtons.clear();
    this.fxButtons.clear();
  }

  private toggleFullscreen(): void {
    const doc = document as FullscreenDocument;
    const rootEl = document.documentElement as FullscreenElement;
    const isFullscreen = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);

    try {
      if (isFullscreen) {
        if (typeof doc.exitFullscreen === 'function') {
          void Promise.resolve(doc.exitFullscreen()).catch(() => {});
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
        }
      } else if (typeof rootEl.requestFullscreen === 'function') {
        void Promise.resolve(rootEl.requestFullscreen({ navigationUI: 'hide' })).catch(() => {});
      } else if (typeof rootEl.webkitRequestFullscreen === 'function') {
        void Promise.resolve(rootEl.webkitRequestFullscreen()).catch(() => {});
      }
    } catch {
      // Ignore fullscreen rejection on unsupported browsers
    }
  }

  private readonly onFullscreenChange = (): void => {
    const doc = document as FullscreenDocument;
    const isFullscreen = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
    this.fullscreenBtn.classList.toggle('is-active', isFullscreen);
    this.fullscreenBtn.setAttribute('aria-pressed', isFullscreen ? 'true' : 'false');
    this.fullscreenBtn.textContent = isFullscreen ? '⛶ Exit Fullscreen' : '⛶ Fullscreen';
  };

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

  private readonly onPrimaryClick = (e: MouseEvent): void => {
    e.stopPropagation();
    if (this.hasSaveState) {
      this.callbacks.onContinue();
    } else {
      this.callbacks.onBeginFresh();
    }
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
    this.callbacks.onNewVoyage();
  };

  private readonly onTitleSettingsClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.openedFromGameplay = false;
    this.photoModeBtn.hidden = true;
    this.returnToTitleBtn.hidden = true;
    this.settingsOpenState = true;
    this.settingsBackdrop.hidden = false;
    this.settingsBackdrop.classList.add('is-open');
    this.settingsBackdrop.setAttribute('aria-hidden', 'false');
    this.callbacks.onSettingsPauseChange(true);
  };

  private readonly onSettingsBackdropPointerDown = (e: PointerEvent): void => {
    if (e.target !== this.settingsBackdrop) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.closeSettings();
  };

  private readonly onCloseSettingsClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.closeSettings();
  };

  private readonly onPhotoModeClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.closeSettings();
    this.callbacks.onEnterPhotoMode();
  };

  private readonly onFullscreenClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.toggleFullscreen();
  };

  private readonly onTimeSegmentClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button[data-time-preset]');
    if (!btn) {
      return;
    }
    e.stopPropagation();
    const preset = btn.dataset.timePreset as TimePreset | undefined;
    if (preset) {
      this.callbacks.onSelectTimePreset(preset);
    }
  };

  private readonly onWeatherSegmentClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button[data-weather-mode]');
    if (!btn) {
      return;
    }
    e.stopPropagation();
    const mode = btn.dataset.weatherMode as WeatherMode | undefined;
    if (mode) {
      this.callbacks.onSelectWeatherMode(mode);
    }
  };

  private readonly onShowFpsClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onToggleShowFps();
  };

  private readonly onCameraModeClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onToggleCameraMode();
  };

  private readonly onCharacterModelClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onToggleCharacterModel();
  };

  private readonly onSensitivityInput = (): void => {
    const val = Number.parseFloat(this.sensitivitySlider.value);
    if (Number.isFinite(val)) {
      const clamped = Math.max(0.5, Math.min(2.0, val));
      this.sensitivityValueEl.textContent = `${clamped.toFixed(2)}x`;
      this.callbacks.onSensitivityChange(clamped);
    }
  };

  private readonly onMusicInput = (): void => {
    const val = Number.parseFloat(this.musicSlider.value);
    if (Number.isFinite(val)) {
      const pct = Math.round(Math.max(0, Math.min(100, val)));
      this.musicValueEl.textContent = `${pct}%`;
      this.callbacks.onMusicVolumeChange(pct / 100);
    }
  };

  private readonly onImportCustomMusicClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.customMusicInput.click();
  };

  private readonly onCustomMusicInputChange = (): void => {
    const file = this.customMusicInput.files?.[0];
    this.customMusicInput.value = '';
    if (file) {
      this.callbacks.onImportCustomMusic(file);
    }
  };

  private readonly onResetCustomMusicClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onResetCustomMusic();
  };

  private readonly onSfxInput = (): void => {
    const val = Number.parseFloat(this.sfxSlider.value);
    if (Number.isFinite(val)) {
      const pct = Math.round(Math.max(0, Math.min(100, val)));
      this.sfxValueEl.textContent = `${pct}%`;
      this.callbacks.onSfxVolumeChange(pct / 100);
    }
  };

  private readonly onSettingsMuteClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.callbacks.onToggleMute();
  };

  private readonly onFxSegmentClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button[data-fx-mode]');
    if (!btn) {
      return;
    }
    e.stopPropagation();
    const mode = btn.dataset.fxMode as FxMode | undefined;
    if (mode) {
      this.callbacks.onSelectFxMode(mode);
    }
  };

  private readonly onReturnToTitleClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.closeSettings();
    this.callbacks.onReturnToTitle();
  };
}
