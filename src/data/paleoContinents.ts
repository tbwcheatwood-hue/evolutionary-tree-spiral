export interface PaleoContinentPolygon {
  name: string;
  coords: [number, number][]; // [lng, lat]
}

export interface PaleoEpochSnapshot {
  mya: number;
  label: string;
  description: string;
  continents: PaleoContinentPolygon[];
}

export const PALEO_SNAPSHOTS: PaleoEpochSnapshot[] = [
  {
    mya: 0,
    label: "Modern Continents (0 MYA)",
    description: "Present-day plate configuration with widening Atlantic and northward-moving India/Australia.",
    continents: [
      {
        name: "North America",
        coords: [[-168, 66], [-140, 70], [-95, 72], [-55, 52], [-75, 35], [-81, 25], [-97, 26], [-105, 20], [-84, 9], [-92, 15], [-112, 24], [-125, 48], [-152, 60]],
      },
      {
        name: "South America",
        coords: [[-78, 9], [-62, 10], [-35, -6], [-40, -22], [-58, -38], [-68, -55], [-74, -52], [-71, -30], [-81, -5]],
      },
      {
        name: "Eurasia",
        coords: [[-9, 36], [-9, 44], [2, 51], [10, 58], [28, 71], [70, 73], [135, 71], [172, 65], [140, 42], [122, 30], [105, 10], [95, 16], [78, 8], [68, 24], [48, 30], [34, 32], [24, 38], [5, 43]],
      },
      {
        name: "Africa",
        coords: [[-17, 15], [-6, 36], [11, 37], [33, 31], [43, 12], [51, 12], [40, -10], [28, -33], [18, -34], [12, -16], [9, 4], [-12, 7]],
      },
      {
        name: "Australia",
        coords: [[114, -22], [130, -12], [143, -11], [153, -28], [148, -38], [136, -35], [115, -34]],
      },
      {
        name: "Antarctica",
        coords: [[-180, -76], [-120, -73], [-60, -64], [0, -70], [60, -68], [120, -67], [180, -76], [180, -88], [-180, -88]],
      },
    ],
  },
  {
    mya: 66,
    label: "Late Cretaceous (66 MYA)",
    description: "High sea levels, Western Interior Seaway dividing North America, India drifting north toward Eurasia.",
    continents: [
      {
        name: "Western North America",
        coords: [[-162, 66], [-120, 68], [-104, 52], [-103, 30], [-115, 28], [-132, 52]],
      },
      {
        name: "Appalachia & Greenland",
        coords: [[-94, 56], [-45, 74], [-25, 68], [-58, 45], [-84, 32], [-95, 38]],
      },
      {
        name: "South America",
        coords: [[-72, 6], [-52, 8], [-32, -8], [-44, -34], [-64, -54], [-72, -45], [-74, -18]],
      },
      {
        name: "Europe Archipelago",
        coords: [[-8, 38], [8, 52], [30, 56], [42, 46], [28, 36], [4, 36]],
      },
      {
        name: "Asia",
        coords: [[48, 52], [85, 68], [148, 66], [142, 42], [115, 22], [90, 26], [64, 36]],
      },
      {
        name: "Africa",
        coords: [[-20, 8], [-8, 28], [22, 26], [42, 8], [38, -22], [18, -36], [-2, -20], [-12, -2]],
      },
      {
        name: "India (Island Subcontinent)",
        coords: [[54, -12], [66, -6], [70, -22], [58, -26]],
      },
      {
        name: "Australia-Antarctica",
        coords: [[75, -60], [135, -52], [160, -64], [120, -80], [10, -78], [-55, -68], [10, -62]],
      },
    ],
  },
  {
    mya: 150,
    label: "Late Jurassic (150 MYA)",
    description: "Pangaea splitting into northern Laurasia and southern Gondwana; nascent North Atlantic rift.",
    continents: [
      {
        name: "Laurasia West (North America + Europe)",
        coords: [[-132, 52], [-70, 58], [-15, 52], [18, 46], [12, 32], [-42, 26], [-85, 22], [-118, 34]],
      },
      {
        name: "Laurasia East (Asia)",
        coords: [[22, 54], [75, 64], [138, 58], [130, 32], [92, 22], [45, 32]],
      },
      {
        name: "Gondwana West (South America + Africa)",
        coords: [[-64, 4], [-22, 16], [28, 12], [38, -18], [14, -46], [-32, -52], [-58, -34]],
      },
      {
        name: "Gondwana East (India + Australia + Antarctica)",
        coords: [[38, -24], [82, -28], [132, -38], [144, -64], [75, -78], [18, -68]],
      },
    ],
  },
  {
    mya: 240,
    label: "Early Triassic — Pangaea (240 MYA)",
    description: "Supercontinent Pangaea stretches pole-to-pole around the Tethys Ocean embayment.",
    continents: [
      {
        name: "Pangaea",
        coords: [
          [-95, 52], [-35, 60], [35, 62], [105, 58], [128, 40], [92, 22], [42, 24],
          [18, 8], [52, -18], [98, -34], [110, -58], [45, -75], [-38, -72], [-72, -45],
          [-68, -12], [-88, 14],
        ],
      },
    ],
  },
  {
    mya: 370,
    label: "Late Devonian (370 MYA)",
    description: "Euramerica (Old Red Sandstone continent) straddles the equator; Gondwana covers the south pole.",
    continents: [
      {
        name: "Euramerica",
        coords: [[-95, 24], [-40, 28], [-5, 16], [8, -8], [-32, -16], [-82, -6]],
      },
      {
        name: "Siberia",
        coords: [[42, 42], [95, 52], [118, 32], [75, 20]],
      },
      {
        name: "Gondwana",
        coords: [[-75, -18], [-15, -14], [48, -22], [92, -36], [85, -72], [5, -82], [-68, -62]],
      },
    ],
  },
  {
    mya: 500,
    label: "Cambrian Explosion (500 MYA)",
    description: "Shallow tropical epicontinental seas surrounding Laurentia, Baltica, Siberia, and southern Gondwana.",
    continents: [
      {
        name: "Laurentia",
        coords: [[-110, 12], [-65, 16], [-58, -14], [-102, -16]],
      },
      {
        name: "Baltica",
        coords: [[-18, -14], [18, -12], [22, -36], [-14, -38]],
      },
      {
        name: "Siberia",
        coords: [[55, 8], [98, 12], [92, -18], [52, -16]],
      },
      {
        name: "Gondwana",
        coords: [[-65, -24], [25, -20], [108, -28], [132, -55], [48, -78], [-48, -68]],
      },
    ],
  },
];

export function getPaleoSnapshot(mya: number): PaleoEpochSnapshot {
  let best = PALEO_SNAPSHOTS[0];
  let bestDiff = Math.abs(mya - best.mya);
  for (const snap of PALEO_SNAPSHOTS) {
    const diff = Math.abs(mya - snap.mya);
    if (diff < bestDiff) {
      best = snap;
      bestDiff = diff;
    }
  }
  return best;
}
