use crate::storage::{
    cache_get_conservation, cache_get_field_media, cache_get_fossils, cache_get_media_full,
    cache_get_sequence, cache_get_specimen, cache_list_conservation, cache_put_conservation,
    cache_put_field_media, cache_put_fossils, cache_put_media, cache_put_sequence,
    cache_put_specimen, db_path, now_ms, sanitize_pack_id, specimens_dir, ConservationCached,
    FieldMediaCached, SpecimenResult,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::time::Duration;
use tauri::AppHandle;

fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(15))
        .user_agent("EvolutionaryTreeSpiral/1.0 (desktop-research-client)")
        .build()
        .expect("failed to build HTTP client")
}

pub fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", byte)),
        }
    }
    out
}

/* =====================================================================
 * PhyloPic v2 Silhouette Fetcher & SVG Sanitizer
 * ===================================================================== */

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SilhouetteResult {
    pub taxon_id: String,
    pub svg_data: String,
    pub attribution: String,
    pub source_url: String,
    pub cached: bool,
}

pub fn sanitize_svg(input: &str) -> String {
    let mut out = remove_tag_blocks(input, "script");
    out = remove_tag_blocks(&out, "foreignobject");
    out = remove_tag_blocks(&out, "iframe");
    out = remove_tag_blocks(&out, "object");
    out = strip_event_attrs(&out);
    out = strip_js_urls(&out);

    let trimmed = out.trim();
    if trimmed.to_lowercase().starts_with("<svg") {
        trimmed.to_string()
    } else if let Some(start) = trimmed.find('<') {
        let inner = &trimmed[start..];
        format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 120 120\" role=\"img\">{inner}</svg>")
    } else {
        fallback_emblem_svg("Taxon")
    }
}

fn remove_tag_blocks(input: &str, tag: &str) -> String {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let mut out = input.to_string();
    let mut lower = out.to_lowercase();
    let mut pos = 0;

    while let Some(start) = lower[pos..].find(&open) {
        let abs = pos + start;
        let after = &out[abs..];
        let open_end = after
            .find('>')
            .map(|e| abs + e + 1)
            .unwrap_or(out.len());
        let mut end = open_end;
        if !out[abs..open_end].trim_end().ends_with("/>") {
            if let Some(close_pos) = lower[open_end..].find(&close) {
                end = open_end + close_pos + close.len();
            }
        }
        out.replace_range(abs..end, "");
        lower = out.to_lowercase();
        pos = abs.min(out.len());
    }
    out
}

fn strip_event_attrs(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_whitespace()
            && i + 2 < bytes.len()
            && bytes[i + 1].eq_ignore_ascii_case(&b'o')
            && bytes[i + 2].eq_ignore_ascii_case(&b'n')
        {
            let mut j = i + 3;
            while j < bytes.len() && (bytes[j].is_ascii_alphabetic() || bytes[j] == b'_') {
                j += 1;
            }
            let mut eq_idx = j;
            while eq_idx < bytes.len() && bytes[eq_idx].is_ascii_whitespace() {
                eq_idx += 1;
            }
            if eq_idx < bytes.len() && bytes[eq_idx] == b'=' && j > i + 3 {
                let mut k = eq_idx + 1;
                while k < bytes.len() && bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k < bytes.len() && (bytes[k] == b'"' || bytes[k] == b'\'') {
                    let quote = bytes[k];
                    k += 1;
                    while k < bytes.len() && bytes[k] != quote {
                        k += 1;
                    }
                    if k < bytes.len() {
                        k += 1;
                    }
                    i = k;
                    continue;
                } else {
                    while k < bytes.len() && !bytes[k].is_ascii_whitespace() && bytes[k] != b'>' {
                        k += 1;
                    }
                    i = k;
                    continue;
                }
            }
        }
        out.push(bytes[i] as char);
        i += 1;
    }
    out
}

fn strip_js_urls(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if i + 11 <= bytes.len() && bytes[i..i + 11].eq_ignore_ascii_case(b"javascript:") {
            let mut j = i + 11;
            while j < bytes.len()
                && !bytes[j].is_ascii_whitespace()
                && bytes[j] != b'"'
                && bytes[j] != b'\''
                && bytes[j] != b'>'
            {
                j += 1;
            }
            i = j;
            continue;
        }
        out.push(bytes[i] as char);
        i += 1;
    }
    out
}

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn fallback_emblem_svg(taxon: &str) -> String {
    let initials: String = taxon
        .split_whitespace()
        .filter_map(|w| w.chars().next())
        .take(2)
        .collect::<String>()
        .to_uppercase();
    let label = if initials.is_empty() {
        "?".to_string()
    } else {
        escape_xml(&initials)
    };
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img"><circle cx="60" cy="60" r="46" fill="none" stroke="currentColor" stroke-width="5" stroke-dasharray="10 6"/><path d="M60,60 C72,44 92,48 92,64 C92,82 70,92 52,84 C32,76 28,48 44,32" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><text x="60" y="67" font-family="ui-monospace, monospace" font-size="22" font-weight="700" fill="currentColor" text-anchor="middle">{label}</text></svg>"#
    )
}

fn extract_phylopic_svg_url(body: &Value) -> Option<(String, String)> {
    // PhyloPic v2 HAL+JSON: _embedded.items[0]._embedded.primaryImage
    if let Some(items) = body
        .get("_embedded")
        .and_then(|e| e.get("items"))
        .and_then(|v| v.as_array())
    {
        for item in items {
            let img = item.get("_embedded").and_then(|e| e.get("primaryImage"));
            if let Some(img_obj) = img {
                let attr = img_obj
                    .get("attribution")
                    .and_then(|v| v.as_str())
                    .unwrap_or("PhyloPic v2")
                    .to_string();
                let links = img_obj.get("_links");
                if let Some(href) = links
                    .and_then(|l| l.get("vectorFile"))
                    .and_then(|v| v.get("href"))
                    .and_then(|v| v.as_str())
                    .or_else(|| {
                        links
                            .and_then(|l| l.get("sourceFile"))
                            .and_then(|v| v.get("href"))
                            .and_then(|v| v.as_str())
                    })
                {
                    if href.contains(".svg") || href.starts_with("http") {
                        return Some((href.to_string(), attr));
                    }
                }
            }
        }
    }

    // Legacy / simplified JSON shape
    if let Some(results) = body.get("results").and_then(|v| v.as_array()) {
        for node in results {
            if let Some(url) = node
                .get("primaryimage")
                .and_then(|p| p.get("url"))
                .and_then(|v| v.as_str())
            {
                if url.contains(".svg") {
                    return Some((url.to_string(), "PhyloPic".to_string()));
                }
            }
        }
    }

    None
}

#[tauri::command]
pub async fn get_taxon_silhouette(
    app: AppHandle,
    taxon: String,
    ancestors: Option<Vec<String>>,
) -> Result<SilhouetteResult, String> {
    let clean_taxon = taxon.trim().to_string();
    if clean_taxon.is_empty() {
        return Err("Taxon name must not be empty".to_string());
    }

    let path = db_path(&app)?;
    if let Some((svg, attribution, source_url)) = cache_get_media_full(&path, &clean_taxon)? {
        return Ok(SilhouetteResult {
            taxon_id: clean_taxon,
            svg_data: svg,
            attribution,
            source_url,
            cached: true,
        });
    }

    let client = http_client();
    let mut candidates = vec![clean_taxon.clone()];
    if let Some(anc) = ancestors {
        for a in anc {
            let trimmed = a.trim().to_string();
            if !trimmed.is_empty() && !candidates.contains(&trimmed) {
                candidates.push(trimmed);
            }
        }
    }

    for candidate in &candidates {
        let url = format!(
            "https://api.phylopic.org/nodes?filter_name={}&embed_primaryImage=true",
            percent_encode(candidate)
        );
        let resp = match client
            .get(&url)
            .header("Accept", "application/vnd.phylopic.v2+json, application/json")
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => continue,
        };

        let Ok(body) = resp.json::<Value>().await else {
            continue;
        };
        let Some((svg_url, attr)) = extract_phylopic_svg_url(&body) else {
            continue;
        };
        let Ok(svg_resp) = client.get(&svg_url).send().await else {
            continue;
        };
        if !svg_resp.status().is_success() {
            continue;
        }
        let Ok(raw_svg) = svg_resp.text().await else {
            continue;
        };
        let sanitized = sanitize_svg(&raw_svg);
        let _ = cache_put_media(&path, &clean_taxon, &sanitized, &attr, &svg_url);
        return Ok(SilhouetteResult {
            taxon_id: clean_taxon,
            svg_data: sanitized,
            attribution: attr,
            source_url: svg_url,
            cached: false,
        });
    }

    // Graceful offline / not-found fallback (do NOT poison media_cache so online retry can succeed later)
    Ok(SilhouetteResult {
        taxon_id: clean_taxon.clone(),
        svg_data: fallback_emblem_svg(&clean_taxon),
        attribution: "Local Clade Emblem (Offline/Fallback)".to_string(),
        source_url: String::new(),
        cached: false,
    })
}

/* =====================================================================
 * Taxonomy & Conservation Resolver (Open Tree of Life v3 + GBIF v1 + IUCN)
 * ===================================================================== */

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConservationResult {
    pub taxon_id: String,
    pub gbif_key: Option<u32>,
    pub ott_id: Option<u32>,
    pub iucn_status: String,
    pub canonical_name: String,
    pub cached: bool,
}

#[derive(Deserialize)]
#[allow(non_snake_case)]
struct GbifMatch {
    usageKey: Option<u32>,
    key: Option<u32>,
    scientificName: Option<String>,
    canonicalName: Option<String>,
    status: Option<String>,
}

fn offline_iucn_baseline(taxon: &str) -> Option<&'static str> {
    match taxon.trim().to_lowercase().as_str() {
        "homo sapiens" | "canis lupus" | "falco peregrinus" | "corvus corax"
        | "crocodylus porosus" | "octopus vulgaris" | "quercus alba"
        | "helianthus annuus" | "oryza sativa" | "pinus longaeva"
        | "adiantum capillus-veneris" | "danio rerio" | "asterias rubens" => Some("LC"),
        "ornithorhynchus anatinus" => Some("NT"),
        "chelonia mydas" | "carcharodon carcharias" | "danaus plexippus"
        | "dionaea muscipula" => Some("VU"),
        "panthera tigris" | "loxodonta africana" | "balaenoptera musculus"
        | "ginkgo biloba" | "sequoia sempervirens" => Some("EN"),
        "ambystoma mexicanum" | "latimeria chalumnae" => Some("CR"),
        "apis mellifera" | "turritopsis dohrnii" | "hypsibius exemplaris"
        | "odontodactylus scyllarus" => Some("DD"),
        _ => None,
    }
}

fn map_status_token(token: &str) -> Option<String> {
    let t = token.trim().to_uppercase().replace('_', "").replace(' ', "");
    match t.as_str() {
        "LC" | "LEASTCONCERN" => Some("LC".to_string()),
        "NT" | "NEARTHREATENED" => Some("NT".to_string()),
        "VU" | "VULNERABLE" => Some("VU".to_string()),
        "EN" | "ENDANGERED" => Some("EN".to_string()),
        "CR" | "CRITICALLYENDANGERED" => Some("CR".to_string()),
        "EW" | "EXTINCTINTHEWILD" => Some("EW".to_string()),
        "EX" | "EXTINCT" => Some("EX".to_string()),
        "NE" | "NOTEVALUATED" => Some("NE".to_string()),
        "DD" | "DATADEFICIENT" => Some("DD".to_string()),
        _ => None,
    }
}

async fn resolve_ott_info(client: &reqwest::Client, taxon: &str) -> (Option<u32>, Option<String>) {
    let endpoint = "https://api.opentreeoflife.org/v3/tnrs/match_names";
    let body = json!({
        "names": [taxon],
        "do_approximate_matching": false
    });
    if let Ok(resp) = client.post(endpoint).json(&body).send().await {
        if resp.status().is_success() {
            if let Ok(data) = resp.json::<Value>().await {
                if let Some(m) = data
                    .get("results")
                    .and_then(|v| v.as_array())
                    .and_then(|a| a.first())
                    .and_then(|r| r.get("matches"))
                    .and_then(|v| v.as_array())
                    .and_then(|a| a.first())
                {
                    let tax = m.get("taxon");
                    let ott_id = tax
                        .and_then(|t| t.get("ott_id"))
                        .and_then(|v| v.as_u64())
                        .map(|id| id as u32);
                    let unique = tax
                        .and_then(|t| t.get("unique_name"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    if ott_id.is_some() {
                        return (ott_id, unique);
                    }
                }
            }
        }
    }

    // Also try taxon_info directly if numeric or exact match needed
    let info_url = "https://api.opentreeoflife.org/v3/taxonomy/taxon_info";
    if let Ok(resp) = client
        .post(info_url)
        .json(&json!({ "name": taxon }))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(data) = resp.json::<Value>().await {
                let ott_id = data
                    .get("ott_id")
                    .and_then(|v| v.as_u64())
                    .map(|id| id as u32);
                let name = data
                    .get("unique_name")
                    .or_else(|| data.get("name"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                return (ott_id, name);
            }
        }
    }
    (None, None)
}

async fn gbif_lookup(
    client: &reqwest::Client,
    taxon: &str,
) -> Option<(Option<u32>, Option<String>, Option<String>)> {
    let url = format!(
        "https://api.gbif.org/v1/species/match?name={}",
        percent_encode(taxon)
    );
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let matched = resp.json::<GbifMatch>().await.ok()?;
    let gbif_key = matched.usageKey.or(matched.key);
    let canonical = matched.canonicalName.or(matched.scientificName);
    let mut iucn = matched.status.as_deref().and_then(map_status_token);

    if let Some(key) = gbif_key {
        let iucn_url = format!("https://api.gbif.org/v1/species/{key}/iucnRedListCategory");
        if let Ok(r) = client.get(iucn_url).send().await {
            if r.status().is_success() {
                if let Ok(val) = r.json::<Value>().await {
                    if let Some(cat) = val
                        .get("category")
                        .or_else(|| val.get("code"))
                        .and_then(|v| v.as_str())
                        .and_then(map_status_token)
                    {
                        iucn = Some(cat);
                    }
                }
            }
        }
    }

    Some((gbif_key, canonical, iucn))
}

#[tauri::command]
pub async fn resolve_taxon_metadata(
    app: AppHandle,
    taxon: String,
) -> Result<ConservationResult, String> {
    let clean_taxon = taxon.trim().to_string();
    if clean_taxon.is_empty() {
        return Err("Taxon name must not be empty".to_string());
    }

    let path = db_path(&app)?;
    if let Some(cached) = cache_get_conservation(&path, &clean_taxon)? {
        return Ok(ConservationResult {
            taxon_id: clean_taxon,
            gbif_key: cached.gbif_key,
            ott_id: cached.ott_id,
            iucn_status: cached.iucn_status,
            canonical_name: cached.canonical_name,
            cached: true,
        });
    }

    let client = http_client();
    let ((ott_id, ott_name), gbif_res) = tokio::join!(
        resolve_ott_info(&client, &clean_taxon),
        gbif_lookup(&client, &clean_taxon)
    );

    let (gbif_key, gbif_canonical, gbif_iucn) = gbif_res.unwrap_or((None, None, None));
    let canonical_name = ott_name
        .or(gbif_canonical)
        .unwrap_or_else(|| clean_taxon.clone());
    let iucn_status = gbif_iucn
        .or_else(|| offline_iucn_baseline(&clean_taxon).map(|s| s.to_string()))
        .unwrap_or_else(|| "NE".to_string());

    // Cache only when we actually obtained online data or an explicit baseline status
    if gbif_key.is_some() || ott_id.is_some() || iucn_status != "NE" {
        let _ = cache_put_conservation(
            &path,
            &clean_taxon,
            gbif_key,
            ott_id,
            &iucn_status,
            &canonical_name,
        );
    }

    Ok(ConservationResult {
        taxon_id: clean_taxon,
        gbif_key,
        ott_id,
        iucn_status,
        canonical_name,
        cached: false,
    })
}

#[tauri::command]
pub fn list_cached_conservation(app: AppHandle) -> Result<Vec<ConservationCached>, String> {
    let path = db_path(&app)?;
    cache_list_conservation(&path)
}

/* =====================================================================
 * PBDB v1.2 Fossil Occurrence Fetcher
 * ===================================================================== */

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FossilOccurrence {
    pub taxon_name: String,
    pub occurrence_id: String,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub paleolat: Option<f64>,
    pub paleolng: Option<f64>,
    pub interval: String,
    pub formation: String,
    pub locality: String,
    pub mya: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FossilResult {
    pub taxon_name: String,
    pub occurrences: Vec<FossilOccurrence>,
    pub cached: bool,
    pub offline_fallback: bool,
}

#[derive(Deserialize)]
struct PbdbRecord {
    oid: Option<Value>,
    occid: Option<u64>,
    lat: Option<f64>,
    lng: Option<f64>,
    paleolat: Option<f64>,
    paleolng: Option<f64>,
    oei: Option<String>,
    interval: Option<String>,
    sfm: Option<String>,
    formation: Option<String>,
    cc2: Option<String>,
    locality: Option<String>,
    eag: Option<f64>,
    lag: Option<f64>,
    max_ma: Option<f64>,
    min_ma: Option<f64>,
}

fn offline_fossil_fallback(taxon: &str) -> Vec<FossilOccurrence> {
    let t = taxon.trim().to_lowercase();
    let entries: &[(&str, f64, f64, f64, f64, &str, &str, &str, f64)] = match t.as_str() {
        "homo" | "homo sapiens" | "hominidae" | "primates" => &[
            ("1", -3.22, 35.34, -3.22, 35.34, "Pleistocene", "Nariokotome Member", "Turkana Basin, Kenya", 1.6),
            ("2", -2.99, 35.35, -2.99, 35.35, "Pliocene", "Laetoli Beds", "Tanzania", 3.6),
            ("3", 31.83, -7.85, 31.83, -7.85, "Middle Pleistocene", "Jebel Irhoud", "Morocco", 0.31),
        ],
        "mammalia" | "panthera" | "panthera tigris" | "canis" | "canis lupus" | "loxodonta" => &[
            ("1", 43.8, -102.3, 44.1, -92.5, "Eocene", "Chadron Formation", "White River Badlands, USA", 36.0),
            ("2", 41.2, 114.6, 40.9, 114.1, "Early Cretaceous", "Yixian Formation", "Liaoning, China", 125.0),
            ("3", 49.9, 8.75, 42.3, 6.2, "Eocene", "Messel Oil Shale", "Hesse, Germany", 47.0),
        ],
        "aves" | "corvus" | "falco" => &[
            ("1", 48.9, 10.99, 32.5, 16.4, "Late Jurassic", "Solnhofen Limestone", "Bavaria, Germany", 150.0),
            ("2", 41.6, 120.7, 41.0, 119.5, "Early Cretaceous", "Jehol Biota", "Liaoning, China", 122.0),
        ],
        "reptilia" | "crocodylus" | "chelonia" => &[
            ("1", 45.4, -106.5, 48.2, -88.0, "Late Cretaceous", "Hell Creek Formation", "Montana, USA", 66.5),
            ("2", 31.5, -4.1, 14.5, -10.2, "Late Cretaceous", "Kem Kem Beds", "Morocco", 95.0),
        ],
        "latimeria" | "latimeria chalumnae" | "sarcopterygii" | "chordata" => &[
            ("1", 76.5, -88.5, -8.2, -12.4, "Late Devonian", "Fram Formation", "Ellesmere Island, Canada", 375.0),
            ("2", 51.3, -116.5, 12.0, -140.0, "Middle Cambrian", "Burgess Shale", "British Columbia, Canada", 508.0),
        ],
        "ginkgo" | "ginkgo biloba" | "plantae" | "sequoia" | "pinus" => &[
            ("1", 47.0, -103.5, 48.0, -86.0, "Paleocene", "Fort Union Formation", "North Dakota, USA", 60.0),
            ("2", 54.4, -0.6, 36.0, 4.0, "Middle Jurassic", "Ravenscar Group", "Yorkshire, UK", 168.0),
        ],
        "mollusca" | "cephalopoda" | "octopus" | "arthropoda" | "trilobita" => &[
            ("1", 50.7, -2.9, 34.0, -6.0, "Early Jurassic", "Blue Lias Formation", "Lyme Regis, UK", 195.0),
            ("2", 30.8, -5.1, -68.0, 15.0, "Ordovician", "Fezouata Biota", "Draa Valley, Morocco", 478.0),
        ],
        _ => &[
            ("1", 51.3, -116.5, 12.0, -140.0, "Middle Cambrian", "Burgess Shale", "British Columbia, Canada", 508.0),
            ("2", 48.9, 10.99, 32.5, 16.4, "Late Jurassic", "Solnhofen Limestone", "Bavaria, Germany", 150.0),
            ("3", 45.4, -106.5, 48.2, -88.0, "Late Cretaceous", "Hell Creek Formation", "Montana, USA", 66.5),
        ],
    };

    entries
        .iter()
        .map(
            |(id, lat, lng, plat, plng, interval, formation, locality, mya)| FossilOccurrence {
                taxon_name: taxon.to_string(),
                occurrence_id: format!("offline_{}_{}", taxon.replace(' ', "_"), id),
                lat: Some(*lat),
                lng: Some(*lng),
                paleolat: Some(*plat),
                paleolng: Some(*plng),
                interval: (*interval).to_string(),
                formation: (*formation).to_string(),
                locality: (*locality).to_string(),
                mya: Some(*mya),
            },
        )
        .collect()
}

#[tauri::command]
pub async fn get_fossil_occurrences(
    app: AppHandle,
    taxon_name: String,
) -> Result<FossilResult, String> {
    let clean_name = taxon_name.trim().to_string();
    if clean_name.is_empty() {
        return Err("Taxon name must not be empty".to_string());
    }

    let path = db_path(&app)?;
    if let Some(cached_json) = cache_get_fossils(&path, &clean_name)? {
        let occurrences: Vec<FossilOccurrence> =
            serde_json::from_str(&cached_json).unwrap_or_default();
        return Ok(FossilResult {
            taxon_name: clean_name,
            occurrences,
            cached: true,
            offline_fallback: false,
        });
    }

    let client = http_client();
    let url = format!(
        "https://paleobiodb.org/data1.2/occs/list.json?base_name={}&show=coords,paleoloc,strat&limit=250",
        percent_encode(&clean_name)
    );

    let resp = match client.get(url).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => {
            return Ok(FossilResult {
                taxon_name: clean_name.clone(),
                occurrences: offline_fossil_fallback(&clean_name),
                cached: false,
                offline_fallback: true,
            });
        }
    };

    let Ok(body) = resp.json::<Value>().await else {
        return Ok(FossilResult {
            taxon_name: clean_name.clone(),
            occurrences: offline_fossil_fallback(&clean_name),
            cached: false,
            offline_fallback: true,
        });
    };

    let mut occurrences = Vec::new();
    if let Some(records) = body.get("records").and_then(|v| v.as_array()) {
        for (idx, item) in records.iter().enumerate() {
            if let Ok(r) = serde_json::from_value::<PbdbRecord>(item.clone()) {
                let occ_id = r
                    .oid
                    .as_ref()
                    .and_then(|v| v.as_str().map(|s| s.to_string()).or_else(|| v.as_u64().map(|n| n.to_string())))
                    .or_else(|| r.occid.map(|n| n.to_string()))
                    .unwrap_or_else(|| format!("pbdb_{}_{}", now_ms(), idx));
                let mya = match (r.eag.or(r.max_ma), r.lag.or(r.min_ma)) {
                    (Some(a), Some(b)) => Some(((a + b) * 0.5 * 10.0).round() / 10.0),
                    (Some(a), None) => Some(a),
                    (None, Some(b)) => Some(b),
                    (None, None) => None,
                };
                occurrences.push(FossilOccurrence {
                    taxon_name: clean_name.clone(),
                    occurrence_id: occ_id,
                    lat: r.lat,
                    lng: r.lng,
                    paleolat: r.paleolat,
                    paleolng: r.paleolng,
                    interval: r.oei.or(r.interval).unwrap_or_default(),
                    formation: r.sfm.or(r.formation).unwrap_or_default(),
                    locality: r.cc2.or(r.locality).unwrap_or_default(),
                    mya,
                });
            }
        }
    }

    if occurrences.is_empty() {
        let fallback = offline_fossil_fallback(&clean_name);
        return Ok(FossilResult {
            taxon_name: clean_name,
            occurrences: fallback,
            cached: false,
            offline_fallback: true,
        });
    }

    let occurrences_json = serde_json::to_string(&occurrences).map_err(|e| format!("{e}"))?;
    let _ = cache_put_fossils(&path, &clean_name, &occurrences_json);

    Ok(FossilResult {
        taxon_name: clean_name,
        occurrences,
        cached: false,
        offline_fallback: false,
    })
}

#[tauri::command]
pub async fn get_molecular_sequence(
    app: AppHandle,
    taxon_id: String,
    marker: String,
) -> Result<Option<String>, String> {
    let path = db_path(&app)?;
    cache_get_sequence(&path, &taxon_id, &marker)
}

#[tauri::command]
pub async fn put_molecular_sequence(
    app: AppHandle,
    taxon_id: String,
    marker: String,
    sequence: String,
    source: String,
) -> Result<(), String> {
    let path = db_path(&app)?;
    cache_put_sequence(&path, &taxon_id, &marker, &sequence, &source)
}

/* =====================================================================
 * Phase 4: Open-Access 3D Specimen Fetcher, iNaturalist & Xeno-canto v3
 * ===================================================================== */

pub fn fetch_fossils_cached_or_fallback(
    user_db_path: &Path,
    taxon_name: &str,
) -> Result<FossilResult, String> {
    let clean = taxon_name.trim().to_string();
    if let Ok(Some(json_str)) = cache_get_fossils(user_db_path, &clean) {
        if let Ok(parsed) = serde_json::from_str::<Vec<FossilOccurrence>>(&json_str) {
            return Ok(FossilResult {
                taxon_name: clean,
                occurrences: parsed,
                cached: true,
                offline_fallback: false,
            });
        }
    }
    Ok(FossilResult {
        taxon_name: clean.clone(),
        occurrences: offline_fossil_fallback(&clean),
        cached: false,
        offline_fallback: true,
    })
}

fn find_glb_url_in_json(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => {
            let low = s.to_lowercase();
            if (low.starts_with("https://") || low.starts_with("http://"))
                && (low.ends_with(".glb") || low.contains(".glb?"))
            {
                Some(s.clone())
            } else {
                None
            }
        }
        Value::Array(arr) => arr.iter().find_map(find_glb_url_in_json),
        Value::Object(map) => map.values().find_map(find_glb_url_in_json),
        _ => None,
    }
}

#[tauri::command]
pub async fn fetch_taxon_specimen(
    app: AppHandle,
    taxon_name: String,
) -> Result<SpecimenResult, String> {
    let clean = taxon_name.trim().to_string();
    if clean.is_empty() {
        return Err("Taxon name cannot be empty".to_string());
    }
    let udb = db_path(&app)?;

    if let Ok(Some(cached)) = cache_get_specimen(&udb, &clean) {
        let p = Path::new(&cached.file_path);
        if p.exists() {
            if let Ok(bytes) = fs::read(p) {
                return Ok(SpecimenResult {
                    found: true,
                    taxon_name: clean,
                    format: cached.format,
                    title: cached.title,
                    attribution: cached.attribution,
                    source_url: cached.source_url,
                    file_path: cached.file_path,
                    data_base64: Some(B64.encode(&bytes)),
                    cached: true,
                    error: None,
                });
            }
        }
    }

    let client = http_client();
    let encoded = percent_encode(&clean);
    let mut found_url: Option<(String, String, String, String)> = None;

    // 1. Smithsonian Open Access 3D search (CC0 GLB assets)
    let si_url = format!(
        "https://api.si.edu/openaccess/api/v1.0/search?q={encoded}+AND+online_media_type:3D_Models&rows=3"
    );
    if let Ok(resp) = client.get(&si_url).send().await {
        if resp.status().is_success() {
            if let Ok(body) = resp.json::<Value>().await {
                if let Some(glb) = find_glb_url_in_json(&body) {
                    found_url = Some((
                        glb.clone(),
                        format!("{clean} (Smithsonian 3D)"),
                        "Smithsonian Open Access (CC0)".to_string(),
                        "https://3d.si.edu".to_string(),
                    ));
                }
            }
        }
    }

    // 2. MorphoSource open-access search fallback
    if found_url.is_none() {
        let ms_url = format!(
            "https://www.morphosource.org/api/media?search={encoded}&per_page=3"
        );
        if let Ok(resp) = client.get(&ms_url).send().await {
            if resp.status().is_success() {
                if let Ok(body) = resp.json::<Value>().await {
                    if let Some(glb) = find_glb_url_in_json(&body) {
                        found_url = Some((
                            glb.clone(),
                            format!("{clean} (MorphoSource)"),
                            "MorphoSource Open Access (CC-BY)".to_string(),
                            "https://www.morphosource.org".to_string(),
                        ));
                    }
                }
            }
        }
    }

    let Some((glb_url, title, attribution, source_url)) = found_url else {
        return Ok(SpecimenResult {
            found: false,
            taxon_name: clean,
            format: "glb".to_string(),
            title: String::new(),
            attribution: String::new(),
            source_url: String::new(),
            file_path: String::new(),
            data_base64: None,
            cached: false,
            error: Some(
                "No open-access GLB found online; drag-and-drop or import a local .glb/.gltf/.stl scan."
                    .to_string(),
            ),
        });
    };

    let Ok(dl) = client.get(&glb_url).send().await else {
        return Ok(SpecimenResult {
            found: false,
            taxon_name: clean,
            format: "glb".to_string(),
            title,
            attribution,
            source_url,
            file_path: String::new(),
            data_base64: None,
            cached: false,
            error: Some("Failed downloading remote .glb specimen".to_string()),
        });
    };
    if !dl.status().is_success() {
        return Ok(SpecimenResult {
            found: false,
            taxon_name: clean,
            format: "glb".to_string(),
            title,
            attribution,
            source_url,
            file_path: String::new(),
            data_base64: None,
            cached: false,
            error: Some(format!("Specimen server HTTP {}", dl.status())),
        });
    }
    let bytes = dl
        .bytes()
        .await
        .map_err(|e| format!("Failed reading .glb bytes: {e}"))?;
    let dest = specimens_dir(&app)?.join(format!("{}.glb", sanitize_pack_id(&clean)));
    fs::write(&dest, &bytes)
        .map_err(|e| format!("Failed caching .glb specimen: {e}"))?;
    let dest_str = dest.to_string_lossy().to_string();
    let _ = cache_put_specimen(&udb, &clean, &dest_str, "glb", &title, &attribution, &source_url);

    Ok(SpecimenResult {
        found: true,
        taxon_name: clean,
        format: "glb".to_string(),
        title,
        attribution,
        source_url,
        file_path: dest_str,
        data_base64: Some(B64.encode(&bytes)),
        cached: false,
        error: None,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FieldMediaResult {
    pub taxon_name: String,
    pub photo_url: Option<String>,
    pub photo_attribution: Option<String>,
    pub inat_taxon_id: Option<i64>,
    pub observation_count: Option<i64>,
    pub common_name: Option<String>,
    pub cached: bool,
}

pub fn parse_inaturalist_response(body: &Value, taxon_name: &str) -> FieldMediaResult {
    let first = body
        .get("results")
        .and_then(|v| v.as_array())
        .and_then(|a| a.first());

    let Some(item) = first else {
        return FieldMediaResult {
            taxon_name: taxon_name.to_string(),
            photo_url: None,
            photo_attribution: None,
            inat_taxon_id: None,
            observation_count: None,
            common_name: None,
            cached: false,
        };
    };

    let inat_taxon_id = item.get("id").and_then(|v| v.as_i64());
    let observation_count = item.get("observations_count").and_then(|v| v.as_i64());
    let common_name = item
        .get("preferred_common_name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string());
    let default_photo = item.get("default_photo");
    let photo_url = default_photo
        .and_then(|p| {
            p.get("medium_url")
                .or_else(|| p.get("url"))
                .and_then(|v| v.as_str())
        })
        .map(|s| s.to_string());
    let photo_attribution = default_photo
        .and_then(|p| p.get("attribution").and_then(|v| v.as_str()))
        .map(|s| s.to_string());

    FieldMediaResult {
        taxon_name: taxon_name.to_string(),
        photo_url,
        photo_attribution,
        inat_taxon_id,
        observation_count,
        common_name,
        cached: false,
    }
}

#[tauri::command]
pub async fn get_inaturalist_media(
    app: AppHandle,
    taxon_name: String,
) -> Result<FieldMediaResult, String> {
    let clean = taxon_name.trim().to_string();
    if clean.is_empty() {
        return Err("Taxon name cannot be empty".to_string());
    }
    let udb = db_path(&app)?;

    if let Ok(Some(cached)) = cache_get_field_media(&udb, &clean) {
        if cached.photo_url.is_some() || cached.inat_taxon_id.is_some() {
            return Ok(FieldMediaResult {
                taxon_name: clean,
                photo_url: cached.photo_url,
                photo_attribution: cached.photo_attribution,
                inat_taxon_id: cached.inat_taxon_id,
                observation_count: cached.observation_count,
                common_name: cached.common_name,
                cached: true,
            });
        }
    }

    let client = http_client();
    let url = format!(
        "https://api.inaturalist.org/v1/taxa?q={}&per_page=1",
        percent_encode(&clean)
    );
    let resp = match client.get(&url).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => {
            return Ok(FieldMediaResult {
                taxon_name: clean,
                photo_url: None,
                photo_attribution: None,
                inat_taxon_id: None,
                observation_count: None,
                common_name: None,
                cached: false,
            });
        }
    };

    let Ok(body) = resp.json::<Value>().await else {
        return Ok(FieldMediaResult {
            taxon_name: clean,
            photo_url: None,
            photo_attribution: None,
            inat_taxon_id: None,
            observation_count: None,
            common_name: None,
            cached: false,
        });
    };

    let parsed = parse_inaturalist_response(&body, &clean);
    if parsed.photo_url.is_some() || parsed.inat_taxon_id.is_some() {
        let _ = cache_put_field_media(
            &udb,
            &FieldMediaCached {
                taxon_name: clean.clone(),
                photo_url: parsed.photo_url.clone(),
                photo_attribution: parsed.photo_attribution.clone(),
                inat_taxon_id: parsed.inat_taxon_id,
                observation_count: parsed.observation_count,
                common_name: parsed.common_name.clone(),
                audio_url: None,
                audio_attribution: None,
                audio_type: None,
            },
        );
    }

    Ok(parsed)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BioacousticsResult {
    pub taxon_name: String,
    pub found: bool,
    pub audio_url: Option<String>,
    pub attribution: Option<String>,
    pub sound_type: Option<String>,
    pub requires_api_key: bool,
    pub cached: bool,
    pub note: Option<String>,
}

pub fn build_xeno_canto_v3_url(scientific_name: &str, api_key: &str) -> String {
    let sp_query = format!("sp:\"{}\"", scientific_name.trim());
    format!(
        "https://xeno-canto.org/api/3/recordings?query={}&key={}",
        percent_encode(&sp_query),
        percent_encode(api_key.trim())
    )
}

pub fn parse_xeno_canto_v3_response(body: &Value, taxon_name: &str) -> BioacousticsResult {
    let first = body
        .get("recordings")
        .and_then(|v| v.as_array())
        .and_then(|a| a.first());

    let Some(rec) = first else {
        return BioacousticsResult {
            taxon_name: taxon_name.to_string(),
            found: false,
            audio_url: None,
            attribution: None,
            sound_type: None,
            requires_api_key: false,
            cached: false,
            note: Some("No Xeno-canto recordings found for this taxon.".to_string()),
        };
    };

    let raw_file = rec
        .get("file")
        .and_then(|v| v.as_str())
        .map(|s| {
            if s.starts_with("//") {
                format!("https:{s}")
            } else {
                s.to_string()
            }
        });
    let id = rec.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let recordist = rec
        .get("rec")
        .and_then(|v| v.as_str())
        .unwrap_or("Xeno-canto contributor");
    let sound_type = rec
        .get("type")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    BioacousticsResult {
        taxon_name: taxon_name.to_string(),
        found: raw_file.is_some(),
        audio_url: raw_file,
        attribution: Some(format!("XC{id} · {recordist}")),
        sound_type,
        requires_api_key: false,
        cached: false,
        note: None,
    }
}

#[tauri::command]
pub async fn get_taxon_bioacoustics(
    app: AppHandle,
    taxon_name: String,
    api_key: Option<String>,
) -> Result<BioacousticsResult, String> {
    let clean = taxon_name.trim().to_string();
    if clean.is_empty() {
        return Err("Taxon name cannot be empty".to_string());
    }
    let udb = db_path(&app)?;

    if let Ok(Some(cached)) = cache_get_field_media(&udb, &clean) {
        if cached.audio_url.is_some() {
            return Ok(BioacousticsResult {
                taxon_name: clean,
                found: true,
                audio_url: cached.audio_url,
                attribution: cached.audio_attribution,
                sound_type: cached.audio_type,
                requires_api_key: false,
                cached: true,
                note: None,
            });
        }
    }

    let key = api_key.unwrap_or_default().trim().to_string();
    if key.is_empty() {
        return Ok(BioacousticsResult {
            taxon_name: clean,
            found: false,
            audio_url: None,
            attribution: None,
            sound_type: None,
            requires_api_key: true,
            cached: false,
            note: Some(
                "Add a free Xeno-canto v3 API key in Settings to stream field bioacoustics."
                    .to_string(),
            ),
        });
    }

    let client = http_client();
    let url = build_xeno_canto_v3_url(&clean, &key);
    let resp = match client.get(&url).send().await {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            return Ok(BioacousticsResult {
                taxon_name: clean,
                found: false,
                audio_url: None,
                attribution: None,
                sound_type: None,
                requires_api_key: r.status().as_u16() == 401 || r.status().as_u16() == 403,
                cached: false,
                note: Some(format!("Xeno-canto API HTTP {}", r.status())),
            });
        }
        Err(_) => {
            return Ok(BioacousticsResult {
                taxon_name: clean,
                found: false,
                audio_url: None,
                attribution: None,
                sound_type: None,
                requires_api_key: false,
                cached: false,
                note: Some("Offline or unable to reach Xeno-canto v3.".to_string()),
            });
        }
    };

    let Ok(body) = resp.json::<Value>().await else {
        return Ok(BioacousticsResult {
            taxon_name: clean,
            found: false,
            audio_url: None,
            attribution: None,
            sound_type: None,
            requires_api_key: false,
            cached: false,
            note: Some("Invalid JSON from Xeno-canto v3.".to_string()),
        });
    };

    let parsed = parse_xeno_canto_v3_response(&body, &clean);
    if parsed.found {
        let _ = cache_put_field_media(
            &udb,
            &FieldMediaCached {
                taxon_name: clean.clone(),
                photo_url: None,
                photo_attribution: None,
                inat_taxon_id: None,
                observation_count: None,
                common_name: None,
                audio_url: parsed.audio_url.clone(),
                audio_attribution: parsed.attribution.clone(),
                audio_type: parsed.sound_type.clone(),
            },
        );
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn svg_sanitizer_removes_scripts_events_and_js_urls() {
        let dirty = r#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" ONCLICK='steal()'><script>evil()</script><foreignObject><div>bad</div></foreignObject><a href="javascript:alert(2)"><path d="M0,0 L10,10"/></a></svg>"#;
        let clean = sanitize_svg(dirty);
        assert!(clean.starts_with("<svg"));
        assert!(!clean.to_lowercase().contains("<script"));
        assert!(!clean.to_lowercase().contains("foreignobject"));
        assert!(!clean.to_lowercase().contains("onload"));
        assert!(!clean.to_lowercase().contains("onclick"));
        assert!(!clean.to_lowercase().contains("javascript:"));
        assert!(clean.contains("<path d=\"M0,0 L10,10\"/>"));
    }

    #[test]
    fn percent_encode_encodes_spaces_and_symbols() {
        assert_eq!(percent_encode("Homo sapiens"), "Homo%20sapiens");
        assert_eq!(percent_encode("E. coli"), "E.%20coli");
    }

    #[test]
    fn inaturalist_response_parsing() {
        let sample = json!({
            "results": [{
                "id": 42069,
                "observations_count": 98765,
                "preferred_common_name": "Gray Wolf",
                "default_photo": {
                    "medium_url": "https://inaturalist-open-data.s3.amazonaws.com/wolf.jpg",
                    "attribution": "(c) Photographer, CC-BY"
                }
            }]
        });
        let parsed = parse_inaturalist_response(&sample, "Canis lupus");
        assert_eq!(parsed.inat_taxon_id, Some(42069));
        assert_eq!(parsed.observation_count, Some(98765));
        assert_eq!(parsed.common_name.as_deref(), Some("Gray Wolf"));
        assert_eq!(
            parsed.photo_url.as_deref(),
            Some("https://inaturalist-open-data.s3.amazonaws.com/wolf.jpg")
        );
    }

    #[test]
    fn xeno_canto_v3_url_formatting_and_response_parsing() {
        let url = build_xeno_canto_v3_url("Corvus corax", "xc-demo-123");
        assert!(url.starts_with("https://xeno-canto.org/api/3/recordings?query="));
        assert!(url.contains("Corvus%20corax"));
        assert!(url.ends_with("&key=xc-demo-123"));

        let sample = json!({
            "recordings": [{
                "id": "998877",
                "rec": "Jane Biologist",
                "type": "call",
                "file": "//xeno-canto.org/sounds/uploaded/ABC/raven.mp3"
            }]
        });
        let parsed = parse_xeno_canto_v3_response(&sample, "Corvus corax");
        assert!(parsed.found);
        assert_eq!(
            parsed.audio_url.as_deref(),
            Some("https://xeno-canto.org/sounds/uploaded/ABC/raven.mp3")
        );
        assert_eq!(parsed.attribution.as_deref(), Some("XC998877 · Jane Biologist"));
        assert_eq!(parsed.sound_type.as_deref(), Some("call"));
    }
}
