import * as THREE from 'three';
import type { CollisionWorld } from '../world/CollisionWorld';
import { mergeAndDisposeParts, pushTransformedPart } from '../world/GeometryUtils';
import type { ProceduralTextureLibrary } from '../world/ProceduralTextures';
import {
  PIER_BOUNDS,
  TOWN_ELEVATION,
  getTerrainHeight,
} from '../world/Terrain';
import type { MissionStage } from './SaveSystem';

export type RelayFuseId = 'fuse_town' | 'fuse_valley' | 'fuse_shipwreck';

export interface QuestMarker {
  id: string;
  x: number;
  z: number;
  icon: '⚡' | '🎯';
  label: string;
}

export type MissionActionType =
  | 'collect_fuse'
  | 'restore_power'
  | 'calibrate_lighthouse'
  | 'transmit_rescue'
  | 'board_ferry'
  | 'inspect_locked';

export interface MissionInteractCandidate {
  id: string;
  action: MissionActionType;
  promptText: string;
  isObjective: boolean;
  fuseId?: RelayFuseId;
  lockedMessage?: string;
  distSq: number;
}

interface RelayFuseSpec {
  id: RelayFuseId;
  label: string;
  mapLabel: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface FuseEntry {
  spec: RelayFuseSpec;
  root: THREE.Group;
  cartridgePivot: THREE.Group;
  ringMesh: THREE.Mesh;
  collected: boolean;
  culledOut: boolean;
  phaseOffset: number;
}

const FUSE_INTERACT_DIST_SQ = 2.6 * 2.6;
const TERMINAL_INTERACT_DIST_SQ = 2.9 * 2.9;
const BOARD_FERRY_DIST_SQ = 3.2 * 3.2;
const FUSE_CULL_DIST_SQ = 56 * 56;
const FUSE_ANIMATE_DIST_SQ = 32 * 32;

export const SUBSTATION_POS = {
  x: 9.6,
  y: 2.24,
  z: 9.4,
  interactX: 8.45,
  interactZ: 9.4,
} as const;

export const LIGHTHOUSE_RELAY_POS = {
  x: -142.4,
  z: -43.6,
  yaw: 0.67,
} as const;

export const WATCHTOWER_CONSOLE_POS = {
  x: -9.4,
  z: -147.6,
  yaw: 0,
} as const;

export const PIER_BOARD_POS = {
  x: 0,
  y: PIER_BOUNDS.deckY,
  z: 111.5,
} as const;

function createFusePlacements(): readonly RelayFuseSpec[] {
  return [
    {
      id: 'fuse_town',
      label: 'Relay Fuse (Hardware Porch)',
      mapLabel: 'Town Fuse',
      x: 41.2,
      y: TOWN_ELEVATION,
      z: -6.65,
      yaw: 0.25,
    },
    {
      id: 'fuse_valley',
      label: 'Relay Fuse (Rainforest Trail)',
      mapLabel: 'Valley Fuse',
      x: 126.5,
      y: getTerrainHeight(126.5, -10.2),
      z: -10.2,
      yaw: -0.45,
    },
    {
      id: 'fuse_shipwreck',
      label: 'Relay Fuse (Shipwreck Cargo)',
      mapLabel: 'Cove Fuse',
      x: -115.8,
      y: getTerrainHeight(-115.8, 97.6) + 0.68,
      z: 97.6,
      yaw: 0.9,
    },
  ];
}

export class MissionSystem {
  public readonly root = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly fuseEntries: FuseEntry[] = [];

  private stage: MissionStage = 1;
  private collectedFuseCount = 0;
  private rescueCompleted = false;

  // Substation dynamic parts
  private substationLedMat: THREE.MeshStandardMaterial | null = null;
  private substationHaloMat: THREE.SpriteMaterial | null = null;
  private substationHaloSprite: THREE.Sprite | null = null;
  private substationSocketMat: THREE.MeshStandardMaterial | null = null;
  private substationScreenMat: THREE.MeshStandardMaterial | null = null;
  private breakerPivot: THREE.Group | null = null;
  private breakerAngleCurrent = 2.25;

  // Lighthouse optical relay dynamic parts
  private lighthouseY = 18.0;
  private lighthouseLedMat: THREE.MeshStandardMaterial | null = null;
  private lighthouseHaloMat: THREE.SpriteMaterial | null = null;
  private lighthouseHaloSprite: THREE.Sprite | null = null;
  private lighthouseScreenMat: THREE.MeshStandardMaterial | null = null;
  private lighthouseWheel: THREE.Mesh | null = null;

  // Watchtower radio transmitter dynamic parts
  private watchtowerY = 26.2;
  private watchtowerLedMat: THREE.MeshStandardMaterial | null = null;
  private watchtowerHaloMat: THREE.SpriteMaterial | null = null;
  private watchtowerHaloSprite: THREE.Sprite | null = null;
  private watchtowerScreenMat: THREE.MeshStandardMaterial | null = null;

  // Harbor Pier boarding ring
  private pierBoardRing: THREE.Mesh | null = null;
  private pierBoardRingMat: THREE.MeshBasicMaterial | null = null;

  // Reusable marker & interact candidate buffers (zero per-frame allocations)
  private readonly activeMarkers: QuestMarker[] = [];
  private readonly candidateScratch: MissionInteractCandidate = {
    id: '',
    action: 'collect_fuse',
    promptText: '',
    isObjective: false,
    distSq: 0,
  };

  constructor() {
    this.root.name = 'TengahMissionObjects';
  }

  public init(
    scene: THREE.Scene,
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    this.clearMeshesOnly();
    scene.add(this.root);

    this.buildRelayFuses(textures);
    this.buildTownSubstation(collisionWorld, textures);
    this.buildLighthouseRelayConsole(collisionWorld, textures);
    this.buildWatchtowerConsole(collisionWorld, textures);
    this.buildPierBoardingRing();
  }

  public syncFromState(
    stage: MissionStage,
    collectedFuseIds: ReadonlySet<string>,
    rescueCompleted: boolean,
  ): void {
    this.stage = stage;
    this.collectedFuseCount = collectedFuseIds.size;
    this.rescueCompleted = rescueCompleted;

    for (let i = 0; i < this.fuseEntries.length; i += 1) {
      const entry = this.fuseEntries[i];
      const collected = collectedFuseIds.has(entry.spec.id);
      entry.collected = collected;
      entry.root.visible = !collected && !entry.culledOut;
    }

    // Rebuild quest markers (only on state transition)
    this.activeMarkers.length = 0;
    if (stage === 1) {
      for (let i = 0; i < this.fuseEntries.length; i += 1) {
        const entry = this.fuseEntries[i];
        if (!entry.collected) {
          this.activeMarkers.push({
            id: `quest_${entry.spec.id}`,
            x: entry.spec.x,
            z: entry.spec.z,
            icon: '⚡',
            label: entry.spec.mapLabel,
          });
        }
      }
    } else if (stage === 2) {
      this.activeMarkers.push({
        id: 'quest_substation',
        x: SUBSTATION_POS.x,
        z: SUBSTATION_POS.z,
        icon: '⚡',
        label: 'Substation',
      });
    } else if (stage === 3) {
      this.activeMarkers.push({
        id: 'quest_lighthouse',
        x: LIGHTHOUSE_RELAY_POS.x,
        z: LIGHTHOUSE_RELAY_POS.z,
        icon: '🎯',
        label: 'Lighthouse Relay',
      });
    } else if (stage === 4) {
      this.activeMarkers.push({
        id: 'quest_watchtower',
        x: WATCHTOWER_CONSOLE_POS.x,
        z: WATCHTOWER_CONSOLE_POS.z,
        icon: '🎯',
        label: 'Watchtower',
      });
    } else if (!rescueCompleted) {
      this.activeMarkers.push({
        id: 'quest_pier',
        x: PIER_BOARD_POS.x,
        z: PIER_BOARD_POS.z,
        icon: '🎯',
        label: 'MV Merlion',
      });
    }
  }

  public getActiveMarkers(): readonly QuestMarker[] {
    return this.activeMarkers;
  }

  public isPostGameFreeRoam(): boolean {
    return this.stage >= 5 && this.rescueCompleted;
  }

  public getObjectiveText(ferryDocked: boolean): string {
    if (this.stage === 1) {
      return `⚡ Collect 3 Relay Fuses — ${this.collectedFuseCount}/3`;
    }
    if (this.stage === 2) {
      return '⚡ Restore Power at Town Substation';
    }
    if (this.stage === 3) {
      return '🎯 Calibrate Lighthouse Optical Relay';
    }
    if (this.stage === 4) {
      return '🎯 Transmit All-Clear at Radio Watchtower';
    }
    if (!ferryDocked) {
      return '🚢 MV Merlion Inbound — Head to Harbor Pier';
    }
    if (!this.rescueCompleted) {
      return '🚢 Board MV Merlion at Harbor Pier';
    }
    return '🏝️ Island Restored — Free-Roam Mode';
  }

  public update(
    deltaSeconds: number,
    elapsedSeconds: number,
    playerPos: THREE.Vector3,
    ferryDocked: boolean,
  ): MissionInteractCandidate | null {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const chestY = py + 0.9;

    // 1. Update Substation LED & Breaker Lever
    const substationOnline = this.stage >= 3;
    const targetBreakerAngle = substationOnline ? 0.52 : 2.25;
    this.breakerAngleCurrent = THREE.MathUtils.damp(
      this.breakerAngleCurrent,
      targetBreakerAngle,
      9.0,
      dt,
    );
    if (this.breakerPivot) {
      this.breakerPivot.rotation.z = this.breakerAngleCurrent;
    }

    if (this.substationLedMat && this.substationHaloMat && this.substationHaloSprite) {
      if (substationOnline) {
        this.substationLedMat.color.setHex(0x4dff9e);
        this.substationLedMat.emissive.setHex(0x1ee876);
        this.substationLedMat.emissiveIntensity = 2.6 + 0.35 * Math.sin(elapsedSeconds * 3.0);
        this.substationHaloMat.color.setHex(0x2ef58c);
        this.substationHaloMat.opacity = 0.72;
        this.substationHaloSprite.visible = true;
      } else {
        const blink = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(elapsedSeconds * 5.2), 2.0);
        this.substationLedMat.color.setHex(0x5c1818);
        this.substationLedMat.emissive.setHex(0xff2b1e);
        this.substationLedMat.emissiveIntensity = 0.35 + blink * 2.8;
        this.substationHaloMat.color.setHex(0xff3824);
        this.substationHaloMat.opacity = 0.16 + blink * 0.68;
        this.substationHaloSprite.visible = true;
      }
    }
    if (this.substationSocketMat) {
      this.substationSocketMat.emissiveIntensity = substationOnline
        ? 1.9
        : this.stage === 2
          ? 0.45
          : 0.05;
    }
    if (this.substationScreenMat) {
      this.substationScreenMat.emissive.setHex(substationOnline ? 0x2de89a : 0xff7a30);
      this.substationScreenMat.emissiveIntensity = substationOnline ? 1.5 : 0.55;
    }

    // 2. Update Lighthouse Optical Relay Console LED & Wheel
    if (this.lighthouseLedMat && this.lighthouseHaloMat && this.lighthouseHaloSprite) {
      if (this.stage >= 4) {
        this.lighthouseLedMat.color.setHex(0x8cfaff);
        this.lighthouseLedMat.emissive.setHex(0x36f0d8);
        this.lighthouseLedMat.emissiveIntensity = 2.6;
        this.lighthouseHaloMat.color.setHex(0x46f5df);
        this.lighthouseHaloMat.opacity = 0.74;
        this.lighthouseHaloSprite.visible = true;
      } else if (this.stage === 3) {
        const pulse = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(elapsedSeconds * 5.4));
        this.lighthouseLedMat.color.setHex(0x66e8ff);
        this.lighthouseLedMat.emissive.setHex(0xffba38);
        this.lighthouseLedMat.emissiveIntensity = 0.7 + pulse * 2.4;
        this.lighthouseHaloMat.color.setHex(0xffc952);
        this.lighthouseHaloMat.opacity = 0.28 + pulse * 0.6;
        this.lighthouseHaloSprite.visible = true;
      } else {
        this.lighthouseLedMat.color.setHex(0x3b1818);
        this.lighthouseLedMat.emissive.setHex(0xbf241b);
        this.lighthouseLedMat.emissiveIntensity = 0.45;
        this.lighthouseHaloMat.color.setHex(0xff3024);
        this.lighthouseHaloMat.opacity = 0.22;
        this.lighthouseHaloSprite.visible = true;
      }
    }
    if (this.lighthouseScreenMat) {
      this.lighthouseScreenMat.emissive.setHex(
        this.stage >= 4 ? 0x42f5d8 : this.stage === 3 ? 0xffbf48 : 0x522018,
      );
      this.lighthouseScreenMat.emissiveIntensity =
        this.stage >= 4 ? 1.65 : this.stage === 3 ? 0.95 : 0.22;
    }
    if (this.lighthouseWheel && this.stage >= 4) {
      this.lighthouseWheel.rotation.z += dt * 0.6;
    }

    // 3. Update Radio Watchtower Console LED
    if (this.watchtowerLedMat && this.watchtowerHaloMat && this.watchtowerHaloSprite) {
      if (this.stage >= 5) {
        const txPulse = 0.65 + 0.35 * Math.sin(elapsedSeconds * 5.0);
        this.watchtowerLedMat.color.setHex(0x7effd8);
        this.watchtowerLedMat.emissive.setHex(0x2ff2a8);
        this.watchtowerLedMat.emissiveIntensity = 2.2 * txPulse;
        this.watchtowerHaloMat.color.setHex(0x46f5c2);
        this.watchtowerHaloMat.opacity = 0.72 * txPulse;
        this.watchtowerHaloSprite.visible = true;
      } else if (this.stage === 4) {
        const pulse = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(elapsedSeconds * 5.6));
        this.watchtowerLedMat.color.setHex(0xffd066);
        this.watchtowerLedMat.emissive.setHex(0xffa42e);
        this.watchtowerLedMat.emissiveIntensity = 0.7 + pulse * 2.5;
        this.watchtowerHaloMat.color.setHex(0xffb848);
        this.watchtowerHaloMat.opacity = 0.28 + pulse * 0.62;
        this.watchtowerHaloSprite.visible = true;
      } else {
        this.watchtowerLedMat.color.setHex(0x3b1818);
        this.watchtowerLedMat.emissive.setHex(0xbf241b);
        this.watchtowerLedMat.emissiveIntensity = 0.45;
        this.watchtowerHaloMat.color.setHex(0xff3024);
        this.watchtowerHaloMat.opacity = 0.22;
        this.watchtowerHaloSprite.visible = true;
      }
    }
    if (this.watchtowerScreenMat) {
      this.watchtowerScreenMat.emissive.setHex(
        this.stage >= 5 ? 0x3ef2b2 : this.stage === 4 ? 0xffb342 : 0x4d1d16,
      );
      this.watchtowerScreenMat.emissiveIntensity =
        this.stage >= 5 ? 1.65 : this.stage === 4 ? 0.95 : 0.22;
    }

    // 4. Update Pier Boarding Beacon Ring
    if (this.pierBoardRing && this.pierBoardRingMat) {
      const showRing = this.stage >= 5 && ferryDocked;
      this.pierBoardRing.visible = showRing;
      if (showRing) {
        const pulse = 0.75 + 0.25 * Math.sin(elapsedSeconds * 3.6);
        this.pierBoardRingMat.opacity = (this.rescueCompleted ? 0.36 : 0.78) * pulse;
        const sc = 0.96 + 0.08 * Math.sin(elapsedSeconds * 3.0);
        this.pierBoardRing.scale.setScalar(sc);
      }
    }

    // 5. Update 3D Relay Fuses & Find Nearest Interactable Candidate
    let hasCandidate = false;
    let bestDistSq = Infinity;

    for (let i = 0; i < this.fuseEntries.length; i += 1) {
      const entry = this.fuseEntries[i];
      if (entry.collected) {
        continue;
      }

      const dx = entry.spec.x - px;
      const dz = entry.spec.z - pz;
      const horizDistSq = dx * dx + dz * dz;

      const shouldCull = horizDistSq > FUSE_CULL_DIST_SQ;
      if (shouldCull !== entry.culledOut) {
        entry.culledOut = shouldCull;
        entry.root.visible = !shouldCull;
      }
      if (shouldCull) {
        continue;
      }

      if (horizDistSq <= FUSE_ANIMATE_DIST_SQ) {
        entry.cartridgePivot.position.y =
          0.22 + Math.sin(elapsedSeconds * 2.8 + entry.phaseOffset) * 0.035;
        entry.cartridgePivot.rotation.y =
          entry.spec.yaw + elapsedSeconds * 1.15 + entry.phaseOffset;
        const ringPulse = 0.94 + 0.08 * Math.sin(elapsedSeconds * 3.6 + entry.phaseOffset);
        entry.ringMesh.scale.setScalar(ringPulse);
      }

      if (
        horizDistSq <= FUSE_INTERACT_DIST_SQ &&
        Math.abs(entry.spec.y - chestY) <= 2.3 &&
        horizDistSq < bestDistSq
      ) {
        bestDistSq = horizDistSq;
        hasCandidate = true;
        this.candidateScratch.id = entry.spec.id;
        this.candidateScratch.action = 'collect_fuse';
        this.candidateScratch.promptText = `⚡ PICK UP: ${entry.spec.label}`;
        this.candidateScratch.isObjective = true;
        this.candidateScratch.fuseId = entry.spec.id;
        this.candidateScratch.lockedMessage = undefined;
        this.candidateScratch.distSq = horizDistSq;
      }
    }

    // Check Town Substation interaction
    if (this.stage < 3) {
      const dx = SUBSTATION_POS.interactX - px;
      const dz = SUBSTATION_POS.interactZ - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq <= TERMINAL_INTERACT_DIST_SQ && Math.abs(SUBSTATION_POS.y - chestY) <= 2.4 && dSq < bestDistSq) {
        bestDistSq = dSq;
        hasCandidate = true;
        this.candidateScratch.id = 'terminal_substation';
        this.candidateScratch.fuseId = undefined;
        this.candidateScratch.distSq = dSq;
        if (this.stage === 2) {
          this.candidateScratch.action = 'restore_power';
          this.candidateScratch.promptText = '✋ RESTORE TOWN POWER';
          this.candidateScratch.isObjective = true;
          this.candidateScratch.lockedMessage = undefined;
        } else {
          this.candidateScratch.action = 'inspect_locked';
          this.candidateScratch.promptText = `⚡ SUBSTATION (${this.collectedFuseCount}/3 FUSES)`;
          this.candidateScratch.isObjective = false;
          this.candidateScratch.lockedMessage = `⚡ Collect all 3 Relay Fuses (${this.collectedFuseCount}/3) to restore Town Substation power.`;
        }
      }
    }

    // Check Lighthouse Optical Relay interaction
    if (this.stage < 4) {
      const dx = LIGHTHOUSE_RELAY_POS.x - px;
      const dz = LIGHTHOUSE_RELAY_POS.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq <= TERMINAL_INTERACT_DIST_SQ && Math.abs(this.lighthouseY - chestY) <= 2.5 && dSq < bestDistSq) {
        bestDistSq = dSq;
        hasCandidate = true;
        this.candidateScratch.id = 'terminal_lighthouse';
        this.candidateScratch.fuseId = undefined;
        this.candidateScratch.distSq = dSq;
        if (this.stage === 3) {
          this.candidateScratch.action = 'calibrate_lighthouse';
          this.candidateScratch.promptText = '✋ CALIBRATE LIGHTHOUSE';
          this.candidateScratch.isObjective = true;
          this.candidateScratch.lockedMessage = undefined;
        } else {
          this.candidateScratch.action = 'inspect_locked';
          this.candidateScratch.promptText = '🔦 LIGHTHOUSE RELAY (OFFLINE)';
          this.candidateScratch.isObjective = false;
          this.candidateScratch.lockedMessage =
            '⚡ Restore Town Substation power first before calibrating the Lighthouse Optical Relay.';
        }
      }
    }

    // Check Radio Watchtower Transmitter interaction
    if (this.stage < 5) {
      const dx = WATCHTOWER_CONSOLE_POS.x - px;
      const dz = WATCHTOWER_CONSOLE_POS.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq <= TERMINAL_INTERACT_DIST_SQ && Math.abs(this.watchtowerY - chestY) <= 2.5 && dSq < bestDistSq) {
        bestDistSq = dSq;
        hasCandidate = true;
        this.candidateScratch.id = 'terminal_watchtower';
        this.candidateScratch.fuseId = undefined;
        this.candidateScratch.distSq = dSq;
        if (this.stage === 4) {
          this.candidateScratch.action = 'transmit_rescue';
          this.candidateScratch.promptText = '✋ TRANSMIT RESCUE SIGNAL';
          this.candidateScratch.isObjective = true;
          this.candidateScratch.lockedMessage = undefined;
        } else {
          this.candidateScratch.action = 'inspect_locked';
          this.candidateScratch.promptText = '📡 RADIO CONSOLE (OFFLINE)';
          this.candidateScratch.isObjective = false;
          this.candidateScratch.lockedMessage =
            '🔦 Restore Town Power and calibrate the Lighthouse Optical Relay before transmitting.';
        }
      }
    }

    // Check Harbor Pier MV Merlion Boarding interaction
    if (this.stage >= 5 && ferryDocked && py >= 1.0) {
      const dx = PIER_BOARD_POS.x - px;
      const dz = PIER_BOARD_POS.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq <= BOARD_FERRY_DIST_SQ && dSq < bestDistSq) {
        bestDistSq = dSq;
        hasCandidate = true;
        this.candidateScratch.id = 'board_mv_merlion';
        this.candidateScratch.action = 'board_ferry';
        this.candidateScratch.promptText = '✋ BOARD MV MERLION';
        this.candidateScratch.isObjective = !this.rescueCompleted;
        this.candidateScratch.fuseId = undefined;
        this.candidateScratch.lockedMessage = undefined;
        this.candidateScratch.distSq = dSq;
      }
    }

    return hasCandidate ? this.candidateScratch : null;
  }

  public dispose(): void {
    this.clearMeshesOnly();
    this.activeMarkers.length = 0;
  }

  private clearMeshesOnly(): void {
    this.root.removeFromParent();
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i += 1) {
      this.materials[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.fuseEntries.length = 0;

    this.substationLedMat = null;
    this.substationHaloMat = null;
    this.substationHaloSprite = null;
    this.substationSocketMat = null;
    this.substationScreenMat = null;
    this.breakerPivot = null;

    this.lighthouseLedMat = null;
    this.lighthouseHaloMat = null;
    this.lighthouseHaloSprite = null;
    this.lighthouseScreenMat = null;
    this.lighthouseWheel = null;

    this.watchtowerLedMat = null;
    this.watchtowerHaloMat = null;
    this.watchtowerHaloSprite = null;
    this.watchtowerScreenMat = null;

    this.pierBoardRing = null;
    this.pierBoardRingMat = null;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private buildRelayFuses(textures: ProceduralTextureLibrary): void {
    const cradleGeo = this.trackGeo(new THREE.BoxGeometry(0.46, 0.045, 0.24));
    const coreGeo = this.trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 0.3, 12));
    coreGeo.rotateZ(Math.PI / 2);
    const capGeo = this.trackGeo(new THREE.CylinderGeometry(0.082, 0.082, 0.085, 12));
    capGeo.rotateZ(Math.PI / 2);
    const ringBandGeo = this.trackGeo(new THREE.TorusGeometry(0.078, 0.014, 6, 14));
    ringBandGeo.rotateY(Math.PI / 2);
    const groundRingGeo = this.trackGeo(new THREE.RingGeometry(0.26, 0.36, 24));
    groundRingGeo.rotateX(-Math.PI / 2);

    const cradleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2a313a,
        roughness: 0.56,
        metalness: 0.45,
      }),
    );
    const coreCyanMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8ef7ff,
        emissive: 0x26e5ff,
        emissiveIntensity: 2.35,
        roughness: 0.18,
      }),
    );
    const capCopperMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9863c,
        emissive: 0x70390a,
        emissiveIntensity: 0.4,
        roughness: 0.34,
        metalness: 0.72,
      }),
    );
    const amberCollarMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd268,
        emissive: 0xffa62e,
        emissiveIntensity: 1.85,
        roughness: 0.25,
      }),
    );
    const groundRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x52f0ff,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    const fuseHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0x58ecff,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    const specs = createFusePlacements();
    for (let i = 0; i < specs.length; i += 1) {
      const s = specs[i];
      const outer = new THREE.Group();
      outer.name = `RelayFuse_${s.id}`;
      outer.position.set(s.x, s.y, s.z);

      const cradle = new THREE.Mesh(cradleGeo, cradleMat);
      cradle.position.y = 0.022;
      cradle.rotation.y = s.yaw;
      outer.add(cradle);

      const ringMesh = new THREE.Mesh(groundRingGeo, groundRingMat);
      ringMesh.position.y = 0.025;
      ringMesh.renderOrder = 10;
      outer.add(ringMesh);

      const cartridgePivot = new THREE.Group();
      cartridgePivot.position.y = 0.22;
      cartridgePivot.rotation.y = s.yaw;

      const core = new THREE.Mesh(coreGeo, coreCyanMat);
      const capLeft = new THREE.Mesh(capGeo, capCopperMat);
      capLeft.position.x = -0.175;
      const capRight = new THREE.Mesh(capGeo, capCopperMat);
      capRight.position.x = 0.175;
      const collarL = new THREE.Mesh(ringBandGeo, amberCollarMat);
      collarL.position.x = -0.09;
      const collarR = new THREE.Mesh(ringBandGeo, amberCollarMat);
      collarR.position.x = 0.09;

      const halo = new THREE.Sprite(fuseHaloMat);
      halo.scale.set(1.25, 1.25, 1);
      halo.renderOrder = 12;
      halo.frustumCulled = false;

      cartridgePivot.add(core, capLeft, capRight, collarL, collarR, halo);
      outer.add(cartridgePivot);
      this.root.add(outer);

      this.fuseEntries.push({
        spec: s,
        root: outer,
        cartridgePivot,
        ringMesh,
        collected: false,
        culledOut: false,
        phaseOffset: i * 1.4,
      });
    }
  }

  private buildTownSubstation(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const sx = SUBSTATION_POS.x;
    const sy = SUBSTATION_POS.y;
    const sz = SUBSTATION_POS.z;

    const group = new THREE.Group();
    group.name = 'TownElectricalSubstation';

    const concreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa8a399,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
      }),
    );
    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b4854,
        roughness: 0.56,
        metalness: 0.45,
      }),
    );
    const darkMetalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x20252b,
        roughness: 0.62,
        metalness: 0.5,
      }),
    );
    const hazardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd99b26,
        roughness: 0.58,
        metalness: 0.12,
      }),
    );
    const ceramicMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2b9aa,
        roughness: 0.35,
      }),
    );

    this.substationSocketMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x62d9eb,
        emissive: 0x2ce0ff,
        emissiveIntensity: 0.05,
        roughness: 0.25,
      }),
    );
    this.substationScreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x162426,
        emissive: 0xff7a30,
        emissiveIntensity: 0.55,
        roughness: 0.25,
      }),
    );
    this.substationLedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c1818,
        emissive: 0xff2b1e,
        emissiveIntensity: 1.8,
        roughness: 0.2,
      }),
    );
    this.substationHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xff3824,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    // Concrete courtyard pad flush with Void-Deck Plaza deck (y = 2.24)
    const padGeo = this.trackGeo(new THREE.BoxGeometry(5.4, 0.56, 5.4));
    const padMesh = new THREE.Mesh(padGeo, concreteMat);
    padMesh.position.set(9.1, sy - 0.28, 9.1);
    padMesh.receiveShadow = true;
    group.add(padMesh);

    const dummy = new THREE.Object3D();
    const steelParts: THREE.BufferGeometry[] = [];
    const darkParts: THREE.BufferGeometry[] = [];
    const ceramicParts: THREE.BufferGeometry[] = [];

    const addPart = (
      bucket: THREE.BufferGeometry[],
      geo: THREE.BufferGeometry,
      x: number,
      y: number,
      z: number,
    ): void => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pushTransformedPart(bucket, geo, dummy.matrix);
      geo.dispose();
    };

    // Main transformer cabinet & rain hood
    addPart(steelParts, new THREE.BoxGeometry(1.42, 2.04, 2.32), sx, sy + 1.02, sz);
    addPart(darkParts, new THREE.BoxGeometry(1.56, 0.14, 2.46), sx, sy + 2.08, sz);

    // Side cooling radiator fins
    for (let f = 0; f < 4; f += 1) {
      const fz = sz - 0.72 + f * 0.48;
      addPart(darkParts, new THREE.BoxGeometry(0.14, 1.35, 0.08), sx + 0.76, sy + 1.05, fz);
    }

    // 3 Rooftop Ceramic Insulator Bushings + Jumper Bars
    for (let b = -1; b <= 1; b += 1) {
      const bz = sz + b * 0.62;
      addPart(ceramicParts, new THREE.CylinderGeometry(0.11, 0.14, 0.48, 8), sx, sy + 2.38, bz);
      addPart(darkParts, new THREE.CylinderGeometry(0.03, 0.03, 0.24, 6), sx, sy + 2.7, bz);
    }

    // Hazard stripe at cabinet base
    const hazardGeo = this.trackGeo(new THREE.BoxGeometry(1.46, 0.18, 2.36));
    const hazardMesh = new THREE.Mesh(hazardGeo, hazardMat);
    hazardMesh.position.set(sx, sy + 0.11, sz);
    group.add(hazardMesh);

    const steelMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(steelParts, { keepUv: true })),
      steelMat,
    );
    steelMesh.castShadow = true;
    steelMesh.receiveShadow = true;
    group.add(steelMesh);

    const darkMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(darkParts, { keepUv: false })),
      darkMetalMat,
    );
    darkMesh.castShadow = true;
    group.add(darkMesh);

    const ceramicMesh = new THREE.Mesh(
      this.trackGeo(mergeAndDisposeParts(ceramicParts, { keepUv: false })),
      ceramicMat,
    );
    ceramicMesh.castShadow = true;
    group.add(ceramicMesh);

    // West front control panel facing player approach (sx - 0.72)
    const screenGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.42, 0.56));
    const screen = new THREE.Mesh(screenGeo, this.substationScreenMat);
    screen.position.set(sx - 0.72, sy + 1.38, sz - 0.46);
    group.add(screen);

    // 3 Relay Fuse Bay Slots on West Panel
    const slotGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 8));
    slotGeo.rotateZ(Math.PI / 2);
    for (let s = -1; s <= 1; s += 1) {
      const slot = new THREE.Mesh(slotGeo, this.substationSocketMat);
      slot.position.set(sx - 0.72, sy + 1.38, sz + 0.44 + s * 0.22);
      group.add(slot);
    }

    // Heavy Mechanical Breaker Handle Lever (animates upward on restore!)
    this.breakerPivot = new THREE.Group();
    this.breakerPivot.position.set(sx - 0.74, sy + 0.92, sz - 0.02);
    this.breakerPivot.rotation.z = this.breakerAngleCurrent;
    const armGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.42, 0.08));
    const arm = new THREE.Mesh(armGeo, darkMetalMat);
    arm.position.set(-0.08, 0.2, 0);
    const gripGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.045, 0.24, 8));
    gripGeo.rotateX(Math.PI / 2);
    const grip = new THREE.Mesh(gripGeo, hazardMat);
    grip.position.set(-0.14, 0.4, 0);
    this.breakerPivot.add(arm, grip);
    group.add(this.breakerPivot);

    // Status LED Dome + Additive Halo on Cabinet Top Mast
    const ledGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 10, 8));
    const led = new THREE.Mesh(ledGeo, this.substationLedMat);
    led.position.set(sx - 0.58, sy + 2.24, sz);
    group.add(led);

    this.substationHaloSprite = new THREE.Sprite(this.substationHaloMat);
    this.substationHaloSprite.position.set(sx - 0.58, sy + 2.24, sz);
    this.substationHaloSprite.scale.set(2.2, 2.2, 1);
    this.substationHaloSprite.renderOrder = 12;
    this.substationHaloSprite.frustumCulled = false;
    group.add(this.substationHaloSprite);

    collisionWorld.addBox(sx, sz, 1.55, 2.55, 0);
    collisionWorld.addCameraBox(sx - 0.85, sy, sz - 1.35, sx + 0.85, sy + 2.6, sz + 1.35);

    this.root.add(group);
  }

  private buildLighthouseRelayConsole(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const cx = LIGHTHOUSE_RELAY_POS.x;
    const cz = LIGHTHOUSE_RELAY_POS.z;
    const cy = getTerrainHeight(cx, cz);
    this.lighthouseY = cy;
    const yaw = LIGHTHOUSE_RELAY_POS.yaw;

    const consoleGroup = new THREE.Group();
    consoleGroup.name = 'LighthouseOpticalRelayConsole';
    consoleGroup.position.set(cx, cy, cz);
    consoleGroup.rotation.y = yaw;

    const plinthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x868178,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
      }),
    );
    const bodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2f4e52,
        roughness: 0.54,
        metalness: 0.42,
      }),
    );
    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd1a24e,
        roughness: 0.36,
        metalness: 0.68,
      }),
    );

    this.lighthouseScreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x162228,
        emissive: 0x522018,
        emissiveIntensity: 0.22,
        roughness: 0.25,
      }),
    );
    this.lighthouseLedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b1818,
        emissive: 0xbf241b,
        emissiveIntensity: 0.45,
        roughness: 0.2,
      }),
    );
    this.lighthouseHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xff3024,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    const plinthGeo = this.trackGeo(new THREE.BoxGeometry(1.45, 1.4, 1.05));
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(0, -0.65, 0);
    plinth.receiveShadow = true;
    consoleGroup.add(plinth);

    const pedestalGeo = this.trackGeo(new THREE.BoxGeometry(1.06, 1.12, 0.72));
    const pedestal = new THREE.Mesh(pedestalGeo, bodyMat);
    pedestal.position.set(0, 0.58, 0);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    consoleGroup.add(pedestal);

    const hoodGeo = this.trackGeo(new THREE.BoxGeometry(1.12, 0.22, 0.8));
    const hood = new THREE.Mesh(hoodGeo, bodyMat);
    hood.position.set(0, 1.18, 0.04);
    hood.rotation.x = 0.28;
    hood.castShadow = true;
    consoleGroup.add(hood);

    const screenGeo = this.trackGeo(new THREE.BoxGeometry(0.68, 0.28, 0.06));
    const screen = new THREE.Mesh(screenGeo, this.lighthouseScreenMat);
    screen.position.set(-0.14, 1.18, 0.22);
    screen.rotation.x = -0.95;
    consoleGroup.add(screen);

    const wheelGeo = this.trackGeo(new THREE.TorusGeometry(0.14, 0.028, 7, 14));
    this.lighthouseWheel = new THREE.Mesh(wheelGeo, brassMat);
    this.lighthouseWheel.position.set(0.32, 1.18, 0.24);
    this.lighthouseWheel.rotation.x = -0.95;
    consoleGroup.add(this.lighthouseWheel);

    const prismMastGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.065, 0.65, 8));
    const prismMast = new THREE.Mesh(prismMastGeo, bodyMat);
    prismMast.position.set(0.34, 1.56, -0.18);
    consoleGroup.add(prismMast);

    const ledGeo = this.trackGeo(new THREE.SphereGeometry(0.11, 10, 8));
    const led = new THREE.Mesh(ledGeo, this.lighthouseLedMat);
    led.position.set(0.34, 1.94, -0.18);
    consoleGroup.add(led);

    this.lighthouseHaloSprite = new THREE.Sprite(this.lighthouseHaloMat);
    this.lighthouseHaloSprite.position.set(0.34, 1.94, -0.18);
    this.lighthouseHaloSprite.scale.set(1.8, 1.8, 1);
    this.lighthouseHaloSprite.renderOrder = 12;
    this.lighthouseHaloSprite.frustumCulled = false;
    consoleGroup.add(this.lighthouseHaloSprite);

    collisionWorld.addBox(cx, cz, 1.3, 0.95, yaw);
    collisionWorld.addCameraBox(cx - 0.8, cy, cz - 0.8, cx + 0.8, cy + 2.1, cz + 0.8);

    this.root.add(consoleGroup);
  }

  private buildWatchtowerConsole(
    collisionWorld: CollisionWorld,
    textures: ProceduralTextureLibrary,
  ): void {
    const cx = WATCHTOWER_CONSOLE_POS.x;
    const cz = WATCHTOWER_CONSOLE_POS.z;
    const cy = getTerrainHeight(cx, cz);
    this.watchtowerY = cy;
    const yaw = WATCHTOWER_CONSOLE_POS.yaw;

    const consoleGroup = new THREE.Group();
    consoleGroup.name = 'RadioWatchtowerTransmitterConsole';
    consoleGroup.position.set(cx, cy, cz);
    consoleGroup.rotation.y = yaw;

    const plinthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9c968b,
        map: textures.sidewalk.map,
        roughnessMap: textures.sidewalk.roughnessMap,
        roughness: 1.0,
      }),
    );
    const cabinetMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x454d54,
        roughness: 0.56,
        metalness: 0.48,
      }),
    );
    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7b838c,
        roughness: 0.45,
        metalness: 0.58,
      }),
    );

    this.watchtowerScreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x162228,
        emissive: 0x4d1d16,
        emissiveIntensity: 0.22,
        roughness: 0.25,
      }),
    );
    this.watchtowerLedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b1818,
        emissive: 0xbf241b,
        emissiveIntensity: 0.45,
        roughness: 0.2,
      }),
    );
    this.watchtowerHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: textures.radialGlow,
        color: 0xff3024,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    const plinthGeo = this.trackGeo(new THREE.BoxGeometry(1.55, 1.4, 1.05));
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(0, -0.65, 0);
    plinth.receiveShadow = true;
    consoleGroup.add(plinth);

    const cabinetGeo = this.trackGeo(new THREE.BoxGeometry(1.25, 1.24, 0.72));
    const cabinet = new THREE.Mesh(cabinetGeo, cabinetMat);
    cabinet.position.set(0, 0.64, 0);
    cabinet.castShadow = true;
    cabinet.receiveShadow = true;
    consoleGroup.add(cabinet);

    const deskGeo = this.trackGeo(new THREE.BoxGeometry(1.28, 0.16, 0.48));
    const desk = new THREE.Mesh(deskGeo, steelMat);
    desk.position.set(0, 1.04, 0.34);
    desk.rotation.x = 0.22;
    consoleGroup.add(desk);

    const screenGeo = this.trackGeo(new THREE.BoxGeometry(0.76, 0.36, 0.06));
    const screen = new THREE.Mesh(screenGeo, this.watchtowerScreenMat);
    screen.position.set(-0.14, 1.26, 0.24);
    screen.rotation.x = -0.35;
    consoleGroup.add(screen);

    // Twin radio whip antennas + top uplink dish
    const whipGeo = this.trackGeo(new THREE.CylinderGeometry(0.018, 0.032, 1.35, 6));
    for (const ax of [-0.46, 0.46]) {
      const whip = new THREE.Mesh(whipGeo, steelMat);
      whip.position.set(ax, 1.88, -0.2);
      consoleGroup.add(whip);
    }

    const dishGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.1, 0.16, 10));
    dishGeo.rotateX(Math.PI / 2);
    const dish = new THREE.Mesh(dishGeo, steelMat);
    dish.position.set(0.36, 1.48, -0.08);
    dish.rotation.x = -0.25;
    consoleGroup.add(dish);

    const ledGeo = this.trackGeo(new THREE.SphereGeometry(0.11, 10, 8));
    const led = new THREE.Mesh(ledGeo, this.watchtowerLedMat);
    led.position.set(-0.46, 2.58, -0.2);
    consoleGroup.add(led);

    this.watchtowerHaloSprite = new THREE.Sprite(this.watchtowerHaloMat);
    this.watchtowerHaloSprite.position.set(-0.46, 2.58, -0.2);
    this.watchtowerHaloSprite.scale.set(1.9, 1.9, 1);
    this.watchtowerHaloSprite.renderOrder = 12;
    this.watchtowerHaloSprite.frustumCulled = false;
    consoleGroup.add(this.watchtowerHaloSprite);

    collisionWorld.addBox(cx, cz, 1.45, 0.95, yaw);
    collisionWorld.addCameraBox(cx - 0.85, cy, cz - 0.75, cx + 0.85, cy + 2.2, cz + 0.75);

    this.root.add(consoleGroup);
  }

  private buildPierBoardingRing(): void {
    const ringGeo = this.trackGeo(new THREE.RingGeometry(0.58, 0.78, 32));
    ringGeo.rotateX(-Math.PI / 2);
    this.pierBoardRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x7ef2d4,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    this.pierBoardRing = new THREE.Mesh(ringGeo, this.pierBoardRingMat);
    this.pierBoardRing.name = 'PierMerlionBoardingRing';
    this.pierBoardRing.position.set(PIER_BOARD_POS.x, PIER_BOARD_POS.y + 0.03, PIER_BOARD_POS.z);
    this.pierBoardRing.renderOrder = 11;
    this.pierBoardRing.visible = false;
    this.root.add(this.pierBoardRing);
  }
}
