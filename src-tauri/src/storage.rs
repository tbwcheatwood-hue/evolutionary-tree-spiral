use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

pub const DEFAULT_LM_BASE_URL: &str = "http://localhost:1234/v1";
pub const DEFAULT_TTS_BASE_URL: &str = "http://127.0.0.1:8768";
pub const DEFAULT_TEMPERATURE: f32 = 0.4;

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
 * SQLite cache, taxa & workspace storage (Phase 1, Phase 4 & Phase 7)
 * ===================================================================== */

pub const DB_FILE: &str = "evolutionary_tree.db";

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
"#;

pub fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create app data dir '{}': {e}", dir.display()))?;
    Ok(dir.join(DB_FILE))
}

pub fn open_db(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create db dir '{}': {e}", parent.display()))?;
    }
    let conn = Connection::open_with_flags(path, OpenFlags::default())
        .map_err(|e| format!("Failed to open database '{}': {e}", path.display()))?;
    conn.execute_batch(SCHEMA)
        .map_err(|e| format!("Failed to initialize database schema: {e}"))?;
    Ok(conn)
}

pub fn sync_custom_taxa_to_sqlite(
    conn: &Connection,
    species: &[SpeciesRecord],
) -> Result<(), String> {
    let ts = now_ms();
    conn.execute("DELETE FROM taxa WHERE is_custom = 1", [])
        .map_err(|e| format!("Failed to clear custom taxa: {e}"))?;
    for rec in species {
        let json = serde_json::to_string(rec).map_err(|e| format!("{e}"))?;
        conn.execute(
            "INSERT INTO taxa (species, record_json, is_custom, updated_at)
             VALUES (?1, ?2, 1, ?3)
             ON CONFLICT(species) DO UPDATE SET record_json=?2, is_custom=1, updated_at=?3",
            params![rec.species, json, ts],
        )
        .map_err(|e| format!("Failed to upsert taxon '{}': {e}", rec.species))?;
    }
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir()
            .join(format!("ets_test_{}_{}", std::process::id(), nanos))
            .join(name)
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
    fn schema_creates_all_tables() {
        let path = temp_file("schema.db");
        let conn = open_db(&path).unwrap();
        let expected = [
            "media_cache",
            "conservation_cache",
            "fossil_cache",
            "molecular_sequences",
            "workspaces",
            "field_notes",
            "taxa",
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
        let _ = fs::remove_dir_all(path.parent().unwrap());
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
}
