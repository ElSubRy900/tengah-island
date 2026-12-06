import {
  SIGNAL_BUNKER_POS,
  getBridgeDeckY,
  getTerrainHeight,
  type ZoneName,
} from '../world/Terrain';

export type ConsumableType = 'water' | 'ration' | 'battery' | 'medkit' | 'grilled_fish';

export type PickupKind = ConsumableType | 'lore';

export interface ConsumableMeta {
  type: ConsumableType;
  name: string;
  shortEffect: string;
  icon: string;
  hydrationDelta: number;
  energyDelta: number;
  staminaDelta: number;
  batteryDelta: number;
}

export type CraftingMaterialType = 'driftwood' | 'flint';

export interface CraftingMaterialMeta {
  type: CraftingMaterialType;
  name: string;
  icon: string;
}

export const CRAFTING_MATERIAL_META: Record<CraftingMaterialType, CraftingMaterialMeta> = {
  driftwood: {
    type: 'driftwood',
    name: 'Driftwood',
    icon: '🪵',
  },
  flint: {
    type: 'flint',
    name: 'Flint Stone',
    icon: '🪨',
  },
};

export interface LoreNoteDef {
  id: string;
  index: number;
  title: string;
  zoneLabel: Exclude<ZoneName, 'Coastal Shoreline'>;
  timestamp: string;
  source: string;
  paragraphs: readonly string[];
  hintLocation: string;
}

export interface PickupPlacement {
  id: string;
  kind: PickupKind;
  label: string;
  x: number;
  y: number;
  z: number;
  yaw?: number;
  upright?: boolean;
  loreId?: string;
}

export const CONSUMABLE_ORDER: readonly ConsumableType[] = [
  'water',
  'ration',
  'grilled_fish',
  'battery',
  'medkit',
];

export const CONSUMABLE_META: Record<ConsumableType, ConsumableMeta> = {
  water: {
    type: 'water',
    name: 'Mineral Water',
    shortEffect: '+38% Hydration, +15% Stamina',
    icon: '💧',
    hydrationDelta: 38,
    energyDelta: 0,
    staminaDelta: 15,
    batteryDelta: 0,
  },
  ration: {
    type: 'ration',
    name: 'Canned Ration / Kaya Tin',
    shortEffect: '+38% Energy, +10% Stamina',
    icon: '🥫',
    hydrationDelta: 0,
    energyDelta: 38,
    staminaDelta: 10,
    batteryDelta: 0,
  },
  grilled_fish: {
    type: 'grilled_fish',
    name: 'Grilled Island Fish',
    shortEffect: '+80% Energy, +25% Hydration, Full Stamina',
    icon: '🍖',
    hydrationDelta: 25,
    energyDelta: 80,
    staminaDelta: 100,
    batteryDelta: 0,
  },
  battery: {
    type: 'battery',
    name: 'Battery Cell',
    shortEffect: '+50% Torch Battery',
    icon: '🔋',
    hydrationDelta: 0,
    energyDelta: 0,
    staminaDelta: 0,
    batteryDelta: 50,
  },
  medkit: {
    type: 'medkit',
    name: 'First-Aid Kit',
    shortEffect: '+30% Energy, Full Stamina, +15% Hydration',
    icon: '🩹',
    hydrationDelta: 15,
    energyDelta: 30,
    staminaDelta: 100,
    batteryDelta: 0,
  },
};

export const LORE_NOTES: readonly LoreNoteDef[] = [
  {
    id: 'note_harbor',
    index: 1,
    title: 'Harbor Log',
    zoneLabel: 'Harbor Pier',
    timestamp: '14 OCT • 05:40',
    source: 'Dockmaster Clipboard — Berth 1',
    paragraphs: [
      'MV Merlion slipped moorings forty minutes ahead of schedule on civil emergency order. A strange low-frequency resonance rolled across the strait before sunrise, rattling pier pilings and tripping harbor klaxons.',
      'All thirty-eight overnight residents boarded safely. We left the pier lanterns burning in case any late hikers come down from the hills. Check the town council bulletin posted under the Void-Deck Plaza for relay updates.',
    ],
    hintLocation: 'Harbor Pier crates',
  },
  {
    id: 'note_plaza',
    index: 2,
    title: 'Plaza Evacuation Notice',
    zoneLabel: 'Town Crossroads & Plaza',
    timestamp: '14 OCT • 06:15',
    source: 'Tengah Town Council Noticeboard',
    paragraphs: [
      'ADVISORY: Precautionary island evacuation is now in effect following an unscheduled electromagnetic surge detected near Radio Watchtower Ridge.',
      'Residents are instructed to leave public streetlights and shophouse lamps illuminated, pack fresh water, and proceed calmly down South Avenue to Harbor Pier. Do not panic—power grids remain stable.',
    ],
    hintLocation: 'Void-Deck Plaza noticeboard',
  },
  {
    id: 'note_mart',
    index: 3,
    title: 'Tengah Mart Note',
    zoneLabel: 'Town Crossroads & Plaza',
    timestamp: '14 OCT • 07:05',
    source: 'Handwritten Counter Note — Auntie Mei',
    paragraphs: [
      'Left the glass doors unlatched and kept the chiller compressors on backup generator. If anyone returns before the all-clear ferry, help yourself to the bottled water and kaya tins behind the counter.',
      'Ranger Hafiz stopped by for batteries before heading east across the Rainforest Bridge to check the spring water. Hope the breeze settles soon.',
    ],
    hintLocation: 'TENGAH MART checkout counter',
  },
  {
    id: 'note_valley',
    index: 4,
    title: 'Valley Ranger Memo',
    zoneLabel: 'Rainforest Valley & Bridge',
    timestamp: '14 OCT • 08:30',
    source: 'Field Pad — Ranger Hafiz',
    paragraphs: [
      'Stream turbidity is crystal clear—zero sulfur, zero fault movement along the valley shelf. Even the hornbills and swallows returned to the rain trees an hour after that dawn hum faded.',
      'From the eastern ridge I watched a small coastal freighter lose compass alignment and drift gently onto the sandbar at Shipwreck Cove. Looked like everyone aboard got into their lifeboat in good order.',
    ],
    hintLocation: 'Rainforest Footbridge west deck',
  },
  {
    id: 'note_shipwreck',
    index: 5,
    title: 'Shipwreck Log',
    zoneLabel: 'Shipwreck Cove',
    timestamp: '14 OCT • 04:52',
    source: 'Bridge Ledger — MV Straits Runner',
    paragraphs: [
      '04:48 — Heading 118° off Tengah West Headland when both magnetic compass and gyro repeater began oscillating wildly against a steady pulsing carrier from the northern ridge.',
      '04:51 — Grounded softly on sandy shoal inside southwest cove. Hull intact, no injuries. Crew launched the lifeboat toward the mainland channel and stowed extra rations and bottled water among the beach crates.',
    ],
    hintLocation: 'Shipwreck Cove cargo crates',
  },
  {
    id: 'note_watchtower',
    index: 6,
    title: 'Watchtower Signal',
    zoneLabel: 'Radio Watchtower Ridge',
    timestamp: '14 OCT • 09:12',
    source: 'Automated Relay Diagnostic — Bunker Terminal',
    paragraphs: [
      'ROOT CAUSE ISOLATED: At 04:45 local time, a midnight deep-sea weather array calibration accidentally coupled with the Lighthouse Headland transformer loop, projecting a harmless sub-audible carrier wave that triggered automated coastal sirens.',
      'Thermal relay auto-shutoff completed at 09:10. All frequencies nominal. Broadcast queued on coastal band: "ALL CLEAR — RESCUE FERRY SCHEDULED. YOU ARE SAFE ON TENGAH ISLAND."',
    ],
    hintLocation: 'Radio Watchtower bunker door',
  },
];

const LORE_BY_ID = new Map<string, LoreNoteDef>(
  LORE_NOTES.map((note) => [note.id, note]),
);

export const TOTAL_SUPPLY_PICKUPS = 24;

export const CLASSIFIED_BUNKER_DOSSIER: LoreNoteDef = {
  id: 'dossier_signal_bunker',
  index: 7,
  title: 'CLASSIFIED: Signal Archive 04',
  zoneLabel: 'Radio Watchtower Ridge',
  timestamp: '14 OCT • 04:42 — EYES ONLY',
  source: 'Civil-Defense Signal Bunker — Terminal 04',
  paragraphs: [
    'MERIDIAN DEEP-ARRAY TELEMETRY: Automated hydrophone station South-West 04 transmitted an unscheduled 18.4 Hz calibration sweep at 04:40 local time, inducing harmonic feedback across the Lighthouse Headland subsea feeder cable and tripping coastal evacuation sirens.',
    'Caretaker Lim isolated the bunker capacitor banks at 04:42, sealed Blast Door 04 against storm surge, and secured the spare RFID access keycard behind the reception counter at West Guesthouse in Town before boarding MV Merlion.',
    'All Watchtower ridge relays and coastal beacons are verified clean and non-hazardous. Signal Bunker 04 stands ready as a hardened emergency shelter for returning island personnel.',
  ],
  hintLocation: 'Hillside Signal Bunker Terminal 04',
};

export const CLINIC_MEDICAL_LOG: LoreNoteDef = {
  id: 'log_tengah_clinic',
  index: 8,
  title: 'Clinic Medical Log',
  zoneLabel: 'Town Crossroads & Plaza',
  timestamp: '14 OCT • 06:35',
  source: 'Nurse Tan — Tengah Island Clinic',
  paragraphs: [
    '06:20 — Completed final ward roll call ahead of the town council evacuation. Zero acute injuries on the island—all thirty-eight residents cleared triage in good spirits and walked south beneath the new Pedestrian Overpass toward Harbor Pier.',
    '06:30 — Left the coastal clinic doors unlocked, exam bed sanitized with clean linens, and two fresh First-Aid Kits stocked on the back supply rack for anyone crossing the newly paved Coastal Ring Road or returning from Watchtower Ridge.',
    'If you are fatigued from scavenging or driving, rest on the clinic exam bed anytime to restore full Energy and Stamina before heading back out.',
  ],
  hintLocation: 'Tengah Island Clinic reception desk',
};

export function isLorePickupId(id: string): boolean {
  return LORE_BY_ID.has(id);
}

export function getLoreNoteById(id: string | undefined): LoreNoteDef | undefined {
  if (!id) {
    return undefined;
  }
  return LORE_BY_ID.get(id);
}

export function createWorldPickups(): readonly PickupPlacement[] {
  return [
    // 1–4. Harbor Pier & Entry
    {
      id: 'note_harbor',
      kind: 'lore',
      loreId: 'note_harbor',
      label: 'Harbor Log',
      x: -1.92,
      y: 2.36,
      z: 82.8,
      yaw: 0.25,
    },
    {
      id: 'water_pier',
      kind: 'water',
      label: 'Mineral Water',
      x: 1.92,
      y: 2.39,
      z: 91.6,
      yaw: -0.2,
    },
    {
      id: 'battery_pier',
      kind: 'battery',
      label: 'Battery Cell',
      x: 1.88,
      y: 2.38,
      z: 109.2,
      yaw: 0.4,
    },
    {
      id: 'ration_pier',
      kind: 'ration',
      label: 'Kaya Tin',
      x: -7.2,
      y: 2.47,
      z: 72.0,
      yaw: -0.35,
    },

    // 5–8. TENGAH MART (Interior)
    {
      id: 'note_mart',
      kind: 'lore',
      loreId: 'note_mart',
      label: 'Tengah Mart Note',
      x: -13.45,
      y: 3.27,
      z: -12.45,
      yaw: 0.3,
    },
    {
      id: 'water_mart',
      kind: 'water',
      label: 'Mineral Water',
      x: -19.5,
      y: 2.24,
      z: -19.35,
      yaw: 0.15,
    },
    {
      id: 'ration_mart',
      kind: 'ration',
      label: 'Canned Ration',
      x: -20.8,
      y: 3.86,
      z: -18.05,
      yaw: 0.5,
    },
    {
      id: 'battery_mart',
      kind: 'battery',
      label: 'Battery Cell',
      x: -15.4,
      y: 3.86,
      z: -14.25,
      yaw: -0.4,
    },

    // 9–11. KOPI CAFE (Interior)
    {
      id: 'ration_cafe',
      kind: 'ration',
      label: 'Kaya Tin',
      x: 19.1,
      y: 3.28,
      z: -19.6,
      yaw: 0.1,
    },
    {
      id: 'water_cafe',
      kind: 'water',
      label: 'Mineral Water',
      x: 14.5,
      y: 3.02,
      z: -14.6,
      yaw: 0.4,
    },
    {
      id: 'medkit_cafe',
      kind: 'medkit',
      label: 'First-Aid Kit',
      x: 22.4,
      y: 3.02,
      z: -14.8,
      yaw: -0.3,
    },

    // 12–14. Void-Deck Plaza & Bus Shelter
    {
      id: 'note_plaza',
      kind: 'lore',
      loreId: 'note_plaza',
      label: 'Plaza Evacuation Notice',
      x: 26.3,
      y: 3.54,
      z: 16.5,
      yaw: -Math.PI / 2,
      upright: true,
    },
    {
      id: 'water_plaza',
      kind: 'water',
      label: 'Mineral Water',
      x: 25.5,
      y: 2.71,
      z: 28.2,
      yaw: 0.6,
    },
    {
      id: 'battery_bus',
      kind: 'battery',
      label: 'Battery Cell',
      x: -9.82,
      y: 2.74,
      z: 18.15,
      yaw: 0.2,
    },

    // Void-Deck 2nd-Floor Rooftop Garden Overlook (2 bonus supplies)
    {
      id: 'water_rooftop',
      kind: 'water',
      label: 'Mineral Water',
      x: 24.8,
      y: 6.44,
      z: 16.4,
      yaw: 0.35,
    },
    {
      id: 'medkit_rooftop',
      kind: 'medkit',
      label: 'First-Aid Kit',
      x: 24.8,
      y: 6.44,
      z: 25.2,
      yaw: -0.45,
    },

    // 15–17. Rainforest Valley & Bridge
    {
      id: 'note_valley',
      kind: 'lore',
      loreId: 'note_valley',
      label: 'Valley Ranger Memo',
      x: 105.4,
      y: getBridgeDeckY(105.4),
      z: -5.85,
      yaw: 0.5,
    },
    {
      id: 'water_valley',
      kind: 'water',
      label: 'Mineral Water',
      x: 122.4,
      y: getTerrainHeight(122.4, -4.2),
      z: -4.2,
      yaw: -0.2,
    },
    {
      id: 'medkit_valley',
      kind: 'medkit',
      label: 'First-Aid Kit',
      x: 134.5,
      y: getTerrainHeight(134.5, -10.5),
      z: -10.5,
      yaw: 0.7,
    },

    // 18–19. Lighthouse Headland
    {
      id: 'battery_lighthouse',
      kind: 'battery',
      label: 'Battery Cell',
      x: -141.6,
      y: getTerrainHeight(-141.6, -40.2),
      z: -40.2,
      yaw: 0.3,
    },
    {
      id: 'medkit_lighthouse',
      kind: 'medkit',
      label: 'First-Aid Kit',
      x: -148.5,
      y: getTerrainHeight(-148.5, -37.2),
      z: -37.2,
      yaw: -0.5,
    },

    // 20–22. Shipwreck Cove Cargo
    {
      id: 'note_shipwreck',
      kind: 'lore',
      loreId: 'note_shipwreck',
      label: 'Shipwreck Log',
      x: -117.5,
      y: getTerrainHeight(-117.5, 92.8) + 0.78,
      z: 92.8,
      yaw: 0.3,
    },
    {
      id: 'ration_shipwreck',
      kind: 'ration',
      label: 'Canned Ration',
      x: -114.2,
      y: getTerrainHeight(-114.2, 87.5) + 0.87,
      z: 87.5,
      yaw: 0.6,
    },
    {
      id: 'water_shipwreck',
      kind: 'water',
      label: 'Mineral Water',
      x: -124.5,
      y: getTerrainHeight(-124.5, 83.4) + 0.8,
      z: 83.4,
      yaw: 0.9,
    },

    // 23–24. Radio Watchtower Bunker
    {
      id: 'note_watchtower',
      kind: 'lore',
      loreId: 'note_watchtower',
      label: 'Watchtower Signal',
      x: -6.7,
      y: getTerrainHeight(-6.7, -146.35),
      z: -146.35,
      yaw: 0.12,
    },
    {
      id: 'battery_watchtower',
      kind: 'battery',
      label: 'Battery Cell',
      x: -4.2,
      y: getTerrainHeight(-4.2, -146.35),
      z: -146.35,
      yaw: -0.25,
    },

    // 25–26. West Guesthouse Safehouse Starter Shelf (1st Floor)
    {
      id: 'water_safehouse',
      kind: 'water',
      label: 'Mineral Water',
      x: -35.15,
      y: 3.12,
      z: 15.02,
      yaw: 0.2,
    },
    {
      id: 'ration_safehouse',
      kind: 'ration',
      label: 'Canned Ration',
      x: -34.25,
      y: 3.12,
      z: 15.02,
      yaw: -0.3,
    },

    // 27–28. Hillside Signal Bunker Emergency Rack
    {
      id: 'ration_bunker',
      kind: 'ration',
      label: 'Emergency Ration',
      x: SIGNAL_BUNKER_POS.x + 3.55,
      y: SIGNAL_BUNKER_POS.floorY + 0.96,
      z: SIGNAL_BUNKER_POS.z - 1.55,
      yaw: -Math.PI / 2,
    },
    {
      id: 'battery_bunker',
      kind: 'battery',
      label: 'Emergency Battery Cell',
      x: SIGNAL_BUNKER_POS.x + 3.55,
      y: SIGNAL_BUNKER_POS.floorY + 0.96,
      z: SIGNAL_BUNKER_POS.z - 0.25,
      yaw: -Math.PI / 2,
    },
    // 25–26. Tengah Island Clinic Supply Shelf Bonus Medkits
    {
      id: 'medkit_clinic_1',
      kind: 'medkit',
      label: 'Clinic First-Aid Kit',
      x: -21.45,
      y: 3.12,
      z: 14.95,
      yaw: 0.2,
    },
    {
      id: 'medkit_clinic_2',
      kind: 'medkit',
      label: 'Clinic First-Aid Kit',
      x: -20.35,
      y: 3.12,
      z: 14.95,
      yaw: -0.25,
    },
  ];
}
