import type { ReticulateEvent, ReticulateMechanism } from "../types";

export const RETICULATE_STYLE: Record<
  ReticulateMechanism,
  { label: string; color: string; glow: string; badge: string }
> = {
  endosymbiosis: {
    label: "Endosymbiosis",
    color: "#22d3ee",
    glow: "rgba(34, 211, 238, 0.48)",
    badge: "Organelle Capture",
  },
  hybridization: {
    label: "Hybridization / Introgression",
    color: "#ec4899",
    glow: "rgba(236, 72, 153, 0.48)",
    badge: "Reticulate Gene Flow",
  },
  hgt: {
    label: "Horizontal Gene Transfer",
    color: "#facc15",
    glow: "rgba(250, 204, 21, 0.48)",
    badge: "Cross-Clade HGT",
  },
};

/**
 * Curated high-confidence reticulate evolution events spanning endosymbiosis,
 * cross-species hybridization/introgression, and viral/bacterial HGT across
 * major clades in both the bundled pack and the full Open Tree of Life pack.
 */
export const RETICULATE_EVENTS: ReticulateEvent[] = [
  {
    id: "endo-mitochondria",
    mechanism: "endosymbiosis",
    title: "Mitochondrial Primary Endosymbiosis",
    donorName: "Alphaproteobacteria",
    recipientName: "Eukaryota",
    mya: 1850,
    summary:
      "An ancestral Asgard-like archaeon engulfed an aerobic alphaproteobacterium, establishing oxidative phosphorylation and fueling eukaryotic multicellularity.",
    evidence: "Circular organellar genome, cardiolipin membranes, Rickettsiales phylogenomics.",
  },
  {
    id: "endo-chloroplast",
    mechanism: "endosymbiosis",
    title: "Plastid Primary Endosymbiosis",
    donorName: "Cyanobacteria",
    recipientName: "Archaeplastida",
    mya: 1550,
    summary:
      "An early heterotrophic eukaryote captured a photosynthetic cyanobacterium, giving rise to Archaeplastida (Viridiplantae, red algae, glaucophytes).",
    evidence: "Double-membrane chloroplast envelope, cyanobacterial 16S rRNA & Rubisco operons.",
  },
  {
    id: "endo-secondary-kelp",
    mechanism: "endosymbiosis",
    title: "Secondary Red-Algal Plastid Acquisition",
    donorName: "Rhodophyta",
    recipientName: "Phaeophyceae",
    mya: 900,
    summary:
      "Stramenopiles acquired photosynthesis secondarily by engulfing a unicellular red alga, producing giant kelp forests and marine diatoms.",
    evidence: "Four-membrane plastids, nucleomorph relics, chlorophyll c pigmentation.",
  },
  {
    id: "hgt-syncytin",
    mechanism: "hgt",
    title: "Retroviral Syncytin Co-option (Placental Evolution)",
    donorName: "Viruses",
    recipientName: "Placentalia",
    mya: 115,
    summary:
      "Endogenous retroviral envelope genes (env) were domesticated independently across mammals into syncytin proteins that fuse trophoblast cells into the placenta.",
    evidence: "HERV-W / syncytin-1 fusogenic motifs conserved across eutherian genomes.",
  },
  {
    id: "hgt-carotenoid-aphid",
    mechanism: "hgt",
    title: "Fungal-to-Insect Carotenoid Synthesis HGT",
    donorName: "Fungi",
    recipientName: "Hemiptera",
    mya: 120,
    summary:
      "Pea aphids and ancestral hemipterans acquired carotenoid torulene desaturase genes from fungi, synthesizing their own body pigments without dietary intake.",
    evidence: "Intron-containing fungal-type lycopene cyclase / desaturase cluster in Insecta.",
  },
  {
    id: "hgt-leghemoglobin-plant",
    mechanism: "hgt",
    title: "Agrobacterium opine & root T-DNA HGT",
    donorName: "Bacteria",
    recipientName: "Magnoliopsida",
    mya: 95,
    summary:
      "Naturally transgenic sweet potatoes and angiosperm lineages retain transferred bacterial T-DNA loci that alter phytohormone development.",
    evidence: "Conserved IbT-DNA1 /rolB bacterial homologs integrated inside plant nuclear chromosomes.",
  },
  {
    id: "hyb-hominin-neanderthal",
    mechanism: "hybridization",
    title: "Homo sapiens × Neanderthal / Denisovan Introgression",
    donorName: "Homo",
    recipientName: "Homo sapiens",
    mya: 0.055,
    summary:
      "Out-of-Africa modern human populations interbred with Neanderthals and Denisovans, retaining 1–4% archaic alleles in immune (HLA, OAS) and high-altitude (EPAS1) loci.",
    evidence: "Ancient DNA sequencing from Vindija, Altai, and Denisova caves.",
  },
  {
    id: "hyb-canis-admixture",
    mechanism: "hybridization",
    title: "Wolf–Coyote–Jackal Canid Network",
    donorName: "Canis latrans",
    recipientName: "Canis lupus",
    mya: 0.25,
    summary:
      "North American gray wolves, eastern wolves, and coyotes exchange adaptive coat-color and metabolic alleles across porous reproductive boundaries.",
    evidence: "Whole-genome D-statistics (ABBA-BABA) across North American Canis.",
  },
  {
    id: "hyb-panthera-introgression",
    mechanism: "hybridization",
    title: "Big Cat Post-Speciation Gene Flow",
    donorName: "Panthera leo",
    recipientName: "Panthera tigris",
    mya: 2.1,
    summary:
      "Early Panthera diversification featured extensive reticulate hybridization among lion, jaguar, leopard, and tiger ancestors before continental isolation.",
    evidence: "Discordant autosomal vs. Y-chromosome & mtDNA trees across Pantherinae.",
  },
  {
    id: "hyb-allopolyploid-wheat",
    mechanism: "hybridization",
    title: "Allopolyploid Triticeae Hybridization",
    donorName: "Poaceae",
    recipientName: "Triticum",
    mya: 0.4,
    summary:
      "Repeated intergeneric hybridizations combined distinct diploid grass genomes (AABBDD) into hexaploid bread wheat via unreduced gametes.",
    evidence: "Cytogenetic subgenome phasing of Aegilops and Triticum chromosomes.",
  },
];
