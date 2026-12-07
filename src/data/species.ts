import type {
  ExtinctionEvent,
  IucnCode,
  RankName,
  SpeciesRecord,
  SynapomorphyTrait,
  TourDefinition,
} from "../types";

export const RANKS: RankName[] = [
  "Root",
  "Domain",
  "Kingdom",
  "Phylum",
  "Class",
  "Order",
  "Family",
  "Genus",
  "Species",
];

export const CLADE_COLORS: Record<string, string> = {
  LUCA: "#a78bfa",
  Bacteria: "#22d3ee",
  Archaea: "#f59e0b",
  Eukarya: "#a78bfa",
  Animalia: "#fb7185",
  Plantae: "#84cc16",
  Fungi: "#c084fc",
  Protista: "#38bdf8",
};

export const CLADE_NOTES: Record<string, string> = {
  LUCA: "Last Universal Common Ancestor (~3.8 billion years ago): the ancient cellular population from which all Bacteria, Archaea, and Eukarya descend.",
  Bacteria:
    "Prokaryotic domain of single-celled organisms with peptidoglycan cell walls, driving global biogeochemical cycles.",
  Archaea:
    "Ancient prokaryotic domain featuring ether-linked membrane lipids; includes extremophiles and the Asgard ancestors of eukaryotes.",
  Eukarya:
    "Organisms whose cells contain a membrane-bound nucleus and mitochondria, originating from an archaeal-bacterial endosymbiosis.",
  Animalia:
    "Multicellular, heterotrophic eukaryotes with specialized tissues, collagen extracellular matrices, and generally motile life stages.",
  Plantae:
    "Photosynthetic multicellular eukaryotes with cellulose cell walls and chloroplasts derived from ancestral cyanobacteria.",
  Fungi:
    "Absorptive heterotrophs with chitin cell walls that act as Earth's primary decomposers and mycorrhizal network builders.",
  Protista:
    "Diverse paraphyletic assemblage of mostly unicellular (and some giant colonial/algal) eukaryotes outside Animals, Plants, and Fungi.",
};

export const IUCN_COLORS: Record<IucnCode, string> = {
  LC: "#22c55e",
  NT: "#84cc16",
  VU: "#eab308",
  EN: "#f97316",
  CR: "#ef4444",
  EW: "#ec4899",
  EX: "#9ca3af",
  DD: "#64748b",
  NE: "#94a3b8",
};

export const IUCN_LABELS: Record<IucnCode, string> = {
  LC: "Least Concern",
  NT: "Near Threatened",
  VU: "Vulnerable",
  EN: "Endangered",
  CR: "Critically Endangered",
  EW: "Extinct in Wild",
  EX: "Extinct",
  DD: "Data Deficient",
  NE: "Not Evaluated",
};

export const BASELINE_IUCN: Record<string, IucnCode> = {
  "Homo sapiens": "LC",
  "Canis lupus": "LC",
  "Panthera tigris": "EN",
  "Loxodonta africana": "EN",
  "Balaenoptera musculus": "EN",
  "Ornithorhynchus anatinus": "NT",
  "Corvus corax": "LC",
  "Falco peregrinus": "LC",
  "Chelonia mydas": "VU",
  "Crocodylus porosus": "LC",
  "Ambystoma mexicanum": "CR",
  "Danio rerio": "LC",
  "Latimeria chalumnae": "CR",
  "Carcharodon carcharias": "VU",
  "Asterias rubens": "LC",
  "Odontodactylus scyllarus": "DD",
  "Danaus plexippus": "VU",
  "Apis mellifera": "DD",
  "Hypsibius exemplaris": "LC",
  "Octopus vulgaris": "LC",
  "Turritopsis dohrnii": "DD",
  "Haliclona oculata": "LC",
  "Vanilla planifolia": "EN",
  "Oryza sativa": "LC",
  "Helianthus annuus": "LC",
  "Dionaea muscipula": "VU",
  "Quercus alba": "LC",
  "Pinus longaeva": "LC",
  "Sequoia sempervirens": "EN",
  "Ginkgo biloba": "EN",
  "Adiantum capillus-veneris": "LC",
  "Physcomitrium patens": "LC",
};

export const BIG_FIVE_EXTINCTIONS: ExtinctionEvent[] = [
  {
    id: "ordovician",
    name: "End-Ordovician",
    mya: 444,
    lossPct: 85,
    color: "#38bdf8",
    summary: "Glaciation & sea-level drop eliminated ~85% of marine species.",
  },
  {
    id: "devonian",
    name: "Late Devonian",
    mya: 372,
    lossPct: 75,
    color: "#22d3ee",
    summary: "Oceanic anoxia devastated reef builders and armored fishes.",
  },
  {
    id: "permian",
    name: "Permian-Triassic",
    mya: 252,
    lossPct: 96,
    color: "#ef4444",
    summary: "The Great Dying: Siberian Traps volcanism wiped out ~96% of marine life.",
  },
  {
    id: "triassic",
    name: "End-Triassic",
    mya: 201,
    lossPct: 80,
    color: "#f97316",
    summary: "Central Atlantic volcanism cleared terrestrial niches for dinosaur dominance.",
  },
  {
    id: "kpg",
    name: "Cretaceous-Paleogene (K-Pg)",
    mya: 66,
    lossPct: 76,
    color: "#f59e0b",
    summary: "Chicxulub impact ended non-avian dinosaurs and opened mammal & avian radiations.",
  },
];

export const SYNAPOMORPHY_TRAITS: SynapomorphyTrait[] = [
  { taxon: "LUCA", mya: 3800, trait: "Genetic Code & ATP Synthase", summary: "Ribosomal translation and chemiosmotic proton gradients." },
  { taxon: "Bacteria", mya: 3500, trait: "Peptidoglycan Cell Wall", summary: "Rigid murein sacculus and ester-linked membrane lipids." },
  { taxon: "Archaea", mya: 3400, trait: "Ether-Linked Isoprenoid Lipids", summary: "Monolayer/bilayer archaeal membranes stable at extreme heat & acid." },
  { taxon: "Eukarya", mya: 2100, trait: "Nucleus & Mitochondria", summary: "Endosymbiotic alphaproteobacterial powerhouse inside an Asgard host." },
  { taxon: "Plantae", mya: 1500, trait: "Primary Plastids (Chloroplasts)", summary: "Cyanobacterial endosymbiosis enabling oxygenic land photosynthesis." },
  { taxon: "Fungi", mya: 1000, trait: "Chitin Cell Walls & Hyphae", summary: "Absorptive external digestion and mycelial nutrient transport." },
  { taxon: "Animalia", mya: 750, trait: "Collagen & Blastula Development", summary: "Multicellular extracellular matrix and specialized cell junctions." },
  { taxon: "Chordata", mya: 530, trait: "Notochord & Dorsal Nerve Cord", summary: "Pharyngeal slits and post-anal tail supporting active swimming." },
  { taxon: "Sarcopterygii", mya: 410, trait: "Lobed Muscular Fins", summary: "Monobasal fin skeleton homologous to tetrapod limbs." },
  { taxon: "Mammalia", mya: 220, trait: "Mammary Glands, Hair & 3 Ear Ossicles", summary: "Endothermy and jaw-bone transformation into acute middle ear." },
  { taxon: "Aves", mya: 150, trait: "Feathers & Pneumatic Skeleton", summary: "Asymmetric flight feathers and flow-through unidirectional lungs." },
  { taxon: "Primates", mya: 65, trait: "Opposable Hallux & Forward Orbits", summary: "Stereoscopic depth vision and grasping hands." },
];

export const DEEP_TIME_TOURS: TourDefinition[] = [
  {
    id: "luca",
    title: "Origins from LUCA to Complex Cells",
    subtitle: "3.8 billion years from universal ancestry to eukaryogenesis",
    stops: [
      {
        taxon: "LUCA",
        title: "The Last Universal Common Ancestor",
        mya: 3800,
        narration: "Nearly 3.8 billion years ago, LUCA encoded proteins with the universal genetic code and harvested proton gradients across ancient membranes.",
      },
      {
        taxon: "Anabaena azollae",
        title: "Cyanobacteria & The Great Oxidation",
        mya: 2400,
        narration: "Oxygenic photosynthesis in cyanobacteria flooded Earth's oceans and skies with molecular oxygen, reshaping planetary chemistry forever.",
      },
      {
        taxon: "Prometheoarchaeum syntrophicum",
        title: "Asgard Archaea & Eukaryogenesis",
        mya: 2100,
        narration: "Asgard archaea extended tentacle-like protrusions to engulf ancestral bacteria, forging the symbiotic partnership that gave rise to all Eukarya.",
      },
      {
        taxon: "Eukarya",
        title: "The Nucleated Cell",
        mya: 1850,
        narration: "Armed with mitochondria and dynamic cytoskeletons, eukaryotes exploded into plants, fungi, protists, and animals.",
      },
    ],
  },
  {
    id: "birds",
    title: "Conquest of Land & Sky",
    subtitle: "From lobe-finned fishes to dinosaurs and modern birds",
    stops: [
      {
        taxon: "Latimeria chalumnae",
        title: "Lobe-Finned Pioneers",
        mya: 400,
        narration: "Sarcopterygian fishes like the coelacanth preserve the sturdy, jointed fin bones that Devonian tetrapods adapted for walking on land.",
      },
      {
        taxon: "Ambystoma mexicanum",
        title: "Amphibian Water-to-Land Bridge",
        mya: 350,
        narration: "Early amphibians retained aquatic larval development while pioneering terrestrial respiration and limb locomotion.",
      },
      {
        taxon: "Crocodylus porosus",
        title: "Archosaur Heritage",
        mya: 240,
        narration: "Crocodilians and birds are the two living branches of Archosauria, sharing four-chambered hearts and nested parental care.",
      },
      {
        taxon: "Falco peregrinus",
        title: "Avian Flight Mastery",
        mya: 66,
        narration: "Surviving the K-Pg asteroid impact, avian theropods diversified into over ten thousand flying species, including the high-speed peregrine falcon.",
      },
    ],
  },
  {
    id: "minds",
    title: "Convergent Evolution of Minds",
    subtitle: "Independent origins of intelligence across 600 million years",
    stops: [
      {
        taxon: "Animalia",
        title: "The Bilaterian Ancestor",
        mya: 650,
        narration: "Before protostomes and deuterostomes split, early animals possessed only simple nerve nets and basic sensory photoreceptors.",
      },
      {
        taxon: "Octopus vulgaris",
        title: "Cephalopod Distributed Intelligence",
        mya: 275,
        narration: "Octopuses evolved camera eyes, tool use, and half a billion neurons independently, distributing two-thirds of their nervous system across eight arms.",
      },
      {
        taxon: "Corvus corax",
        title: "Corvid Forebrain Packing",
        mya: 18,
        narration: "Ravens pack dense neuron counts into compact avian pallia, solving multi-step puzzles and planning for future rewards.",
      },
      {
        taxon: "Homo sapiens",
        title: "Symbolic Language & Self-Reflection",
        mya: 0.3,
        narration: "With a neocortex expanded through primate evolution, modern humans map the very tree of life that produced all three minds.",
      },
    ],
  },
];

type RawSpeciesTuple = [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  number,
  string,
];

const RAW_SPECIES: RawSpeciesTuple[] = [
  ["Bacteria", "Pseudomonadati", "Pseudomonadota", "Gammaproteobacteria", "Enterobacterales", "Enterobacteriaceae", "Escherichia", "Escherichia coli", "E. coli", 140, "Model organism in molecular biology; most strains are harmless gut symbionts that produce vitamin K2."],
  ["Bacteria", "Pseudomonadati", "Pseudomonadota", "Gammaproteobacteria", "Vibrionales", "Vibrionaceae", "Aliivibrio", "Aliivibrio fischeri", "Bioluminescent Vibrios", 200, "Lives symbiotically inside the Hawaiian bobtail squid's light organ, using quorum sensing to glow at night."],
  ["Bacteria", "Bacillati", "Cyanobacteriota", "Cyanophyceae", "Nostocales", "Nostocaceae", "Anabaena", "Anabaena azollae", "Nitrogen-Fixing Cyanobacterium", 2400, "Descendant of the oxygenic photosynthesizers that triggered the Great Oxidation Event over 2.4 billion years ago."],
  ["Bacteria", "Bacillati", "Bacillota", "Bacilli", "Bacillales", "Bacillaceae", "Bacillus", "Bacillus subtilis", "Hay Bacillus", 1200, "Forms extraordinarily tough endospores capable of surviving extreme heat, radiation, and even space vacuum."],
  ["Bacteria", "Bacillati", "Actinomycetota", "Actinomycetes", "Kitasatosporales", "Streptomycetaceae", "Streptomyces", "Streptomyces griseus", "Soil Actinobacterium", 450, "Produces streptomycin and geosmin\u2014the compound responsible for the earthy smell of rain (petrichor)."],
  ["Bacteria", "Thermotogati", "Deinococcota", "Deinococci", "Deinococcales", "Deinococcaceae", "Deinococcus", "Deinococcus radiodurans", "Conan the Bacterium", 1800, "One of the most radiation-resistant organisms known; can reassemble a shattered genome within hours."],
  ["Archaea", "Methanobacteriati", "Methanobacteriota", "Thermococci", "Thermococcales", "Thermococcaceae", "Pyrococcus", "Pyrococcus furiosus", "Rushing Fireball", 2800, "Hyperthermophile thriving near hydrothermal vents at 100\u00b0C; source of high-fidelity Pfu DNA polymerase."],
  ["Archaea", "Methanobacteriati", "Methanobacteriota", "Halobacteria", "Halobacteriales", "Haloarculaceae", "Haloquadratum", "Haloquadratum walsbyi", "Square Halophile", 1600, "Forms paper-thin, perfectly square cells in hypersaline salt flats, buoyed by internal gas vesicles."],
  ["Archaea", "Thermoproteati", "Thermoproteota", "Thermoprotei", "Sulfolobales", "Sulfolobaceae", "Sulfolobus", "Sulfolobus acidocaldarius", "Acid-Hot-Spring Archaeon", 2500, "Thrives in boiling volcanic springs at pH 2\u20133, oxidizing sulfur to power its metabolism."],
  ["Archaea", "Promethearchaeati", "Promethearchaeota", "Promethearchaeia", "Promethearchaeales", "Promethearchaeaceae", "Prometheoarchaeum", "Prometheoarchaeum syntrophicum", "Asgard Archaeon", 2100, "An Asgard archaeon with long tentacle-like protrusions, closely related to the ancestor of all eukaryotes."],
  ["Eukarya", "Protista", "Amoebozoa", "Tubulinea", "Euamoebida", "Amoebidae", "Amoeba", "Amoeba proteus", "Giant Amoeba", 1200, "Moves and feeds via flowing pseudopodia; its genome is roughly 100 times larger than the human genome."],
  ["Eukarya", "Protista", "Ciliophora", "Oligohymenophorea", "Peniculida", "Parameciidae", "Paramecium", "Paramecium caudatum", "Slipper Ciliate", 900, "Propelled by thousands of synchronized cilia and maintains two distinct nuclei: a macronucleus and micronucleus."],
  ["Eukarya", "Protista", "Ochrophyta", "Phaeophyceae", "Laminariales", "Laminariaceae", "Macrocystis", "Macrocystis pyrifera", "Giant Kelp", 150, "Not a true plant\u2014this brown alga can grow up to 60 cm per day, forming towering underwater forests."],
  ["Eukarya", "Protista", "Bacillariophyta", "Mediophyceae", "Thalassiosirales", "Thalassiosiraceae", "Thalassiosira", "Thalassiosira pseudonana", "Marine Diatom", 190, "Encased in an intricate glass-like silica shell (frustule); diatoms generate roughly 20% of Earth's oxygen."],
  ["Eukarya", "Protista", "Dinoflagellata", "Dinophyceae", "Noctilucales", "Noctilucaceae", "Noctiluca", "Noctiluca scintillans", "Sea Sparkle", 250, "Produces electric-blue bioluminescent waves when disturbed by ocean currents or passing swimmers."],
  ["Eukarya", "Protista", "Mycetozoa", "Myxogastria", "Physarales", "Physaraceae", "Physarum", "Physarum polycephalum", "Many-Headed Slime Mold", 1000, "A single giant multinucleated cell capable of solving mazes and replicating efficient rail networks."],
  ["Eukarya", "Fungi", "Ascomycota", "Saccharomycetes", "Saccharomycetales", "Saccharomycetaceae", "Saccharomyces", "Saccharomyces cerevisiae", "Baker's Yeast", 100, "Single-celled fungus domesticated thousands of years ago for bread, beer, and wine fermentation."],
  ["Eukarya", "Fungi", "Ascomycota", "Eurotiomycetes", "Eurotiales", "Aspergillaceae", "Penicillium", "Penicillium chrysogenum", "Penicillin Mold", 150, "Natural source of penicillin, the antibiotic that revolutionized modern medicine in the 20th century."],
  ["Eukarya", "Fungi", "Ascomycota", "Pezizomycetes", "Pezizales", "Tuberaceae", "Tuber", "Tuber melanosporum", "Black Perigord Truffle", 140, "Subterranean mycorrhizal fungus that releases potent aromas to entice mammals to disperse its spores."],
  ["Eukarya", "Fungi", "Basidiomycota", "Agaricomycetes", "Agaricales", "Amanitaceae", "Amanita", "Amanita muscaria", "Fly Agaric", 90, "Iconic red-and-white-spotted ectomycorrhizal mushroom that forms symbiotic networks with birch and pine roots."],
  ["Eukarya", "Fungi", "Basidiomycota", "Agaricomycetes", "Agaricales", "Physalacriaceae", "Armillaria", "Armillaria ostoyae", "Humongous Fungus", 65, "A single mycelial individual in Oregon spans nearly 9 square kilometers, making it among Earth's largest organisms."],
  ["Eukarya", "Fungi", "Basidiomycota", "Agaricomycetes", "Polyporales", "Polyporaceae", "Trametes", "Trametes versicolor", "Turkey Tail", 120, "White-rot wood decomposer that breaks down tough lignin, recycling forest carbon back into soil."],
  ["Eukarya", "Plantae", "Bryophyta", "Bryopsida", "Funariales", "Funariaceae", "Physcomitrium", "Physcomitrium patens", "Spreading Earthmoss", 450, "Non-vascular land plant representing one of the earliest lineages to colonize terrestrial habitats."],
  ["Eukarya", "Plantae", "Polypodiophyta", "Polypodiopsida", "Polypodiales", "Pteridaceae", "Adiantum", "Adiantum capillus-veneris", "Maidenhair Fern", 360, "Reproduces via spores rather than seeds; its water-repellent fronds shed droplets completely."],
  ["Eukarya", "Plantae", "Ginkgophyta", "Ginkgoopsida", "Ginkgoales", "Ginkgoaceae", "Ginkgo", "Ginkgo biloba", "Maidenhair Tree", 270, "Sole living species of an ancient gymnosperm division that flourished alongside the dinosaurs."],
  ["Eukarya", "Plantae", "Pinophyta", "Pinopsida", "Pinales", "Cupressaceae", "Sequoia", "Sequoia sempervirens", "Coast Redwood", 140, "Tallest tree species on Earth, reaching over 115 meters by harvesting moisture directly from coastal fog."],
  ["Eukarya", "Plantae", "Pinophyta", "Pinopsida", "Pinales", "Pinaceae", "Pinus", "Pinus longaeva", "Great Basin Bristlecone Pine", 130, "Includes individual trees over 4,800 years old, surviving harsh high-altitude limestone slopes."],
  ["Eukarya", "Plantae", "Tracheophyta", "Magnoliopsida", "Fagales", "Fagaceae", "Quercus", "Quercus alba", "White Oak", 55, "Keystone hardwood of eastern North America whose acorns sustain hundreds of wildlife species."],
  ["Eukarya", "Plantae", "Tracheophyta", "Magnoliopsida", "Caryophyllales", "Droseraceae", "Dionaea", "Dionaea muscipula", "Venus Flytrap", 60, "Carnivorous plant native to Carolina bogs; counts two trigger-hair touches within 20 seconds before snapping shut."],
  ["Eukarya", "Plantae", "Tracheophyta", "Magnoliopsida", "Asterales", "Asteraceae", "Helianthus", "Helianthus annuus", "Common Sunflower", 35, "Young flower heads track the sun from east to west each day via circadian-regulated stem growth."],
  ["Eukarya", "Plantae", "Tracheophyta", "Liliopsida", "Poales", "Poaceae", "Oryza", "Oryza sativa", "Asian Rice", 12, "Domesticated cereal grass that serves as a staple food source for more than half the human population."],
  ["Eukarya", "Plantae", "Tracheophyta", "Liliopsida", "Asparagales", "Orchidaceae", "Vanilla", "Vanilla planifolia", "Vanilla Orchid", 65, "Only widely cultivated edible orchid; its cured seed pods produce natural vanillin."],
  ["Eukarya", "Animalia", "Porifera", "Demospongiae", "Haplosclerida", "Chalinidae", "Haliclona", "Haliclona oculata", "Mermaid's Glove Sponge", 700, "Lacks true tissues or a nervous system, yet pumps thousands of times its own volume of water daily."],
  ["Eukarya", "Animalia", "Cnidaria", "Hydrozoa", "Anthoathecata", "Oceaniidae", "Turritopsis", "Turritopsis dohrnii", "Immortal Jellyfish", 550, "Can revert from a mature adult medusa back to an immature polyp stage under stress, resetting its life cycle."],
  ["Eukarya", "Animalia", "Mollusca", "Cephalopoda", "Octopoda", "Octopodidae", "Octopus", "Octopus vulgaris", "Common Octopus", 275, "Possesses three hearts, copper-based blue blood, and two-thirds of its neurons distributed across its eight arms."],
  ["Eukarya", "Animalia", "Tardigrada", "Eutardigrada", "Parachela", "Hypsibiidae", "Hypsibius", "Hypsibius exemplaris", "Water Bear", 530, "Microscopic eight-legged animal that enters cryptobiosis to survive boiling, freezing, and vacuum exposure."],
  ["Eukarya", "Animalia", "Arthropoda", "Insecta", "Hymenoptera", "Apidae", "Apis", "Apis mellifera", "Western Honey Bee", 80, "Communicates exact flower distance and direction relative to the sun through its intricate waggle dance."],
  ["Eukarya", "Animalia", "Arthropoda", "Insecta", "Lepidoptera", "Nymphalidae", "Danaus", "Danaus plexippus", "Monarch Butterfly", 30, "Completes a multi-generational 4,000 km migration across North America using a sun compass and magnetic sense."],
  ["Eukarya", "Animalia", "Arthropoda", "Malacostraca", "Stomatopoda", "Odontodactylidae", "Odontodactylus", "Odontodactylus scyllarus", "Peacock Mantis Shrimp", 190, "Strikes prey with clubs accelerating faster than a .22 caliber bullet, creating collapsing cavitation bubbles."],
  ["Eukarya", "Animalia", "Echinodermata", "Asteroidea", "Forcipulatida", "Asteriidae", "Asterias", "Asterias rubens", "Common Sea Star", 480, "Moves via a hydraulic water-vascular system and can regenerate lost arms\u2014and sometimes an entire body."],
  ["Eukarya", "Animalia", "Chordata", "Chondrichthyes", "Lamniformes", "Lamnidae", "Carcharodon", "Carcharodon carcharias", "Great White Shark", 16, "Apex cartilaginous predator capable of detecting electromagnetic fields of prey via ampullae of Lorenzini."],
  ["Eukarya", "Animalia", "Chordata", "Sarcopterygii", "Coelacanthiformes", "Latimeriidae", "Latimeria", "Latimeria chalumnae", "West Indian Ocean Coelacanth", 400, "Lobe-finned fish once thought extinct for 66 million years until rediscovered off South Africa in 1938."],
  ["Eukarya", "Animalia", "Chordata", "Actinopterygii", "Cypriniformes", "Danionidae", "Danio", "Danio rerio", "Zebrafish", 150, "Transparent embryos allow real-time imaging of vertebrate organ development; can regenerate heart muscle."],
  ["Eukarya", "Animalia", "Chordata", "Amphibia", "Urodela", "Ambystomatidae", "Ambystoma", "Ambystoma mexicanum", "Axolotl", 10, "Retains juvenile gills into adulthood (neoteny) and can flawlessly regenerate entire limbs, spinal cord, and brain tissue."],
  ["Eukarya", "Animalia", "Chordata", "Reptilia", "Crocodilia", "Crocodylidae", "Crocodylus", "Crocodylus porosus", "Saltwater Crocodile", 85, "Largest living reptile; shares a closer common ancestor with birds than with lizards or snakes."],
  ["Eukarya", "Animalia", "Chordata", "Reptilia", "Testudines", "Cheloniidae", "Chelonia", "Chelonia mydas", "Green Sea Turtle", 110, "Navigates thousands of kilometers of open ocean using Earth's magnetic field to nest on its natal beach."],
  ["Eukarya", "Animalia", "Chordata", "Aves", "Falconiformes", "Falconidae", "Falco", "Falco peregrinus", "Peregrine Falcon", 12, "Fastest animal on Earth, reaching diving speeds over 320 km/h (200 mph) during hunting stoops."],
  ["Eukarya", "Animalia", "Chordata", "Aves", "Passeriformes", "Corvidae", "Corvus", "Corvus corax", "Common Raven", 18, "Displays advanced problem-solving, future planning, and tool use rivaling great apes."],
  ["Eukarya", "Animalia", "Chordata", "Mammalia", "Monotremata", "Ornithorhynchidae", "Ornithorhynchus", "Ornithorhynchus anatinus", "Platypus", 165, "Egg-laying mammal equipped with electroreceptors in its duck-like bill and venomous ankle spurs in males."],
  ["Eukarya", "Animalia", "Chordata", "Mammalia", "Proboscidea", "Elephantidae", "Loxodonta", "Loxodonta africana", "African Savanna Elephant", 7, "Largest land animal; communicates across kilometers using low-frequency infrasound felt through its feet."],
  ["Eukarya", "Animalia", "Chordata", "Mammalia", "Artiodactyla", "Balaenopteridae", "Balaenoptera", "Balaenoptera musculus", "Blue Whale", 5, "Largest animal ever known to have existed, with a heart the size of a compact car and calls reaching 188 dB."],
  ["Eukarya", "Animalia", "Chordata", "Mammalia", "Carnivora", "Canidae", "Canis", "Canis lupus", "Gray Wolf", 2, "Highly social apex pack hunter and direct wild ancestor of all domestic dogs."],
  ["Eukarya", "Animalia", "Chordata", "Mammalia", "Carnivora", "Felidae", "Panthera", "Panthera tigris", "Tiger", 3, "Largest living felid; each tiger's stripe pattern is as unique as a human fingerprint."],
  ["Eukarya", "Animalia", "Chordata", "Mammalia", "Primates", "Hominidae", "Homo", "Homo sapiens", "Modern Human", 0.3, "Bipedal primate with complex symbolic language, cumulative culture, and the capacity to map its own evolutionary tree."],
];

export const BASELINE_SPECIES: SpeciesRecord[] = RAW_SPECIES.map(
  ([domain, kingdom, phylum, cls, order, family, genus, species, common, mya, fact]) => ({
    domain,
    kingdom,
    phylum,
    class: cls,
    order,
    family,
    genus,
    species,
    common,
    mya,
    fact,
    isCustom: false,
    extinct: false,
  })
);

export function mergeSpecies(
  baseline: SpeciesRecord[],
  custom: SpeciesRecord[]
): SpeciesRecord[] {
  const seen = new Set<string>();
  const merged: SpeciesRecord[] = [];

  for (const item of baseline) {
    const key = item.species.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push({ ...item, isCustom: false });
  }

  for (const item of custom) {
    const key = item.species.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push({ ...item, isCustom: true });
  }

  return merged;
}
