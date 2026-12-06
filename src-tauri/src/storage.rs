use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const DEFAULT_LM_BASE_URL: &str = "http://localhost:1234/v1";
pub const DEFAULT_TEMPERATURE: f32 = 0.4;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AppConfig {
    pub lm_base_url: String,
    pub selected_model: String,
    pub temperature: f32,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            lm_base_url: DEFAULT_LM_BASE_URL.to_string(),
            selected_model: String::new(),
            temperature: DEFAULT_TEMPERATURE,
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
    serde_json::from_str::<AppConfig>(&raw)
        .map_err(|e| format!("Failed to parse config '{}': {e}", path.display()))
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
pub fn save_config(app: AppHandle, mut config: AppConfig) -> Result<AppConfig, String> {
    let trimmed_url = config.lm_base_url.trim();
    config.lm_base_url = if trimmed_url.is_empty() {
        DEFAULT_LM_BASE_URL.to_string()
    } else {
        trimmed_url.trim_end_matches('/').to_string()
    };
    config.selected_model = config.selected_model.trim().to_string();
    config.temperature = config.temperature.clamp(0.0, 2.0);

    let path = config_file_path(&app)?;
    write_config_to_path(&path, &config)?;
    Ok(config)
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
    Ok(cleaned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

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
        };
        write_config_to_path(&path, &custom).unwrap();
        let loaded = read_config_from_path(&path).unwrap();
        assert_eq!(loaded, custom);
        let _ = fs::remove_dir_all(path.parent().unwrap());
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

        let mut empty_fact = sample_species();
        empty_fact.fact = "   ".to_string();
        assert!(validate_species_record(&empty_fact).is_err());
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
        assert_eq!(accepted[0].domain, "Eukarya");
        assert_eq!(skipped, 2);
    }

    #[test]
    fn species_file_round_trip() {
        let path = temp_file("custom_species.json");
        let empty = read_species_from_path(&path).unwrap();
        assert!(empty.is_empty());

        let items = vec![sample_species()];
        write_species_to_path(&path, &items).unwrap();
        let loaded = read_species_from_path(&path).unwrap();
        assert_eq!(loaded, items);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}
