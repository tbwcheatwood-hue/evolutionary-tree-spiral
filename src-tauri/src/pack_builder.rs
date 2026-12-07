use crate::storage::{
    config_file_path, now_ms, pack_db_file_path, packs_dir_path, read_config_from_path,
    read_pack_info_from_path, sanitize_pack_id, write_config_to_path, PackInfo, TaxonomyPackState,
    CORE_PACK_ID, TAXONOMY_PACK_INDEXES_AND_FTS, TAXONOMY_PACK_SCHEMA,
};
use flate2::read::GzDecoder;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Cursor, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tar::Archive;
use tauri::{AppHandle, Emitter, Manager, State, Window};

#[derive(Debug, Clone)]
pub struct RawTaxonNode {
    pub parent: Option<usize>,
    pub children: Vec<usize>,
    pub scientific_name: String,
    pub common_name: Option<String>,
    pub synonyms: Vec<String>,
    pub rank: String,
    pub divergence_mya: f64,
    pub branch_len: Option<f64>,
    pub extinct: bool,
    pub iucn_status: Option<String>,
    pub ott_id: Option<i64>,
    pub gbif_id: Option<i64>,
    pub summary: Option<String>,
    pub lft: i64,
    pub rgt: i64,
    pub depth: i32,
    pub leaf_count: i64,
}

impl RawTaxonNode {
    pub fn new(scientific_name: String) -> Self {
        Self {
            parent: None,
            children: Vec::new(),
            scientific_name,
            common_name: None,
            synonyms: Vec::new(),
            rank: "Clade".to_string(),
            divergence_mya: -1.0,
            branch_len: None,
            extinct: false,
            iucn_status: None,
            ott_id: None,
            gbif_id: None,
            summary: None,
            lft: 0,
            rgt: 0,
            depth: 0,
            leaf_count: 0,
        }
    }
}

#[derive(Debug, Clone)]
pub struct OttEntry {
    pub parent_ott: Option<i64>,
    pub name: String,
    pub rank: String,
    pub extinct: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackBuildProgress {
    pub stage: String,
    pub percent: f64,
    pub nodes_processed: usize,
    pub message: String,
    pub done: bool,
    pub error: Option<String>,
}

fn emit_progress(window: Option<&Window>, payload: PackBuildProgress) {
    if let Some(w) = window {
        let _ = w.emit("pack-build-progress", payload);
    }
}

fn curated_clade_anchors() -> HashMap<&'static str, f64> {
    HashMap::from([
        ("luca", 3800.0),
        ("life", 3800.0),
        ("cellular organisms", 3800.0),
        ("bacteria", 3500.0),
        ("archaea", 3400.0),
        ("eukarya", 2100.0),
        ("eukaryota", 2100.0),
        ("opisthokonta", 1300.0),
        ("animalia", 750.0),
        ("metazoa", 750.0),
        ("plantae", 1600.0),
        ("viridiplantae", 1100.0),
        ("fungi", 1000.0),
        ("protista", 1800.0),
        ("porifera", 700.0),
        ("cnidaria", 680.0),
        ("bilateria", 650.0),
        ("arthropoda", 540.0),
        ("insecta", 410.0),
        ("coleoptera", 300.0),
        ("hymenoptera", 250.0),
        ("lepidoptera", 200.0),
        ("diptera", 240.0),
        ("mollusca", 535.0),
        ("cephalopoda", 500.0),
        ("chordata", 535.0),
        ("vertebrata", 518.0),
        ("actinopterygii", 420.0),
        ("teleostei", 250.0),
        ("sarcopterygii", 415.0),
        ("tetrapoda", 390.0),
        ("amphibia", 360.0),
        ("amniota", 320.0),
        ("sauropsida", 300.0),
        ("dinosauria", 240.0),
        ("aves", 150.0),
        ("mammalia", 180.0),
        ("theria", 160.0),
        ("carnivora", 55.0),
        ("primates", 66.0),
        ("hominidae", 16.0),
        ("homo", 2.8),
        ("angiospermae", 140.0),
        ("magnoliopsida", 140.0),
        ("pinophyta", 300.0),
    ])
}

fn curated_common_names() -> HashMap<&'static str, &'static str> {
    HashMap::from([
        ("luca", "Last Universal Common Ancestor"),
        ("life", "Tree of Life"),
        ("bacteria", "True Bacteria"),
        ("archaea", "Archaea"),
        ("eukarya", "Eukaryotes"),
        ("eukaryota", "Eukaryotes"),
        ("animalia", "Animals"),
        ("metazoa", "Animals"),
        ("plantae", "Plants"),
        ("fungi", "Fungi"),
        ("mammalia", "Mammals"),
        ("aves", "Birds"),
        ("insecta", "Insects"),
        ("coleoptera", "Beetles"),
        ("cephalopoda", "Cephalopods"),
        ("vulpes vulpes", "Red Fox"),
        ("orcinus orca", "Killer Whale"),
        ("enteroctopus dofleini", "Giant Pacific Octopus"),
        ("homo sapiens", "Modern Human"),
        ("pan troglodytes", "Chimpanzee"),
        ("canis lupus", "Gray Wolf"),
        ("panthera tigris", "Tiger"),
        ("panthera leo", "African Lion"),
        ("loxodonta africana", "African Savanna Elephant"),
        ("balaenoptera musculus", "Blue Whale"),
        ("octopus vulgaris", "Common Octopus"),
        ("corvus corax", "Common Raven"),
        ("falco peregrinus", "Peregrine Falcon"),
        ("tyrannosaurus rex", "Tyrannosaurus rex"),
        ("triceratops horridus", "Triceratops"),
        ("archaeopteryx lithographica", "Archaeopteryx"),
        ("dunkleosteus terrelli", "Dunkleosteus"),
        ("anomalocaris canadensis", "Anomalocaris"),
        ("tiktaalik roseae", "Tiktaalik"),
        ("cooksonia pertoni", "Cooksonia"),
        ("lepidodendron sternbergii", "Scale Tree"),
        ("hallucigenia sparsa", "Hallucigenia"),
        ("diplodocus carnegii", "Diplodocus"),
        ("pteranodon longiceps", "Pteranodon"),
        ("smilodon fatalis", "Saber-Toothed Cat"),
        ("mammuthus primigenius", "Woolly Mammoth"),
    ])
}

fn parse_label_and_ott(raw_label: &str) -> (String, Option<i64>) {
    let cleaned = raw_label
        .trim()
        .trim_matches('\'')
        .trim_matches('"')
        .replace("''", "'")
        .replace('_', " ");

    if cleaned.is_empty() {
        return (String::new(), None);
    }

    // Extract OTL `ott12345` suffix if present
    let mut ott_id = None;
    let mut name = cleaned.clone();
    if let Some(pos) = cleaned.rfind("ott") {
        let digits = &cleaned[pos + 3..];
        if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
            if let Ok(parsed) = digits.parse::<i64>() {
                ott_id = Some(parsed);
                let prefix = cleaned[..pos].trim().trim_end_matches('_').trim();
                name = if prefix.is_empty() {
                    format!("OTT {parsed}")
                } else {
                    prefix.to_string()
                };
            }
        }
    }

    (name, ott_id)
}

/// Non-recursive, stack-safe streaming Newick parser capable of parsing 2.35M+ node trees
/// and arbitrary nesting depth (10,000+ levels) without overflowing the call stack.
/// Handles multi-byte UTF-8 across chunk boundaries, malformed UTF-8 bytes, escaped `''` quotes,
/// polytomies, missing/zero branch lengths, and `_ott12345` suffixes.
pub fn parse_newick_streaming<R: BufRead>(mut reader: R) -> Result<Vec<RawTaxonNode>, String> {
    let mut arena: Vec<RawTaxonNode> = Vec::with_capacity(4096);
    let mut stack: Vec<usize> = Vec::with_capacity(256);
    let mut buf = String::new();
    let mut current_node: Option<usize> = None;
    let mut reading_branch_len = false;
    let mut in_single_quote = false;
    let mut pending_quote_close = false;
    let mut in_comment = 0usize;
    let mut internal_counter: usize = 0;

    let mut raw_bytes = [0u8; 65536];
    let mut pending_utf8: Vec<u8> = Vec::with_capacity(8);
    let mut chunk_bytes: Vec<u8> = Vec::with_capacity(65544);
    let mut saw_semicolon = false;

    let mut process_char = |ch: char| -> Result<bool, String> {
        if in_comment > 0 {
            if ch == '[' {
                in_comment += 1;
            } else if ch == ']' {
                in_comment -= 1;
            }
            return Ok(false);
        }

        if pending_quote_close {
            if ch == '\'' {
                // Escaped apostrophe '' inside quoted Newick label
                buf.push('\'');
                pending_quote_close = false;
                return Ok(false);
            } else {
                in_single_quote = false;
                pending_quote_close = false;
            }
        }

        if in_single_quote {
            if ch == '\'' {
                pending_quote_close = true;
            } else {
                buf.push(ch);
            }
            return Ok(false);
        }

        match ch {
            '[' => {
                in_comment = 1;
            }
            '\'' => {
                in_single_quote = true;
            }
            '(' => {
                let idx = arena.len();
                arena.push(RawTaxonNode::new(String::new()));
                if let Some(&parent_idx) = stack.last() {
                    arena[idx].parent = Some(parent_idx);
                    arena[parent_idx].children.push(idx);
                }
                stack.push(idx);
                current_node = None;
                reading_branch_len = false;
                buf.clear();
            }
            ',' | ')' => {
                let target_idx = if let Some(cid) = current_node {
                    cid
                } else {
                    let idx = arena.len();
                    let mut node = RawTaxonNode::new(String::new());
                    if let Some(&parent_idx) = stack.last() {
                        node.parent = Some(parent_idx);
                        arena[parent_idx].children.push(idx);
                    }
                    arena.push(node);
                    idx
                };

                let token = buf.trim().to_string();
                buf.clear();
                if reading_branch_len {
                    if let Ok(len) = token.parse::<f64>() {
                        if len.is_finite() && len >= 0.0 {
                            arena[target_idx].branch_len = Some(len);
                        }
                    }
                    reading_branch_len = false;
                } else if !token.is_empty() {
                    let (sci, ott) = parse_label_and_ott(&token);
                    if !sci.is_empty() {
                        arena[target_idx].scientific_name = sci;
                    }
                    if ott.is_some() {
                        arena[target_idx].ott_id = ott;
                    }
                }

                if arena[target_idx].scientific_name.is_empty() {
                    internal_counter += 1;
                    arena[target_idx].scientific_name = format!("Clade {}", internal_counter);
                }

                if ch == ')' {
                    let popped = stack
                        .pop()
                        .ok_or_else(|| "Unbalanced ')' in Newick input".to_string())?;
                    current_node = Some(popped);
                } else {
                    current_node = None;
                }
            }
            ':' => {
                let target_idx = if let Some(cid) = current_node {
                    cid
                } else {
                    let idx = arena.len();
                    let mut node = RawTaxonNode::new(String::new());
                    if let Some(&parent_idx) = stack.last() {
                        node.parent = Some(parent_idx);
                        arena[parent_idx].children.push(idx);
                    }
                    arena.push(node);
                    current_node = Some(idx);
                    idx
                };

                let token = buf.trim().to_string();
                buf.clear();
                if !token.is_empty() {
                    let (sci, ott) = parse_label_and_ott(&token);
                    if !sci.is_empty() {
                        arena[target_idx].scientific_name = sci;
                    }
                    if ott.is_some() {
                        arena[target_idx].ott_id = ott;
                    }
                }
                reading_branch_len = true;
            }
            ';' => {
                if let Some(target_idx) = current_node.or_else(|| stack.last().copied()) {
                    let token = buf.trim().to_string();
                    buf.clear();
                    if reading_branch_len {
                        if let Ok(len) = token.parse::<f64>() {
                            if len.is_finite() && len >= 0.0 {
                                arena[target_idx].branch_len = Some(len);
                            }
                        }
                    } else if !token.is_empty() {
                        let (sci, ott) = parse_label_and_ott(&token);
                        if !sci.is_empty() {
                            arena[target_idx].scientific_name = sci;
                        }
                        if ott.is_some() {
                            arena[target_idx].ott_id = ott;
                        }
                    }
                    if arena[target_idx].scientific_name.is_empty() {
                        arena[target_idx].scientific_name = "LUCA".to_string();
                    }
                } else if !buf.trim().is_empty() {
                    let (sci, ott) = parse_label_and_ott(&buf);
                    let mut root = RawTaxonNode::new(if sci.is_empty() {
                        "LUCA".to_string()
                    } else {
                        sci
                    });
                    root.ott_id = ott;
                    arena.push(root);
                }
                stack.clear();
                return Ok(true);
            }
            c if c.is_whitespace() && buf.is_empty() => {}
            c => {
                buf.push(c);
            }
        }
        Ok(false)
    };

    loop {
        let n = reader
            .read(&mut raw_bytes)
            .map_err(|e| format!("Newick read error: {e}"))?;
        if n == 0 {
            if !pending_utf8.is_empty() {
                let s = String::from_utf8_lossy(&pending_utf8);
                for ch in s.chars() {
                    if process_char(ch)? {
                        break;
                    }
                }
                pending_utf8.clear();
            }
            break;
        }

        chunk_bytes.clear();
        chunk_bytes.extend_from_slice(&pending_utf8);
        chunk_bytes.extend_from_slice(&raw_bytes[..n]);
        pending_utf8.clear();

        let mut slice = chunk_bytes.as_slice();
        while !slice.is_empty() {
            match std::str::from_utf8(slice) {
                Ok(valid) => {
                    for ch in valid.chars() {
                        if process_char(ch)? {
                            saw_semicolon = true;
                            break;
                        }
                    }
                    break;
                }
                Err(err) => {
                    let up_to = err.valid_up_to();
                    if up_to > 0 {
                        let valid = std::str::from_utf8(&slice[..up_to]).unwrap();
                        for ch in valid.chars() {
                            if process_char(ch)? {
                                saw_semicolon = true;
                                break;
                            }
                        }
                    }
                    if saw_semicolon {
                        break;
                    }
                    if let Some(invalid_len) = err.error_len() {
                        if process_char('\u{FFFD}')? {
                            saw_semicolon = true;
                            break;
                        }
                        slice = &slice[up_to + invalid_len..];
                    } else {
                        pending_utf8.extend_from_slice(&slice[up_to..]);
                        break;
                    }
                }
            }
            if saw_semicolon {
                break;
            }
        }
        if saw_semicolon {
            break;
        }
    }

    if arena.is_empty() {
        return Err("Newick input produced an empty tree".to_string());
    }

    if arena[0].scientific_name.trim().is_empty()
        || arena[0].scientific_name.starts_with("Clade ")
        || arena[0].scientific_name.eq_ignore_ascii_case("cellular organisms")
    {
        arena[0].scientific_name = "LUCA".to_string();
    }
    arena[0].rank = "Root".to_string();

    Ok(arena)
}

/// Parse OTL taxonomy.tsv into an OTT lookup map. Supports plain `.tsv` or `.tgz`/`.tar.gz`.
pub fn parse_ott_taxonomy_map(path: &Path) -> Result<HashMap<i64, OttEntry>, String> {
    let mut map = HashMap::new();
    let lower = path.to_string_lossy().to_lowercase();

    let mut process_tsv = |reader: &mut dyn BufRead| -> Result<(), String> {
        let mut raw_line = Vec::with_capacity(512);
        let mut is_header = true;
        loop {
            raw_line.clear();
            let read = reader
                .read_until(b'\n', &mut raw_line)
                .map_err(|e| format!("OTT read error: {e}"))?;
            if read == 0 {
                break;
            }
            let line = String::from_utf8_lossy(&raw_line);
            if is_header {
                is_header = false;
                if line.starts_with("uid") {
                    continue;
                }
            }
            // OTT taxonomy.tsv uses `\t|\t` separator
            let cols: Vec<&str> = line.split("\t|\t").collect();
            if cols.len() < 4 {
                continue;
            }
            let Ok(uid) = cols[0].trim().parse::<i64>() else {
                continue;
            };
            let parent_ott = cols[1].trim().parse::<i64>().ok();
            let name = cols[2].trim().to_string();
            let rank = cols[3].trim().to_string();
            let flags = cols.get(6).map(|s| s.to_lowercase()).unwrap_or_default();
            let extinct = flags.contains("extinct") || flags.contains("fossil");
            if !name.is_empty() {
                map.insert(
                    uid,
                    OttEntry {
                        parent_ott,
                        name,
                        rank,
                        extinct,
                    },
                );
            }
        }
        Ok(())
    };

    let file = File::open(path)
        .map_err(|e| format!("Failed to open OTT taxonomy '{}': {e}", path.display()))?;
    if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        let dec = GzDecoder::new(BufReader::new(file));
        let mut archive = Archive::new(dec);
        let entries = archive
            .entries()
            .map_err(|e| format!("Failed to read tar archive '{}': {e}", path.display()))?;
        for entry_res in entries {
            let entry = entry_res.map_err(|e| format!("Tar entry error: {e}"))?;
            let ep = entry.path().map_err(|e| format!("Tar path error: {e}"))?;
            if ep
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n == "taxonomy.tsv")
                .unwrap_or(false)
            {
                let mut reader = BufReader::new(entry);
                process_tsv(&mut reader)?;
                break;
            }
        }
    } else if lower.ends_with(".gz") {
        let mut reader = BufReader::new(GzDecoder::new(file));
        process_tsv(&mut reader)?;
    } else {
        let mut reader = BufReader::new(file);
        process_tsv(&mut reader)?;
    }

    Ok(map)
}

/// Build an arena directly from OTT `taxonomy.tsv` if no `.tre` Newick was supplied.
pub fn build_arena_from_ott_map(ott_map: &HashMap<i64, OttEntry>) -> Result<Vec<RawTaxonNode>, String> {
    if ott_map.is_empty() {
        return Err("OTT taxonomy map is empty".to_string());
    }
    let mut arena: Vec<RawTaxonNode> = Vec::with_capacity(ott_map.len() + 1);
    let mut root = RawTaxonNode::new("LUCA".to_string());
    root.rank = "Root".to_string();
    root.divergence_mya = 3800.0;
    arena.push(root);

    let mut ott_to_idx: HashMap<i64, usize> = HashMap::with_capacity(ott_map.len());
    for (&ott_id, entry) in ott_map {
        let idx = arena.len();
        let mut node = RawTaxonNode::new(entry.name.clone());
        node.ott_id = Some(ott_id);
        node.rank = if entry.rank.is_empty() || entry.rank == "no rank" {
            "Clade".to_string()
        } else {
            capitalize_rank(&entry.rank)
        };
        node.extinct = entry.extinct;
        arena.push(node);
        ott_to_idx.insert(ott_id, idx);
    }

    for (&ott_id, entry) in ott_map {
        let child_idx = ott_to_idx[&ott_id];
        let parent_idx = entry
            .parent_ott
            .and_then(|p| ott_to_idx.get(&p).copied())
            .filter(|&p| p != child_idx)
            .unwrap_or(0);
        arena[child_idx].parent = Some(parent_idx);
        arena[parent_idx].children.push(child_idx);
    }

    Ok(arena)
}

/// Parse NCBI Taxonomy `names.dmp` (from raw `.dmp` or `taxdump.tar.gz`) into lowercase sci_name -> (common_name, synonyms)
pub fn parse_ncbi_names_dmp(path: &Path) -> Result<HashMap<String, (Option<String>, Vec<String>)>, String> {
    let mut sci_by_taxid: HashMap<i64, String> = HashMap::new();
    let mut common_by_taxid: HashMap<i64, String> = HashMap::new();
    let mut syn_by_taxid: HashMap<i64, Vec<String>> = HashMap::new();

    let mut process_dmp = |reader: &mut dyn BufRead| -> Result<(), String> {
        let mut raw_line = Vec::with_capacity(512);
        loop {
            raw_line.clear();
            let read = reader
                .read_until(b'\n', &mut raw_line)
                .map_err(|e| format!("names.dmp read error: {e}"))?;
            if read == 0 {
                break;
            }
            let line = String::from_utf8_lossy(&raw_line);
            let cols: Vec<&str> = line.split("\t|\t").collect();
            if cols.len() < 4 {
                continue;
            }
            let Ok(tax_id) = cols[0].trim().parse::<i64>() else {
                continue;
            };
            let name_txt = cols[1].trim().to_string();
            let name_class = cols[3].trim().trim_end_matches("\t|").trim();
            match name_class {
                "scientific name" => {
                    sci_by_taxid.insert(tax_id, name_txt);
                }
                "genbank common name" => {
                    common_by_taxid.insert(tax_id, name_txt);
                }
                "common name" => {
                    common_by_taxid.entry(tax_id).or_insert(name_txt);
                }
                "synonym" | "equivalent name" => {
                    let entry = syn_by_taxid.entry(tax_id).or_default();
                    if entry.len() < 4 {
                        entry.push(name_txt);
                    }
                }
                _ => {}
            }
        }
        Ok(())
    };

    let lower = path.to_string_lossy().to_lowercase();
    let file = File::open(path)
        .map_err(|e| format!("Failed to open NCBI names '{}': {e}", path.display()))?;
    if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        let dec = GzDecoder::new(BufReader::new(file));
        let mut archive = Archive::new(dec);
        let entries = archive
            .entries()
            .map_err(|e| format!("Failed to read taxdump tar '{}': {e}", path.display()))?;
        for entry_res in entries {
            let entry = entry_res.map_err(|e| format!("Tar entry error: {e}"))?;
            let ep = entry.path().map_err(|e| format!("Tar path error: {e}"))?;
            if ep
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n == "names.dmp")
                .unwrap_or(false)
            {
                let mut reader = BufReader::new(entry);
                process_dmp(&mut reader)?;
                break;
            }
        }
    } else if lower.ends_with(".gz") {
        let mut reader = BufReader::new(GzDecoder::new(file));
        process_dmp(&mut reader)?;
    } else {
        let mut reader = BufReader::new(file);
        process_dmp(&mut reader)?;
    }

    let mut out: HashMap<String, (Option<String>, Vec<String>)> =
        HashMap::with_capacity(common_by_taxid.len());
    for (tax_id, sci) in sci_by_taxid {
        let common = common_by_taxid.remove(&tax_id);
        let syns = syn_by_taxid.remove(&tax_id).unwrap_or_default();
        if common.is_some() || !syns.is_empty() {
            out.insert(sci.to_lowercase(), (common, syns));
        }
    }
    Ok(out)
}

fn capitalize_rank(rank: &str) -> String {
    let trimmed = rank.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("no rank") {
        return "Clade".to_string();
    }
    let mut chars = trimmed.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + &chars.as_str().to_lowercase(),
        None => "Clade".to_string(),
    }
}

/// Apply OTT taxonomy metadata, NCBI vernacular names, and curated vernacular names to the arena.
pub fn enrich_arena_metadata(
    arena: &mut [RawTaxonNode],
    ott_map: Option<&HashMap<i64, OttEntry>>,
    ncbi_names: Option<&HashMap<String, (Option<String>, Vec<String>)>>,
) {
    let curated = curated_common_names();
    for node in arena.iter_mut() {
        if let (Some(ott), Some(map)) = (node.ott_id, ott_map) {
            if let Some(entry) = map.get(&ott) {
                if node.scientific_name.is_empty() || node.scientific_name.starts_with("Clade ") {
                    node.scientific_name = entry.name.clone();
                }
                if node.rank == "Clade" && !entry.rank.is_empty() && entry.rank != "no rank" {
                    node.rank = capitalize_rank(&entry.rank);
                }
                if entry.extinct {
                    node.extinct = true;
                }
            }
        }

        let key = node.scientific_name.to_lowercase();
        if node.common_name.is_none() {
            if let Some(&c) = curated.get(key.as_str()) {
                node.common_name = Some(c.to_string());
            } else if let Some(names) = ncbi_names {
                if let Some((common, syns)) = names.get(&key) {
                    if let Some(c) = common {
                        node.common_name = Some(c.clone());
                    }
                    if !syns.is_empty() {
                        node.synonyms = syns.clone();
                    }
                }
            }
        }

        if node.children.is_empty() && node.rank == "Clade" {
            let words = node.scientific_name.split_whitespace().count();
            if words >= 2 && !node.scientific_name.starts_with("Clade ") {
                node.rank = "Species".to_string();
            }
        }
    }
}

/// Single-pass O(N) iterative Euler tour computing lft, rgt, depth, and leaf_count.
pub fn compute_euler_tour(arena: &mut [RawTaxonNode]) {
    if arena.is_empty() {
        return;
    }
    let mut timer: i64 = 0;
    // Stack entries: (node_idx, next_child_pos)
    let mut stack: Vec<(usize, usize)> = Vec::with_capacity(256);

    timer += 1;
    arena[0].lft = timer;
    arena[0].depth = 0;
    stack.push((0, 0));

    while let Some((idx, child_pos)) = stack.pop() {
        if child_pos < arena[idx].children.len() {
            let child_idx = arena[idx].children[child_pos];
            stack.push((idx, child_pos + 1));

            timer += 1;
            arena[child_idx].lft = timer;
            arena[child_idx].depth = arena[idx].depth + 1;
            stack.push((child_idx, 0));
        } else {
            timer += 1;
            arena[idx].rgt = timer;
            if arena[idx].children.is_empty() {
                arena[idx].leaf_count = 1;
            } else {
                let mut sum: i64 = 0;
                for &cid in &arena[idx].children {
                    sum += arena[cid].leaf_count.max(1);
                }
                arena[idx].leaf_count = sum;
            }
        }
    }
}

/// Iterative bottom-up + top-down date calibration and smooth interpolation.
pub fn calibrate_and_interpolate_dates(arena: &mut [RawTaxonNode]) {
    if arena.is_empty() {
        return;
    }
    let anchors = curated_clade_anchors();

    for node in arena.iter_mut() {
        if node.divergence_mya < 0.0 {
            let key = node.scientific_name.to_lowercase();
            if let Some(&anchor) = anchors.get(key.as_str()) {
                node.divergence_mya = anchor;
            }
        }
    }
    if arena[0].divergence_mya < 0.0 {
        arena[0].divergence_mya = 3800.0;
    }

    // Build iterative BFS/topological order (root -> leaves)
    let mut order: Vec<usize> = Vec::with_capacity(arena.len());
    order.push(0);
    let mut head = 0usize;
    while head < order.len() {
        let u = order[head];
        head += 1;
        for &c in &arena[u].children {
            order.push(c);
        }
    }

    // Compute subtree max height iteratively bottom-up
    let mut subtree_height: Vec<i32> = vec![0; arena.len()];
    for &u in order.iter().rev() {
        let mut h = 0;
        for &c in &arena[u].children {
            h = h.max(subtree_height[c] + 1);
        }
        subtree_height[u] = h;
    }

    // Top-down pass: smoothly interpolate between dated parent and tip target
    for &u in &order {
        let parent_mya = arena[u].divergence_mya.max(0.0);
        let child_indices = arena[u].children.clone();
        for c in child_indices {
            if arena[c].divergence_mya < 0.0 {
                let target_tip_mya = if arena[c].extinct {
                    (parent_mya * 0.25).min(66.0)
                } else {
                    0.0
                };
                if arena[c].children.is_empty() {
                    if let Some(bl) = arena[c].branch_len {
                        let est = (parent_mya - bl * 100.0).clamp(target_tip_mya, parent_mya);
                        arena[c].divergence_mya = est;
                    } else {
                        arena[c].divergence_mya = target_tip_mya;
                    }
                } else {
                    let rem = (subtree_height[c] + 1) as f64;
                    let frac = (rem - 1.0) / rem.max(2.0);
                    let interp = target_tip_mya + (parent_mya - target_tip_mya) * frac;
                    arena[c].divergence_mya = interp.clamp(target_tip_mya, parent_mya);
                }
            } else if arena[c].divergence_mya > parent_mya {
                arena[c].divergence_mya = parent_mya;
            }
        }
    }
}

struct StagingCleanupGuard {
    tmp_path: PathBuf,
    disarmed: bool,
}

impl StagingCleanupGuard {
    fn new(tmp_path: PathBuf) -> Self {
        Self {
            tmp_path,
            disarmed: false,
        }
    }

    fn disarm(&mut self) {
        self.disarmed = true;
    }
}

impl Drop for StagingCleanupGuard {
    fn drop(&mut self) {
        if !self.disarmed {
            let _ = fs::remove_file(&self.tmp_path);
            let shm = PathBuf::from(format!("{}-shm", self.tmp_path.display()));
            let wal = PathBuf::from(format!("{}-wal", self.tmp_path.display()));
            let _ = fs::remove_file(shm);
            let _ = fs::remove_file(wal);
        }
    }
}

/// High-speed bulk writer writing into `<dest>.db.tmp`, creating indexes + FTS5, analyzing,
/// enabling WAL mode, and atomically renaming into place. Cleans up partial `.db.tmp` files on error/cancel.
pub fn write_pack_database(
    dest: &Path,
    pack_id: &str,
    pack_name: &str,
    version: &str,
    source: &str,
    arena: &[RawTaxonNode],
    window: Option<&Window>,
) -> Result<PackInfo, String> {
    write_pack_database_cancellable(dest, pack_id, pack_name, version, source, arena, window, None)
}

pub fn write_pack_database_cancellable(
    dest: &Path,
    pack_id: &str,
    pack_name: &str,
    version: &str,
    source: &str,
    arena: &[RawTaxonNode],
    window: Option<&Window>,
    cancel_flag: Option<&AtomicBool>,
) -> Result<PackInfo, String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create pack directory '{}': {e}", parent.display()))?;
    }

    let tmp_path = dest.with_extension("db.tmp");
    if tmp_path.exists() {
        let _ = fs::remove_file(&tmp_path);
    }
    let mut guard = StagingCleanupGuard::new(tmp_path.clone());

    if let Some(flag) = cancel_flag {
        if flag.load(Ordering::SeqCst) {
            return Err("Pack build cancelled by user".to_string());
        }
    }

    emit_progress(
        window,
        PackBuildProgress {
            stage: "writing".to_string(),
            percent: 72.0,
            nodes_processed: arena.len(),
            message: format!("Bulk writing {} taxa to SQLite...", arena.len()),
            done: false,
            error: None,
        },
    );

    let mut extant_species: u64 = 0;
    let mut extinct_taxa: u64 = 0;
    let mut common_names_mapped: u64 = 0;

    {
        let conn = Connection::open(&tmp_path)
            .map_err(|e| format!("Failed to open staging db '{}': {e}", tmp_path.display()))?;
        conn.execute_batch(
            "PRAGMA synchronous = OFF; PRAGMA journal_mode = MEMORY; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -64000;",
        )
        .map_err(|e| format!("Failed to apply bulk PRAGMAs: {e}"))?;

        conn.execute_batch(TAXONOMY_PACK_SCHEMA)
            .map_err(|e| format!("Failed to create taxonomy schema: {e}"))?;

        let tx = conn
            .unchecked_transaction()
            .map_err(|e| format!("Failed to begin bulk transaction: {e}"))?;

        {
            let mut stmt = tx
                .prepare(
                    "INSERT INTO taxa (
                        id, parent_id, lft, rgt, depth, leaf_count, scientific_name,
                        common_name, rank, divergence_mya, extinct, iucn_status, ott_id, gbif_id, summary
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                )
                .map_err(|e| format!("Failed to prepare taxa insert: {e}"))?;

            for (idx, node) in arena.iter().enumerate() {
                if idx % 10_000 == 0 {
                    if let Some(flag) = cancel_flag {
                        if flag.load(Ordering::SeqCst) {
                            return Err("Pack build cancelled by user".to_string());
                        }
                    }
                }
                let id = (idx + 1) as i64;
                let parent_id = node.parent.map(|p| (p + 1) as i64);
                if node.children.is_empty() && !node.extinct {
                    extant_species += 1;
                }
                if node.extinct {
                    extinct_taxa += 1;
                }
                if node.common_name.is_some() {
                    common_names_mapped += 1;
                }
                stmt.execute(params![
                    id,
                    parent_id,
                    node.lft,
                    node.rgt,
                    node.depth,
                    node.leaf_count,
                    node.scientific_name,
                    node.common_name,
                    node.rank,
                    node.divergence_mya,
                    if node.extinct { 1i64 } else { 0i64 },
                    node.iucn_status,
                    node.ott_id,
                    node.gbif_id,
                    node.summary
                ])
                .map_err(|e| format!("Insert taxon {} failed: {e}", node.scientific_name))?;
            }
        }

        let built_at = now_ms();
        let meta_entries = [
            ("pack_id", pack_id.to_string()),
            ("name", pack_name.to_string()),
            ("version", version.to_string()),
            ("source", source.to_string()),
            ("total_nodes", arena.len().to_string()),
            ("extant_species", extant_species.to_string()),
            ("extinct_taxa", extinct_taxa.to_string()),
            ("common_names_mapped", common_names_mapped.to_string()),
            ("built_at", built_at.to_string()),
        ];
        for (k, v) in meta_entries {
            tx.execute(
                "INSERT OR REPLACE INTO pack_meta (key, value) VALUES (?1, ?2)",
                params![k, v],
            )
            .map_err(|e| format!("Failed to insert pack_meta '{k}': {e}"))?;
        }

        tx.commit()
            .map_err(|e| format!("Failed to commit bulk taxa: {e}"))?;

        emit_progress(
            window,
            PackBuildProgress {
                stage: "indexing".to_string(),
                percent: 88.0,
                nodes_processed: arena.len(),
                message: "Building nested-set indexes and FTS5 search index...".to_string(),
                done: false,
                error: None,
            },
        );

        conn.execute_batch(TAXONOMY_PACK_INDEXES_AND_FTS)
            .map_err(|e| format!("Failed to build pack indexes & FTS5: {e}"))?;

        let tx_fts = conn
            .unchecked_transaction()
            .map_err(|e| format!("Failed to begin FTS5 populate tx: {e}"))?;
        {
            let mut fts_stmt = tx_fts
                .prepare("INSERT INTO taxa_fts (rowid, scientific_name, common_name, synonyms) VALUES (?1, ?2, ?3, ?4)")
                .map_err(|e| format!("Failed to prepare FTS5 insert: {e}"))?;
            for (idx, node) in arena.iter().enumerate() {
                if idx % 10_000 == 0 {
                    if let Some(flag) = cancel_flag {
                        if flag.load(Ordering::SeqCst) {
                            return Err("Pack build cancelled by user".to_string());
                        }
                    }
                }
                let syns = if node.synonyms.is_empty() {
                    String::new()
                } else {
                    node.synonyms.join(" ")
                };
                fts_stmt
                    .execute(params![
                        (idx + 1) as i64,
                        node.scientific_name,
                        node.common_name.as_deref().unwrap_or(""),
                        syns
                    ])
                    .map_err(|e| format!("FTS5 insert failed: {e}"))?;
            }
        }
        tx_fts
            .commit()
            .map_err(|e| format!("Failed to commit FTS5 tx: {e}"))?;

        conn.execute_batch("ANALYZE; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")
            .map_err(|e| format!("Failed to finalize pack database: {e}"))?;
    }

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&tmp_path, dest)
        .map_err(|e| format!("Failed to move staging pack to '{}': {e}", dest.display()))?;
    guard.disarm();

    read_pack_info_from_path(dest, pack_id)
}

pub fn compress_zstd_file(src: &Path, dest: &Path) -> Result<(), String> {
    let input = File::open(src)
        .map_err(|e| format!("Failed to open '{}' for zstd compression: {e}", src.display()))?;
    let output = File::create(dest)
        .map_err(|e| format!("Failed to create '{}': {e}", dest.display()))?;
    let mut encoder = zstd::stream::write::Encoder::new(output, 6)
        .map_err(|e| format!("Failed to initialize zstd encoder: {e}"))?;
    std::io::copy(&mut BufReader::new(input), &mut encoder)
        .map_err(|e| format!("Zstd compression error: {e}"))?;
    encoder
        .finish()
        .map_err(|e| format!("Failed to finish zstd stream: {e}"))?;
    Ok(())
}

pub fn decompress_zstd_file(src: &Path, dest: &Path) -> Result<(), String> {
    let input = File::open(src)
        .map_err(|e| format!("Failed to open zstd pack '{}': {e}", src.display()))?;
    let mut decoder = zstd::stream::read::Decoder::new(BufReader::new(input))
        .map_err(|e| format!("Invalid zstd stream '{}': {e}", src.display()))?;
    let mut output = File::create(dest)
        .map_err(|e| format!("Failed to create output '{}': {e}", dest.display()))?;
    std::io::copy(&mut decoder, &mut output)
        .map_err(|e| format!("Failed to decompress '{}': {e}", src.display()))?;
    output
        .flush()
        .map_err(|e| format!("Flush error '{}': {e}", dest.display()))?;
    Ok(())
}

/// Core 54 curated species (mirrors frontend `BASELINE_SPECIES`) so `taxonomy_core.db`
/// builds instantaneously on first boot with zero network access.
const CORE_BASELINE: &[(&str, &str, &str, &str, &str, &str, &str, &str, &str, f64, &str, &str)] = &[
    ("Bacteria", "Pseudomonadati", "Pseudomonadota", "Gammaproteobacteria", "Enterobacterales", "Enterobacteriaceae", "Escherichia", "Escherichia coli", "E. coli", 140.0, "LC", "Model organism in molecular biology; most strains are harmless gut symbionts that produce vitamin K2."),
    ("Bacteria", "Pseudomonadati", "Pseudomonadota", "Gammaproteobacteria", "Vibrionales", "Vibrionaceae", "Aliivibrio", "Aliivibrio fischeri", "Bioluminescent Vibrios", 200.0, "LC", "Lives symbiotically inside the Hawaiian bobtail squid's light organ, using quorum sensing to glow at night."),
    ("Bacteria", "Bacillati", "Cyanobacteriota", "Cyanophyceae", "Nostocales", "Nostocaceae", "Anabaena", "Anabaena azollae", "Nitrogen-Fixing Cyanobacterium", 2400.0, "LC", "Descendant of the oxygenic photosynthesizers that triggered the Great Oxidation Event over 2.4 billion years ago."),
    ("Bacteria", "Bacillati", "Bacillota", "Bacilli", "Bacillales", "Bacillaceae", "Bacillus", "Bacillus subtilis", "Hay Bacillus", 1200.0, "LC", "Forms extraordinarily tough endospores capable of surviving extreme heat, radiation, and even space vacuum."),
    ("Bacteria", "Bacillati", "Actinomycetota", "Actinomycetes", "Kitasatosporales", "Streptomycetaceae", "Streptomyces", "Streptomyces griseus", "Soil Actinobacterium", 450.0, "LC", "Produces streptomycin and geosmin—the compound responsible for the earthy smell of rain (petrichor)."),
    ("Bacteria", "Thermotogati", "Deinococcota", "Deinococci", "Deinococcales", "Deinococcaceae", "Deinococcus", "Deinococcus radiodurans", "Conan the Bacterium", 1800.0, "LC", "One of the most radiation-resistant organisms known; can reassemble a shattered genome within hours."),
    ("Archaea", "Methanobacteriati", "Methanobacteriota", "Thermococci", "Thermococcales", "Thermococcaceae", "Pyrococcus", "Pyrococcus furiosus", "Rushing Fireball", 2800.0, "LC", "Hyperthermophile thriving near hydrothermal vents at 100°C; source of high-fidelity Pfu DNA polymerase."),
    ("Archaea", "Methanobacteriati", "Methanobacteriota", "Halobacteria", "Halobacteriales", "Haloarculaceae", "Haloquadratum", "Haloquadratum walsbyi", "Square Halophile", 1600.0, "LC", "Forms paper-thin, perfectly square cells in hypersaline salt flats, buoyed by internal gas vesicles."),
    ("Archaea", "Thermoproteati", "Thermoproteota", "Thermoprotei", "Sulfolobales", "Sulfolobaceae", "Sulfolobus", "Sulfolobus acidocaldarius", "Acid-Hot-Spring Archaeon", 2500.0, "LC", "Thrives in boiling volcanic springs at pH 2–3, oxidizing sulfur to power its metabolism."),
    ("Archaea", "Promethearchaeati", "Promethearchaeota", "Promethearchaeia", "Promethearchaeales", "Promethearchaeaceae", "Prometheoarchaeum", "Prometheoarchaeum syntrophicum", "Asgard Archaeon", 2100.0, "DD", "An Asgard archaeon with long tentacle-like protrusions, closely related to the ancestor of all eukaryotes."),
    ("Eukarya", "Protista", "Amoebozoa", "Tubulinea", "Euamoebida", "Amoebidae", "Amoeba", "Amoeba proteus", "Giant Amoeba", 1200.0, "NE", "Moves and feeds via flowing pseudopodia; its genome is roughly 100 times larger than the human genome."),
    ("Eukarya", "Protista", "Ciliophora", "Oligohymenophorea", "Peniculida", "Parameciidae", "Paramecium", "Paramecium caudatum", "Slipper Ciliate", 900.0, "LC", "Propelled by thousands of synchronized cilia and maintains two distinct nuclei: a macronucleus and micronucleus."),
    ("Eukarya", "Protista", "Euglenozoa", "Euglenoidea", "Euglenida", "Euglenaceae", "Euglena", "Euglena viridis", "Mixotrophic Flagellate", 1100.0, "LC", "Photosynthesizes in sunlight using chloroplasts yet hunts organic prey in the dark."),
    ("Eukarya", "Protista", "Phaeophyta", "Phaeophyceae", "Laminariales", "Laminariaceae", "Macrocystis", "Macrocystis pyrifera", "Giant Kelp", 200.0, "LC", "Can grow up to 60 cm per day, creating underwater temperate rainforests despite being a brown alga (not a plant)."),
    ("Eukarya", "Protista", "Apicomplexa", "Aconoidasida", "Haemospororida", "Plasmodiidae", "Plasmodium", "Plasmodium falciparum", "Malaria Parasite", 600.0, "NE", "Retains a relict non-photosynthetic plastid (apicoplast) inherited from an ancient red-algal endosymbiont."),
    ("Eukarya", "Fungi", "Basidiomycota", "Agaricomycetes", "Agaricales", "Amanitaceae", "Amanita", "Amanita muscaria", "Fly Agaric", 150.0, "LC", "Iconic red-capped ectomycorrhizal mushroom forming mutualistic root networks with birch and pine trees."),
    ("Eukarya", "Fungi", "Basidiomycota", "Agaricomycetes", "Agaricales", "Physalacriaceae", "Armillaria", "Armillaria ostoyae", "Humongous Fungus", 110.0, "LC", "One Oregon mycelial individual spans over 9 square kilometers, making it among the largest organisms on Earth."),
    ("Eukarya", "Fungi", "Basidiomycota", "Agaricomycetes", "Polyporales", "Fomitopsidaceae", "Fomitopsis", "Fomitopsis pinicola", "Red-Belted Conk", 180.0, "LC", "Perennial wood-decaying bracket fungus crucial for recycling conifer forests."),
    ("Eukarya", "Fungi", "Ascomycota", "Saccharomycetes", "Saccharomycetales", "Saccharomycetaceae", "Saccharomyces", "Saccharomyces cerevisiae", "Baker's Yeast", 400.0, "LC", "First eukaryote to have its complete genome sequenced; underpins bread baking, brewing, and cell biology."),
    ("Eukarya", "Fungi", "Ascomycota", "Eurotiomycetes", "Eurotiales", "Aspergillaceae", "Penicillium", "Penicillium chrysogenum", "Penicillin Mold", 300.0, "LC", "Produces the beta-lactam antibiotic penicillin, ushering in the modern era of antimicrobial medicine."),
    ("Eukarya", "Fungi", "Ascomycota", "Sordariomycetes", "Hypocreales", "Ophiocordycipitaceae", "Ophiocordyceps", "Ophiocordyceps unilateralis", "Zombie-Ant Fungus", 48.0, "NE", "Hijacks the neuromuscular system of carpenter ants to guide them to ideal spore-dispersal heights."),
    ("Eukarya", "Plantae", "Bryophyta", "Bryopsida", "Funariales", "Funariaceae", "Physcomitrium", "Physcomitrium patens", "Spreading Earthmoss", 470.0, "LC", "Early-diverging non-vascular land plant model used to study how flora first colonized terrestrial continents."),
    ("Eukarya", "Plantae", "Polypodiophyta", "Polypodiopsida", "Polypodiales", "Pteridaceae", "Adiantum", "Adiantum capillus-veneris", "Maidenhair Fern", 360.0, "LC", "True vascular fern reproducing via spores on curled fiddleheads without seeds or flowers."),
    ("Eukarya", "Plantae", "Pinophyta", "Pinopsida", "Pinales", "Cupressaceae", "Sequoia", "Sequoia sempervirens", "Coast Redwood", 150.0, "EN", "Tallest living trees on Earth, exceeding 115 meters by harvesting coastal fog through canopy leaves."),
    ("Eukarya", "Plantae", "Pinophyta", "Pinopsida", "Pinales", "Pinaceae", "Pinus", "Pinus longaeva", "Bristlecone Pine", 140.0, "LC", "Holds the record for the oldest known non-clonal living individual organisms—nearly 5,000 years old."),
    ("Eukarya", "Plantae", "Ginkgophyta", "Ginkgoopsida", "Ginkgoales", "Ginkgoaceae", "Ginkgo", "Ginkgo biloba", "Maidenhair Tree", 270.0, "EN", "A living fossil and sole surviving member of Ginkgophyta, virtually unchanged in leaf morphology since the Jurassic."),
    ("Eukarya", "Plantae", "Angiospermae", "Eudicots", "Brassicales", "Brassicaceae", "Arabidopsis", "Arabidopsis thaliana", "Thale Cress", 40.0, "LC", "Compact flowering plant that became the flagship genetic model of botanical biology."),
    ("Eukarya", "Plantae", "Angiospermae", "Eudicots", "Rosales", "Rosaceae", "Rosa", "Rosa gallica", "French Rose", 35.0, "LC", "Classic flowering angiosperm showcasing coevolution with insect pollinators."),
    ("Eukarya", "Plantae", "Angiospermae", "Eudicots", "Fagales", "Fagaceae", "Quercus", "Quercus robur", "English Oak", 56.0, "LC", "Keystone temperate forest tree supporting over 2,300 associated insect, fungal, and bird species."),
    ("Eukarya", "Plantae", "Angiospermae", "Monocots", "Poales", "Poaceae", "Zea", "Zea mays", "Maize (Corn)", 12.0, "LC", "Domesticated from wild teosinte ~9,000 years ago; C4 photosynthesis enables high productivity."),
    ("Eukarya", "Plantae", "Angiospermae", "Caryophyllales", "Droseraceae", "Droseraceae", "Dionaea", "Dionaea muscipula", "Venus Flytrap", 65.0, "VU", "Carnivorous bog plant that counts trigger-hair deflections before snapping shut in under 100 milliseconds."),
    ("Eukarya", "Animalia", "Porifera", "Demospongiae", "Dictyoceratida", "Spongiidae", "Spongia", "Spongia officinalis", "Bath Sponge", 700.0, "LC", "Basal multicellular animal lacking true tissues or neurons, filtering seawater via choanocytes."),
    ("Eukarya", "Animalia", "Cnidaria", "Anthozoa", "Actiniaria", "Actiniidae", "Actinia", "Actinia equina", "Beadlet Anemone", 580.0, "LC", "Radially symmetric marine predator armed with microscopic harpoon-like nematocysts."),
    ("Eukarya", "Animalia", "Cnidaria", "Hydrozoa", "Anthoathecata", "Oceaniidae", "Turritopsis", "Turritopsis dohrnii", "Immortal Jellyfish", 550.0, "NE", "Capable of transdifferentiating stressed adult medusae back into juvenile polyps, resetting its life cycle."),
    ("Eukarya", "Animalia", "Mollusca", "Cephalopoda", "Octopoda", "Octopodidae", "Octopus", "Octopus vulgaris", "Common Octopus", 275.0, "LC", "Two-thirds of its neurons reside in its eight arms; solves puzzles and edits its own RNA extensively."),
    ("Eukarya", "Animalia", "Mollusca", "Gastropoda", "Stylommatophora", "Helicidae", "Helix", "Helix pomatia", "Roman Snail", 400.0, "LC", "Pulmonate land snail carrying a mineralized calcium-carbonate shell and rasping radula."),
    ("Eukarya", "Animalia", "Arthropoda", "Insecta", "Hymenoptera", "Apidae", "Apis", "Apis mellifera", "Western Honey Bee", 100.0, "DD", "Eusocial pollinator communicating floral distance and direction through the symbolic waggle dance."),
    ("Eukarya", "Animalia", "Arthropoda", "Insecta", "Lepidoptera", "Nymphalidae", "Danaus", "Danaus plexippus", "Monarch Butterfly", 80.0, "VU", "Completes multi-generational 4,000 km migrations guided by a circadian sun compass in its antennae."),
    ("Eukarya", "Animalia", "Arthropoda", "Insecta", "Diptera", "Drosophilidae", "Drosophila", "Drosophila melanogaster", "Common Fruit Fly", 60.0, "LC", "Revealed chromosomal inheritance, Hox body-plan genes, and innate immunity pathways."),
    ("Eukarya", "Animalia", "Arthropoda", "Arachnida", "Araneae", "Theridiidae", "Latrodectus", "Latrodectus mactans", "Black Widow Spider", 200.0, "LC", "Spins structural silk stronger by weight than high-tensile steel."),
    ("Eukarya", "Animalia", "Chordata", "Actinopterygii", "Cypriniformes", "Cyprinidae", "Danio", "Danio rerio", "Zebrafish", 150.0, "LC", "Transparent-embryo vertebrate capable of regenerating heart muscle, spinal cord, and retinal tissue."),
    ("Eukarya", "Animalia", "Chordata", "Chondrichthyes", "Lamniformes", "Lamnidae", "Carcharodon", "Carcharodon carcharias", "Great White Shark", 60.0, "VU", "Cartilaginous apex marine predator detecting prey heartbeats via electroreceptive ampullae of Lorenzini."),
    ("Eukarya", "Animalia", "Chordata", "Amphibia", "Anura", "Dendrobatidae", "Dendrobates", "Dendrobates tinctorius", "Dyeing Poison Dart Frog", 40.0, "LC", "Sequesters potent lipophilic alkaloids from its arthropod diet, advertising toxicity with aposematic coloration."),
    ("Eukarya", "Animalia", "Chordata", "Reptilia", "Testudines", "Cheloniidae", "Chelonia", "Chelonia mydas", "Green Sea Turtle", 110.0, "EN", "Navigates whole ocean basins using Earth's geomagnetic field to return to its natal nesting beach."),
    ("Eukarya", "Animalia", "Chordata", "Reptilia", "Crocodylia", "Crocodylidae", "Crocodylus", "Crocodylus niloticus", "Nile Crocodile", 85.0, "LC", "Archosaur sharing a four-chambered heart and nesting care with birds rather than lizards."),
    ("Eukarya", "Animalia", "Chordata", "Aves", "Sphenisciformes", "Spheniscidae", "Aptenodytes", "Aptenodytes forsteri", "Emperor Penguin", 45.0, "NT", "Dives beyond 500 meters and incubates eggs through Antarctic winter blizzards."),
    ("Eukarya", "Animalia", "Chordata", "Aves", "Falconiformes", "Falconidae", "Falco", "Falco peregrinus", "Peregrine Falcon", 12.0, "LC", "Fastest animal on Earth, reaching diving speeds over 320 km/h (200 mph) during hunting stoops."),
    ("Eukarya", "Animalia", "Chordata", "Aves", "Passeriformes", "Corvidae", "Corvus", "Corvus corax", "Common Raven", 18.0, "LC", "Displays advanced problem-solving, future planning, and tool use rivaling great apes."),
    ("Eukarya", "Animalia", "Chordata", "Mammalia", "Monotremata", "Ornithorhynchidae", "Ornithorhynchus", "Ornithorhynchus anatinus", "Platypus", 165.0, "NT", "Egg-laying mammal equipped with electroreceptors in its duck-like bill and venomous ankle spurs in males."),
    ("Eukarya", "Animalia", "Chordata", "Mammalia", "Proboscidea", "Elephantidae", "Loxodonta", "Loxodonta africana", "African Savanna Elephant", 7.0, "EN", "Largest land animal; communicates across kilometers using low-frequency infrasound felt through its feet."),
    ("Eukarya", "Animalia", "Chordata", "Mammalia", "Artiodactyla", "Balaenopteridae", "Balaenoptera", "Balaenoptera musculus", "Blue Whale", 5.0, "EN", "Largest animal ever known to have existed, with a heart the size of a compact car and calls reaching 188 dB."),
    ("Eukarya", "Animalia", "Chordata", "Mammalia", "Carnivora", "Canidae", "Canis", "Canis lupus", "Gray Wolf", 2.0, "LC", "Highly social apex pack hunter and direct wild ancestor of all domestic dogs."),
    ("Eukarya", "Animalia", "Chordata", "Mammalia", "Carnivora", "Felidae", "Panthera", "Panthera tigris", "Tiger", 3.0, "EN", "Largest living felid; each tiger's stripe pattern is as unique as a human fingerprint."),
    ("Eukarya", "Animalia", "Chordata", "Mammalia", "Primates", "Hominidae", "Homo", "Homo sapiens", "Modern Human", 0.3, "LC", "Bipedal primate with complex symbolic language, cumulative culture, and the capacity to map its own evolutionary tree."),
];

pub fn build_core_pack_db(dest: &Path) -> Result<PackInfo, String> {
    let mut arena: Vec<RawTaxonNode> = Vec::with_capacity(256);
    let mut root = RawTaxonNode::new("LUCA".to_string());
    root.common_name = Some("Last Universal Common Ancestor".to_string());
    root.rank = "Root".to_string();
    root.divergence_mya = 3800.0;
    root.summary = Some(
        "Last Universal Common Ancestor (~3.8 billion years ago): the ancient cellular population from which all Bacteria, Archaea, and Eukarya descend."
            .to_string(),
    );
    arena.push(root);

    let mut path_to_idx: HashMap<String, usize> = HashMap::new();
    path_to_idx.insert("LUCA".to_string(), 0);

    for (domain, kingdom, phylum, class_name, order, family, genus, species, common, mya, iucn, fact) in
        CORE_BASELINE
    {
        let ranks = [
            ("Domain", *domain),
            ("Kingdom", *kingdom),
            ("Phylum", *phylum),
            ("Class", *class_name),
            ("Order", *order),
            ("Family", *family),
            ("Genus", *genus),
            ("Species", *species),
        ];

        let mut parent_idx = 0usize;
        let mut path_key = "LUCA".to_string();

        for (r_idx, (rank_name, label)) in ranks.iter().enumerate() {
            path_key.push('>');
            path_key.push_str(label);

            if let Some(&existing_idx) = path_to_idx.get(&path_key) {
                parent_idx = existing_idx;
                continue;
            }

            let idx = arena.len();
            let mut node = RawTaxonNode::new((*label).to_string());
            node.parent = Some(parent_idx);
            node.rank = (*rank_name).to_string();
            if r_idx == 7 {
                node.common_name = Some((*common).to_string());
                node.divergence_mya = *mya;
                node.iucn_status = Some((*iucn).to_string());
                node.summary = Some((*fact).to_string());
            } else {
                node.summary = Some(format!("{rank_name} {label} in the Tree of Life."));
            }
            arena.push(node);
            arena[parent_idx].children.push(idx);
            path_to_idx.insert(path_key.clone(), idx);
            parent_idx = idx;
        }
    }

    calibrate_and_interpolate_dates(&mut arena);
    compute_euler_tour(&mut arena);

    write_pack_database(
        dest,
        CORE_PACK_ID,
        "Core Tree of Life (54 Curated Species)",
        "2.0.0",
        "Bundled Curated Baseline",
        &arena,
        None,
    )
}

/* =====================================================================
 * In-App Pack Management & Full Tree Compiler Commands
 * ===================================================================== */

#[tauri::command]
pub fn list_installed_packs(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
) -> Result<Vec<PackInfo>, String> {
    let active = pack_state.ensure_initialized(&app)?;
    let dir = packs_dir_path(&app)?;
    let mut packs = Vec::new();

    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            let is_pack = p
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with("taxonomy_") && n.ends_with(".db"))
                .unwrap_or(false);
            if !is_pack {
                continue;
            }
            if let Ok(info) = read_pack_info_from_path(&p, &active.pack_id) {
                packs.push(info);
            }
        }
    }

    packs.sort_by(|a, b| {
        b.is_active
            .cmp(&a.is_active)
            .then_with(|| b.total_nodes.cmp(&a.total_nodes))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(packs)
}

#[tauri::command]
pub fn switch_active_pack(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    pack_id: String,
) -> Result<PackInfo, String> {
    let clean_id = sanitize_pack_id(&pack_id);
    let path = pack_db_file_path(&app, &clean_id)?;
    if !path.exists() {
        return Err(format!("Taxonomy pack '{clean_id}' is not installed"));
    }

    let info = pack_state.activate_pack_file(&clean_id, path)?;
    if let Ok(cfg_path) = config_file_path(&app) {
        if let Ok(mut cfg) = read_config_from_path(&cfg_path) {
            cfg.active_pack_id = info.pack_id.clone();
            let _ = write_config_to_path(&cfg_path, &cfg);
        }
    }
    Ok(info)
}

pub fn delete_pack_checked(
    pack_state: &TaxonomyPackState,
    packs_dir: &Path,
    active_pack_id: &str,
    pack_id: &str,
) -> Result<(), String> {
    let clean_id = sanitize_pack_id(pack_id);
    if clean_id == CORE_PACK_ID {
        return Err("Cannot delete the bundled core taxonomy pack.".to_string());
    }
    if active_pack_id == clean_id {
        return Err(
            "Cannot delete the currently active taxonomy pack. Switch to another pack first."
                .to_string(),
        );
    }
    if let Ok(guard) = pack_state.active.read() {
        if let Some(ref handle) = *guard {
            if handle.pack_id == clean_id {
                return Err(
                    "Cannot delete the currently active taxonomy pack. Switch to another pack first."
                        .to_string(),
                );
            }
        }
    }
    let target = packs_dir.join(format!("taxonomy_{clean_id}.db"));
    if target.exists() {
        fs::remove_file(&target)
            .map_err(|e| format!("Failed to remove pack '{}': {e}", target.display()))?;
    }
    let shm = PathBuf::from(format!("{}-shm", target.display()));
    let wal = PathBuf::from(format!("{}-wal", target.display()));
    let _ = fs::remove_file(shm);
    let _ = fs::remove_file(wal);
    Ok(())
}

#[tauri::command]
pub fn delete_pack(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    pack_id: String,
) -> Result<(), String> {
    let active = pack_state.ensure_initialized(&app)?;
    let dir = packs_dir_path(&app)?;
    delete_pack_checked(&pack_state, &dir, &active.pack_id, &pack_id)
}

#[tauri::command]
pub fn cancel_pack_build(pack_state: State<'_, TaxonomyPackState>) -> Result<(), String> {
    pack_state.build_cancelled.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn pick_pack_file() -> Result<Option<String>, String> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter(
                "Taxonomy Packs & Trees",
                &["db", "zst", "tre", "nwk", "newick", "gz", "tgz"],
            )
            .pick_file()
    })
    .await
    .map_err(|e| format!("File dialog join error: {e}"))?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn import_pack_file(
    app: AppHandle,
    window: Window,
    pack_state: State<'_, TaxonomyPackState>,
    file_path: String,
    pack_name: Option<String>,
) -> Result<PackInfo, String> {
    let src = PathBuf::from(file_path.trim());
    if !src.exists() {
        return Err(format!("Selected file does not exist: {}", src.display()));
    }

    pack_state.build_cancelled.store(false, Ordering::SeqCst);
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("imported_pack")
        .trim_end_matches(".db")
        .to_string();
    let clean_id = sanitize_pack_id(&format!("imp_{}", stem));
    let display_name = pack_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("Imported: {stem}"));
    let dest = pack_db_file_path(&app, &clean_id)?;
    let lower = src.to_string_lossy().to_lowercase();

    emit_progress(
        Some(&window),
        PackBuildProgress {
            stage: "reading".to_string(),
            percent: 15.0,
            nodes_processed: 0,
            message: format!("Importing {}...", src.display()),
            done: false,
            error: None,
        },
    );

    if lower.ends_with(".db") {
        fs::copy(&src, &dest)
            .map_err(|e| format!("Failed to copy pack db '{}': {e}", src.display()))?;
        let info = pack_state.activate_pack_file(&clean_id, dest)?;
        emit_progress(
            Some(&window),
            PackBuildProgress {
                stage: "complete".to_string(),
                percent: 100.0,
                nodes_processed: info.total_nodes as usize,
                message: format!("Activated {}", info.name),
                done: true,
                error: None,
            },
        );
        return Ok(info);
    }

    if lower.ends_with(".db.zst") || lower.ends_with(".zst") {
        let src_c = src.clone();
        let dest_c = dest.clone();
        tokio::task::spawn_blocking(move || decompress_zstd_file(&src_c, &dest_c))
            .await
            .map_err(|e| format!("Zstd task failed: {e}"))??;
        let info = pack_state.activate_pack_file(&clean_id, dest)?;
        emit_progress(
            Some(&window),
            PackBuildProgress {
                stage: "complete".to_string(),
                percent: 100.0,
                nodes_processed: info.total_nodes as usize,
                message: format!("Decompressed & activated {}", info.name),
                done: true,
                error: None,
            },
        );
        return Ok(info);
    }

    // Newick / gzipped Newick compilation
    let cancel_flag = pack_state.build_cancelled.clone();
    let win_clone = window.clone();
    let info = tokio::task::spawn_blocking(move || -> Result<PackInfo, String> {
        let f = File::open(&src)
            .map_err(|e| format!("Failed to open '{}': {e}", src.display()))?;
        let mut arena = if lower.ends_with(".gz") {
            parse_newick_streaming(BufReader::new(GzDecoder::new(f)))?
        } else {
            parse_newick_streaming(BufReader::new(f))?
        };
        if cancel_flag.load(Ordering::SeqCst) {
            return Err("Import cancelled by user".to_string());
        }
        emit_progress(
            Some(&win_clone),
            PackBuildProgress {
                stage: "calibrating".to_string(),
                percent: 55.0,
                nodes_processed: arena.len(),
                message: format!("Indexing {} parsed nodes...", arena.len()),
                done: false,
                error: None,
            },
        );
        enrich_arena_metadata(&mut arena, None, None);
        calibrate_and_interpolate_dates(&mut arena);
        compute_euler_tour(&mut arena);
        write_pack_database_cancellable(
            &dest,
            &clean_id,
            &display_name,
            "1.0.0",
            "User Newick Import",
            &arena,
            Some(&win_clone),
            Some(&cancel_flag),
        )
    })
    .await
    .map_err(|e| format!("Compile task failed: {e}"))??;

    let active_info = pack_state.activate_pack_file(&info.pack_id, PathBuf::from(&info.file_path))?;
    if let Ok(cfg_path) = config_file_path(&app) {
        if let Ok(mut cfg) = read_config_from_path(&cfg_path) {
            cfg.active_pack_id = active_info.pack_id.clone();
            let _ = write_config_to_path(&cfg_path, &cfg);
        }
    }
    emit_progress(
        Some(&window),
        PackBuildProgress {
            stage: "complete".to_string(),
            percent: 100.0,
            nodes_processed: active_info.total_nodes as usize,
            message: format!("Compiled & activated {}", active_info.name),
            done: true,
            error: None,
        },
    );
    Ok(active_info)
}

async fn download_to_file_with_cancel(
    url: &str,
    dest: &Path,
    stage: &str,
    start_pct: f64,
    span_pct: f64,
    window: &Window,
    cancel_flag: &AtomicBool,
) -> Result<(), String> {
    if dest.exists() && fs::metadata(dest).map(|m| m.len() > 1024).unwrap_or(false) {
        emit_progress(
            Some(window),
            PackBuildProgress {
                stage: stage.to_string(),
                percent: start_pct + span_pct,
                nodes_processed: 0,
                message: format!("Using cached download {}", dest.display()),
                done: false,
                error: None,
            },
        );
        return Ok(());
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .user_agent("EvolutionaryTreeSpiral/1.0")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Download failed ({url}): {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {} downloading {url}", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let tmp = dest.with_extension("part");
    if let Some(parent) = tmp.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Dir create error: {e}"))?;
    }
    let mut out = File::create(&tmp).map_err(|e| format!("Create temp file error: {e}"))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct_emit: f64 = -1.0;

    use futures_util::StreamExt;
    while let Some(chunk_res) = stream.next().await {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = fs::remove_file(&tmp);
            return Err("Pack build cancelled by user".to_string());
        }
        let chunk = chunk_res.map_err(|e| format!("Stream read error: {e}"))?;
        out.write_all(&chunk)
            .map_err(|e| format!("Write error: {e}"))?;
        downloaded += chunk.len() as u64;

        let frac = if total > 0 {
            (downloaded as f64 / total as f64).min(1.0)
        } else {
            0.5
        };
        let pct = start_pct + frac * span_pct;
        if pct - last_pct_emit >= 2.0 {
            last_pct_emit = pct;
            emit_progress(
                Some(window),
                PackBuildProgress {
                    stage: stage.to_string(),
                    percent: pct,
                    nodes_processed: 0,
                    message: format!(
                        "Downloading ({:.1} MB{})...",
                        downloaded as f64 / (1024.0 * 1024.0),
                        if total > 0 {
                            format!(" / {:.1} MB", total as f64 / (1024.0 * 1024.0))
                        } else {
                            String::new()
                        }
                    ),
                    done: false,
                    error: None,
                },
            );
        }
    }

    out.flush().map_err(|e| format!("Flush error: {e}"))?;
    fs::rename(&tmp, dest).map_err(|e| format!("Rename download error: {e}"))?;
    Ok(())
}

fn find_newick_in_tgz_and_parse(path: &Path) -> Result<Vec<RawTaxonNode>, String> {
    let file = File::open(path)
        .map_err(|e| format!("Failed to open OTL archive '{}': {e}", path.display()))?;
    let dec = GzDecoder::new(BufReader::new(file));
    let mut archive = Archive::new(dec);
    let entries = archive
        .entries()
        .map_err(|e| format!("Tar read error: {e}"))?;
    for entry_res in entries {
        let entry = entry_res.map_err(|e| format!("Tar entry error: {e}"))?;
        let ep = entry.path().map_err(|e| format!("Tar path error: {e}"))?;
        let name = ep.to_string_lossy().to_lowercase();
        if name.ends_with(".tre") || name.ends_with(".nwk") || name.contains("labelled_supertree") {
            return parse_newick_streaming(BufReader::new(entry));
        }
    }
    Err("No .tre Newick file found in downloaded OTL archive".to_string())
}

/// Download official Open Tree of Life synthetic tree + OTT taxonomy + NCBI common names,
/// compile `taxonomy_otl_full.db` via our streaming pipeline, and hot-swap it active.
#[tauri::command]
pub async fn build_full_life_pack(
    app: AppHandle,
    window: Window,
    pack_state: State<'_, TaxonomyPackState>,
) -> Result<PackInfo, String> {
    if pack_state.building.swap(true, Ordering::SeqCst) {
        return Err("A taxonomy pack build is already running.".to_string());
    }
    pack_state.build_cancelled.store(false, Ordering::SeqCst);

    let res = build_full_life_pack_inner(&app, &window, &pack_state).await;
    pack_state.building.store(false, Ordering::SeqCst);
    if let Err(ref err) = res {
        emit_progress(
            Some(&window),
            PackBuildProgress {
                stage: "error".to_string(),
                percent: 0.0,
                nodes_processed: 0,
                message: err.clone(),
                done: true,
                error: Some(err.clone()),
            },
        );
    }
    res
}

async fn build_full_life_pack_inner(
    app: &AppHandle,
    window: &Window,
    pack_state: &TaxonomyPackState,
) -> Result<PackInfo, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("App data dir error: {e}"))?;
    let cache_dir = app_dir.join("pack_cache");
    fs::create_dir_all(&cache_dir).map_err(|e| format!("Cache dir error: {e}"))?;

    let otl_tree_tgz = cache_dir.join("opentree_supertree.tgz");
    let ott_tgz = cache_dir.join("ott_taxonomy.tgz");
    let ncbi_tgz = cache_dir.join("taxdump.tar.gz");

    // Official Open Tree of Life & NCBI Taxonomy URLs
    let otl_url = "https://files.opentreeoflife.org/synthesis/opentree14.9/opentree14.9_tree.tgz";
    let ott_url = "https://files.opentreeoflife.org/ott/ott3.7/ott3.7.tgz";
    let ncbi_url = "https://ftp.ncbi.nlm.nih.gov/pub/taxonomy/taxdump.tar.gz";

    download_to_file_with_cancel(
        otl_url,
        &otl_tree_tgz,
        "download_otl",
        2.0,
        28.0,
        window,
        &pack_state.build_cancelled,
    )
    .await?;

    download_to_file_with_cancel(
        ott_url,
        &ott_tgz,
        "download_ott",
        30.0,
        18.0,
        window,
        &pack_state.build_cancelled,
    )
    .await?;

    // NCBI names is optional bonus enrichment for common names
    let ncbi_ok = download_to_file_with_cancel(
        ncbi_url,
        &ncbi_tgz,
        "download_ncbi",
        48.0,
        12.0,
        window,
        &pack_state.build_cancelled,
    )
    .await
    .is_ok();

    let dest = pack_db_file_path(app, "otl_full")?;
    let cancel_flag = pack_state.build_cancelled.clone();
    let win_clone = window.clone();

    let info = tokio::task::spawn_blocking(move || -> Result<PackInfo, String> {
        emit_progress(
            Some(&win_clone),
            PackBuildProgress {
                stage: "parsing_newick".to_string(),
                percent: 62.0,
                nodes_processed: 0,
                message: "Streaming Open Tree of Life synthetic Newick...".to_string(),
                done: false,
                error: None,
            },
        );
        let mut arena = find_newick_in_tgz_and_parse(&otl_tree_tgz)?;
        if cancel_flag.load(Ordering::SeqCst) {
            return Err("Cancelled by user".to_string());
        }

        emit_progress(
            Some(&win_clone),
            PackBuildProgress {
                stage: "merging_taxonomy".to_string(),
                percent: 68.0,
                nodes_processed: arena.len(),
                message: format!("Merging OTT ranks & vernacular names ({} nodes)...", arena.len()),
                done: false,
                error: None,
            },
        );
        let ott_map = parse_ott_taxonomy_map(&ott_tgz).ok();
        let ncbi_names = if ncbi_ok {
            parse_ncbi_names_dmp(&ncbi_tgz).ok()
        } else {
            None
        };
        enrich_arena_metadata(&mut arena, ott_map.as_ref(), ncbi_names.as_ref());
        calibrate_and_interpolate_dates(&mut arena);
        compute_euler_tour(&mut arena);

        write_pack_database_cancellable(
            &dest,
            "otl_full",
            "Open Tree of Life (Full Synthetic Tree)",
            "14.9",
            "Open Tree of Life + OTT 3.7 + NCBI Vernacular",
            &arena,
            Some(&win_clone),
            Some(&cancel_flag),
        )
    })
    .await
    .map_err(|e| format!("Pack build worker failed: {e}"))??;

    let active_info =
        pack_state.activate_pack_file(&info.pack_id, PathBuf::from(&info.file_path))?;
    if let Ok(cfg_path) = config_file_path(app) {
        if let Ok(mut cfg) = read_config_from_path(&cfg_path) {
            cfg.active_pack_id = active_info.pack_id.clone();
            let _ = write_config_to_path(&cfg_path, &cfg);
        }
    }

    emit_progress(
        Some(window),
        PackBuildProgress {
            stage: "complete".to_string(),
            percent: 100.0,
            nodes_processed: active_info.total_nodes as usize,
            message: format!(
                "Full Tree of Life ready ({} nodes)!",
                active_info.total_nodes
            ),
            done: true,
            error: None,
        },
    );
    Ok(active_info)
}

#[derive(Debug, Clone)]
struct FossilTaxonSpec {
    parent_clade: &'static str,
    scientific_name: &'static str,
    common_name: &'static str,
    rank: &'static str,
    mya: f64,
    summary: &'static str,
}

const CURATED_PBDB_FOSSILS: &[FossilTaxonSpec] = &[
    FossilTaxonSpec {
        parent_clade: "Arthropoda",
        scientific_name: "Anomalocaris canadensis",
        common_name: "Anomalocaris †",
        rank: "Species",
        mya: 508.0,
        summary: "Cambrian Burgess Shale apex stem-arthropod with circular mouthparts and compound eyes.",
    },
    FossilTaxonSpec {
        parent_clade: "Arthropoda",
        scientific_name: "Hallucigenia sparsa",
        common_name: "Hallucigenia †",
        rank: "Species",
        mya: 508.0,
        summary: "Spined Cambrian lobopodian preserving early panarthropod body-plan experimentation.",
    },
    FossilTaxonSpec {
        parent_clade: "Chondrichthyes",
        scientific_name: "Dunkleosteus terrelli",
        common_name: "Dunkleosteus †",
        rank: "Species",
        mya: 365.0,
        summary: "Giant Late Devonian armored placoderm with self-sharpening shearing jaw plates.",
    },
    FossilTaxonSpec {
        parent_clade: "Chordata",
        scientific_name: "Tiktaalik roseae",
        common_name: "Tiktaalik †",
        rank: "Species",
        mya: 375.0,
        summary: "Transitional Devonian sarcopterygian linking lobe-finned fishes to weight-bearing tetrapods.",
    },
    FossilTaxonSpec {
        parent_clade: "Reptilia",
        scientific_name: "Tyrannosaurus rex",
        common_name: "Tyrannosaurus rex †",
        rank: "Species",
        mya: 67.0,
        summary: "Late Cretaceous theropod dinosaur eliminated during the K-Pg Chicxulub impact extinction.",
    },
    FossilTaxonSpec {
        parent_clade: "Reptilia",
        scientific_name: "Triceratops horridus",
        common_name: "Triceratops †",
        rank: "Species",
        mya: 67.0,
        summary: "Three-horned ceratopsid herbivore widespread across Maastrichtian North America.",
    },
    FossilTaxonSpec {
        parent_clade: "Reptilia",
        scientific_name: "Diplodocus carnegii",
        common_name: "Diplodocus †",
        rank: "Species",
        mya: 152.0,
        summary: "Long-necked Late Jurassic sauropod from the Morrison Formation.",
    },
    FossilTaxonSpec {
        parent_clade: "Aves",
        scientific_name: "Archaeopteryx lithographica",
        common_name: "Archaeopteryx †",
        rank: "Species",
        mya: 150.0,
        summary: "Iconic Solnhofen feathered avialan preserving clawed wings, teeth, and a bony tail.",
    },
    FossilTaxonSpec {
        parent_clade: "Plantae",
        scientific_name: "Cooksonia pertoni",
        common_name: "Cooksonia †",
        rank: "Species",
        mya: 425.0,
        summary: "Earliest known vascular land plant from the Silurian with dichotomous leafless stems.",
    },
    FossilTaxonSpec {
        parent_clade: "Mammalia",
        scientific_name: "Mammuthus primigenius",
        common_name: "Woolly Mammoth †",
        rank: "Species",
        mya: 0.4,
        summary: "Cold-adapted Pleistocene proboscidean closely related to Asian elephants.",
    },
    FossilTaxonSpec {
        parent_clade: "Carnivora",
        scientific_name: "Smilodon fatalis",
        common_name: "Saber-Toothed Cat †",
        rank: "Species",
        mya: 1.6,
        summary: "Pleistocene machairodont felid preserved in abundance at the Rancho La Brea tar pits.",
    },
    FossilTaxonSpec {
        parent_clade: "Cephalopoda",
        scientific_name: "Baculites compressus",
        common_name: "Straight-Shelled Ammonite †",
        rank: "Species",
        mya: 74.0,
        summary: "Late Cretaceous heteromorph ammonoid cephalopod used as a marine index fossil.",
    },
];

/// Merges bulk Paleobiology Database (PBDB) extinct taxa (+ offline curated fossils) onto the active pack
/// and activates the enriched pack DB.
#[tauri::command]
pub async fn merge_pbdb_fossil_pack(
    app: AppHandle,
    window: Window,
    pack_state: State<'_, TaxonomyPackState>,
) -> Result<PackInfo, String> {
    let active = pack_state.ensure_initialized(&app)?;
    let active_db = PathBuf::from(&active.file_path);

    emit_progress(
        Some(&window),
        PackBuildProgress {
            stage: "pbdb_fetch".to_string(),
            percent: 20.0,
            nodes_processed: 0,
            message: "Fetching PBDB extinct fossil genera...".to_string(),
            done: false,
            error: None,
        },
    );

    // Optional live PBDB bulk fetch for famous extinct clades; degrades cleanly offline
    let pbdb_extra = tokio::spawn(async {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(12))
            .build()
            .ok()?;
        let url = "https://paleobiodb.org/data1.2/taxa/list.json?base_name=Dinosauria,Trilobita,Ammonoidea&rank=genus&status=extinct&limit=24";
        let resp = client.get(url).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let body: serde_json::Value = resp.json().await.ok()?;
        let recs = body.get("records")?.as_array()?;
        let mut items = Vec::new();
        for r in recs.iter().take(24) {
            let nam = r.get("nam")?.as_str()?.trim().to_string();
            let fea = r.get("fea").and_then(|v| v.as_f64()).unwrap_or(120.0);
            let lea = r.get("lea").and_then(|v| v.as_f64()).unwrap_or(66.0);
            let parent = if nam.to_lowercase().contains("saur") || nam.to_lowercase().contains("raptor") {
                "Reptilia"
            } else if nam.to_lowercase().contains("ceras") || nam.to_lowercase().contains("ites") {
                "Mollusca"
            } else {
                "Arthropoda"
            };
            items.push((
                parent.to_string(),
                nam.clone(),
                format!("{nam} †"),
                "Genus".to_string(),
                ((fea + lea) * 0.5).clamp(0.1, 540.0),
                "Extinct fossil genus cataloged by the Paleobiology Database (PBDB).".to_string(),
            ));
        }
        Some(items)
    })
    .await
    .ok()
    .flatten()
    .unwrap_or_default();

    let new_pack_id = if active.pack_id.ends_with("_fossils") {
        active.pack_id.clone()
    } else {
        sanitize_pack_id(&format!("{}_fossils", active.pack_id))
    };
    let dest = pack_db_file_path(&app, &new_pack_id)?;
    let new_name = if active.name.contains("Fossils") {
        active.name.clone()
    } else {
        format!("{} + PBDB Fossils", active.name)
    };
    let win_clone = window.clone();

    let info = tokio::task::spawn_blocking(move || -> Result<PackInfo, String> {
        let conn = crate::storage::open_pack_readonly(&active_db)?;
        let mut stmt = conn
            .prepare("SELECT id, parent_id, scientific_name, common_name, rank, divergence_mya, extinct, iucn_status, ott_id, gbif_id, summary FROM taxa ORDER BY id ASC")
            .map_err(|e| format!("Failed reading active pack: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, Option<i64>>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, f64>(5)?,
                    row.get::<_, i64>(6)? != 0,
                    row.get::<_, Option<String>>(7)?,
                    row.get::<_, Option<i64>>(8)?,
                    row.get::<_, Option<i64>>(9)?,
                    row.get::<_, Option<String>>(10)?,
                ))
            })
            .map_err(|e| format!("Read pack rows failed: {e}"))?;

        let mut arena: Vec<RawTaxonNode> = Vec::new();
        let mut id_to_idx: HashMap<i64, usize> = HashMap::new();
        let mut name_to_idx: HashMap<String, usize> = HashMap::new();
        let mut old_parents: Vec<(usize, Option<i64>)> = Vec::new();

        for r in rows {
            let (id, pid, sci, common, rank, mya, extinct, iucn, ott, gbif, summary) =
                r.map_err(|e| format!("{e}"))?;
            let idx = arena.len();
            let mut node = RawTaxonNode::new(sci.clone());
            node.common_name = common;
            node.rank = rank.unwrap_or_else(|| "Clade".to_string());
            node.divergence_mya = mya;
            node.extinct = extinct;
            node.iucn_status = iucn;
            node.ott_id = ott;
            node.gbif_id = gbif;
            node.summary = summary;
            id_to_idx.insert(id, idx);
            name_to_idx.entry(sci.to_lowercase()).or_insert(idx);
            old_parents.push((idx, pid));
            arena.push(node);
        }

        for (idx, pid) in old_parents {
            if let Some(p) = pid.and_then(|old_id| id_to_idx.get(&old_id).copied()) {
                arena[idx].parent = Some(p);
                arena[p].children.push(idx);
            }
        }

        let mut insert_fossil = |parent_name: &str, sci: &str, common: &str, rank: &str, mya: f64, summary: &str| {
            if name_to_idx.contains_key(&sci.to_lowercase()) {
                return;
            }
            let parent_idx = name_to_idx
                .get(&parent_name.to_lowercase())
                .copied()
                .unwrap_or(0);
            let idx = arena.len();
            let mut node = RawTaxonNode::new(sci.to_string());
            node.parent = Some(parent_idx);
            node.common_name = Some(common.to_string());
            node.rank = rank.to_string();
            node.divergence_mya = mya;
            node.extinct = true;
            node.iucn_status = Some("EX".to_string());
            node.summary = Some(summary.to_string());
            arena.push(node);
            arena[parent_idx].children.push(idx);
            name_to_idx.insert(sci.to_lowercase(), idx);
        };

        for spec in CURATED_PBDB_FOSSILS {
            insert_fossil(
                spec.parent_clade,
                spec.scientific_name,
                spec.common_name,
                spec.rank,
                spec.mya,
                spec.summary,
            );
        }
        for (parent, sci, common, rank, mya, summary) in pbdb_extra {
            insert_fossil(&parent, &sci, &common, &rank, mya, &summary);
        }

        compute_euler_tour(&mut arena);
        write_pack_database(
            &dest,
            &new_pack_id,
            &new_name,
            "1.0.0",
            "Active Pack + PBDB Fossil Merge",
            &arena,
            Some(&win_clone),
        )
    })
    .await
    .map_err(|e| format!("Fossil merge failed: {e}"))??;

    let active_info =
        pack_state.activate_pack_file(&info.pack_id, PathBuf::from(&info.file_path))?;
    if let Ok(cfg_path) = config_file_path(&app) {
        if let Ok(mut cfg) = read_config_from_path(&cfg_path) {
            cfg.active_pack_id = active_info.pack_id.clone();
            let _ = write_config_to_path(&cfg_path, &cfg);
        }
    }

    emit_progress(
        Some(&window),
        PackBuildProgress {
            stage: "complete".to_string(),
            percent: 100.0,
            nodes_processed: active_info.total_nodes as usize,
            message: format!(
                "Merged PBDB fossils ({} total taxa)!",
                active_info.total_nodes
            ),
            done: true,
            error: None,
        },
    );

    Ok(active_info)
}

pub fn compile_from_cli_paths(
    otl_path: Option<&Path>,
    taxonomy_path: Option<&Path>,
    names_path: Option<&Path>,
    out_path: &Path,
    pack_id: &str,
    pack_name: &str,
    write_zstd: bool,
) -> Result<PackInfo, String> {
    let ott_map = match taxonomy_path {
        Some(p) => Some(parse_ott_taxonomy_map(p)?),
        None => None,
    };

    let mut arena = match otl_path {
        Some(p) => {
            let lower = p.to_string_lossy().to_lowercase();
            if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
                find_newick_in_tgz_and_parse(p)?
            } else if lower.ends_with(".gz") {
                let f = File::open(p).map_err(|e| format!("Failed opening '{}': {e}", p.display()))?;
                parse_newick_streaming(BufReader::new(GzDecoder::new(f)))?
            } else {
                let f = File::open(p).map_err(|e| format!("Failed opening '{}': {e}", p.display()))?;
                parse_newick_streaming(BufReader::new(f))?
            }
        }
        None => {
            let map = ott_map.as_ref().ok_or_else(|| {
                "Either --otl <newick> or --taxonomy <taxonomy.tsv> must be supplied".to_string()
            })?;
            build_arena_from_ott_map(map)?
        }
    };

    let ncbi_names = match names_path {
        Some(p) => Some(parse_ncbi_names_dmp(p)?),
        None => None,
    };

    enrich_arena_metadata(&mut arena, ott_map.as_ref(), ncbi_names.as_ref());
    calibrate_and_interpolate_dates(&mut arena);
    compute_euler_tour(&mut arena);

    let info = write_pack_database(
        out_path,
        &sanitize_pack_id(pack_id),
        pack_name,
        "1.0.0",
        "build_tree_db CLI",
        &arena,
        None,
    )?;

    if write_zstd {
        let zst_path = PathBuf::from(format!("{}.zst", out_path.display()));
        compress_zstd_file(out_path, &zst_path)?;
    }

    Ok(info)
}

/// Helper used in tests and benchmarks to generate a flat Newick string from in-memory Cursor
#[allow(dead_code)]
pub fn parse_newick_str(input: &str) -> Result<Vec<RawTaxonNode>, String> {
    parse_newick_streaming(Cursor::new(input.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{
        is_subtree_member, open_db, open_pack_readonly, query_lineage_by_id, query_mrca_by_ids,
        search_taxa_fts_in_conn,
    };
    use std::time::Instant;

    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("ets_pack_test_{tag}_{}_{}", std::process::id(), nanos))
    }

    #[test]
    fn iterative_newick_handles_10000_deep_nesting_without_stack_overflow() {
        let depth = 10_000usize;
        let mut newick = String::with_capacity(depth * 3 + 32);
        for _ in 0..depth {
            newick.push('(');
        }
        newick.push_str("DeepLeaf_ott42:0.1");
        for i in 0..depth {
            newick.push(')');
            if i == depth - 1 {
                newick.push_str("LUCA");
            }
        }
        newick.push(';');

        let mut arena = parse_newick_str(&newick).expect("should parse 10k deep tree");
        assert_eq!(arena.len(), depth + 1);
        calibrate_and_interpolate_dates(&mut arena);
        compute_euler_tour(&mut arena);
        assert_eq!(arena[0].leaf_count, 1);
        assert_eq!(arena[0].lft, 1);
        assert_eq!(arena[0].rgt, ((depth + 1) * 2) as i64);
    }

    #[test]
    fn scale_100k_tree_euler_mrca_and_fts5_benchmark() {
        // Build a 100,001-node synthetic tree (root + 100 clades x 1,000 leaves + named target leaves)
        let num_clades = 100usize;
        let leaves_per_clade = 999usize;
        let mut newick = String::with_capacity(num_clades * leaves_per_clade * 14);
        newick.push('(');
        for c in 0..num_clades {
            if c > 0 {
                newick.push(',');
            }
            newick.push('(');
            for l in 0..leaves_per_clade {
                if l > 0 {
                    newick.push(',');
                }
                if c == 0 && l == 0 {
                    newick.push_str("Homo_sapiens_ott770315:0.1");
                } else if c == 0 && l == 1 {
                    newick.push_str("Pan_troglodytes_ott417950:0.1");
                } else if c == 50 && l == 0 {
                    newick.push_str("Vulpes_vulpes_ott39200:0.2");
                } else {
                    newick.push_str(&format!("Tip_{c}_{l}:0.1"));
                }
            }
            if c == 0 {
                newick.push_str(")Hominidae:1.0");
            } else {
                newick.push_str(&format!(")Clade_{c}:1.0"));
            }
        }
        newick.push_str(")LUCA;");

        let mut arena = parse_newick_str(&newick).expect("should parse 100k tree");
        assert!(arena.len() >= 100_000, "got {} nodes", arena.len());
        enrich_arena_metadata(&mut arena, None, None);
        calibrate_and_interpolate_dates(&mut arena);
        compute_euler_tour(&mut arena);

        // Verify exact Euler-tour invariants on every parent-child pair in arena
        for (idx, node) in arena.iter().enumerate() {
            assert!(node.lft < node.rgt, "Node {idx} failed lft < rgt");
            let mut tip_sum = 0i64;
            for &cidx in &node.children {
                let child = &arena[cidx];
                assert!(
                    node.lft < child.lft && child.rgt < node.rgt,
                    "Child {cidx} not strictly nested inside parent {idx}"
                );
                tip_sum += child.leaf_count;
            }
            if node.children.is_empty() {
                assert_eq!(node.leaf_count, 1);
            } else {
                assert_eq!(node.leaf_count, tip_sum);
            }
        }

        let dir = temp_dir("100k");
        let db_file = dir.join("taxonomy_bench.db");
        let info = write_pack_database(
            &db_file,
            "bench100k",
            "Bench 100k",
            "1.0",
            "unit-test",
            &arena,
            None,
        )
        .unwrap();
        assert!(info.total_nodes >= 100_000);

        let conn = open_pack_readonly(&db_file).unwrap();
        let homo_id: i64 = conn
            .query_row(
                "SELECT id FROM taxa WHERE scientific_name='Homo sapiens'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let pan_id: i64 = conn
            .query_row(
                "SELECT id FROM taxa WHERE scientific_name='Pan troglodytes'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let vulpes_id: i64 = conn
            .query_row(
                "SELECT id FROM taxa WHERE scientific_name='Vulpes vulpes'",
                [],
                |r| r.get(0),
            )
            .unwrap();

        let t0 = Instant::now();
        let mrca_hp = query_mrca_by_ids(&conn, homo_id, pan_id).unwrap().unwrap();
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(mrca_hp.scientific_name, "Hominidae");
        assert!(
            elapsed_ms < 5.0,
            "Nested set MRCA took {elapsed_ms:.2} ms (expected < 5ms)"
        );

        let mrca_hv = query_mrca_by_ids(&conn, homo_id, vulpes_id).unwrap().unwrap();
        assert_eq!(mrca_hv.scientific_name, "LUCA");
        assert!(is_subtree_member(&conn, mrca_hp.id, homo_id).unwrap());

        let lineage = query_lineage_by_id(&conn, homo_id).unwrap();
        assert_eq!(lineage.first().unwrap().scientific_name, "LUCA");
        assert_eq!(lineage.last().unwrap().scientific_name, "Homo sapiens");

        // Verify FTS5 common-name & scientific-name search
        let hits = search_taxa_fts_in_conn(&conn, "Red Fox", 5).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].scientific_name, "Vulpes vulpes");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn core_pack_builds_and_preserves_user_data_across_pack_hotswap() {
        let dir = temp_dir("hotswap");
        fs::create_dir_all(&dir).unwrap();

        let user_db = dir.join(crate::storage::USER_DB_FILE);
        {
            let uconn = open_db(&user_db).unwrap();
            uconn
                .execute(
                    "INSERT INTO workspaces (id, name, state_json, updated_at) VALUES ('ws1', 'Deep Time', '{}', 1)",
                    [],
                )
                .unwrap();
            uconn
                .execute(
                    "INSERT INTO field_notes (workspace_id, taxon_id, markdown, updated_at) VALUES ('ws1', 'Homo sapiens', '# My Note', 1)",
                    [],
                )
                .unwrap();
            let rec = crate::storage::SpeciesRecord {
                domain: "Eukarya".to_string(),
                kingdom: "Animalia".to_string(),
                phylum: "Chordata".to_string(),
                class_name: "Mammalia".to_string(),
                order: "Primates".to_string(),
                family: "Hominidae".to_string(),
                genus: "Homo".to_string(),
                species: "Homo neanderthalensis".to_string(),
                common: "Neanderthal".to_string(),
                mya: 0.4,
                fact: "Archaic Eurasian hominin.".to_string(),
            };
            crate::storage::upsert_custom_overlay(&uconn, &rec, "Homo", None).unwrap();
        }

        let core_db = dir.join("taxonomy_core.db");
        let core_info = build_core_pack_db(&core_db).unwrap();
        assert!(core_info.total_nodes > 150);

        let alt_db = dir.join("taxonomy_alt.db");
        let mut alt_arena = parse_newick_str("((Homo_sapiens:0.3,Pan_troglodytes:5.0)Homo:15.0)LUCA;").unwrap();
        enrich_arena_metadata(&mut alt_arena, None, None);
        calibrate_and_interpolate_dates(&mut alt_arena);
        compute_euler_tour(&mut alt_arena);
        let alt_info = write_pack_database(
            &alt_db,
            "alt",
            "Alt Pack",
            "1.0",
            "test",
            &alt_arena,
            None,
        )
        .unwrap();

        let state = TaxonomyPackState::default();
        state.activate_pack_file(&core_info.pack_id, core_db).unwrap();
        state.activate_pack_file(&alt_info.pack_id, alt_db).unwrap();

        let uconn = open_db(&user_db).unwrap();
        let overlays = crate::storage::list_custom_overlays(&uconn).unwrap();
        assert_eq!(overlays.len(), 1);
        assert_eq!(overlays[0].scientific_name, "Homo neanderthalensis");
        let ws_count: i64 = uconn
            .query_row("SELECT COUNT(*) FROM workspaces", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ws_count, 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn newick_edge_cases_utf8_polytomy_quoted_apostrophes_and_cancel_cleanup() {
        // Quoted label with escaped apostrophe ('Darwin''s finch'), polytomy, zero/missing lengths, multi-byte UTF-8
        let edge_nwk = "('Darwin''s_finch_ott101':0,('Café_taxon':0.05,MissingLen,PolytomyThree)Sub_ott202)LUCA;";
        let mut arena = parse_newick_str(edge_nwk).unwrap();
        assert_eq!(arena.len(), 6);
        assert!(arena.iter().any(|n| n.scientific_name == "Darwin's finch" && n.ott_id == Some(101)));
        assert!(arena.iter().any(|n| n.scientific_name == "Café taxon"));
        assert!(arena.iter().any(|n| n.scientific_name == "MissingLen"));
        calibrate_and_interpolate_dates(&mut arena);
        compute_euler_tour(&mut arena);
        assert_eq!(arena[0].leaf_count, 4);

        // Verify cancel_flag cleans up any .db.tmp staging files
        let dir = temp_dir("cancel_cleanup");
        fs::create_dir_all(&dir).unwrap();
        let dest = dir.join("taxonomy_cancelled.db");
        let flag = AtomicBool::new(true);
        let res = write_pack_database_cancellable(
            &dest,
            "cancelled",
            "Cancelled",
            "1.0",
            "test",
            &arena,
            None,
            Some(&flag),
        );
        assert!(res.is_err());
        assert!(!dest.exists());
        assert!(!dest.with_extension("db.tmp").exists());

        // Verify delete_pack_checked refuses deleting core and active packs
        let core_db = dir.join("taxonomy_core.db");
        let alt_db = dir.join("taxonomy_alt2.db");
        build_core_pack_db(&core_db).unwrap();
        write_pack_database(&alt_db, "alt2", "Alt2", "1.0", "test", &arena, None).unwrap();
        let state = TaxonomyPackState::default();
        state.activate_pack_file("alt2", alt_db.clone()).unwrap();
        assert!(delete_pack_checked(&state, &dir, "alt2", "core").is_err());
        assert!(delete_pack_checked(&state, &dir, "alt2", "alt2").is_err());
        state.activate_pack_file("core", core_db).unwrap();
        assert!(delete_pack_checked(&state, &dir, "core", "alt2").is_ok());
        assert!(!alt_db.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
