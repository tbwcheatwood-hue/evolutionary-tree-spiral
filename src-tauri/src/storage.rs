use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};

pub const DEFAULT_LM_BASE_URL: &str = "http://localhost:1234/v1";
pub const DEFAULT_TTS_BASE_URL: &str = "http://127.0.0.1:8768";
pub const DEFAULT_TEMPERATURE: f32 = 0.4;
pub const DEFAULT_MCP_PORT: u16 = 8770;
pub const CORE_PACK_ID: &str = "core";

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AiProfile {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub temperature: f32,
}

impl Default for AiProfile {
    fn default() -> Self {
        Self {
            id: "local-lmstudio".to_string(),
            name: "LM Studio (Local)".to_string(),
            provider: "lm_studio".to_string(),
            base_url: DEFAULT_LM_BASE_URL.to_string(),
            api_key: String::new(),
            model: String::new(),
            temperature: DEFAULT_TEMPERATURE,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct TtsConfig {
    pub enabled: bool,
    pub base_url: String,
    pub voice: String,
    pub speed: f32,
}

impl Default for TtsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            base_url: DEFAULT_TTS_BASE_URL.to_string(),
            voice: "father_fox".to_string(),
            speed: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AppConfig {
    pub lm_base_url: String,
    pub selected_model: String,
    pub temperature: f32,
    pub profiles: Vec<AiProfile>,
    pub fast_profile_id: String,
    pub deep_profile_id: String,
    pub tts: TtsConfig,
    pub active_pack_id: String,
    pub xeno_canto_api_key: String,
    pub mcp_enabled: bool,
    pub mcp_port: u16,
}

impl Default for AppConfig {
    fn default() -> Self {
        let primary = AiProfile::default();
        Self {
            lm_base_url: DEFAULT_LM_BASE_URL.to_string(),
            selected_model: String::new(),
            temperature: DEFAULT_TEMPERATURE,
            fast_profile_id: primary.id.clone(),
            deep_profile_id: primary.id.clone(),
            profiles: vec![primary],
            tts: TtsConfig::default(),
            active_pack_id: CORE_PACK_ID.to_string(),
            xeno_canto_api_key: String::new(),
            mcp_enabled: false,
            mcp_port: DEFAULT_MCP_PORT,
        }
    }
}

impl AppConfig {
    pub fn normalized(mut self) -> Self {
        let trimmed_url = self.lm_base_url.trim();
        self.lm_base_url = if trimmed_url.is_empty() {
            DEFAULT_LM_BASE_URL.to_string()
        } else {
            trimmed_url.trim_end_matches('/').to_string()
        };
        self.selected_model = self.selected_model.trim().to_string();
        self.temperature = self.temperature.clamp(0.0, 2.0);

        if self.profiles.is_empty() {
            self.profiles.push(AiProfile {
                id: "local-lmstudio".to_string(),
                name: "Primary Local AI".to_string(),
                provider: "lm_studio".to_string(),
                base_url: self.lm_base_url.clone(),
                api_key: String::new(),
                model: self.selected_model.clone(),
                temperature: self.temperature,
            });
        } else {
            for p in &mut self.profiles {
                let url = p.base_url.trim();
                p.base_url = if url.is_empty() {
                    DEFAULT_LM_BASE_URL.to_string()
                } else {
                    url.trim_end_matches('/').to_string()
                };
                p.id = p.id.trim().to_string();
                p.name = p.name.trim().to_string();
                p.provider = p.provider.trim().to_string();
                p.model = p.model.trim().to_string();
                p.api_key = p.api_key.trim().to_string();
                p.temperature = p.temperature.clamp(0.0, 2.0);
            }
        }

        if self.fast_profile_id.trim().is_empty() {
            self.fast_profile_id = self.profiles[0].id.clone();
        }
        if self.deep_profile_id.trim().is_empty() {
            self.deep_profile_id = self.profiles[0].id.clone();
        }

        let tts_url = self.tts.base_url.trim();
        self.tts.base_url = if tts_url.is_empty() {
            DEFAULT_TTS_BASE_URL.to_string()
        } else {
            tts_url.trim_end_matches('/').to_string()
        };
        if self.tts.voice.trim().is_empty() {
            self.tts.voice = "father_fox".to_string();
        } else {
            self.tts.voice = self.tts.voice.trim().to_string();
        }
        self.tts.speed = self.tts.speed.clamp(0.5, 2.0);

        if self.active_pack_id.trim().is_empty() {
            self.active_pack_id = CORE_PACK_ID.to_string();
        } else {
            self.active_pack_id = sanitize_pack_id(&self.active_pack_id);
        }

        self.xeno_canto_api_key = self.xeno_canto_api_key.trim().to_string();
        if self.mcp_port < 1024 {
            self.mcp_port = DEFAULT_MCP_PORT;
        }

        self
    }

    #[allow(dead_code)]
    pub fn resolve_role(&self, role: &str) -> AiProfile {
        let target_id = if role.eq_ignore_ascii_case("fast") {
            &self.fast_profile_id
        } else {
            &self.deep_profile_id
        };
        if let Some(found) = self.profiles.iter().find(|p| &p.id == target_id) {
            return found.clone();
        }
        if let Some(first) = self.profiles.first() {
            return first.clone();
        }
        AiProfile {
            base_url: self.lm_base_url.clone(),
            model: self.selected_model.clone(),
            temperature: self.temperature,
            ..AiProfile::default()
        }
    }
}

pub fn sanitize_pack_id(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        CORE_PACK_ID.to_string()
    } else {
        cleaned
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpeciesRecord {
    pub domain: String,
    pub kingdom: String,
    pub phylum: String,
    #[serde(rename = "class")]
    pub class_name: String,
    pub order: String,
    pub family: String,
    pub genus: String,
    pub species: String,
    pub common: String,
    pub mya: f64,
    pub fact: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LineageRank {
    pub rank: String,
    pub name: String,
}

impl SpeciesRecord {
    pub fn trimmed(mut self) -> Self {
        self.domain = self.domain.trim().to_string();
        self.kingdom = self.kingdom.trim().to_string();
        self.phylum = self.phylum.trim().to_string();
        self.class_name = self.class_name.trim().to_string();
        self.order = self.order.trim().to_string();
        self.family = self.family.trim().to_string();
        self.genus = self.genus.trim().to_string();
        self.species = self.species.trim().to_string();
        self.common = self.common.trim().to_string();
        self.fact = self.fact.trim().to_string();
        self
    }

    pub fn normalize_domain(&mut self) {
        match self.domain.trim().to_lowercase().as_str() {
            "bacteria" => self.domain = "Bacteria".to_string(),
            "archaea" => self.domain = "Archaea".to_string(),
            "eukarya" => self.domain = "Eukarya".to_string(),
            _ => {}
        }
    }

    pub fn rank_value_mut(&mut self, rank: &str) -> Option<&mut String> {
        match rank.trim().to_lowercase().as_str() {
            "domain" => Some(&mut self.domain),
            "kingdom" => Some(&mut self.kingdom),
            "phylum" => Some(&mut self.phylum),
            "class" => Some(&mut self.class_name),
            "order" => Some(&mut self.order),
            "family" => Some(&mut self.family),
            "genus" => Some(&mut self.genus),
            "species" => Some(&mut self.species),
            _ => None,
        }
    }

    pub fn deepest_parent_name(&self) -> String {
        for cand in [
            &self.genus,
            &self.family,
            &self.order,
            &self.class_name,
            &self.phylum,
            &self.kingdom,
            &self.domain,
        ] {
            if !cand.trim().is_empty() {
                return cand.trim().to_string();
            }
        }
        "LUCA".to_string()
    }
}

pub fn validate_species_record(rec: &SpeciesRecord) -> Result<(), String> {
    let required = [
        ("domain", rec.domain.as_str()),
        ("kingdom", rec.kingdom.as_str()),
        ("phylum", rec.phylum.as_str()),
        ("class", rec.class_name.as_str()),
        ("order", rec.order.as_str()),
        ("family", rec.family.as_str()),
        ("genus", rec.genus.as_str()),
        ("species", rec.species.as_str()),
        ("common", rec.common.as_str()),
        ("fact", rec.fact.as_str()),
    ];

    for (field, val) in required {
        if val.trim().is_empty() {
            return Err(format!("Field '{field}' must not be empty"));
        }
    }

    let domain_lower = rec.domain.trim().to_lowercase();
    if !matches!(domain_lower.as_str(), "bacteria" | "archaea" | "eukarya") {
        return Err(format!(
            "Invalid domain '{}': expected Bacteria, Archaea, or Eukarya",
            rec.domain
        ));
    }

    let words: Vec<&str> = rec.species.split_whitespace().collect();
    if words.len() < 2 {
        return Err(format!(
            "Species '{}' must be a binomial scientific name",
            rec.species
        ));
    }

    if !rec.mya.is_finite() || !(0.0..=4000.0).contains(&rec.mya) {
        return Err(format!(
            "Invalid divergence estimate mya={} (must be 0..=4000)",
            rec.mya
        ));
    }

    Ok(())
}

pub fn validate_and_filter_species(
    records: Vec<SpeciesRecord>,
    lineage: &[LineageRank],
    existing_species: &[String],
) -> (Vec<SpeciesRecord>, usize) {
    let mut seen: HashSet<String> = existing_species
        .iter()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let mut accepted = Vec::new();
    let mut skipped = 0usize;

    for raw in records {
        let mut rec = raw.trimmed();
        rec.normalize_domain();

        let mut lineage_ok = true;
        for step in lineage {
            let rank_lower = step.rank.trim().to_lowercase();
            if rank_lower == "root" {
                continue;
            }
            let expected = step.name.trim();
            if expected.is_empty() {
                continue;
            }
            if let Some(field) = rec.rank_value_mut(&rank_lower) {
                if !field.trim().eq_ignore_ascii_case(expected) {
                    lineage_ok = false;
                    break;
                }
                *field = expected.to_string();
            }
        }

        if !lineage_ok || validate_species_record(&rec).is_err() {
            skipped += 1;
            continue;
        }

        let key = rec.species.to_lowercase();
        if seen.contains(&key) {
            skipped += 1;
            continue;
        }
        seen.insert(key);
        accepted.push(rec);
    }

    (accepted, skipped)
}

pub fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    Ok(dir.join("config.json"))
}

pub fn species_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    Ok(dir.join("custom_species.json"))
}

pub fn packs_dir_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    let packs = dir.join("packs");
    fs::create_dir_all(&packs)
        .map_err(|e| format!("Failed to create packs dir '{}': {e}", packs.display()))?;
    Ok(packs)
}

pub fn pack_db_file_path(app: &AppHandle, pack_id: &str) -> Result<PathBuf, String> {
    let dir = packs_dir_path(app)?;
    Ok(dir.join(format!("taxonomy_{}.db", sanitize_pack_id(pack_id))))
}

pub fn read_config_from_path(path: &Path) -> Result<AppConfig, String> {
    if !path.exists() {
        return Ok(AppConfig::default());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read config '{}': {e}", path.display()))?;
    let cfg = serde_json::from_str::<AppConfig>(&raw)
        .map_err(|e| format!("Failed to parse config '{}': {e}", path.display()))?;
    Ok(cfg.normalized())
}

pub fn write_config_to_path(path: &Path, config: &AppConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create config dir '{}': {e}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(path, json)
        .map_err(|e| format!("Failed to write config '{}': {e}", path.display()))
}

pub fn read_species_from_path(path: &Path) -> Result<Vec<SpeciesRecord>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read custom species '{}': {e}", path.display()))?;
    serde_json::from_str::<Vec<SpeciesRecord>>(&raw)
        .map_err(|e| format!("Failed to parse custom species '{}': {e}", path.display()))
}

pub fn write_species_to_path(path: &Path, species: &[SpeciesRecord]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create data dir '{}': {e}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(species)
        .map_err(|e| format!("Failed to serialize custom species: {e}"))?;
    fs::write(path, json)
        .map_err(|e| format!("Failed to write custom species '{}': {e}", path.display()))
}

#[tauri::command]
pub fn load_config(app: AppHandle) -> Result<AppConfig, String> {
    let path = config_file_path(&app)?;
    read_config_from_path(&path)
}

#[tauri::command]
pub fn save_config(app: AppHandle, config: AppConfig) -> Result<AppConfig, String> {
    let normalized = config.normalized();
    let path = config_file_path(&app)?;
    write_config_to_path(&path, &normalized)?;
    Ok(normalized)
}

#[tauri::command]
pub fn load_custom_species(app: AppHandle) -> Result<Vec<SpeciesRecord>, String> {
    let path = species_file_path(&app)?;
    read_species_from_path(&path)
}

#[tauri::command]
pub fn save_custom_species(
    app: AppHandle,
    species: Vec<SpeciesRecord>,
) -> Result<Vec<SpeciesRecord>, String> {
    let cleaned: Vec<SpeciesRecord> = species
        .into_iter()
        .map(|mut s| {
            s = s.trimmed();
            s.normalize_domain();
            s
        })
        .filter(|s| validate_species_record(s).is_ok())
        .collect();
    let path = species_file_path(&app)?;
    write_species_to_path(&path, &cleaned)?;

    if let Ok(db) = db_path(&app) {
        if let Ok(conn) = open_db(&db) {
            let _ = sync_custom_taxa_to_sqlite(&conn, &cleaned);
        }
    }

    Ok(cleaned)
}

/* =====================================================================
 * Split Database: user_data.db (mutable user state & external caches)
 * ===================================================================== */

pub const USER_DB_FILE: &str = "user_data.db";
pub const LEGACY_DB_FILE: &str = "evolutionary_tree.db";

pub const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS media_cache (
    taxon_id TEXT PRIMARY KEY,
    svg_data TEXT NOT NULL,
    attribution TEXT,
    source_url TEXT,
    fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conservation_cache (
    taxon_id TEXT PRIMARY KEY,
    gbif_key INTEGER,
    ott_id INTEGER,
    iucn_status TEXT,
    canonical_name TEXT,
    fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fossil_cache (
    taxon_name TEXT PRIMARY KEY,
    occurrences_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS molecular_sequences (
    taxon_id TEXT NOT NULL,
    marker TEXT NOT NULL,
    sequence TEXT NOT NULL,
    source TEXT,
    PRIMARY KEY (taxon_id, marker)
);
CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    state_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS field_notes (
    workspace_id TEXT NOT NULL,
    taxon_id TEXT NOT NULL,
    markdown TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, taxon_id)
);
CREATE TABLE IF NOT EXISTS taxa (
    species TEXT PRIMARY KEY,
    record_json TEXT NOT NULL,
    is_custom INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_cache (
    cache_key TEXT PRIMARY KEY,
    response_text TEXT NOT NULL,
    model TEXT,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS custom_taxa_overlays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parent_ott_id INTEGER,
    parent_name TEXT NOT NULL,
    scientific_name TEXT NOT NULL UNIQUE,
    common_name TEXT,
    rank TEXT NOT NULL,
    divergence_mya REAL NOT NULL,
    extinct INTEGER NOT NULL DEFAULT 0,
    summary TEXT,
    record_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS specimen_cache (
    taxon_name TEXT PRIMARY KEY,
    file_path TEXT NOT NULL,
    format TEXT NOT NULL,
    title TEXT,
    attribution TEXT,
    source_url TEXT,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS field_media_cache (
    taxon_name TEXT PRIMARY KEY,
    photo_url TEXT,
    photo_attribution TEXT,
    inat_taxon_id INTEGER,
    observation_count INTEGER,
    common_name TEXT,
    audio_url TEXT,
    audio_attribution TEXT,
    audio_type TEXT,
    fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS challenge_scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mode TEXT NOT NULL,
    score INTEGER NOT NULL,
    streak INTEGER NOT NULL,
    details_json TEXT,
    played_at INTEGER NOT NULL
);
"#;

pub fn migrate_legacy_user_db(dir: &Path) -> Result<PathBuf, String> {
    let user_db = dir.join(USER_DB_FILE);
    let legacy_db = dir.join(LEGACY_DB_FILE);
    if !user_db.exists() && legacy_db.exists() {
        fs::copy(&legacy_db, &user_db).map_err(|e| {
            format!(
                "Failed to migrate legacy db '{}' -> '{}': {e}",
                legacy_db.display(),
                user_db.display()
            )
        })?;
    }
    Ok(user_db)
}

pub fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create app data dir '{}': {e}", dir.display()))?;
    migrate_legacy_user_db(&dir)
}

pub fn open_db(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create db dir '{}': {e}", parent.display()))?;
    }
    let conn = Connection::open_with_flags(path, OpenFlags::default())
        .map_err(|e| format!("Failed to open database '{}': {e}", path.display()))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;",
    )
    .map_err(|e| format!("Failed to configure user_data pragmas: {e}"))?;
    conn.execute_batch(SCHEMA)
        .map_err(|e| format!("Failed to initialize user_data schema: {e}"))?;
    Ok(conn)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomOverlayRow {
    pub id: i64,
    pub parent_ott_id: Option<i64>,
    pub parent_name: String,
    pub scientific_name: String,
    pub common_name: Option<String>,
    pub rank: String,
    pub divergence_mya: f64,
    pub extinct: bool,
    pub summary: Option<String>,
    pub record_json: String,
    pub created_at: i64,
}

pub fn sync_custom_taxa_to_sqlite(
    conn: &Connection,
    species: &[SpeciesRecord],
) -> Result<(), String> {
    let ts = now_ms();
    conn.execute("DELETE FROM taxa WHERE is_custom = 1", [])
        .map_err(|e| format!("Failed to clear custom taxa: {e}"))?;
    conn.execute("DELETE FROM custom_taxa_overlays", [])
        .map_err(|e| format!("Failed to clear custom overlays: {e}"))?;
    for rec in species {
        let json = serde_json::to_string(rec).map_err(|e| format!("{e}"))?;
        conn.execute(
            "INSERT INTO taxa (species, record_json, is_custom, updated_at)
             VALUES (?1, ?2, 1, ?3)
             ON CONFLICT(species) DO UPDATE SET record_json=?2, is_custom=1, updated_at=?3",
            params![rec.species, json, ts],
        )
        .map_err(|e| format!("Failed to upsert taxon '{}': {e}", rec.species))?;

        let parent_name = rec.deepest_parent_name();
        conn.execute(
            "INSERT INTO custom_taxa_overlays (parent_ott_id, parent_name, scientific_name, common_name, rank, divergence_mya, extinct, summary, record_json, created_at)
             VALUES (NULL, ?1, ?2, ?3, 'Species', ?4, 0, ?5, ?6, ?7)
             ON CONFLICT(scientific_name) DO UPDATE SET parent_name=?1, common_name=?3, divergence_mya=?4, summary=?5, record_json=?6",
            params![
                parent_name,
                rec.species,
                rec.common,
                rec.mya,
                rec.fact,
                json,
                ts
            ],
        )
        .map_err(|e| format!("Failed to upsert custom overlay '{}': {e}", rec.species))?;
    }
    Ok(())
}

pub fn upsert_custom_overlay(
    conn: &Connection,
    rec: &SpeciesRecord,
    parent_name: &str,
    parent_ott_id: Option<i64>,
) -> Result<(), String> {
    let ts = now_ms();
    let json = serde_json::to_string(rec).map_err(|e| format!("{e}"))?;
    conn.execute(
        "INSERT INTO taxa (species, record_json, is_custom, updated_at)
         VALUES (?1, ?2, 1, ?3)
         ON CONFLICT(species) DO UPDATE SET record_json=?2, is_custom=1, updated_at=?3",
        params![rec.species, json, ts],
    )
    .map_err(|e| format!("Failed to upsert custom taxon '{}': {e}", rec.species))?;

    let effective_parent = if parent_name.trim().is_empty() {
        rec.deepest_parent_name()
    } else {
        parent_name.trim().to_string()
    };
    conn.execute(
        "INSERT INTO custom_taxa_overlays (parent_ott_id, parent_name, scientific_name, common_name, rank, divergence_mya, extinct, summary, record_json, created_at)
         VALUES (?1, ?2, ?3, ?4, 'Species', ?5, 0, ?6, ?7, ?8)
         ON CONFLICT(scientific_name) DO UPDATE SET parent_ott_id=?1, parent_name=?2, common_name=?4, divergence_mya=?5, summary=?6, record_json=?7",
        params![
            parent_ott_id,
            effective_parent,
            rec.species,
            rec.common,
            rec.mya,
            rec.fact,
            json,
            ts
        ],
    )
    .map_err(|e| format!("Failed to upsert overlay '{}': {e}", rec.species))?;
    Ok(())
}

pub fn list_custom_overlays(conn: &Connection) -> Result<Vec<CustomOverlayRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_ott_id, parent_name, scientific_name, common_name, rank, divergence_mya, extinct, summary, record_json, created_at
             FROM custom_taxa_overlays ORDER BY id ASC",
        )
        .map_err(|e| format!("Failed to prepare custom_taxa_overlays query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(CustomOverlayRow {
                id: row.get(0)?,
                parent_ott_id: row.get(1)?,
                parent_name: row.get(2)?,
                scientific_name: row.get(3)?,
                common_name: row.get(4)?,
                rank: row.get(5)?,
                divergence_mya: row.get(6)?,
                extinct: row.get::<_, i64>(7)? != 0,
                summary: row.get(8)?,
                record_json: row.get(9)?,
                created_at: row.get(10)?,
            })
        })
        .map_err(|e| format!("Failed to query custom_taxa_overlays: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("Failed to read overlay row: {e}"))?);
    }
    Ok(out)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub state_json: String,
    pub updated_at: i64,
}

#[tauri::command]
pub fn list_workspaces(app: AppHandle) -> Result<Vec<Workspace>, String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    let mut stmt = conn
        .prepare("SELECT id, name, state_json, updated_at FROM workspaces ORDER BY updated_at DESC")
        .map_err(|e| format!("Failed to prepare list_workspaces: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Workspace {
                id: row.get(0)?,
                name: row.get(1)?,
                state_json: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })
        .map_err(|e| format!("Failed to query workspaces: {e}"))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Failed to read workspace row: {e}"))?);
    }
    Ok(out)
}

#[tauri::command]
pub fn save_workspace(
    app: AppHandle,
    id: String,
    name: String,
    state_json: String,
) -> Result<Workspace, String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    let updated_at = now_ms();
    conn.execute(
        "INSERT INTO workspaces (id, name, state_json, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET name=?2, state_json=?3, updated_at=?4",
        params![id, name, state_json, updated_at],
    )
    .map_err(|e| format!("Failed to save workspace: {e}"))?;
    Ok(Workspace {
        id,
        name,
        state_json,
        updated_at,
    })
}

#[tauri::command]
pub fn rename_workspace(app: AppHandle, id: String, name: String) -> Result<(), String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    conn.execute(
        "UPDATE workspaces SET name = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, name.trim(), now_ms()],
    )
    .map_err(|e| format!("Failed to rename workspace: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn load_workspace(app: AppHandle, id: String) -> Result<Option<Workspace>, String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    let row: Option<Workspace> = conn
        .query_row(
            "SELECT id, name, state_json, updated_at FROM workspaces WHERE id = ?1",
            params![id],
            |row| {
                Ok(Workspace {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    state_json: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("Failed to load workspace: {e}"))?;
    Ok(row)
}

#[tauri::command]
pub fn delete_workspace(app: AppHandle, id: String) -> Result<(), String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    conn.execute("DELETE FROM field_notes WHERE workspace_id = ?1", params![id])
        .map_err(|e| format!("Failed to delete field notes: {e}"))?;
    conn.execute("DELETE FROM workspaces WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed to delete workspace: {e}"))?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FieldNote {
    pub workspace_id: String,
    pub taxon_id: String,
    pub markdown: String,
    pub updated_at: i64,
}

#[tauri::command]
pub fn save_field_note(
    app: AppHandle,
    workspace_id: String,
    taxon_id: String,
    markdown: String,
) -> Result<FieldNote, String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    let updated_at = now_ms();
    conn.execute(
        "INSERT INTO field_notes (workspace_id, taxon_id, markdown, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(workspace_id, taxon_id) DO UPDATE SET markdown=?3, updated_at=?4",
        params![workspace_id, taxon_id, markdown, updated_at],
    )
    .map_err(|e| format!("Failed to save field note: {e}"))?;
    Ok(FieldNote {
        workspace_id,
        taxon_id,
        markdown,
        updated_at,
    })
}

#[tauri::command]
pub fn load_field_note(
    app: AppHandle,
    workspace_id: String,
    taxon_id: String,
) -> Result<Option<FieldNote>, String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    let row: Option<FieldNote> = conn
        .query_row(
            "SELECT workspace_id, taxon_id, markdown, updated_at FROM field_notes
             WHERE workspace_id = ?1 AND taxon_id = ?2",
            params![workspace_id, taxon_id],
            |row| {
                Ok(FieldNote {
                    workspace_id: row.get(0)?,
                    taxon_id: row.get(1)?,
                    markdown: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("Failed to load field note: {e}"))?;
    Ok(row)
}

#[tauri::command]
pub fn list_field_notes(app: AppHandle, workspace_id: String) -> Result<Vec<FieldNote>, String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    let mut stmt = conn
        .prepare(
            "SELECT workspace_id, taxon_id, markdown, updated_at FROM field_notes
             WHERE workspace_id = ?1 ORDER BY updated_at DESC",
        )
        .map_err(|e| format!("Failed to prepare list_field_notes: {e}"))?;
    let rows = stmt
        .query_map(params![workspace_id], |row| {
            Ok(FieldNote {
                workspace_id: row.get(0)?,
                taxon_id: row.get(1)?,
                markdown: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })
        .map_err(|e| format!("Failed to query field notes: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("Failed to read field note row: {e}"))?);
    }
    Ok(out)
}

/* =====================================================================
 * Hot-Swappable Massive Taxonomy Pack Database (taxonomy_<pack_id>.db)
 * ===================================================================== */

pub const TAXONOMY_PACK_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS taxa (
    id INTEGER PRIMARY KEY,
    parent_id INTEGER,
    lft INTEGER NOT NULL,
    rgt INTEGER NOT NULL,
    depth INTEGER NOT NULL,
    leaf_count INTEGER NOT NULL,
    scientific_name TEXT NOT NULL,
    common_name TEXT,
    rank TEXT,
    divergence_mya REAL NOT NULL,
    extinct INTEGER NOT NULL DEFAULT 0,
    iucn_status TEXT,
    ott_id INTEGER,
    gbif_id INTEGER,
    summary TEXT
);
CREATE TABLE IF NOT EXISTS pack_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#;

pub const TAXONOMY_PACK_INDEXES_AND_FTS: &str = r#"
CREATE INDEX IF NOT EXISTS idx_taxa_parent ON taxa(parent_id);
CREATE INDEX IF NOT EXISTS idx_taxa_parent_leaves ON taxa(parent_id, leaf_count DESC, scientific_name ASC);
CREATE INDEX IF NOT EXISTS idx_taxa_nested ON taxa(lft, rgt);
CREATE INDEX IF NOT EXISTS idx_taxa_rank_leaves ON taxa(depth, leaf_count DESC);
CREATE INDEX IF NOT EXISTS idx_taxa_ott ON taxa(ott_id);
CREATE INDEX IF NOT EXISTS idx_taxa_sci_nocase ON taxa(scientific_name COLLATE NOCASE);
CREATE VIRTUAL TABLE IF NOT EXISTS taxa_fts USING fts5(
    scientific_name,
    common_name,
    synonyms,
    tokenize = 'unicode61 remove_diacritics 2'
);
"#;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaxonRow {
    pub id: i64,
    pub parent_id: Option<i64>,
    pub lft: i64,
    pub rgt: i64,
    pub depth: i32,
    pub leaf_count: i64,
    pub scientific_name: String,
    pub common_name: Option<String>,
    pub rank: Option<String>,
    pub divergence_mya: f64,
    pub extinct: bool,
    pub iucn_status: Option<String>,
    pub ott_id: Option<i64>,
    pub gbif_id: Option<i64>,
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackInfo {
    pub pack_id: String,
    pub name: String,
    pub version: String,
    pub source: String,
    pub total_nodes: u64,
    pub extant_species: u64,
    pub extinct_taxa: u64,
    pub common_names_mapped: u64,
    pub built_at: i64,
    pub disk_bytes: u64,
    pub file_path: String,
    pub is_active: bool,
    pub is_core: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaxonSearchHit {
    pub id: i64,
    pub scientific_name: String,
    pub common_name: Option<String>,
    pub rank: String,
    pub depth: i32,
    pub leaf_count: i64,
    pub divergence_mya: f64,
    pub extinct: bool,
    pub iucn_status: Option<String>,
    pub ott_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MrcaPackResult {
    pub mrca: TaxonRow,
    pub lineage_a: Vec<TaxonRow>,
    pub lineage_b: Vec<TaxonRow>,
    pub divergence_mya: f64,
}

pub struct ActivePackHandle {
    pub pack_id: String,
    pub db_path: PathBuf,
    pub meta: PackInfo,
    pub pool: Mutex<Vec<Connection>>,
}

pub struct TaxonomyPackState {
    pub active: RwLock<Option<Arc<ActivePackHandle>>>,
    pub build_cancelled: Arc<AtomicBool>,
    pub building: AtomicBool,
}

impl Default for TaxonomyPackState {
    fn default() -> Self {
        Self {
            active: RwLock::new(None),
            build_cancelled: Arc::new(AtomicBool::new(false)),
            building: AtomicBool::new(false),
        }
    }
}

pub fn open_pack_readonly(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Failed to open taxonomy pack '{}': {e}", path.display()))?;
    let _ = conn.execute_batch(
        "PRAGMA mmap_size = 268435456; PRAGMA cache_size = -32000; PRAGMA temp_store = MEMORY; PRAGMA query_only = ON;",
    );
    Ok(conn)
}

pub fn read_pack_info_from_path(path: &Path, active_pack_id: &str) -> Result<PackInfo, String> {
    let conn = open_pack_readonly(path)?;
    let meta_val = |k: &str| -> Option<String> {
        conn.query_row(
            "SELECT value FROM pack_meta WHERE key = ?1",
            params![k],
            |row| row.get(0),
        )
        .ok()
    };

    let filename_id = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(CORE_PACK_ID)
        .strip_prefix("taxonomy_")
        .unwrap_or(CORE_PACK_ID);

    let pack_id = meta_val("pack_id").unwrap_or_else(|| sanitize_pack_id(filename_id));
    let name = meta_val("name").unwrap_or_else(|| pack_id.clone());
    let version = meta_val("version").unwrap_or_else(|| "1.0.0".to_string());
    let source = meta_val("source").unwrap_or_else(|| "local".to_string());
    let total_nodes = meta_val("total_nodes")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or_else(|| {
            conn.query_row("SELECT COUNT(*) FROM taxa", [], |r| r.get::<_, i64>(0))
                .unwrap_or(0)
                .max(0) as u64
        });
    let extant_species = meta_val("extant_species")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let extinct_taxa = meta_val("extinct_taxa")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let common_names_mapped = meta_val("common_names_mapped")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let built_at = meta_val("built_at")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let disk_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);

    Ok(PackInfo {
        is_active: pack_id == active_pack_id,
        is_core: pack_id == CORE_PACK_ID,
        pack_id,
        name,
        version,
        source,
        total_nodes,
        extant_species,
        extinct_taxa,
        common_names_mapped,
        built_at,
        disk_bytes,
        file_path: path.to_string_lossy().to_string(),
    })
}

impl TaxonomyPackState {
    pub fn activate_pack_file(&self, pack_id: &str, db_path: PathBuf) -> Result<PackInfo, String> {
        let info = read_pack_info_from_path(&db_path, pack_id)?;
        let conn = open_pack_readonly(&db_path)?;
        let handle = Arc::new(ActivePackHandle {
            pack_id: info.pack_id.clone(),
            db_path,
            meta: info.clone(),
            pool: Mutex::new(vec![conn]),
        });
        let old = {
            let mut guard = self
                .active
                .write()
                .map_err(|_| "TaxonomyPackState lock poisoned".to_string())?;
            guard.replace(handle)
        };
        if let Some(old_arc) = old {
            if let Ok(mut p) = old_arc.pool.lock() {
                p.clear();
            }
        }
        Ok(info)
    }

    pub fn ensure_initialized(&self, app: &AppHandle) -> Result<PackInfo, String> {
        {
            let guard = self
                .active
                .read()
                .map_err(|_| "TaxonomyPackState lock poisoned".to_string())?;
            if let Some(ref handle) = *guard {
                return Ok(handle.meta.clone());
            }
        }

        let core_path = pack_db_file_path(app, CORE_PACK_ID)?;
        if !core_path.exists() {
            crate::pack_builder::build_core_pack_db(&core_path)?;
        }

        let cfg = config_file_path(app)
            .and_then(|p| read_config_from_path(&p))
            .unwrap_or_default();

        let target_id = sanitize_pack_id(&cfg.active_pack_id);
        let target_path = pack_db_file_path(app, &target_id)?;
        if target_path.exists() {
            if let Ok(info) = self.activate_pack_file(&target_id, target_path) {
                return Ok(info);
            }
        }

        self.activate_pack_file(CORE_PACK_ID, core_path)
    }

    pub fn with_active_conn<F, R>(&self, app: &AppHandle, f: F) -> Result<R, String>
    where
        F: FnOnce(&Connection, &PackInfo) -> Result<R, String>,
    {
        self.ensure_initialized(app)?;
        let handle = {
            let guard = self
                .active
                .read()
                .map_err(|_| "TaxonomyPackState lock poisoned".to_string())?;
            guard
                .as_ref()
                .cloned()
                .ok_or_else(|| "No active taxonomy pack loaded".to_string())?
        };

        let pooled = {
            let mut pool = handle
                .pool
                .lock()
                .map_err(|_| "Pack connection pool mutex poisoned".to_string())?;
            pool.pop()
        };

        let conn = match pooled {
            Some(c) => c,
            None => open_pack_readonly(&handle.db_path)?,
        };

        let result = f(&conn, &handle.meta);

        if let Ok(mut pool) = handle.pool.lock() {
            if pool.len() < 8 {
                pool.push(conn);
            }
        }
        result
    }
}

pub fn row_to_taxon(row: &rusqlite::Row<'_>) -> rusqlite::Result<TaxonRow> {
    Ok(TaxonRow {
        id: row.get(0)?,
        parent_id: row.get(1)?,
        lft: row.get(2)?,
        rgt: row.get(3)?,
        depth: row.get(4)?,
        leaf_count: row.get(5)?,
        scientific_name: row.get(6)?,
        common_name: row.get(7)?,
        rank: row.get(8)?,
        divergence_mya: row.get(9)?,
        extinct: row.get::<_, i64>(10)? != 0,
        iucn_status: row.get(11)?,
        ott_id: row.get(12)?,
        gbif_id: row.get(13)?,
        summary: row.get(14)?,
    })
}

pub const SELECT_TAXA_COLS: &str = "id, parent_id, lft, rgt, depth, leaf_count, scientific_name, common_name, rank, divergence_mya, extinct, iucn_status, ott_id, gbif_id, summary";

pub fn query_taxon_by_id(conn: &Connection, id: i64) -> Result<Option<TaxonRow>, String> {
    let sql = format!("SELECT {SELECT_TAXA_COLS} FROM taxa WHERE id = ?1");
    conn.query_row(&sql, params![id], row_to_taxon)
        .optional()
        .map_err(|e| format!("Failed to fetch taxon {id}: {e}"))
}

pub fn query_taxon_by_name_in_conn(conn: &Connection, name: &str) -> Result<Option<TaxonRow>, String> {
    let sql = format!(
        "SELECT {SELECT_TAXA_COLS} FROM taxa WHERE scientific_name = ?1 COLLATE NOCASE ORDER BY leaf_count DESC LIMIT 1"
    );
    conn.query_row(&sql, params![name.trim()], row_to_taxon)
        .optional()
        .map_err(|e| format!("Failed to fetch taxon '{name}': {e}"))
}

pub fn query_lineage_by_id(conn: &Connection, id: i64) -> Result<Vec<TaxonRow>, String> {
    let mut chain = Vec::new();
    let sql = format!("SELECT {SELECT_TAXA_COLS} FROM taxa WHERE id = ?1");
    let mut stmt = conn
        .prepare_cached(&sql)
        .map_err(|e| format!("Failed to prepare lineage step query: {e}"))?;

    let mut cur_id = Some(id);
    let mut seen = HashSet::new();
    let max_hops = 20_000usize;

    while let Some(nid) = cur_id {
        if chain.len() >= max_hops || !seen.insert(nid) {
            break;
        }
        let row_opt = stmt
            .query_row(params![nid], row_to_taxon)
            .optional()
            .map_err(|e| format!("Failed to fetch taxon {nid}: {e}"))?;
        let Some(row) = row_opt else {
            break;
        };
        cur_id = row.parent_id;
        chain.push(row);
    }

    chain.reverse();
    Ok(chain)
}

pub fn query_mrca_by_ids(
    conn: &Connection,
    id_a: i64,
    id_b: i64,
) -> Result<Option<TaxonRow>, String> {
    let Some(b) = query_taxon_by_id(conn, id_b)? else {
        return Ok(None);
    };
    let lineage_a = query_lineage_by_id(conn, id_a)?;
    // Walk deepest-to-root checking exact Euler nested-set containment (O(depth) PK lookups, 0 table scans)
    for anc in lineage_a.into_iter().rev() {
        if anc.lft <= b.lft && anc.rgt >= b.rgt {
            return Ok(Some(anc));
        }
    }
    Ok(None)
}

#[allow(dead_code)]
pub fn is_subtree_member(
    conn: &Connection,
    ancestor_id: i64,
    child_id: i64,
) -> Result<bool, String> {
    let ok: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM taxa a JOIN taxa b ON b.id = ?2 WHERE a.id = ?1 AND b.lft BETWEEN a.lft AND a.rgt",
            params![ancestor_id, child_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("Subtree check failed: {e}"))?;
    Ok(ok.is_some())
}

pub fn build_fts_match_expression(query: &str) -> String {
    let raw_tokens: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(|t| t.to_string())
        .collect();

    if raw_tokens.is_empty() {
        return String::new();
    }

    let non_operator_tokens: Vec<&String> = raw_tokens
        .iter()
        .filter(|t| !matches!(t.to_ascii_uppercase().as_str(), "AND" | "OR" | "NOT" | "NEAR"))
        .collect();

    let chosen: Vec<String> = if !non_operator_tokens.is_empty() {
        non_operator_tokens
            .into_iter()
            .take(8)
            .map(|t| format!("\"{t}\"*"))
            .collect()
    } else {
        raw_tokens
            .iter()
            .take(8)
            .map(|t| format!("\"{t}\"*"))
            .collect()
    };

    chosen.join(" ")
}

pub fn search_taxa_fts_in_conn(
    conn: &Connection,
    query: &str,
    limit: usize,
) -> Result<Vec<TaxonSearchHit>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        let mut stmt = conn
            .prepare(
                "SELECT id, scientific_name, common_name, COALESCE(rank, 'Clade'), depth, leaf_count, divergence_mya, extinct, iucn_status, ott_id
                 FROM taxa WHERE depth <= 2 ORDER BY depth ASC, leaf_count DESC LIMIT ?1",
            )
            .map_err(|e| format!("Failed to prepare root search: {e}"))?;
        let rows = stmt
            .query_map(params![limit.clamp(1, 100) as i64], |row| {
                Ok(TaxonSearchHit {
                    id: row.get(0)?,
                    scientific_name: row.get(1)?,
                    common_name: row.get(2)?,
                    rank: row.get(3)?,
                    depth: row.get(4)?,
                    leaf_count: row.get(5)?,
                    divergence_mya: row.get(6)?,
                    extinct: row.get::<_, i64>(7)? != 0,
                    iucn_status: row.get(8)?,
                    ott_id: row.get(9)?,
                })
            })
            .map_err(|e| format!("Failed root search: {e}"))?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| format!("{e}"))?);
        }
        return Ok(out);
    }

    let match_expr = build_fts_match_expression(trimmed);
    if match_expr.is_empty() {
        return Ok(Vec::new());
    }

    let lower_q = trimmed.to_lowercase();
    let lim = limit.clamp(1, 100) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT t.id, t.scientific_name, t.common_name, COALESCE(t.rank, 'Clade'),
                    t.depth, t.leaf_count, t.divergence_mya, t.extinct, t.iucn_status, t.ott_id
             FROM taxa_fts
             JOIN taxa t ON t.id = taxa_fts.rowid
             WHERE taxa_fts MATCH ?1
             ORDER BY
               CASE
                 WHEN LOWER(t.scientific_name) = ?2 THEN 0
                 WHEN LOWER(COALESCE(t.common_name, '')) = ?2 THEN 1
                 WHEN LOWER(t.scientific_name) LIKE ?3 THEN 2
                 WHEN LOWER(COALESCE(t.common_name, '')) LIKE ?3 THEN 3
                 ELSE 4
               END ASC,
               t.leaf_count DESC,
               bm25(taxa_fts) ASC
             LIMIT ?4",
        )
        .map_err(|e| format!("Failed to prepare FTS5 search: {e}"))?;

    let prefix_like = format!("{lower_q}%");
    let rows = stmt
        .query_map(params![match_expr, lower_q, prefix_like, lim], |row| {
            Ok(TaxonSearchHit {
                id: row.get(0)?,
                scientific_name: row.get(1)?,
                common_name: row.get(2)?,
                rank: row.get(3)?,
                depth: row.get(4)?,
                leaf_count: row.get(5)?,
                divergence_mya: row.get(6)?,
                extinct: row.get::<_, i64>(7)? != 0,
                iucn_status: row.get(8)?,
                ott_id: row.get(9)?,
            })
        })
        .map_err(|e| format!("FTS5 search query failed: {e}"))?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("FTS5 row error: {e}"))?);
    }
    Ok(out)
}

#[tauri::command]
pub fn search_taxa_fts(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<TaxonSearchHit>, String> {
    let lim = limit.unwrap_or(18).clamp(1, 100);
    pack_state.with_active_conn(&app, |conn, _meta| search_taxa_fts_in_conn(conn, &query, lim))
}

#[tauri::command]
pub fn get_taxon_lineage(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    taxon_id: i64,
) -> Result<Vec<TaxonRow>, String> {
    pack_state.with_active_conn(&app, |conn, _meta| query_lineage_by_id(conn, taxon_id))
}

#[tauri::command]
pub fn get_taxon_mrca(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    taxon_a_id: i64,
    taxon_b_id: i64,
) -> Result<Option<MrcaPackResult>, String> {
    pack_state.with_active_conn(&app, |conn, _meta| {
        let Some(mrca) = query_mrca_by_ids(conn, taxon_a_id, taxon_b_id)? else {
            return Ok(None);
        };
        let lineage_a = query_lineage_by_id(conn, taxon_a_id)?;
        let lineage_b = query_lineage_by_id(conn, taxon_b_id)?;
        let divergence_mya = mrca.divergence_mya;
        Ok(Some(MrcaPackResult {
            mrca,
            lineage_a,
            lineage_b,
            divergence_mya,
        }))
    })
}

#[tauri::command]
pub fn get_taxon_children(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    taxon_id: i64,
    limit: Option<usize>,
) -> Result<Vec<TaxonRow>, String> {
    let lim = limit.unwrap_or(50).clamp(1, 500) as i64;
    pack_state.with_active_conn(&app, |conn, _meta| {
        let sql = format!(
            "SELECT {SELECT_TAXA_COLS} FROM taxa WHERE parent_id = ?1 ORDER BY leaf_count DESC, scientific_name ASC LIMIT ?2"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to prepare children query: {e}"))?;
        let rows = stmt
            .query_map(params![taxon_id, lim], row_to_taxon)
            .map_err(|e| format!("Failed to query children: {e}"))?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| format!("{e}"))?);
        }
        Ok(out)
    })
}

#[tauri::command]
pub fn get_taxon_by_name(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    scientific_name: String,
) -> Result<Option<TaxonRow>, String> {
    pack_state.with_active_conn(&app, |conn, _meta| {
        query_taxon_by_name_in_conn(conn, &scientific_name)
    })
}

#[tauri::command]
pub fn get_active_pack_info(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
) -> Result<PackInfo, String> {
    pack_state.ensure_initialized(&app)
}

/* =====================================================================
 * Cache read/write helpers used by external_apis.rs & genomics.rs
 * ===================================================================== */

pub fn cache_get_media_full(
    path: &Path,
    taxon_id: &str,
) -> Result<Option<(String, String, String)>, String> {
    let conn = open_db(path)?;
    let row: Option<(String, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT svg_data, attribution, source_url FROM media_cache WHERE taxon_id = ?1",
            params![taxon_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|e| format!("media_cache read error: {e}"))?;
    Ok(row.map(|(svg, attr, url)| {
        (
            svg,
            attr.unwrap_or_else(|| "PhyloPic".to_string()),
            url.unwrap_or_default(),
        )
    }))
}

#[allow(dead_code)]
pub fn cache_get_media(path: &Path, taxon_id: &str) -> Result<Option<String>, String> {
    Ok(cache_get_media_full(path, taxon_id)?.map(|(svg, _, _)| svg))
}

pub fn cache_put_media(
    path: &Path,
    taxon_id: &str,
    svg_data: &str,
    attribution: &str,
    source_url: &str,
) -> Result<(), String> {
    let conn = open_db(path)?;
    conn.execute(
        "INSERT INTO media_cache (taxon_id, svg_data, attribution, source_url, fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(taxon_id) DO UPDATE SET svg_data=?2, attribution=?3, source_url=?4, fetched_at=?5",
        params![taxon_id, svg_data, attribution, source_url, now_ms()],
    )
    .map_err(|e| format!("media_cache write error: {e}"))?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConservationCached {
    pub taxon_id: String,
    pub gbif_key: Option<u32>,
    pub ott_id: Option<u32>,
    pub iucn_status: String,
    pub canonical_name: String,
}

pub fn cache_get_conservation(
    path: &Path,
    taxon_id: &str,
) -> Result<Option<ConservationCached>, String> {
    let conn = open_db(path)?;
    let row: Option<(Option<i64>, Option<i64>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT gbif_key, ott_id, iucn_status, canonical_name FROM conservation_cache WHERE taxon_id = ?1",
            params![taxon_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()
        .map_err(|e| format!("conservation_cache read error: {e}"))?;
    Ok(row.map(|(gbif_key, ott_id, iucn_status, canonical_name)| ConservationCached {
        taxon_id: taxon_id.to_string(),
        gbif_key: gbif_key.filter(|&v| v > 0).map(|v| v as u32),
        ott_id: ott_id.filter(|&v| v > 0).map(|v| v as u32),
        iucn_status: iucn_status.unwrap_or_else(|| "NE".to_string()),
        canonical_name: canonical_name.unwrap_or_else(|| taxon_id.to_string()),
    }))
}

pub fn cache_list_conservation(path: &Path) -> Result<Vec<ConservationCached>, String> {
    let conn = open_db(path)?;
    let mut stmt = conn
        .prepare("SELECT taxon_id, gbif_key, ott_id, iucn_status, canonical_name FROM conservation_cache")
        .map_err(|e| format!("conservation_cache list error: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            let taxon_id: String = row.get(0)?;
            let gbif_key: Option<i64> = row.get(1)?;
            let ott_id: Option<i64> = row.get(2)?;
            let iucn_status: Option<String> = row.get(3)?;
            let canonical_name: Option<String> = row.get(4)?;
            Ok(ConservationCached {
                taxon_id: taxon_id.clone(),
                gbif_key: gbif_key.filter(|&v| v > 0).map(|v| v as u32),
                ott_id: ott_id.filter(|&v| v > 0).map(|v| v as u32),
                iucn_status: iucn_status.unwrap_or_else(|| "NE".to_string()),
                canonical_name: canonical_name.unwrap_or(taxon_id),
            })
        })
        .map_err(|e| format!("conservation_cache query error: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("conservation_cache row error: {e}"))?);
    }
    Ok(out)
}

pub fn cache_put_conservation(
    path: &Path,
    taxon_id: &str,
    gbif_key: Option<u32>,
    ott_id: Option<u32>,
    iucn_status: &str,
    canonical_name: &str,
) -> Result<(), String> {
    let conn = open_db(path)?;
    conn.execute(
        "INSERT INTO conservation_cache (taxon_id, gbif_key, ott_id, iucn_status, canonical_name, fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(taxon_id) DO UPDATE SET gbif_key=?2, ott_id=?3, iucn_status=?4, canonical_name=?5, fetched_at=?6",
        params![
            taxon_id,
            gbif_key.map(|v| v as i64),
            ott_id.map(|v| v as i64),
            iucn_status,
            canonical_name,
            now_ms()
        ],
    )
    .map_err(|e| format!("conservation_cache write error: {e}"))?;
    Ok(())
}

pub fn cache_get_fossils(path: &Path, taxon_name: &str) -> Result<Option<String>, String> {
    let conn = open_db(path)?;
    let row: Option<String> = conn
        .query_row(
            "SELECT occurrences_json FROM fossil_cache WHERE taxon_name = ?1",
            params![taxon_name],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("fossil_cache read error: {e}"))?;
    Ok(row)
}

pub fn cache_put_fossils(
    path: &Path,
    taxon_name: &str,
    occurrences_json: &str,
) -> Result<(), String> {
    let conn = open_db(path)?;
    conn.execute(
        "INSERT INTO fossil_cache (taxon_name, occurrences_json, fetched_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(taxon_name) DO UPDATE SET occurrences_json=?2, fetched_at=?3",
        params![taxon_name, occurrences_json, now_ms()],
    )
    .map_err(|e| format!("fossil_cache write error: {e}"))?;
    Ok(())
}

pub fn cache_put_sequence(
    path: &Path,
    taxon_id: &str,
    marker: &str,
    sequence: &str,
    source: &str,
) -> Result<(), String> {
    let conn = open_db(path)?;
    conn.execute(
        "INSERT INTO molecular_sequences (taxon_id, marker, sequence, source)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(taxon_id, marker) DO UPDATE SET sequence=?3, source=?4",
        params![taxon_id, marker, sequence, source],
    )
    .map_err(|e| format!("molecular_sequences write error: {e}"))?;
    Ok(())
}

pub fn cache_get_sequence(
    path: &Path,
    taxon_id: &str,
    marker: &str,
) -> Result<Option<String>, String> {
    let conn = open_db(path)?;
    let row: Option<String> = conn
        .query_row(
            "SELECT sequence FROM molecular_sequences WHERE taxon_id = ?1 AND marker = ?2",
            params![taxon_id, marker],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("molecular_sequences read error: {e}"))?;
    Ok(row)
}

/* =====================================================================
 * Phase 4: Specimens, Field Media (iNat + Xeno-canto), Video & Challenge
 * ===================================================================== */

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpecimenCached {
    pub taxon_name: String,
    pub file_path: String,
    pub format: String,
    pub title: String,
    pub attribution: String,
    pub source_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpecimenResult {
    pub found: bool,
    pub taxon_name: String,
    pub format: String,
    pub title: String,
    pub attribution: String,
    pub source_url: String,
    pub file_path: String,
    pub data_base64: Option<String>,
    pub cached: bool,
    pub error: Option<String>,
}

pub fn specimens_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?
        .join("specimens");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create specimens dir '{}': {e}", dir.display()))?;
    Ok(dir)
}

pub fn cache_get_specimen(path: &Path, taxon_name: &str) -> Result<Option<SpecimenCached>, String> {
    let conn = open_db(path)?;
    let row: Option<(String, String, Option<String>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT file_path, format, title, attribution, source_url FROM specimen_cache WHERE taxon_name = ?1 COLLATE NOCASE",
            params![taxon_name.trim()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(|e| format!("specimen_cache read error: {e}"))?;
    Ok(row.map(|(file_path, format, title, attribution, source_url)| SpecimenCached {
        taxon_name: taxon_name.trim().to_string(),
        file_path,
        format,
        title: title.unwrap_or_else(|| format!("{taxon_name} 3D Specimen")),
        attribution: attribution.unwrap_or_else(|| "User Import".to_string()),
        source_url: source_url.unwrap_or_default(),
    }))
}

pub fn cache_put_specimen(
    path: &Path,
    taxon_name: &str,
    file_path: &str,
    format: &str,
    title: &str,
    attribution: &str,
    source_url: &str,
) -> Result<(), String> {
    let conn = open_db(path)?;
    conn.execute(
        "INSERT INTO specimen_cache (taxon_name, file_path, format, title, attribution, source_url, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(taxon_name) DO UPDATE SET file_path=?2, format=?3, title=?4, attribution=?5, source_url=?6, updated_at=?7",
        params![taxon_name.trim(), file_path, format, title, attribution, source_url, now_ms()],
    )
    .map_err(|e| format!("specimen_cache write error: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn pick_specimen_file() -> Result<Option<String>, String> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("3D Specimens (.glb, .gltf, .stl)", &["glb", "gltf", "stl"])
            .pick_file()
    })
    .await
    .map_err(|e| format!("Specimen dialog error: {e}"))?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn import_local_specimen(
    app: AppHandle,
    taxon_name: String,
    source_path: String,
) -> Result<SpecimenResult, String> {
    let src = PathBuf::from(source_path.trim());
    if !src.exists() {
        return Err(format!("Specimen file not found: {}", src.display()));
    }
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("glb")
        .to_lowercase();
    if !matches!(ext.as_str(), "glb" | "gltf" | "stl") {
        return Err(format!("Unsupported 3D format '.{ext}' (expected .glb, .gltf, or .stl)"));
    }

    let safe_name = sanitize_pack_id(&taxon_name);
    let dest = specimens_dir(&app)?.join(format!("{safe_name}_{}.{ext}", now_ms()));
    fs::copy(&src, &dest)
        .map_err(|e| format!("Failed to copy specimen into cache: {e}"))?;

    let bytes = fs::read(&dest)
        .map_err(|e| format!("Failed reading copied specimen: {e}"))?;
    let title = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&taxon_name)
        .to_string();
    let udb = db_path(&app)?;
    cache_put_specimen(
        &udb,
        &taxon_name,
        &dest.to_string_lossy(),
        &ext,
        &title,
        "Local 3D Scan Import",
        "",
    )?;

    Ok(SpecimenResult {
        found: true,
        taxon_name,
        format: ext,
        title,
        attribution: "Local 3D Scan Import".to_string(),
        source_url: String::new(),
        file_path: dest.to_string_lossy().to_string(),
        data_base64: Some(B64.encode(&bytes)),
        cached: true,
        error: None,
    })
}

#[tauri::command]
pub fn save_dropped_specimen_bytes(
    app: AppHandle,
    taxon_name: String,
    filename: String,
    data_base64: String,
) -> Result<SpecimenResult, String> {
    let ext = Path::new(&filename)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("glb")
        .to_lowercase();
    if !matches!(ext.as_str(), "glb" | "gltf" | "stl") {
        return Err(format!("Unsupported 3D format '.{ext}'"));
    }
    let bytes = B64
        .decode(data_base64.trim())
        .map_err(|e| format!("Invalid base64 specimen bytes: {e}"))?;
    let safe_name = sanitize_pack_id(&taxon_name);
    let dest = specimens_dir(&app)?.join(format!("{safe_name}_{}.{ext}", now_ms()));
    fs::write(&dest, &bytes)
        .map_err(|e| format!("Failed writing dropped specimen: {e}"))?;
    let title = Path::new(&filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&taxon_name)
        .to_string();
    let udb = db_path(&app)?;
    cache_put_specimen(
        &udb,
        &taxon_name,
        &dest.to_string_lossy(),
        &ext,
        &title,
        "Local Drag-and-Drop 3D Scan",
        "",
    )?;
    Ok(SpecimenResult {
        found: true,
        taxon_name,
        format: ext,
        title,
        attribution: "Local Drag-and-Drop 3D Scan".to_string(),
        source_url: String::new(),
        file_path: dest.to_string_lossy().to_string(),
        data_base64: Some(data_base64),
        cached: true,
        error: None,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FieldMediaCached {
    pub taxon_name: String,
    pub photo_url: Option<String>,
    pub photo_attribution: Option<String>,
    pub inat_taxon_id: Option<i64>,
    pub observation_count: Option<i64>,
    pub common_name: Option<String>,
    pub audio_url: Option<String>,
    pub audio_attribution: Option<String>,
    pub audio_type: Option<String>,
}

pub fn cache_get_field_media(
    path: &Path,
    taxon_name: &str,
) -> Result<Option<FieldMediaCached>, String> {
    let conn = open_db(path)?;
    let row = conn
        .query_row(
            "SELECT taxon_name, photo_url, photo_attribution, inat_taxon_id, observation_count, common_name, audio_url, audio_attribution, audio_type
             FROM field_media_cache WHERE taxon_name = ?1 COLLATE NOCASE",
            params![taxon_name.trim()],
            |r| {
                Ok(FieldMediaCached {
                    taxon_name: r.get(0)?,
                    photo_url: r.get(1)?,
                    photo_attribution: r.get(2)?,
                    inat_taxon_id: r.get(3)?,
                    observation_count: r.get(4)?,
                    common_name: r.get(5)?,
                    audio_url: r.get(6)?,
                    audio_attribution: r.get(7)?,
                    audio_type: r.get(8)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("field_media_cache read error: {e}"))?;
    Ok(row)
}

pub fn cache_put_field_media(path: &Path, entry: &FieldMediaCached) -> Result<(), String> {
    let conn = open_db(path)?;
    conn.execute(
        "INSERT INTO field_media_cache (taxon_name, photo_url, photo_attribution, inat_taxon_id, observation_count, common_name, audio_url, audio_attribution, audio_type, fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(taxon_name) DO UPDATE SET
           photo_url=COALESCE(?2, field_media_cache.photo_url),
           photo_attribution=COALESCE(?3, field_media_cache.photo_attribution),
           inat_taxon_id=COALESCE(?4, field_media_cache.inat_taxon_id),
           observation_count=COALESCE(?5, field_media_cache.observation_count),
           common_name=COALESCE(?6, field_media_cache.common_name),
           audio_url=COALESCE(?7, field_media_cache.audio_url),
           audio_attribution=COALESCE(?8, field_media_cache.audio_attribution),
           audio_type=COALESCE(?9, field_media_cache.audio_type),
           fetched_at=?10",
        params![
            entry.taxon_name.trim(),
            entry.photo_url,
            entry.photo_attribution,
            entry.inat_taxon_id,
            entry.observation_count,
            entry.common_name,
            entry.audio_url,
            entry.audio_attribution,
            entry.audio_type,
            now_ms()
        ],
    )
    .map_err(|e| format!("field_media_cache write error: {e}"))?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChallengeScore {
    pub id: i64,
    pub mode: String,
    pub score: i64,
    pub streak: i64,
    pub details_json: String,
    pub played_at: i64,
}

#[tauri::command]
pub fn save_challenge_score(
    app: AppHandle,
    mode: String,
    score: i64,
    streak: i64,
    details_json: String,
) -> Result<ChallengeScore, String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    let played_at = now_ms();
    conn.execute(
        "INSERT INTO challenge_scores (mode, score, streak, details_json, played_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![mode.trim(), score, streak, details_json, played_at],
    )
    .map_err(|e| format!("Failed to save challenge score: {e}"))?;
    let id = conn.last_insert_rowid();
    Ok(ChallengeScore {
        id,
        mode,
        score,
        streak,
        details_json,
        played_at,
    })
}

#[tauri::command]
pub fn list_challenge_scores(app: AppHandle, limit: Option<usize>) -> Result<Vec<ChallengeScore>, String> {
    let path = db_path(&app)?;
    let conn = open_db(&path)?;
    let lim = limit.unwrap_or(20).clamp(1, 100) as i64;
    let mut stmt = conn
        .prepare("SELECT id, mode, score, streak, COALESCE(details_json, '{}'), played_at FROM challenge_scores ORDER BY score DESC, played_at DESC LIMIT ?1")
        .map_err(|e| format!("Failed to prepare challenge_scores query: {e}"))?;
    let rows = stmt
        .query_map(params![lim], |r| {
            Ok(ChallengeScore {
                id: r.get(0)?,
                mode: r.get(1)?,
                score: r.get(2)?,
                streak: r.get(3)?,
                details_json: r.get(4)?,
                played_at: r.get(5)?,
            })
        })
        .map_err(|e| format!("Failed to query challenge_scores: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("{e}"))?);
    }
    Ok(out)
}

#[tauri::command]
pub fn get_random_challenge_taxa(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    count: Option<usize>,
) -> Result<Vec<TaxonRow>, String> {
    let want = count.unwrap_or(10).clamp(2, 50) as i64;
    pack_state.with_active_conn(&app, |conn, _pack| {
        let sql_common = format!(
            "SELECT {SELECT_TAXA_COLS} FROM taxa
             WHERE common_name IS NOT NULL AND TRIM(common_name) <> '' AND depth >= 3 AND leaf_count <= 50
             ORDER BY RANDOM() LIMIT ?1"
        );
        let mut stmt = conn
            .prepare(&sql_common)
            .map_err(|e| format!("Challenge taxa prepare failed: {e}"))?;
        let mut rows: Vec<TaxonRow> = stmt
            .query_map(params![want], row_to_taxon)
            .map_err(|e| format!("Challenge taxa query failed: {e}"))?
            .filter_map(|r| r.ok())
            .collect();

        if (rows.len() as i64) < want {
            let need = want - (rows.len() as i64);
            let sql_any = format!(
                "SELECT {SELECT_TAXA_COLS} FROM taxa WHERE depth >= 2 ORDER BY RANDOM() LIMIT ?1"
            );
            let mut stmt2 = conn
                .prepare(&sql_any)
                .map_err(|e| format!("Challenge fallback prepare failed: {e}"))?;
            let extra: Vec<TaxonRow> = stmt2
                .query_map(params![need], row_to_taxon)
                .map_err(|e| format!("Challenge fallback query failed: {e}"))?
                .filter_map(|r| r.ok())
                .collect();
            rows.extend(extra);
        }
        Ok(rows)
    })
}

#[tauri::command]
pub fn detect_ffmpeg() -> bool {
    Command::new("ffmpeg")
        .arg("-version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[tauri::command]
pub async fn save_video_recording(
    default_filename: String,
    webm_base64: String,
    convert_mp4: Option<bool>,
) -> Result<Option<String>, String> {
    let want_mp4 = convert_mp4.unwrap_or(false) && detect_ffmpeg();
    let suggested_ext = if want_mp4 { "mp4" } else { "webm" };
    let stem = default_filename
        .trim_end_matches(".webm")
        .trim_end_matches(".mp4");
    let suggested_name = format!("{stem}.{suggested_ext}");

    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_file_name(&suggested_name)
            .add_filter(
                if want_mp4 { "MP4 Video" } else { "WebM Video" },
                &[suggested_ext],
            )
            .save_file()
    })
    .await
    .map_err(|e| format!("Save dialog error: {e}"))?;

    let Some(dest_path) = picked else {
        return Ok(None);
    };

    let bytes = B64
        .decode(webm_base64.trim())
        .map_err(|e| format!("Invalid video base64 data: {e}"))?;

    if want_mp4 || dest_path.extension().and_then(|s| s.to_str()) == Some("mp4") {
        let tmp_webm = dest_path.with_extension("tmp_rec.webm");
        fs::write(&tmp_webm, &bytes)
            .map_err(|e| format!("Failed writing temp webm '{}': {e}", tmp_webm.display()))?;
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                &tmp_webm.to_string_lossy(),
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-movflags",
                "+faststart",
                &dest_path.to_string_lossy(),
            ])
            .output();
        let _ = fs::remove_file(&tmp_webm);
        match status {
            Ok(out) if out.status.success() => {}
            Ok(out) => {
                let err = String::from_utf8_lossy(&out.stderr);
                return Err(format!("ffmpeg remux failed: {err}"));
            }
            Err(e) => return Err(format!("Failed to invoke ffmpeg: {e}")),
        }
    } else {
        fs::write(&dest_path, &bytes)
            .map_err(|e| format!("Failed writing video '{}': {e}", dest_path.display()))?;
    }

    Ok(Some(dest_path.to_string_lossy().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("ets_test_{}_{}", std::process::id(), nanos))
    }

    fn temp_file(name: &str) -> PathBuf {
        temp_dir().join(name)
    }

    fn sample_species() -> SpeciesRecord {
        SpeciesRecord {
            domain: "Eukarya".to_string(),
            kingdom: "Animalia".to_string(),
            phylum: "Chordata".to_string(),
            class_name: "Mammalia".to_string(),
            order: "Carnivora".to_string(),
            family: "Felidae".to_string(),
            genus: "Panthera".to_string(),
            species: "Panthera leo".to_string(),
            common: "African Lion".to_string(),
            mya: 3.5,
            fact: "Social apex felid living in prides across African savannas.".to_string(),
        }
    }

    #[test]
    fn config_round_trip_and_default() {
        let path = temp_file("config.json");
        let default_cfg = read_config_from_path(&path).unwrap();
        assert_eq!(default_cfg, AppConfig::default());

        let custom = AppConfig {
            lm_base_url: "http://127.0.0.1:1234/v1".to_string(),
            selected_model: "qwen3.5-9b".to_string(),
            temperature: 0.65,
            profiles: vec![
                AiProfile {
                    id: "fast".to_string(),
                    name: "Ollama Fast".to_string(),
                    provider: "ollama".to_string(),
                    base_url: "http://127.0.0.1:11434/v1".to_string(),
                    api_key: String::new(),
                    model: "qwen2.5:7b".to_string(),
                    temperature: 0.3,
                },
                AiProfile {
                    id: "deep".to_string(),
                    name: "LM Studio Deep".to_string(),
                    provider: "lm_studio".to_string(),
                    base_url: "http://127.0.0.1:1234/v1".to_string(),
                    api_key: "sk-test".to_string(),
                    model: "qwen/qwen3-30b-a3b".to_string(),
                    temperature: 0.6,
                },
            ],
            fast_profile_id: "fast".to_string(),
            deep_profile_id: "deep".to_string(),
            tts: TtsConfig {
                enabled: true,
                base_url: "http://127.0.0.1:8768".to_string(),
                voice: "father_fox".to_string(),
                speed: 1.05,
            },
            active_pack_id: "otl_full".to_string(),
            xeno_canto_api_key: "xc_test_key".to_string(),
            mcp_enabled: true,
            mcp_port: 8775,
        };
        write_config_to_path(&path, &custom).unwrap();
        let loaded = read_config_from_path(&path).unwrap();
        assert_eq!(loaded, custom);
        assert_eq!(loaded.resolve_role("fast").model, "qwen2.5:7b");
        assert_eq!(loaded.resolve_role("deep").model, "qwen/qwen3-30b-a3b");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn legacy_config_migrates_with_default_profiles() {
        let legacy_json = r#"{"lm_base_url":"http://localhost:1234/v1","selected_model":"gemma","temperature":0.5}"#;
        let parsed: AppConfig = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed.selected_model, "gemma");
        assert_eq!(parsed.profiles.len(), 1);
        assert_eq!(parsed.active_pack_id, CORE_PACK_ID);
        assert_eq!(parsed.resolve_role("fast").base_url, "http://localhost:1234/v1");
    }

    #[test]
    fn species_record_serde_uses_class_rename() {
        let json = r#"{
            "domain": "Eukarya",
            "kingdom": "Animalia",
            "phylum": "Chordata",
            "class": "Aves",
            "order": "Strigiformes",
            "family": "Strigidae",
            "genus": "Bubo",
            "species": "Bubo scandiacus",
            "common": "Snowy Owl",
            "mya": 4.2,
            "fact": "Arctic owl adapted for silent flight in open tundra."
        }"#;
        let rec: SpeciesRecord = serde_json::from_str(json).unwrap();
        assert_eq!(rec.class_name, "Aves");
        assert!(validate_species_record(&rec).is_ok());
    }

    #[test]
    fn validate_species_rejects_invalid_fields() {
        let mut bad = sample_species();
        bad.domain = "UnknownDomain".to_string();
        assert!(validate_species_record(&bad).is_err());

        let mut single_word = sample_species();
        single_word.species = "Panthera".to_string();
        assert!(validate_species_record(&single_word).is_err());

        let mut bad_mya = sample_species();
        bad_mya.mya = -5.0;
        assert!(validate_species_record(&bad_mya).is_err());
    }

    #[test]
    fn validate_and_filter_enforces_lineage_and_deduplicates() {
        let lineage = vec![
            LineageRank {
                rank: "Root".to_string(),
                name: "LUCA".to_string(),
            },
            LineageRank {
                rank: "Domain".to_string(),
                name: "Eukarya".to_string(),
            },
            LineageRank {
                rank: "Kingdom".to_string(),
                name: "Animalia".to_string(),
            },
            LineageRank {
                rank: "Phylum".to_string(),
                name: "Chordata".to_string(),
            },
            LineageRank {
                rank: "Class".to_string(),
                name: "Mammalia".to_string(),
            },
        ];

        let mut valid_lower = sample_species();
        valid_lower.domain = "eukarya".to_string();
        valid_lower.class_name = "mammalia".to_string();
        let duplicate = sample_species();
        let mut wrong_class = sample_species();
        wrong_class.species = "Aquila chrysaetos".to_string();
        wrong_class.class_name = "Aves".to_string();

        let existing = vec!["Homo sapiens".to_string()];
        let (accepted, skipped) = validate_and_filter_species(
            vec![valid_lower, duplicate, wrong_class],
            &lineage,
            &existing,
        );
        assert_eq!(accepted.len(), 1);
        assert_eq!(accepted[0].class_name, "Mammalia");
        assert_eq!(skipped, 2);
    }

    #[test]
    fn schema_creates_all_user_data_tables_and_migrates_legacy() {
        let dir = temp_dir();
        fs::create_dir_all(&dir).unwrap();
        let legacy = dir.join(LEGACY_DB_FILE);
        {
            let conn = open_db(&legacy).unwrap();
            conn.execute(
                "INSERT INTO workspaces (id, name, state_json, updated_at) VALUES ('ws_legacy', 'Legacy', '{}', 100)",
                [],
            )
            .unwrap();
        }
        let migrated_path = migrate_legacy_user_db(&dir).unwrap();
        assert!(migrated_path.ends_with(USER_DB_FILE));
        let conn = open_db(&migrated_path).unwrap();
        let expected = [
            "media_cache",
            "conservation_cache",
            "fossil_cache",
            "molecular_sequences",
            "workspaces",
            "field_notes",
            "taxa",
            "ai_cache",
            "custom_taxa_overlays",
            "specimen_cache",
            "field_media_cache",
            "challenge_scores",
        ];
        for table in expected {
            let count: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                    params![table],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(count, 1, "table '{table}' should exist");
        }
        let ws_name: String = conn
            .query_row(
                "SELECT name FROM workspaces WHERE id='ws_legacy'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(ws_name, "Legacy");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cache_tables_round_trip() {
        let path = temp_file("caches.db");
        cache_put_media(&path, "Homo sapiens", "<svg/>", "PhyloPic", "https://phylopic.org")
            .unwrap();
        assert_eq!(cache_get_media(&path, "Homo sapiens").unwrap().unwrap(), "<svg/>");

        cache_put_conservation(
            &path,
            "Canis lupus",
            Some(57827),
            Some(39202),
            "LC",
            "Canis lupus",
        )
        .unwrap();
        let cons = cache_get_conservation(&path, "Canis lupus").unwrap().unwrap();
        assert_eq!(cons.iucn_status, "LC");
        assert_eq!(cons.gbif_key, Some(57827));

        cache_put_fossils(&path, "Tyrannosaurus", "[{\"late_cretaceous\":1}]").unwrap();
        assert_eq!(
            cache_get_fossils(&path, "Tyrannosaurus").unwrap().unwrap(),
            "[{\"late_cretaceous\":1}]"
        );

        cache_put_sequence(&path, "Homo sapiens", "COI", "ATGCGT", "seed").unwrap();
        assert_eq!(
            cache_get_sequence(&path, "Homo sapiens", "COI")
                .unwrap()
                .unwrap(),
            "ATGCGT"
        );
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn workspace_and_field_note_round_trip() {
        let path = temp_file("ws.db");
        let conn = open_db(&path).unwrap();
        conn.execute(
            "INSERT INTO workspaces (id, name, state_json, updated_at) VALUES (?1, ?2, ?3, ?4)",
            params!["ws_1", "Cenozoic Study", r#"{"mya":66}"#, now_ms()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO field_notes (workspace_id, taxon_id, markdown, updated_at) VALUES (?1, ?2, ?3, ?4)",
            params!["ws_1", "Mammalia", "Observed post-K-Pg radiation.", now_ms()],
        )
        .unwrap();

        let md: String = conn
            .query_row(
                "SELECT markdown FROM field_notes WHERE workspace_id=?1 AND taxon_id=?2",
                params!["ws_1", "Mammalia"],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(md, "Observed post-K-Pg radiation.");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn fts5_sanitizes_hostile_syntax_and_ranks_major_clades_first() {
        let expr = build_fts_match_expression("\"Canis\" -lupus (test)* AND OR NOT ::: '' ---");
        assert_eq!(expr, "\"Canis\"* \"lupus\"* \"test\"*");

        let only_ops = build_fts_match_expression("AND OR NOT");
        assert_eq!(only_ops, "\"AND\"* \"OR\"* \"NOT\"*");

        assert_eq!(build_fts_match_expression("---:::'''***()"), "");

        let dir = temp_dir();
        let db = dir.join("taxonomy_fts_test.db");
        fs::create_dir_all(&dir).unwrap();
        {
            let conn = Connection::open(&db).unwrap();
            conn.execute_batch(TAXONOMY_PACK_SCHEMA).unwrap();
            conn.execute_batch(TAXONOMY_PACK_INDEXES_AND_FTS).unwrap();
            // Insert root, Canis lupus (leaf_count=12), and Canis lupus familiaris (leaf_count=1)
            conn.execute(
                "INSERT INTO taxa (id, parent_id, lft, rgt, depth, leaf_count, scientific_name, common_name, rank, divergence_mya, extinct)
                 VALUES (1, NULL, 1, 6, 0, 12, 'LUCA', 'Tree of Life', 'Root', 3800.0, 0),
                        (2, 1, 2, 5, 1, 12, 'Canis lupus', 'Gray Wolf', 'Species', 2.0, 0),
                        (3, 2, 3, 4, 2, 1, 'Canis lupus familiaris', 'Domestic Dog', 'Subspecies', 0.02, 0)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO taxa_fts (rowid, scientific_name, common_name, synonyms)
                 VALUES (1, 'LUCA', 'Tree of Life', ''),
                        (2, 'Canis lupus', 'Gray Wolf', 'Timber Wolf'),
                        (3, 'Canis lupus familiaris', 'Domestic Dog', '')",
                [],
            )
            .unwrap();
        }

        let ro = open_pack_readonly(&db).unwrap();
        let hits = search_taxa_fts_in_conn(&ro, "\"Canis\" -lupus (Wolf)* AND OR NOT", 10).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].scientific_name, "Canis lupus");

        let exact_hits = search_taxa_fts_in_conn(&ro, "Canis lupus", 10).unwrap();
        assert_eq!(exact_hits[0].scientific_name, "Canis lupus");

        // Verify EXPLAIN QUERY PLAN uses indexes (zero full table SCAN taxa)
        for sql in [
            "EXPLAIN QUERY PLAN SELECT id, parent_id, lft, rgt, depth, leaf_count, scientific_name, common_name, rank, divergence_mya, extinct, iucn_status, ott_id, gbif_id, summary FROM taxa WHERE id = 2",
            "EXPLAIN QUERY PLAN SELECT id, parent_id, lft, rgt, depth, leaf_count, scientific_name, common_name, rank, divergence_mya, extinct, iucn_status, ott_id, gbif_id, summary FROM taxa WHERE parent_id = 1 ORDER BY leaf_count DESC, scientific_name ASC LIMIT 50",
        ] {
            let mut stmt = ro.prepare(sql).unwrap();
            let details: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(3))
                .unwrap()
                .map(|x| x.unwrap())
                .collect();
            let joined = details.join(" | ");
            assert!(
                !joined.contains("SCAN taxa"),
                "Unexpected table scan in query plan: {joined}"
            );
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn phase4_specimen_field_media_and_challenge_tables_round_trip() {
        let dir = temp_dir();
        let path = dir.join("user_data.db");
        fs::create_dir_all(&dir).unwrap();

        cache_put_specimen(
            &path,
            "Tyrannosaurus rex",
            "/tmp/trex.glb",
            "glb",
            "T. rex Skull",
            "Smithsonian CC0",
            "https://3d.si.edu",
        )
        .unwrap();
        let spec = cache_get_specimen(&path, "Tyrannosaurus rex").unwrap().unwrap();
        assert_eq!(spec.format, "glb");
        assert_eq!(spec.attribution, "Smithsonian CC0");

        cache_put_field_media(
            &path,
            &FieldMediaCached {
                taxon_name: "Corvus corax".to_string(),
                photo_url: Some("https://static.inaturalist.org/raven.jpg".to_string()),
                photo_attribution: Some("(c) CC-BY".to_string()),
                inat_taxon_id: Some(8021),
                observation_count: Some(125000),
                common_name: Some("Common Raven".to_string()),
                audio_url: Some("https://xeno-canto.org/sounds/test.mp3".to_string()),
                audio_attribution: Some("XC12345".to_string()),
                audio_type: Some("call".to_string()),
            },
        )
        .unwrap();
        let fm = cache_get_field_media(&path, "Corvus corax").unwrap().unwrap();
        assert_eq!(fm.inat_taxon_id, Some(8021));
        assert_eq!(fm.audio_type.as_deref(), Some("call"));

        let conn = open_db(&path).unwrap();
        conn.execute(
            "INSERT INTO challenge_scores (mode, score, streak, details_json, played_at) VALUES ('mrca_sniper', 4250, 4, '{}', 1000)",
            [],
        )
        .unwrap();
        let best: i64 = conn
            .query_row("SELECT score FROM challenge_scores ORDER BY score DESC LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(best, 4250);

        let _ = fs::remove_dir_all(&dir);
    }
}
