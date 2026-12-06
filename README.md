<div align="center">

<img src="docs/images/app-icon.png" alt="Evolutionary Tree Spiral icon" width="96" />

# Evolutionary Tree Spiral

**A native Tauri v2 desktop explorer of the Tree of Life arranged as a fractal logarithmic spiral, paired with local LM Studio evolutionary insights.**

![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8D8?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Backend-dea584?style=flat-square&logo=rust&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white)
![LM Studio](https://img.shields.io/badge/LM%20Studio-Local%20AI-84cc16?style=flat-square)
![License: MIT](https://img.shields.io/badge/License-MIT-a78bfa?style=flat-square)

</div>

---

**Evolutionary Tree Spiral** maps life from **LUCA** (~3,800 MYA) through **8 taxonomic ranks** (**Domain → Kingdom → Phylum → Class → Order → Family → Genus → Species**) inside a self-similar fractal logarithmic spiral. Zoom smoothly from `0.45×` out to `200,000×` across **Bacteria**, **Archaea**, and **Eukarya** (**Animalia**, **Plantae**, **Fungi**, **Protista**), inspect divergence estimates and biological notes, calculate Most Recent Common Ancestors (MRCA) locally, and optionally connect a local **LM Studio** server to stream clade deep dives, compare evolutionary divergences, and grow the tree with validated descendant species persisted to disk.

<p align="center">
  <img src="docs/images/01-overview-luca.png" alt="Evolutionary Tree Spiral — Overview at LUCA" width="100%" />
</p>

---

## Visual Tour & Key Features

### 1. Fractal Logarithmic Spiral & Smooth LOD Rendering (`0.45×` – `200,000×`)
- **8-Rank Taxonomic Hierarchy**: Baseline dataset of **54 curated species** across all major domains and eukaryotic kingdoms, with crown/stem MYA divergence estimation and descending branch-weight ordering.
- **Self-Similar Spiral Layout**: Children are placed along curved logarithmic spiral arms inside non-overlapping clade territories weighted by species count (`src/engine/layout.ts`).
- **Level-of-Detail (LOD) Canvas Engine**: Smooth exponential camera damping (`lerp = 0.14`), cursor-centered wheel zoom, click-and-drag pan, touch pinch-to-zoom, hit-testing on visible nodes, and progressive label/halo fade-in (`src/engine/renderer.ts`).

<p align="center">
  <img src="docs/images/02-zoom-mammalia-deepdive.png" alt="Zoomed fractal view on Class Mammalia with streamed LM Studio Deep Dive" width="100%" />
</p>
<p align="center"><em>Zoomed into Class <strong>Mammalia</strong> (~3,304×) showing Order branches (Carnivora, Monotremata, Proboscidea, Artiodactyla, Primates) alongside a live streamed LM Studio Deep Dive.</em></p>

---

### 2. Comparative Phylogenetics (Local MRCA + AI Synthesis)
- **Compare Clades**: Pick any second taxon anywhere in the tree to immediately compute their **Most Recent Common Ancestor (MRCA)**, divergence age, and diverging lineage paths locally in TypeScript (`findMrca()` in `src/engine/tree.ts`).
- **Canvas Highlighting**: Both the comparison target and the MRCA node are highlighted in amber/gold directly on the spiral, with one-click jump navigation to the MRCA.
- **Streamed Comparison**: When LM Studio is connected, tokens stream directly into the Details Panel comparing shared ancestral traits and key divergences.

<p align="center">
  <img src="docs/images/03-compare-clades-mrca.png" alt="Compare Clades between Homo sapiens and Octopus vulgaris showing Animalia MRCA" width="100%" />
</p>
<p align="center"><em>Comparing <strong>Homo sapiens</strong> and <strong>Octopus vulgaris</strong> at <code>200,000×</code> zoom: local MRCA resolves to Kingdom <strong>Animalia</strong> (~1,645 MYA) with diverging paths and streamed trait comparison.</em></p>

---

### 3. Branch Expansion, Persistence & Local LM Studio Settings
- **Expand Branch**: Ask LM Studio to generate 3–5 real extant or well-known species strictly under any higher-rank clade (Domain through Genus). The Rust backend strips `<think>` blocks and code fences, validates every field against the 8-rank schema and parent lineage, deduplicates case-insensitively, persists new entries to `custom_species.json`, and triggers a live spiral re-layout. AI-added nodes are marked with a lime ring on the canvas and an `AI` badge in the branch list.
- **Zero-CORS Rust HTTP & Streaming**: All `/v1/models` and `/v1/chat/completions` calls run inside Rust (`reqwest` + `tokio` + `futures-util`) and emit Tauri window events (`lm-token`, `lm-done`, `lm-error`).
- **100% Offline Resilient**: If LM Studio is offline, every explorer feature—zoom, pan, search, breadcrumbs, legend, details, and local MRCA calculation—continues working with zero crashes and clean Retry/Settings controls.

<p align="center">
  <img src="docs/images/04-lm-studio-settings.png" alt="LM Studio Settings modal over Plantae spiral" width="100%" />
</p>
<p align="center"><em>Top-bar status pill opens the <strong>LM Studio Settings</strong> modal to configure endpoint URL, refresh and choose a loaded model, and tune temperature.</em></p>

---

## Architecture

```mermaid
flowchart LR
  subgraph Frontend["Frontend (Vite + TypeScript + HTML5 Canvas)"]
    UI["HUD & Panels<br/>Breadcrumbs · Search · Details · Legend · Settings"]
    Engine["Spiral Engine<br/>tree.ts · layout.ts · renderer.ts"]
    IPC["tauriApi.ts<br/>invoke() + listen()"]
    UI <--> Engine
    UI <--> IPC
  end

  subgraph Backend["Rust Backend (src-tauri)"]
    Cmds["Tauri Commands<br/>lm_studio.rs · storage.rs"]
    Reqwest["reqwest + tokio SSE Stream<br/>JSON & 8-Rank Validator"]
    Cmds --> Reqwest
  end

  subgraph External["Local Services & OS App Data"]
    LMS["LM Studio Server<br/>http://localhost:1234/v1"]
    Disk["config.json<br/>custom_species.json"]
  end

  IPC -- "Tauri Commands" --> Cmds
  Cmds -- "lm-token / lm-done / lm-error" --> IPC
  Reqwest <--> LMS
  Cmds <--> Disk
```

### Project Structure

```text
evolutionary-tree-spiral/
├── index.html                   # Desktop app shell (HUD, canvas, modals)
├── package.json                 # Vite + TypeScript + Tauri CLI scripts
├── tsconfig.json
├── vite.config.ts
├── docs/images/                 # App icon & documentation screenshots
├── src/
│   ├── main.ts                  # App bootstrap, keyboard shortcuts, state wiring
│   ├── styles.css               # Dark-mode theme (#080a0f, #a78bfa, #84cc16, #d97706)
│   ├── types.ts                 # Shared TypeScript interfaces
│   ├── data/
│   │   └── species.ts           # 54-species 8-rank baseline + custom merger
│   ├── engine/
│   │   ├── tree.ts              # 8-rank tree builder, MYA stats, MRCA helper
│   │   ├── layout.ts            # Fractal logarithmic spiral layout
│   │   └── renderer.ts          # LOD HTML5 Canvas renderer & damped camera
│   ├── services/
│   │   └── tauriApi.ts          # Typed Tauri invoke() and event listener wrappers
│   └── ui/
│       ├── aiPanel.ts           # Deep Dive, Compare Clades, Expand Branch UI
│       ├── breadcrumbs.ts       # Clickable taxonomic lineage bar
│       ├── detailsPanel.ts      # Clade details, stats, descendant branch list
│       ├── legend.ts            # Bottom quick-jump clade pills
│       ├── search.ts            # Real-time autocomplete search
│       ├── settingsModal.ts     # Top-bar LM Studio pill + configuration modal
│       └── toast.ts             # Non-blocking status notifications
└── src-tauri/
    ├── Cargo.toml
    ├── build.rs
    ├── tauri.conf.json          # 1440×900 dark window & bundle configuration
    ├── capabilities/default.json
    ├── icons/                   # SVG source + 32/128/256/512 RGBA PNG icons
    └── src/
        ├── lib.rs               # Tauri command registration
        ├── main.rs              # Native binary entrypoint
        ├── lm_studio.rs         # Health check, SSE streaming, clade expansion
        └── storage.rs           # App-data persistence & 8-rank validation
```

---

## Tauri IPC Commands

| Command | Module | Purpose |
| :--- | :--- | :--- |
| `lm_health_check(base_url)` | `lm_studio.rs` | Pings `GET {base_url}/models` with a 5s timeout; returns `{ connected, models, error, endpoint }`. |
| `lm_chat_stream(base_url, model, messages, temperature, request_id)` | `lm_studio.rs` | Streams `POST {base_url}/chat/completions` SSE chunks and emits `lm-token`, `lm-done`, and `lm-error` events. |
| `lm_expand_clade(base_url, model, lineage, existing_children, existing_species, temperature)` | `lm_studio.rs` | Requests 3–5 real species in JSON, strips `<think>`/fences, validates 8-rank schema & lineage, deduplicates, and saves to `custom_species.json`. |
| `load_config()` / `save_config(config)` | `storage.rs` | Loads/persists `config.json` (`lm_base_url`, `selected_model`, `temperature`) in OS app-data directory. |
| `load_custom_species()` / `save_custom_species(species)` | `storage.rs` | Loads/persists validated AI-expanded species in `custom_species.json`. |

---

## 8-Rank Taxonomy & Persistence Schema

User settings (`config.json`) and expanded species (`custom_species.json`) are stored in the platform's Tauri `app_data_dir()` (for example `~/.local/share/com.jawbs.evolutionary-tree-spiral/` on Linux).

Each record in `custom_species.json` follows this validated schema:

```json
{
  "domain": "Eukarya",
  "kingdom": "Animalia",
  "phylum": "Chordata",
  "class": "Mammalia",
  "order": "Carnivora",
  "family": "Felidae",
  "genus": "Panthera",
  "species": "Panthera leo",
  "common": "African Lion",
  "mya": 3.5,
  "fact": "Social apex felid living in prides across African savannas."
}
```

**Validation rules enforced in Rust (`src-tauri/src/storage.rs`):**
- All 8 rank fields plus `common` and `fact` must be non-empty.
- `domain` must normalize to `Bacteria`, `Archaea`, or `Eukarya`.
- `species` must be a binomial name (at least 2 whitespace-separated words).
- `mya` must be finite and within `0.0..=4000.0`.
- Every non-Root rank in the selected `lineage` must match the generated species record (case-insensitive, normalized to canonical casing) and must not duplicate an existing baseline or custom species.

---

## Navigation & Keyboard Shortcuts

| Input | Action |
| :--- | :--- |
| **Mouse Wheel / Pinch** | Cursor-centered zoom (`0.45×` to `200,000×`) |
| **Click & Drag** | Smooth pan across the spiral |
| **Click Any Node** | Fly smoothly to the clade, update breadcrumbs & Details Panel |
| **Search Bar (`↑` / `↓` / `Enter`)** | Autocomplete across scientific names, common names, and ranks |
| **Breadcrumbs / Legend Pills** | Jump up the lineage or straight to major clades |
| **`+` or `=`** | Zoom in |
| **`-`** | Zoom out |
| **`Esc`** | Close modal/search if open, otherwise reset camera to **LUCA** |

---

## Build & Installation

### Prerequisites
- **Node.js** `>= 20` and **npm**
- **Rust** (`rustc` + `cargo`, stable toolchain)
- **Linux Tauri v2 system libraries** (Debian/Ubuntu):
  ```bash
  sudo apt update && sudo apt install -y \
    libwebkit2gtk-4.1-dev libssl-dev libgtk-3-dev \
    librsvg2-dev build-essential curl wget file
  ```
- **Windows**: Microsoft Edge WebView2 Runtime + MSVC C++ Build Tools.
- **macOS**: Xcode Command Line Tools.

### Development & Testing

```bash
# Install frontend dependencies
npm install

# Run frontend typecheck + production Vite bundle
npm run build

# Run Rust unit tests (taxonomy validation, JSON extraction, config round-trip)
cd src-tauri && cargo test && cargo check && cd ..

# Launch in Tauri development mode
npm run tauri dev
```

### Release Build

```bash
npm run tauri build
```

Artifacts on Linux are generated at:
- Binary: `src-tauri/target/release/evolutionary-tree-spiral`
- Debian installer: `src-tauri/target/release/bundle/deb/Evolutionary Tree Spiral_1.0.0_amd64.deb`

### Linux Desktop Launcher Install

```bash
mkdir -p ~/.local/bin ~/.local/share/icons ~/.local/share/applications
cp src-tauri/target/release/evolutionary-tree-spiral ~/.local/bin/evolutionary-tree-spiral
chmod +x ~/.local/bin/evolutionary-tree-spiral
cp src-tauri/icons/icon.png ~/.local/share/icons/evolutionary-tree-spiral.png

cat > ~/.local/share/applications/evolutionary-tree-spiral.desktop <<'EOF'
[Desktop Entry]
Version=1.0
Type=Application
Name=Evolutionary Tree Spiral
Comment=Interactive Evolutionary Tree of Life Spiral Explorer with LM Studio Insights
Exec=/home/livingroom/.local/bin/evolutionary-tree-spiral
Icon=/home/livingroom/.local/share/icons/evolutionary-tree-spiral.png
Terminal=false
Categories=Science;Education;Biology;
StartupNotify=true
StartupWMClass=evolutionary-tree-spiral
EOF
chmod +x ~/.local/share/applications/evolutionary-tree-spiral.desktop
```

*(Replace `/home/livingroom` with your `$HOME` path if installing under a different user.)*

---

## LM Studio Setup

1. Open **LM Studio**, load an instruction-tuned chat model (e.g. `qwen3.5-9b`, `google/gemma-4-12b-qat`, or `qwen/qwen3-30b-a3b`), and start the local server on port `1234` (OpenAI-compatible `/v1` API).
2. In **Evolutionary Tree Spiral**, click the **LM Studio** status pill in the top-right bar to open **Settings**.
3. Verify the endpoint (`http://localhost:1234/v1` by default), click **Refresh Models**, choose your loaded model, adjust temperature (`0.40` default), and click **Save Settings**.

---

## License

Released under the [MIT License](LICENSE).
