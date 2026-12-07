<div align="center">

<img src="docs/images/app-icon.png" alt="Evolutionary Tree Spiral icon" width="96" />

# Evolutionary Tree Spiral

**A native Tauri v2 massive-scale Tree of Life explorer built to scale to 2.35M+ species with viewport-driven fractal LOD streaming, `<1 ms` Nested Set MRCA queries, sub-10ms FTS5 search, WebGL2 `10,000,000×` deep zoom, Three.js 3D Time-Helix & 3D Specimen Lab, Reticulate Evolution overlays, Living World Media (iNaturalist + Xeno-canto v3), 60 FPS video export, local MCP server control, and Deep Time Challenge games.**

![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8D8?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Backend-dea584?style=flat-square&logo=rust&logoColor=white)
![Scale: 2.35M+ Species](https://img.shields.io/badge/Scale-2.35M%2B%20Species-84cc16?style=flat-square)
![Zoom: 10M×](https://img.shields.io/badge/Deep%20Zoom-10%2C000%2C000%C3%97-a78bfa?style=flat-square)
![Three.js 3D](https://img.shields.io/badge/Three.js-3D%20Helix%20%26%20Specimens-22d3ee?style=flat-square)
![WebGL2](https://img.shields.io/badge/WebGL2-Float64%20Origin-fb7185?style=flat-square)
![SQLite FTS5](https://img.shields.io/badge/SQLite-Nested%20Set%20%2B%20FTS5-38bdf8?style=flat-square&logo=sqlite&logoColor=white)
![MCP Server](https://img.shields.io/badge/MCP-Local%20HTTP%2FSSE-facc15?style=flat-square)
![License: MIT](https://img.shields.io/badge/License-MIT-a78bfa?style=flat-square)

</div>

---

**Evolutionary Tree Spiral** maps life from **LUCA** (~3,800 MYA) through **8 taxonomic ranks** (**Domain → Kingdom → Phylum → Class → Order → Family → Genus → Species**) across a GPU-accelerated dual-canvas WebGL2 + 2D engine. Engineered around a split SQLite architecture (`user_data.db` + hot-swappable `packs/taxonomy_<pack_id>.db`), the app starts instantaneously on the curated 54-species core pack and scales seamlessly to the full **~2.35 million-species Open Tree of Life** synthetic tree without bloating browser memory or blocking frame pacing.

<p align="center">
  <img src="docs/images/01-overview-luca.png" alt="Evolutionary Tree Spiral — Overview at LUCA" width="100%" />
</p>

---

## Visual Tour & Key Features

### 1. Viewport-Driven Fractal LOD Engine & `10,000,000×` Deep Zoom
- **Rust Priority-Queue LOD Streaming (`src-tauri/src/lod.rs`)**: Rather than pushing millions of nodes into JS memory, `query_lod_viewport` expands the tree on demand inside Rust using deterministic `f64` angular sectors weighted by `leaf_count`, capping active geometry at a configurable node budget (default `3,500`, max `5,000`) while always force-including focused, comparison/MRCA, and active tour lineages.
- **Float64 Origin Recentering in WebGL2 (`src/engine/webglRenderer.ts`, `src/engine/lodStream.ts`)**: Computes world positions in 64-bit `Float64` on the CPU and subtracts `(camX, camY)` before uploading camera-relative `Float32` vertices to WebGL2 shaders—eliminating floating-point vertex jitter all the way to **`10,000,000×`** zoom, backed by a bounded **15,000-node frontend LRU cache**.
- **Collapsed Density Buds & Label Decluttering (`src/engine/renderer.ts`)**: Unexpanded internal clades render as glowing fractal buds with species-count pill badges (e.g., `Coleoptera · 389,412 spp.`). Hovering previews top sub-clades via `get_taxon_children`; clicking zooms in and streams child branches, while screen-space priority collision decluttering keeps up to `3,500` visible nodes crisp across **Spiral**, **Cladogram**, **Chronogram**, and **Sunburst** layouts.

<p align="center">
  <img src="docs/images/02-zoom-mammalia-deepdive.png" alt="Zoomed fractal view on Class Mammalia with streamed AI Deep Dive" width="100%" />
</p>
<p align="center"><em>Zoomed into Class <strong>Mammalia</strong> alongside live streamed AI commentary and sub-clade details.</em></p>

---

### 2. Split-Database Architecture, Nested Sets (`<1 ms` MRCA) & FTS5 Search
- **Zero-Data-Loss Split Storage (`src-tauri/src/storage.rs`)**:
- **User Data Persistence (`user_data.db`)**: Stores `workspaces`, `field_notes`, `media_cache`, `conservation_cache`, `fossil_cache`, `molecular_sequences`, `ai_cache`, `custom_taxa_overlays`, `specimen_cache`, `field_media_cache`, and `challenge_scores` (auto-migrated cleanly from legacy schemas).
  - `packs/taxonomy_<pack_id>.db`: Read-only memory-mapped taxonomy packs managed behind a thread-safe `RwLock` so swapping between the bundled `core` pack and the `otl_full` 2.35M-species pack happens live with zero restart and zero risk to user notes, workspaces, or AI branch additions.
- **Euler-Tour Nested Set Indexing**: Precomputes `(lft, rgt, depth, leaf_count)` for every node, enabling **Most Recent Common Ancestor (MRCA)**, full lineage paths, and subtree checks in `< 1 ms` even across 100,000+ to 2.35M+ node packs.
- **Sub-10ms FTS5 Search & Command Palette (`src/ui/search.ts`, `src/ui/commandPalette.ts`)**: Both the HUD search box and `Ctrl+K` / `Cmd+K` Command Palette query SQLite `taxa_fts` (`unicode61 remove_diacritics 2`) with an `80 ms` debounce, ranking exact matches and major clades first, computing deterministic `Float64` coordinates via `locate_taxon_world_coords`, flying directly to any taxon anywhere on the Tree of Life, and supporting `compare <A> <B>` MRCA lookups.

<p align="center">
  <img src="docs/images/03-compare-clades-mrca.png" alt="Compare Clades between Homo sapiens and Octopus vulgaris showing Animalia MRCA" width="100%" />
</p>
<p align="center"><em>Comparing <strong>Homo sapiens</strong> and <strong>Octopus vulgaris</strong>: Nested Set MRCA resolves instantaneously to Kingdom <strong>Animalia</strong> with diverging paths and streamed trait comparison.</em></p>

---

### 3. In-App Tree Packs Manager & Iterative Compiler CLI (`build_tree_db`)
- **Tree Packs Tab (`src/ui/packManager.ts`, `src/ui/settingsModal.ts`)**: Click the live HUD pill (e.g., `2,348,192 taxa · LOD 3,140 visible`) or open **Settings → Tree Packs** to view live metrics, hot-swap or delete packs, **Import `.db` / `.db.zst` / Newick** via native file dialog (`rfd`), **Merge PBDB Fossil Pack**, or click **Build Full Tree of Life (~2.35M)** to download official Open Tree of Life synthetic tree + OTT taxonomy + NCBI `names.dmp` common names with live progress streaming and cancellation support.
- **Non-Recursive Stack-Safe Compiler (`src-tauri/src/pack_builder.rs`, `src-tauri/src/bin/build_tree_db.rs`)**:
  - Streaming iterative Newick parser (`parse_newick_streaming`) handles arbitrary nesting depth (`10,000+` deep tested) and millions of nodes without stack overflow.
  - Merges OTT taxonomy flags (including extinct taxa) + NCBI vernacular names, calibrates/interpolates `divergence_mya` monotonically from geological anchors, runs a single-pass iterative $O(N)$ Euler tour, bulk-loads SQLite in a single staged transaction (`PRAGMA synchronous=OFF` -> indexes -> `taxa_fts` -> `ANALYZE` -> `WAL`), and supports `.db.zst` compression.

---

### 4. Biological APIs, Molecular Genomics, Extinction Sandbox & AI Router + TTS
- **Offline-First Biological APIs (`src-tauri/src/external_apis.rs`, `src/ui/paleoMap.ts`)**: Fetches and caches sanitized **PhyloPic v2** vector silhouettes, **Open Tree of Life v3 + GBIF v1 / IUCN Red List** threat statuses (with HUD color overlay + legend), and **PBDB v1.2** fossil occurrences plotted over 6 continental plate GeoJSON snapshots (`0–500 MYA`) synced to the Deep Time Scrubber.
- **Molecular Alignment (`src-tauri/src/genomics.rs`)**: Rust **Needleman-Wunsch** alignment and **Levenshtein** distance across seeded or user-imported **FASTA** sequences (`Cytochrome c`, `COI`, `18S rRNA`) rendered as a color-coded residue diff ribbon.
- **Counterfactual "What-If" Extinction Sandbox (`src/engine/sandbox.ts`)**: Prune clades, toggle Big Five extinction horizons, inspect cascading loss statistics, and simulate volatile dotted-violet `SPECULATIVE` AI radiations.
- **Multi-Profile AI Router & Local TTS Narration (`src-tauri/src/lm_studio.rs`, `src-tauri/src/tts.rs`)**: Route **Fast** and **Deep** tasks independently across **LM Studio**, **Ollama**, **vLLM**, or OpenAI-compatible LAN/cloud profiles, persist **Expand Clade with AI** species inside `user_data.db`'s `custom_taxa_overlays` (surviving pack hot-swaps), narrate Guided Deep Time Tours (`luca`, `birds`, `minds`) with **48 kHz 16-bit stereo WAV** normalized audio (`paplay` / `pw-play` / `aplay`), save **Workspaces** & per-taxon Markdown **Field Notes**, and import/export **Newick / JSON / Vector SVG / PNG**.

<p align="center">
  <img src="docs/images/04-lm-studio-settings.png" alt="AI Router, TTS, and Tree Packs Settings modal" width="100%" />
</p>
<p align="center"><em>Top-bar AI status pill &amp; HUD pack badge open the <strong>Settings &amp; Tree Packs</strong> modal for multi-profile AI routing, local TTS speech, Xeno-canto bioacoustics, local MCP server, and 2.35M-species pack management.</em></p>

---

### 5. 3D Time-Helix, Specimen Lab, Reticulate Web, Living Media, Video Export & MCP
- **3D Time-Helix ("Cone of Life") (`src/engine/helix3d.ts`)**: Select **3D Helix** in the layout switcher (or `Ctrl+K` -> `3D Time-Helix`) to map streamed LOD taxa onto a 3D geological cone/helix (`Z` depth = `3,800 -> 0 MYA`) powered by Three.js `InstancedMesh` (up to 10,000 nodes), curved `LineSegments`, Big Five crimson Extinction Shockwave rings (`444, 372, 252, 201, 66 MYA`), a live Present slice synced to the Time Scrubber, raycast node picking, and damped `OrbitControls`.
- **Embedded 3D Specimen Viewer & Comparative Lab (`src/ui/specimenViewer.ts`)**: Inspect `.glb`, `.gltf`, and `.stl` meshes in the Details Panel **3D Mesh** tab with drag-and-drop caching (`specimen_cache`), native file picker import, Smithsonian/MorphoSource open-access retrieval, wireframe mode, plus the **Side-by-Side Compare** modal with **Synced Orbit** and a **2-Point 3D Caliper** distance/ratio tool.
- **Reticulate Evolution Web (`src/data/reticulateEvents.ts`)**: Toggle **Reticulate Web** to visualize horizontal evolutionary events across both 2D and 3D views—**Endosymbiosis** (cyan), **Hybridization / Introgression** (magenta), and **Horizontal Gene Transfer** (gold)—complete with clickable event cards and direct Donor/Recipient fly-to buttons.
- **Living World Media & Paleo-Map Sightings (`src/ui/detailsPanel.ts`, `src/ui/paleoMap.ts`)**: Loads SQLite-cached **iNaturalist** photography and observation counts (`field_media_cache`), plays **Xeno-canto v3** bird/animal calls with a canvas waveform scrubber (API key configurable in Settings), and overlays live `z=1` iNaturalist sighting heatmap tiles onto the **Paleo-Map Drawer** at Present Day (`0 MYA`).
- **60 FPS Video Recorder & TTS Muxing (`src/engine/videoRecorder.ts`)**: Click **● Rec** (or **I/O -> Record 60 FPS Video**) to record the active 2D WebGL2 or 3D Helix canvas with lower-third Deep Time Tour captions and muxed `tts_synthesize_wav_base64` narration audio into WebM (with automatic `ffmpeg` `.mp4` remux when installed).
- **Local MCP Server (`src-tauri/src/mcp_server.rs`)**: Enable the **127.0.0.1 Streamable HTTP / SSE MCP Server** (`port 8770` default) in Settings with one-click client config copy, exposing 7 tools (`search_species`, `get_mrca`, `get_lineage`, `get_fossils`, `fly_camera_to_taxon`, `compare_clades_live`, `set_time_scrubber`) that drive live camera flight, layout switching, clade comparisons, and Time Scrubber updates over Tauri events.
- **Deep Time Challenge Mode (`src/ui/challengeMode.ts`)**: Click **Challenge** to play **MRCA Sniper** (log-accuracy divergence estimation from the active SQLite pack) or **6 Degrees of Evolution** (clade-hopping shortest path navigation), backed by a persistent SQLite `challenge_scores` leaderboard.

---

## Architecture

```mermaid
flowchart LR
  subgraph Frontend["Frontend (Vite + TypeScript + WebGL2 + Three.js + 2D Canvas)"]
    LODStream["lodStream.ts<br/>15k LRU Cache + Throttled Query"]
    Render["webglRenderer.ts (Float64 Origin)<br/>renderer.ts (Buds + Reticulate)<br/>helix3d.ts (Three.js 3D Helix + Specimens)<br/>videoRecorder.ts (60 FPS + TTS Audio Mux)"]
    UI["HUD & Modals<br/>packManager · search (FTS5) · commandPalette<br/>detailsPanel · aiPanel · paleoMap · tours · challengeMode"]
    IPC["tauriApi.ts<br/>58 invoke() + MCP / Pack event listeners"]
    UI <--> LODStream
    LODStream <--> Render
    UI <--> IPC
    LODStream <--> IPC
  end

  subgraph Backend["Rust Backend (src-tauri)"]
    Router["lib.rs Command Router"]
    Engine["lod.rs (Priority Queue LOD)<br/>pack_builder.rs (Iterative Newick + Euler)<br/>storage.rs (RwLock Pack + Nested Sets + FTS5)"]
    Domain["lm_studio.rs · external_apis.rs · genomics.rs<br/>tts.rs · mcp_server.rs (Axum 127.0.0.1)"]
    Router --> Engine
    Router --> Domain
  end

  subgraph DataAndServices["Split SQLite Databases & External Services"]
    UserDB["user_data.db<br/>workspaces · notes · caches · overlays<br/>specimen_cache · field_media_cache · challenge_scores"]
    PackDB["packs/taxonomy_*.db (Read-Only mmap)<br/>taxa (lft/rgt) · taxa_fts (FTS5) · pack_meta"]
    Ext["OTL + OTT + NCBI · PhyloPic · GBIF · PBDB<br/>iNaturalist · Xeno-canto v3 · Smithsonian 3D · AI/TTS · MCP"]
  end

  IPC <--> Router
  Engine <--> PackDB
  Engine <--> UserDB
  Domain <--> UserDB
  Domain <--> Ext
```

### Project Structure

```text
evolutionary-tree-spiral/
├── index.html                   # Dual-canvas app shell, bud tooltip, tabs & Tree Packs modal
├── package.json                 # Vite + TypeScript + Tauri CLI scripts
├── tsconfig.json
├── vite.config.ts
├── docs/images/                 # App icon & documentation screenshots
├── src/
│   ├── main.ts                  # Bootstrap, LOD streaming wiring, shortcuts & overlays
│   ├── state.ts                 # Reactive AppState store & sandbox mutators
│   ├── styles.css               # Dark-mode HUD, Tree Packs, diff ribbon & tooltip styles
│   ├── types.ts                 # Shared TS interfaces (LOD, Packs, FTS5, Bio APIs, Sandbox)
│   ├── data/
│   │   ├── species.ts           # 54 baseline species, IUCN codes, Big Five, traits & tours
│   │   ├── reticulateEvents.ts  # Curated Endosymbiosis, Hybridization & HGT events
│   │   ├── paleoContinents.ts   # 6 simplified continental plate GeoJSON snapshots (0–500 MYA)
│   │   └── importers.ts         # Newick / JSON importers & SVG/PNG exporters
│   ├── engine/
│   │   ├── lodStream.ts         # Bounded 15,000-node LRU cache & debounced LOD streamer
│   │   ├── webglRenderer.ts     # WebGL2 renderer with CPU Float64 origin recentering
│   │   ├── renderer.ts          # Dual-canvas engine, 10M× zoom, Buds & 2D Reticulate Web
│   │   ├── helix3d.ts           # Three.js 3D Time-Helix Cone of Life + Shockwave planes
│   │   ├── videoRecorder.ts     # 60 FPS canvas composite capture + TTS WAV audio muxing
│   │   ├── layouts.ts           # Spiral, Cladogram, Chronogram & Sunburst morphing
│   │   ├── layout.ts            # Layout facade re-export
│   │   ├── quadtree.ts          # O(log n) spatial index for pointer hit-testing
│   │   ├── sandbox.ts           # Counterfactual pruning & cascading loss metrics
│   │   └── tree.ts              # Local tree builder & MRCA fallback
│   ├── services/
│   │   └── tauriApi.ts          # Typed wrappers for all 58 Tauri commands & event streams
│   └── ui/
│       ├── packManager.ts       # Tree Packs Manager UI (build 2.35M, import, swap, PBDB)
│       ├── settingsModal.ts     # Multi-profile AI, TTS, Xeno-canto, MCP & Tree Packs modal
│       ├── search.ts            # 80ms debounced Rust FTS5 search controller
│       ├── commandPalette.ts    # Fuzzy Ctrl+K palette + FTS5 taxon jump & MRCA compare
│       ├── aiPanel.ts           # Deep Dive, Nested-Set MRCA Compare, Expand & Sandbox AI
│       ├── breadcrumbs.ts       # Nested Set lineage bar (TaxonNode & TaxonRow)
│       ├── detailsPanel.ts      # Hero, iNat photo, Xeno-canto player, 3D Mesh, Genomics & Notes
│       ├── specimenViewer.ts    # Three.js GLB/STL Specimen Lab, Synced Orbit & 2-Pt Caliper
│       ├── challengeMode.ts     # MRCA Sniper & 6 Degrees of Evolution + leaderboard
│       ├── importExportModal.ts # Newick/JSON import & SVG/PNG/Video export modal
│       ├── legend.ts            # Bottom quick-jump clade pills
│       ├── paleoMap.ts          # PBDB paleomap + live Present-day iNat sightings tiles
│       ├── timeScrubber.ts      # Deep Time slider (3,800–0 MYA) & Big Five chips
│       ├── toast.ts             # Non-blocking status notifications
│       ├── tours.ts             # Guided Deep Time Tour controller with TTS + captions
│       └── workspaces.ts        # Workspace selector & snapshot persistence controls
└── src-tauri/
    ├── Cargo.toml               # Defines evolutionary-tree-spiral & build_tree_db binaries
    ├── build.rs
    ├── tauri.conf.json          # Window & bundle configuration
    ├── capabilities/default.json
    ├── icons/                   # icon.svg + 32x32, 128x128, 128x128@2x, icon.png
    └── src/
        ├── bin/
        │   └── build_tree_db.rs # Standalone CLI compiler for 2.35M+ OTL/NCBI taxonomy packs
        ├── lib.rs               # 58 registered Tauri commands, TtsPlayerState & MCP state
        ├── main.rs              # Native binary entrypoint
        ├── storage.rs           # Split DBs, Nested Sets, FTS5, Specimens & Challenge scores
        ├── pack_builder.rs      # Stack-safe Newick parser, OTT/NCBI merger, Euler tour & pack commands
        ├── lod.rs               # Viewport LOD priority queue, Float64 coords & custom overlays
        ├── external_apis.rs     # PhyloPic v2, OTL, GBIF, PBDB, Smithsonian 3D, iNat & Xeno-canto
        ├── genomics.rs          # Seeded markers, FASTA parser & Needleman-Wunsch alignment
        ├── lm_studio.rs         # Multi-profile SSE streaming, overlay clade expansion & sandbox AI
        ├── mcp_server.rs        # Axum 127.0.0.1 Streamable HTTP/SSE MCP Server (7 live tools)
        └── tts.rs               # OpenAI-speech HTTP client, 48kHz WAV normalizer & OS audio
```

---

## Tauri IPC Commands (58 Total)

| Module | Commands | Purpose |
| :--- | :--- | :--- |
| `lod.rs` | `query_lod_viewport`, `locate_taxon_world_coords` | Viewport-frustum priority-queue LOD streaming (integrating `custom_taxa_overlays`) and deterministic `Float64` target coordinate lookup. |
| `pack_builder.rs` | `list_installed_packs`, `switch_active_pack`, `delete_pack`, `cancel_pack_build`, `pick_pack_file`, `import_pack_file`, `build_full_life_pack`, `merge_pbdb_fossil_pack` | Pack lifecycle, native file picker, zstd/Newick compilation, official OTL+OTT+NCBI 2.35M pack builder, and PBDB fossil enrichment. |
| `storage.rs` | `load_config`, `save_config`, `load_custom_species`, `save_custom_species`, `list_workspaces`, `save_workspace`, `rename_workspace`, `load_workspace`, `delete_workspace`, `save_field_note`, `load_field_note`, `list_field_notes`, `search_taxa_fts`, `get_taxon_lineage`, `get_taxon_mrca`, `get_taxon_children`, `get_taxon_by_name`, `get_active_pack_info`, `pick_specimen_file`, `import_local_specimen`, `save_dropped_specimen_bytes`, `save_challenge_score`, `list_challenge_scores`, `get_random_challenge_taxa`, `detect_ffmpeg`, `save_video_recording` | Config & overlay persistence (`user_data.db`), workspaces, notes, FTS5 search, `<1 ms` Nested Set queries, 3D specimen import/cache, Challenge sampling/leaderboard, and MP4/WebM video saving. |
| `lm_studio.rs` | `lm_health_check`, `lm_chat_stream`, `lm_expand_clade`, `lm_simulate_sandbox` | Multi-endpoint health check, SSE token streaming, 8-rank clade expansion saved into `custom_taxa_overlays`, and counterfactual sandbox synthesis. |
| `external_apis.rs` | `get_taxon_silhouette`, `resolve_taxon_metadata`, `list_cached_conservation`, `get_fossil_occurrences`, `get_molecular_sequence`, `put_molecular_sequence`, `fetch_taxon_specimen`, `get_inaturalist_media`, `get_taxon_bioacoustics` | Offline-first cached PhyloPic v2 SVG fetcher, OTL v3 + GBIF/IUCN resolver, PBDB fossils, sequence cache, Smithsonian/MorphoSource 3D meshes, iNaturalist media, and Xeno-canto v3 audio. |
| `genomics.rs` | `compare_molecular_markers`, `import_fasta_sequences`, `list_seeded_markers` | Seeded marker lookup (`Cytochrome c`, `COI`, `18S rRNA`), FASTA import, Needleman-Wunsch alignment, and Levenshtein distance. |
| `tts.rs` | `tts_speak`, `tts_stop`, `tts_test_voice`, `tts_synthesize_wav_base64` | Synthesizes speech via OpenAI-speech endpoint, resamples/pads WAV audio to **48 kHz 16-bit stereo**, plays via `paplay` -> `pw-play` -> `aplay`, and exports base64 WAV for video muxing. |
| `mcp_server.rs` | `mcp_start`, `mcp_stop`, `mcp_status` | Manages the localhost (`127.0.0.1`) Axum MCP server exposing `search_species`, `get_mrca`, `get_lineage`, `get_fossils`, `fly_camera_to_taxon`, `compare_clades_live`, and `set_time_scrubber`. |

---

## Navigation & Keyboard Shortcuts

| Input | Action |
| :--- | :--- |
| **`Ctrl+K` / `Cmd+K`** | Open fuzzy + FTS5 **Command Palette** (jump across 2.35M taxa, `compare A B`, switch packs/layouts/overlays, `workspace <name>`) |
| **Mouse Wheel / Pinch** | Cursor-centered zoom (`0.45×` to `10,000,000×`) |
| **Click & Drag** | Smooth pan with debounced viewport LOD streaming |
| **Click Node or Density Bud** | Fly smoothly to the clade, stream deeper LOD branches, and update Nested Set breadcrumbs & Details Panel |
| **Hover Density Bud** | Preview top 4 sub-clades and species counts before zooming in |
| **Search Bar (`↑` / `↓` / `Enter`)** | Sub-10ms FTS5 autocomplete across scientific names, common names, and synonyms |
| **Layout Switcher (`Spiral` / `Clado` / `Chrono` / `Sunburst` / `3D Helix`)** | Switch between deterministic `Float64` 2D projections and the Three.js 3D Time-Helix Cone of Life |
| **`+` or `=` / `-`** | Zoom in / Zoom out |
| **`Esc`** | Close active modal/search if open, otherwise reset camera to **LUCA** |

---

## Build, CLI Compiler & Installation

### Prerequisites
- **Node.js** `>= 20` and **npm**
- **Rust** (`rustc` + `cargo`, stable toolchain)
- **Linux Tauri v2 system libraries** (Debian/Ubuntu):
  ```bash
  sudo apt update && sudo apt install -y \
    libwebkit2gtk-4.1-dev libssl-dev libgtk-3-dev \
    librsvg2-dev build-essential curl wget file
  ```
- **Linux TTS audio playback utilities** *(optional)*: `pulseaudio-utils` (`paplay`), `pipewire-bin` (`pw-play`), or `alsa-utils` (`aplay`).

### Development & Scale Verification

```bash
# Install frontend dependencies
npm install

# Frontend typecheck & production Vite bundle
npx tsc --noEmit && npm run build

# Run Rust checks and all 29 unit & scale tests
# (includes 10,000-deep Newick, 100k Euler/MRCA < 5 ms, FTS5, LOD buds, MCP JSON-RPC & Phase 4 caches)
cargo check --manifest-path src-tauri/Cargo.toml --all-targets
cargo test --manifest-path src-tauri/Cargo.toml

# Launch in Tauri development mode
npm run tauri dev
```

### Standalone Pack Compiler CLI (`build_tree_db`)

Compile official Open Tree of Life + OTT + NCBI archives offline or in CI into `.db` (and optionally compressed `.db.zst`):

```bash
cargo build --release --manifest-path src-tauri/Cargo.toml --bin build_tree_db

./src-tauri/target/release/build_tree_db \
  --otl opentree14.9_tree.tgz \
  --taxonomy ott3.7.tgz \
  --names taxdump.tar.gz \
  --out taxonomy_otl_full.db \
  --pack-id otl_full \
  --name "Open Tree of Life (Full)" \
  --zstd
```

### Release Build & Linux Desktop Launcher Install

```bash
npm run tauri build
```

Generated Linux artifacts:
- Desktop app binary: `src-tauri/target/release/evolutionary-tree-spiral`
- CLI compiler binary: `src-tauri/target/release/build_tree_db`
- Debian installer: `src-tauri/target/release/bundle/deb/Evolutionary Tree Spiral_1.0.0_amd64.deb`

Install locally:

```bash
mkdir -p "$HOME/.local/bin" "$HOME/.local/share/icons" "$HOME/.local/share/applications"
mkdir -p "$HOME/.local/share/icons/hicolor/128x128/apps" \
         "$HOME/.local/share/icons/hicolor/256x256/apps" \
         "$HOME/.local/share/icons/hicolor/scalable/apps"

install -m 755 src-tauri/target/release/evolutionary-tree-spiral "$HOME/.local/bin/evolutionary-tree-spiral"
install -m 755 src-tauri/target/release/build_tree_db "$HOME/.local/bin/build_tree_db"
cp src-tauri/icons/icon.png "$HOME/.local/share/icons/evolutionary-tree-spiral.png"
cp src-tauri/icons/128x128.png "$HOME/.local/share/icons/hicolor/128x128/apps/evolutionary-tree-spiral.png"
cp src-tauri/icons/128x128@2x.png "$HOME/.local/share/icons/hicolor/256x256/apps/evolutionary-tree-spiral.png"
cp src-tauri/icons/icon.svg "$HOME/.local/share/icons/hicolor/scalable/apps/evolutionary-tree-spiral.svg"

cat > "$HOME/.local/share/applications/evolutionary-tree-spiral.desktop" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Evolutionary Tree Spiral
Comment=Massive-Scale 2.35M+ Species Tree of Life Explorer with WebGL2 LOD, FTS5, Genomics & AI Router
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

## License

Released under the [MIT License](LICENSE).
