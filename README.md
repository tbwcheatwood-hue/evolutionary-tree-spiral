<div align="center">

<img src="docs/images/app-icon.png" alt="Evolutionary Tree Spiral icon" width="96" />

# Evolutionary Tree Spiral

**A native Tauri v2 desktop explorer of the Tree of Life featuring a dual-canvas WebGL2 + 2D engine, 4 animated phylogenetic layouts, offline-first biological API caching, molecular sequence alignment, counterfactual extinction modeling, and a multi-profile local AI + TTS narrator.**

![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8D8?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Backend-dea584?style=flat-square&logo=rust&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=flat-square&logo=typescript&logoColor=white)
![WebGL2](https://img.shields.io/badge/WebGL2-Instanced%20Canvas-fb7185?style=flat-square)
![SQLite](https://img.shields.io/badge/SQLite-Offline%20Cache-38bdf8?style=flat-square&logo=sqlite&logoColor=white)
![Multi-AI & TTS](https://img.shields.io/badge/AI%20Router%20%2B%20TTS-LM%20Studio%20%7C%20Ollama%20%7C%20vLLM-84cc16?style=flat-square)
![License: MIT](https://img.shields.io/badge/License-MIT-a78bfa?style=flat-square)

</div>

---

**Evolutionary Tree Spiral** maps life from **LUCA** (~3,800 MYA) through **8 taxonomic ranks** (**Domain → Kingdom → Phylum → Class → Order → Family → Genus → Species**) across a GPU-accelerated WebGL2 + 2D canvas workspace. Zoom continuously from `0.45×` out to `200,000×` across **Bacteria**, **Archaea**, and **Eukarya** (**Animalia**, **Plantae**, **Fungi**, **Protista**), morph smoothly between 4 phylogenetic layouts, scrub through 3.8 billion years of Deep Time alongside continental plate reconstructions and fossil occurrences, inspect PhyloPic silhouettes and IUCN Red List conservation overlays, align molecular markers (`Cytochrome c`, `COI`, `18S rRNA`), test counterfactual extinction scenarios, and stream clade insights or voice-narrated Deep Time Tours via local or LAN OpenAI-compatible AI & TTS endpoints.

<p align="center">
  <img src="docs/images/01-overview-luca.png" alt="Evolutionary Tree Spiral — Overview at LUCA" width="100%" />
</p>

---

## Visual Tour & Key Features

### 1. Dual-Canvas WebGL2 + 2D Engine & 4 Animated Layouts (`0.45×` – `200,000×`)
- **WebGL2 Instanced Geometry + Crisp 2D Overlay**: Hardware-accelerated WebGL2 instanced node halos and batched branch segments (`src/engine/webglRenderer.ts`) paired with a synchronized 2D overlay canvas for progressive Level-of-Detail (LOD) typography, PhyloPic silhouettes, synapomorphy callouts, Big Five extinction bands, and dashed speculative AI branches (`src/engine/renderer.ts`).
- **$O(\log n)$ Quadtree Hit-Testing & Smooth Camera**: Spatial quadtree indexing (`src/engine/quadtree.ts`) with damped camera interpolation (`0.45×` to `200,000×`), cursor-centered wheel zoom, drag pan, and pinch zoom.
- **4-Mode Layout Morphing (`450 ms` Cubic Ease-In-Out)**: Switch live between **Spiral** (fractal logarithmic spiral), **Cladogram** (orthogonal cladogram), **Chronogram** (time-calibrated horizontal phylogeny), and **Sunburst** (concentric radial ring hierarchy) (`src/engine/layouts.ts`).

<p align="center">
  <img src="docs/images/02-zoom-mammalia-deepdive.png" alt="Zoomed fractal view on Class Mammalia with streamed AI Deep Dive" width="100%" />
</p>
<p align="center"><em>Zoomed into Class <strong>Mammalia</strong> (~3,304×) showing Order branches alongside live streamed AI commentary.</em></p>

---

### 2. Biological API Integrations & Offline-First SQLite Cache
- **PhyloPic v2 Taxon Silhouettes**: Fetches sanitized vector SVG silhouettes (`sanitize_svg` strips `<script>`, event handlers, and `javascript:` URIs), stores them in SQLite `media_cache`, and renders them in the Details Panel and on canvas nodes—falling back cleanly to embedded clade emblems offline (`src-tauri/src/external_apis.rs`).
- **Open Tree of Life v3 & GBIF / IUCN Conservation Overlay**: Resolves OTT IDs, GBIF taxon keys, and IUCN Red List codes (`LC`, `NT`, `VU`, `EN`, `CR`, `EW`, `EX`), caching results in `conservation_cache`. Toggle **IUCN Status** in the HUD to color nodes by conservation threat level alongside an interactive legend.
- **PBDB v1.2 Paleo-Map Drawer & Deep Time Scrubber**: Scrub or animate from `3,800 MYA` to Present (`0 MYA`), jump to Big Five mass extinction horizons, and open the collapsible **Paleo-Map** drawer (`src/ui/paleoMap.ts`) plotting Paleobiology Database (`PBDB`) fossil occurrences over 6 simplified paleo-continental GeoJSON snapshots (`0`, `66`, `150`, `240`, `370`, `500` MYA in `src/data/paleoContinents.ts`) with hover tooltips.

---

### 3. Comparative Phylogenetics, Molecular Alignment & FASTA Support
- **Local MRCA + Canvas Highlighting**: Compare any two taxa anywhere in the tree to resolve their **Most Recent Common Ancestor (MRCA)**, divergence age, and split lineages (`findMrca()` in `src/engine/tree.ts`), highlighted in amber/gold directly on the canvas.
- **Rust Needleman-Wunsch & Levenshtein Genomics (`src-tauri/src/genomics.rs`)**: Switch to the **Molecular** tab in the Details Panel to align seeded or imported sequences across `Cytochrome c`, `COI`, and `18S rRNA`. View percent identity, substitution/indel counts, Levenshtein edit distance, and a color-coded residue diff ribbon (`.mol-match`, `.mol-cons`, `.mol-mis`), or import custom FASTA entries directly into SQLite `molecular_sequences`.

<p align="center">
  <img src="docs/images/03-compare-clades-mrca.png" alt="Compare Clades between Homo sapiens and Octopus vulgaris showing Animalia MRCA" width="100%" />
</p>
<p align="center"><em>Comparing <strong>Homo sapiens</strong> and <strong>Octopus vulgaris</strong> at <code>200,000×</code> zoom: local MRCA resolves to Kingdom <strong>Animalia</strong> (~1,645 MYA) with diverging paths and streamed trait comparison.</em></p>

---

### 4. Counterfactual "What-If" Extinction Sandbox
- **Interactive Clade Pruning & Extinction Toggles**: Enter **Sandbox** mode (`#sandboxBanner`) to prune any clade or toggle Big Five extinction events (e.g., avert K-Pg or trigger custom crises), watching cascading biodiversity loss statistics recompute in real time (`src/engine/sandbox.ts`).
- **Volatile Speculative AI Radiations**: Click **Simulate Alternate Evolution** in Sandbox mode to have the AI synthesize plausible post-extinction radiations rendered as dotted-violet `SPECULATIVE` branches on the tree without altering your canonical `custom_species.json` taxonomy.

---

### 5. Multi-Profile AI Router, Local TTS Narration, Workspaces & Productivity
- **Multi-Profile AI Router (`Fast` vs `Deep` Roles)**: Configure multiple OpenAI-compatible profiles (**LM Studio**, **Ollama**, **vLLM**, or LAN/Cloud endpoints with optional Bearer API keys) and assign separate **Fast** (quick summaries / comparisons) and **Deep** (clade expansion / sandbox simulations) routing profiles (`src/ui/settingsModal.ts`, `src-tauri/src/lm_studio.rs`).
- **Guided Deep Time Tours + Rust TTS Narration**: Launch curated tours (`luca`, `birds`, `minds` in `src/ui/tours.ts`) that fly the camera through evolutionary milestones synchronized with the Deep Time Scrubber and optional local TTS playback (`http://localhost:8880/v1/audio/speech`), normalized in pure Rust to **48 kHz 16-bit stereo WAV** with a `400 ms` lead-in pad played via `paplay` / `pw-play` / `aplay` (`src-tauri/src/tts.rs`).
- **Command Palette (`Ctrl+K` / `Cmd+K`), Workspaces & Markdown Field Notes**: Fuzzy-search taxa, run `compare <A> <B>`, switch layouts/overlays, launch tours, save/restore SQLite **Workspaces** (camera, zoom, layout, MYA horizon, pinned taxa, overlays), edit per-taxon **Field Notes**, and import/export **Newick**, **JSON**, **Vector SVG**, and **High-Res PNG** snapshots (`src/data/importers.ts`, `src/ui/importExportModal.ts`).

<p align="center">
  <img src="docs/images/04-lm-studio-settings.png" alt="AI Router and TTS Settings modal over Plantae spiral" width="100%" />
</p>
<p align="center"><em>Top-bar AI status pill opens multi-profile <strong>AI Router &amp; Voice Narration Settings</strong> for LM Studio, Ollama, vLLM, and local TTS speech endpoints.</em></p>

---

## Architecture

```mermaid
flowchart LR
  subgraph Frontend["Frontend (Vite + TypeScript + Dual Canvas)"]
    Engine["Render & Layout Engine<br/>webglRenderer.ts · renderer.ts · layouts.ts · quadtree.ts · sandbox.ts"]
    UI["HUD & Panels<br/>detailsPanel · aiPanel · paleoMap · timeScrubber · tours · workspaces · commandPalette"]
    IPC["tauriApi.ts<br/>28 invoke() wrappers + listen()"]
    UI <--> Engine
    UI <--> IPC
  end

  subgraph Backend["Rust Backend (src-tauri)"]
    Cmds["lib.rs Command Router"]
    Mods["lm_studio.rs · external_apis.rs · genomics.rs · storage.rs · tts.rs"]
    Cmds --> Mods
  end

  subgraph StorageAndServices["Local Storage, Services & Bio APIs"]
    SQLite["SQLite (evolutionary_tree.db)<br/>media · conservation · fossils · genomics · workspaces · notes"]
    JsonFiles["config.json · custom_species.json"]
    AI["LM Studio / Ollama / vLLM / TTS<br/>(paplay / pw-play / aplay)"]
    Bio["PhyloPic v2 · OTL v3 · GBIF v1 · PBDB v1.2"]
  end

  IPC -- "Tauri IPC Commands" --> Cmds
  Mods -- "lm-token / lm-done / lm-error" --> IPC
  Mods <--> SQLite
  Mods <--> JsonFiles
  Mods <--> AI
  Mods <--> Bio
```

### Project Structure

```text
evolutionary-tree-spiral/
├── index.html                   # Dual-canvas app shell, drawers, scrubber, tabs & modals
├── package.json                 # Vite + TypeScript + Tauri CLI scripts
├── tsconfig.json
├── vite.config.ts
├── docs/images/                 # App icon & documentation screenshots
├── src/
│   ├── main.ts                  # App bootstrap, shortcuts, overlay & workspace wiring
│   ├── state.ts                 # Reactive AppState store & sandbox state mutators
│   ├── styles.css               # Dark-mode HUD, dual-canvas stack, diff ribbon & modal styles
│   ├── types.ts                 # Shared TypeScript interfaces across engine, AI, APIs & UI
│   ├── data/
│   │   ├── species.ts           # 54 baseline species, IUCN codes, Big Five, traits & tours
│   │   ├── paleoContinents.ts   # 6 simplified continental plate GeoJSON snapshots (0–500 MYA)
│   │   └── importers.ts         # Newick / JSON importers & SVG/PNG exporters
│   ├── engine/
│   │   ├── tree.ts              # 8-rank tree builder, MYA stats & local MRCA resolver
│   │   ├── layout.ts            # Layout facade re-exporting multi-mode layout algorithms
│   │   ├── layouts.ts           # Spiral, Cladogram, Chronogram & Sunburst morph interpolation
│   │   ├── quadtree.ts          # O(log n) spatial index for pointer hit-testing
│   │   ├── sandbox.ts           # Counterfactual clade pruning & cascading loss metrics
│   │   ├── webglRenderer.ts     # WebGL2 instanced node & batched branch shader renderer
│   │   └── renderer.ts          # Dual-canvas orchestrator, LOD labels, PhyloPic & camera
│   ├── services/
│   │   └── tauriApi.ts          # Typed wrappers for all 28 Tauri commands & SSE events
│   └── ui/
│       ├── aiPanel.ts           # Role-routed Deep Dive, Compare Clades, Expand & Sandbox AI
│       ├── breadcrumbs.ts       # Clickable taxonomic lineage bar
│       ├── commandPalette.ts    # Fuzzy Ctrl+K / Cmd+K command & comparison palette
│       ├── detailsPanel.ts      # Taxon hero, silhouette, AI / Molecular / Field Notes tabs
│       ├── importExportModal.ts # Newick/JSON import & SVG/PNG export modal
│       ├── legend.ts            # Bottom quick-jump clade pills
│       ├── paleoMap.ts          # Collapsible PBDB paleogeographic map drawer
│       ├── search.ts            # Real-time autocomplete search
│       ├── settingsModal.ts     # Multi-profile AI router & local TTS settings modal
│       ├── timeScrubber.ts      # Deep Time slider (3,800–0 MYA) & Big Five chips
│       ├── toast.ts             # Non-blocking status notifications
│       ├── tours.ts             # Guided Deep Time Tour controller with TTS narration
│       └── workspaces.ts        # Workspace selector & snapshot persistence controls
└── src-tauri/
    ├── Cargo.toml
    ├── build.rs
    ├── tauri.conf.json          # Window & bundle configuration
    ├── capabilities/default.json
    ├── icons/                   # icon.svg + 32x32, 128x128, 128x128@2x, icon.png
    └── src/
        ├── lib.rs               # 28 registered Tauri commands & TtsPlayerState
        ├── main.rs              # Native binary entrypoint
        ├── storage.rs           # AppConfig, custom_species.json & SQLite schema/cache DAO
        ├── external_apis.rs     # PhyloPic v2, OTL v3, GBIF v1/IUCN & PBDB v1.2 clients
        ├── genomics.rs          # Seeded markers, FASTA parser & Needleman-Wunsch alignment
        ├── lm_studio.rs         # Multi-profile SSE streaming, clade expansion & sandbox AI
        └── tts.rs               # OpenAI-speech HTTP client, 48kHz WAV normalizer & OS audio
```

---

## Tauri IPC Commands (28 Total)

| Module | Commands | Purpose |
| :--- | :--- | :--- |
| `lm_studio.rs` | `lm_health_check`, `lm_chat_stream`, `lm_expand_clade`, `lm_simulate_sandbox` | Multi-endpoint health check (with optional Bearer key), SSE token streaming (`lm-token`/`lm-done`/`lm-error`), strict 8-rank clade JSON merge, and counterfactual speculative branch synthesis. |
| `storage.rs` | `load_config`, `save_config`, `load_custom_species`, `save_custom_species`, `list_workspaces`, `save_workspace`, `rename_workspace`, `load_workspace`, `delete_workspace`, `save_field_note`, `load_field_note`, `list_field_notes` | App-data JSON persistence (`config.json`, `custom_species.json`) plus SQLite CRUD for workspaces and per-taxon markdown field notes. |
| `external_apis.rs` | `get_taxon_silhouette`, `resolve_taxon_metadata`, `list_cached_conservation`, `get_fossil_occurrences`, `get_molecular_sequence`, `put_molecular_sequence` | Offline-first cached PhyloPic v2 SVG fetcher + sanitizer, OTL v3 + GBIF v1 / IUCN Red List resolver, PBDB v1.2 fossil occurrence fetcher, and sequence cache accessors. |
| `genomics.rs` | `compare_molecular_markers`, `import_fasta_sequences`, `list_seeded_markers` | Seeded marker lookup (`Cytochrome c`, `COI`, `18S rRNA`), FASTA import, Needleman-Wunsch alignment, Levenshtein distance, and diff stats. |
| `tts.rs` | `tts_speak`, `tts_stop`, `tts_test_voice` | Synthesizes speech via OpenAI-compatible `/v1/audio/speech`, resamples/pads WAV audio to **48 kHz 16-bit stereo**, and plays via `paplay` → `pw-play` → `aplay`. |

---

## SQLite & App-Data Storage Schema

User settings (`config.json`), validated expanded species (`custom_species.json`), and local biological/session caches (`evolutionary_tree.db`) are stored inside the platform's Tauri `app_data_dir()` (on Linux, `~/.local/share/com.jawbs.evolutionary-tree-spiral/`):

- **SQLite tables (`src-tauri/src/storage.rs`)**:
  - `media_cache` — cached sanitized PhyloPic SVGs and attribution
  - `conservation_cache` — cached GBIF keys, OTT IDs, and IUCN status codes
  - `fossil_cache` — cached PBDB occurrences JSON by taxon
  - `molecular_sequences` — `(taxon_id, marker)` genetic sequences (`Cytochrome c`, `COI`, `18S rRNA`, FASTA imports)
  - `workspaces` — saved viewport snapshots (camera, zoom, layout, MYA horizon, filters, pinned taxa)
  - `field_notes` — workspace-scoped per-taxon markdown notes
  - `taxa` — structured taxonomy table
- **`custom_species.json` validation**: All 8 taxonomic ranks plus `common` and `fact` must be non-empty, `domain` normalizes to `Bacteria` / `Archaea` / `Eukarya`, `species` requires a binomial name, `mya` must be within `0.0..=4000.0`, and generated species must match the parent lineage and avoid duplicates.

---

## Navigation & Keyboard Shortcuts

| Input | Action |
| :--- | :--- |
| **`Ctrl+K` / `Cmd+K`** | Open fuzzy **Command Palette** (jump to taxa, `compare A B`, switch layouts/overlays, launch tours, `workspace <name>`) |
| **Mouse Wheel / Pinch** | Cursor-centered zoom (`0.45×` to `200,000×`) |
| **Click & Drag** | Smooth pan across the canvas |
| **Click Any Node** | Fly smoothly to the clade, update breadcrumbs, load silhouette/conservation/fossils & Details Panel |
| **Search Bar (`↑` / `↓` / `Enter`)** | Autocomplete across scientific names, common names, and ranks |
| **Layout Switcher (`Spiral` / `Clado` / `Chrono` / `Sunburst`)** | Smooth 450 ms animated morph between layouts |
| **`+` or `=` / `-`** | Zoom in / Zoom out |
| **`Esc`** | Close active modal/search if open, otherwise reset camera to **LUCA** |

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
- **Linux TTS audio playback utilities** (optional, for voice narration): `pulseaudio-utils` (`paplay`), `pipewire-bin` (`pw-play`), or `alsa-utils` (`aplay`).
- **Windows / macOS**: WebView2 + MSVC Build Tools on Windows; Xcode Command Line Tools on macOS.

### Development & Testing

```bash
# Install frontend dependencies
npm install

# Typecheck & bundle frontend
npx tsc --noEmit && npm run build

# Run Rust checks and all 19 backend unit tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml

# Launch in Tauri development mode
npm run tauri dev
```

### Release Build

```bash
npm run tauri build
```

Generated Linux artifacts:
- Native release binary: `src-tauri/target/release/evolutionary-tree-spiral`
- Debian package: `src-tauri/target/release/bundle/deb/Evolutionary Tree Spiral_1.0.0_amd64.deb`

### Linux Desktop Launcher Install

```bash
mkdir -p "$HOME/.local/bin" "$HOME/.local/share/icons" "$HOME/.local/share/applications"
mkdir -p "$HOME/.local/share/icons/hicolor/128x128/apps" \
         "$HOME/.local/share/icons/hicolor/256x256/apps" \
         "$HOME/.local/share/icons/hicolor/scalable/apps"

install -m 755 src-tauri/target/release/evolutionary-tree-spiral "$HOME/.local/bin/evolutionary-tree-spiral"
cp src-tauri/icons/icon.png "$HOME/.local/share/icons/evolutionary-tree-spiral.png"
cp src-tauri/icons/128x128.png "$HOME/.local/share/icons/hicolor/128x128/apps/evolutionary-tree-spiral.png"
cp src-tauri/icons/128x128@2x.png "$HOME/.local/share/icons/hicolor/256x256/apps/evolutionary-tree-spiral.png"
cp src-tauri/icons/icon.svg "$HOME/.local/share/icons/hicolor/scalable/apps/evolutionary-tree-spiral.svg"

cat > "$HOME/.local/share/applications/evolutionary-tree-spiral.desktop" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Evolutionary Tree Spiral
Comment=Interactive Evolutionary Tree of Life Explorer with WebGL2, Genomics, Paleo-Map, Sandbox & AI Router
Exec=$HOME/.local/bin/evolutionary-tree-spiral
Icon=$HOME/.local/share/icons/evolutionary-tree-spiral.png
Terminal=false
Categories=Science;Education;Biology;
StartupNotify=true
StartupWMClass=evolutionary-tree-spiral
EOF
chmod +x "$HOME/.local/share/applications/evolutionary-tree-spiral.desktop"
```

---

## Multi-Profile AI Router & Local TTS Setup

1. Start one or more OpenAI-compatible servers—for example **LM Studio** (`http://localhost:1234/v1`), **Ollama** (`http://localhost:11434/v1`), **vLLM**, or a LAN/cloud endpoint.
2. Click the **AI Router** pill in the top-right HUD to open **Settings**.
3. Add or edit profiles, click **Test & Refresh** to populate available models, and assign separate **Fast** and **Deep** routing roles.
4. *(Optional)* Enable **Local TTS Narration**, point to an OpenAI-speech compatible server (such as Kokoro TTS at `http://localhost:8880/v1/audio/speech`), set voice ID (e.g. `af_heart`) and speed, and click **Test Voice Output** to verify 48 kHz stereo audio playback before launching **Tours**.

---

## License

Released under the [MIT License](LICENSE).
