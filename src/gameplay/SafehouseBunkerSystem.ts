import * as THREE from 'three';
import { SIGNAL_BUNKER_POS } from '../world/Terrain';
import {
  BUNKER_ARCHIVE_TERMINAL_POS,
  BUNKER_DOOR_INTERACT_POS,
} from '../world/SignalBunker';
import {
  SAFEHOUSE_BED_POS,
  SAFEHOUSE_KEYCARD_POS,
  SAFEHOUSE_SWITCH_POS,
} from '../world/WestGuesthouseSafehouse';
import {
  CLINIC_EXAM_BED_POS,
  CLINIC_MEDICAL_LOG_POS,
} from '../world/TengahClinic';
import type { SurvivalState } from './SurvivalState';

export type StructureInteractAction =
  | 'pickup_bunker_keycard'
  | 'toggle_safehouse_lights'
  | 'sleep_safehouse_bed'
  | 'rest_clinic_bed'
  | 'read_clinic_log'
  | 'bunker_door_locked'
  | 'unlock_bunker_door'
  | 'read_bunker_archive';

export interface StructureInteractTarget {
  id: string;
  action: StructureInteractAction;
  promptText: string;
  styleKind: 'mission' | 'note' | 'campfire' | 'locked';
}

export interface StructureCheckResult {
  interact: StructureInteractTarget | null;
  newlyDiscoveredBunker: boolean;
}

const BUNKER_DISCOVER_RADIUS_SQ = 20.0 * 20.0;
const KEYCARD_RANGE_SQ = 2.4 * 2.4;
const SWITCH_RANGE_SQ = 2.15 * 2.15;
const BED_RANGE_SQ = 2.35 * 2.35;
const CLINIC_BED_RANGE_SQ = 2.45 * 2.45;
const CLINIC_LOG_RANGE_SQ = 2.35 * 2.35;
const DOOR_RANGE_SQ = 2.8 * 2.8;
const ARCHIVE_RANGE_SQ = 2.4 * 2.4;

export class SafehouseBunkerSystem {
  private readonly targetScratch: StructureInteractTarget = {
    id: '',
    action: 'pickup_bunker_keycard',
    promptText: '',
    styleKind: 'mission',
  };

  private readonly resultScratch: StructureCheckResult = {
    interact: null,
    newlyDiscoveredBunker: false,
  };

  public update(playerPos: THREE.Vector3, state: SurvivalState): StructureCheckResult {
    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;

    let newlyDiscoveredBunker = false;
    if (!state.bunkerDiscovered) {
      const bdx = px - SIGNAL_BUNKER_POS.x;
      const bdz = pz - SIGNAL_BUNKER_POS.z;
      if (bdx * bdx + bdz * bdz <= BUNKER_DISCOVER_RADIUS_SQ) {
        newlyDiscoveredBunker = true;
      }
    }

    this.resultScratch.newlyDiscoveredBunker = newlyDiscoveredBunker;
    this.resultScratch.interact = null;

    // 1. 1st-Floor West Guesthouse Reception Keycard
    if (!state.hasBunkerKeycard && Math.abs(py - 2.24) < 1.3) {
      const dx = px - SAFEHOUSE_KEYCARD_POS.x;
      const dz = pz - SAFEHOUSE_KEYCARD_POS.z;
      if (dx * dx + dz * dz <= KEYCARD_RANGE_SQ) {
        this.targetScratch.id = 'safehouse_bunker_keycard';
        this.targetScratch.action = 'pickup_bunker_keycard';
        this.targetScratch.promptText = '🔑 Bunker Keycard';
        this.targetScratch.styleKind = 'mission';
        this.resultScratch.interact = this.targetScratch;
        return this.resultScratch;
      }
    }

    // 1.5 Tengah Island Clinic Exam Bed & Clinic Medical Log (1st-floor elevation y=2.24)
    if (Math.abs(py - 2.24) < 1.3) {
      const bedDx = px - CLINIC_EXAM_BED_POS.x;
      const bedDz = pz - CLINIC_EXAM_BED_POS.z;
      const bedDistSq = bedDx * bedDx + bedDz * bedDz;

      const logDx = px - CLINIC_MEDICAL_LOG_POS.x;
      const logDz = pz - CLINIC_MEDICAL_LOG_POS.z;
      const logDistSq = logDx * logDx + logDz * logDz;

      const bedHit = bedDistSq <= CLINIC_BED_RANGE_SQ;
      const logHit = logDistSq <= CLINIC_LOG_RANGE_SQ;

      if (bedHit && (!logHit || bedDistSq <= logDistSq)) {
        this.targetScratch.id = 'clinic_exam_bed';
        this.targetScratch.action = 'rest_clinic_bed';
        this.targetScratch.promptText = '✋ Rest & Recover';
        this.targetScratch.styleKind = 'campfire';
        this.resultScratch.interact = this.targetScratch;
        return this.resultScratch;
      }

      if (logHit) {
        this.targetScratch.id = 'clinic_medical_log';
        this.targetScratch.action = 'read_clinic_log';
        this.targetScratch.promptText = '📋 Read Clinic Medical Log';
        this.targetScratch.styleKind = 'note';
        this.resultScratch.interact = this.targetScratch;
        return this.resultScratch;
      }
    }

    // 2. 2nd-Floor Safehouse Wall Light Switch & Survivor Bed (prefer nearest if overlapping)
    if (Math.abs(py - 5.84) < 1.3) {
      const swDx = px - SAFEHOUSE_SWITCH_POS.x;
      const swDz = pz - SAFEHOUSE_SWITCH_POS.z;
      const swDistSq = swDx * swDx + swDz * swDz;

      const bedDx = px - SAFEHOUSE_BED_POS.x;
      const bedDz = pz - SAFEHOUSE_BED_POS.z;
      const bedDistSq = bedDx * bedDx + bedDz * bedDz;

      const swHit = swDistSq <= SWITCH_RANGE_SQ;
      const bedHit = bedDistSq <= BED_RANGE_SQ;

      if (swHit && (!bedHit || swDistSq <= bedDistSq)) {
        this.targetScratch.id = 'safehouse_light_switch';
        this.targetScratch.action = 'toggle_safehouse_lights';
        this.targetScratch.promptText = state.safehouseLightsOn
          ? '💡 Toggle Lights (Off)'
          : '💡 Toggle Lights (On)';
        this.targetScratch.styleKind = 'campfire';
        this.resultScratch.interact = this.targetScratch;
        return this.resultScratch;
      }

      if (bedHit) {
        this.targetScratch.id = 'safehouse_survivor_bed';
        this.targetScratch.action = 'sleep_safehouse_bed';
        this.targetScratch.promptText = '🛏️ Sleep Until Morning';
        this.targetScratch.styleKind = 'campfire';
        this.resultScratch.interact = this.targetScratch;
        return this.resultScratch;
      }
    }

    // 3. Hillside Signal Bunker Sliding Steel Blast Door
    if (!state.bunkerUnlocked && Math.abs(py - SIGNAL_BUNKER_POS.floorY) < 2.0) {
      const dx = px - BUNKER_DOOR_INTERACT_POS.x;
      const dz = pz - BUNKER_DOOR_INTERACT_POS.z;
      if (dx * dx + dz * dz <= DOOR_RANGE_SQ) {
        if (state.hasBunkerKeycard) {
          this.targetScratch.id = 'bunker_door_unlock';
          this.targetScratch.action = 'unlock_bunker_door';
          this.targetScratch.promptText = '🔓 Unlock Blast Door';
          this.targetScratch.styleKind = 'mission';
        } else {
          this.targetScratch.id = 'bunker_door_locked';
          this.targetScratch.action = 'bunker_door_locked';
          this.targetScratch.promptText = '🔒 Locked — Requires Bunker Keycard';
          this.targetScratch.styleKind = 'locked';
        }
        this.resultScratch.interact = this.targetScratch;
        return this.resultScratch;
      }
    }

    // 4. Signal Bunker Interior Classified Archive Terminal
    if (state.bunkerUnlocked && Math.abs(py - SIGNAL_BUNKER_POS.floorY) < 1.8) {
      const dx = px - BUNKER_ARCHIVE_TERMINAL_POS.x;
      const dz = pz - BUNKER_ARCHIVE_TERMINAL_POS.z;
      if (dx * dx + dz * dz <= ARCHIVE_RANGE_SQ) {
        this.targetScratch.id = 'bunker_classified_archive';
        this.targetScratch.action = 'read_bunker_archive';
        this.targetScratch.promptText = '🖥️ Read Classified Report';
        this.targetScratch.styleKind = 'note';
        this.resultScratch.interact = this.targetScratch;
        return this.resultScratch;
      }
    }

    return this.resultScratch;
  }
}
