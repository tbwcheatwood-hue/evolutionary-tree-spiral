use crate::storage::{
    db_path, open_db, query_taxon_by_name_in_conn, read_species_from_path, species_file_path,
    upsert_custom_overlay, validate_and_filter_species, write_species_to_path, LineageRank,
    SpeciesRecord, TaxonomyPackState, DEFAULT_LM_BASE_URL,
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Window};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HealthCheckResult {
    pub connected: bool,
    pub models: Vec<String>,
    pub error: Option<String>,
    pub endpoint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StreamTokenPayload {
    pub request_id: String,
    pub token: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StreamDonePayload {
    pub request_id: String,
    pub full_text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StreamErrorPayload {
    pub request_id: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ExpandCladeResult {
    pub added: Vec<SpeciesRecord>,
    pub all_custom: Vec<SpeciesRecord>,
    pub raw_count: usize,
    pub skipped_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpeculativeTaxon {
    pub name: String,
    pub common: String,
    pub parent_clade: String,
    pub mya: f64,
    pub fact: String,
    pub adaptations: Vec<String>,
}

pub fn normalize_base_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return DEFAULT_LM_BASE_URL.to_string();
    }
    if let Some(scheme_pos) = trimmed.find("://") {
        let after_scheme = &trimmed[scheme_pos + 3..];
        if !after_scheme.contains('/') {
            return format!("{trimmed}/v1");
        }
    }
    trimmed.to_string()
}

fn apply_auth(req: reqwest::RequestBuilder, api_key: Option<&str>) -> reqwest::RequestBuilder {
    match api_key.map(str::trim).filter(|k| !k.is_empty()) {
        Some(key) => req.bearer_auth(key),
        None => req,
    }
}

fn strip_think_blocks(input: &str) -> String {
    let mut out = input.to_string();
    loop {
        let lower = out.to_lowercase();
        if let Some(start) = lower.find("<think>") {
            if let Some(end_rel) = lower[start..].find("</think>") {
                let end = start + end_rel + "</think>".len();
                out.replace_range(start..end, "");
                continue;
            }
        }
        break;
    }
    out
}

fn strip_code_fences(input: &str) -> String {
    let trimmed = input.trim();
    if trimmed.starts_with("```") {
        let mut lines: Vec<&str> = trimmed.lines().collect();
        if !lines.is_empty() && lines[0].trim_start().starts_with("```") {
            lines.remove(0);
        }
        if let Some(last) = lines.last() {
            if last.trim() == "```" {
                lines.pop();
            }
        }
        return lines.join("\n").trim().to_string();
    }
    trimmed.to_string()
}

fn parse_species_array_value(val: Value) -> Result<Vec<SpeciesRecord>, String> {
    let items = match val {
        Value::Array(arr) => arr,
        Value::Object(mut obj) => {
            if let Some(Value::Array(arr)) = obj.remove("species") {
                arr
            } else if let Some(Value::Array(arr)) = obj.remove("items") {
                arr
            } else if let Some(Value::Array(arr)) = obj.remove("data") {
                arr
            } else {
                return Err("JSON object did not contain a 'species' array".to_string());
            }
        }
        _ => return Err("Expected a JSON array of species objects".to_string()),
    };

    let mut parsed = Vec::new();
    for item in items {
        if let Ok(rec) = serde_json::from_value::<SpeciesRecord>(item) {
            parsed.push(rec);
        }
    }

    if parsed.is_empty() {
        return Err("No valid species objects matched the 8-rank schema".to_string());
    }
    Ok(parsed)
}

pub fn extract_species_json(raw: &str) -> Result<Vec<SpeciesRecord>, String> {
    let no_think = strip_think_blocks(raw);
    let cleaned = strip_code_fences(&no_think);

    if let Ok(val) = serde_json::from_str::<Value>(&cleaned) {
        if let Ok(list) = parse_species_array_value(val) {
            return Ok(list);
        }
    }

    if let (Some(start), Some(end)) = (cleaned.find('['), cleaned.rfind(']')) {
        if end > start {
            let slice = &cleaned[start..=end];
            if let Ok(val) = serde_json::from_str::<Value>(slice) {
                return parse_species_array_value(val);
            }
        }
    }

    if let (Some(start), Some(end)) = (cleaned.find('{'), cleaned.rfind('}')) {
        if end > start {
            let slice = &cleaned[start..=end];
            if let Ok(val) = serde_json::from_str::<Value>(slice) {
                return parse_species_array_value(val);
            }
        }
    }

    Err("Model response did not contain valid species JSON".to_string())
}

pub fn extract_sandbox_json(raw: &str) -> Result<Vec<SpeculativeTaxon>, String> {
    let no_think = strip_think_blocks(raw);
    let cleaned = strip_code_fences(&no_think);

    let parse_val = |val: Value| -> Result<Vec<SpeculativeTaxon>, String> {
        let items = match val {
            Value::Array(arr) => arr,
            Value::Object(mut obj) => obj
                .remove("branches")
                .or_else(|| obj.remove("taxa"))
                .or_else(|| obj.remove("species"))
                .and_then(|v| v.as_array().cloned())
                .ok_or_else(|| "Expected array of speculative branches".to_string())?,
            _ => return Err("Expected JSON array".to_string()),
        };
        let mut out = Vec::new();
        for item in items {
            if let Ok(t) = serde_json::from_value::<SpeculativeTaxon>(item) {
                if !t.name.trim().is_empty() && !t.parent_clade.trim().is_empty() {
                    out.push(t);
                }
            }
        }
        if out.is_empty() {
            return Err("No valid speculative branches found in JSON".to_string());
        }
        Ok(out)
    };

    if let Ok(val) = serde_json::from_str::<Value>(&cleaned) {
        if let Ok(res) = parse_val(val) {
            return Ok(res);
        }
    }
    if let (Some(s), Some(e)) = (cleaned.find('['), cleaned.rfind(']')) {
        if e > s {
            if let Ok(val) = serde_json::from_str::<Value>(&cleaned[s..=e]) {
                return parse_val(val);
            }
        }
    }
    if let (Some(s), Some(e)) = (cleaned.find('{'), cleaned.rfind('}')) {
        if e > s {
            if let Ok(val) = serde_json::from_str::<Value>(&cleaned[s..=e]) {
                return parse_val(val);
            }
        }
    }
    Err("Failed to parse speculative evolution JSON".to_string())
}

fn new_request_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("req_{nanos}")
}

#[tauri::command]
pub async fn lm_health_check(base_url: String, api_key: Option<String>) -> HealthCheckResult {
    let base = normalize_base_url(&base_url);
    let endpoint = format!("{base}/models");

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return HealthCheckResult {
                connected: false,
                models: Vec::new(),
                error: Some(format!("HTTP client error: {e}")),
                endpoint,
            };
        }
    };

    let req = apply_auth(client.get(&endpoint), api_key.as_deref());
    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            return HealthCheckResult {
                connected: false,
                models: Vec::new(),
                error: Some(format!("Connection failed: {e}")),
                endpoint,
            };
        }
    };

    if !resp.status().is_success() {
        return HealthCheckResult {
            connected: false,
            models: Vec::new(),
            error: Some(format!("HTTP {}", resp.status())),
            endpoint,
        };
    }

    match resp.json::<Value>().await {
        Ok(body) => {
            let models = body
                .get("data")
                .and_then(|d| d.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| item.get("id").and_then(|v| v.as_str()))
                        .map(|s| s.to_string())
                        .collect::<Vec<String>>()
                })
                .unwrap_or_default();

            HealthCheckResult {
                connected: true,
                models,
                error: None,
                endpoint,
            }
        }
        Err(e) => HealthCheckResult {
            connected: false,
            models: Vec::new(),
            error: Some(format!("Invalid JSON from endpoint: {e}")),
            endpoint,
        },
    }
}

#[tauri::command]
pub async fn lm_chat_stream(
    window: Window,
    base_url: String,
    api_key: Option<String>,
    model: String,
    messages: Vec<ChatMessage>,
    temperature: f32,
    request_id: Option<String>,
) -> Result<String, String> {
    let req_id = request_id.unwrap_or_else(new_request_id);
    let base = normalize_base_url(&base_url);
    let endpoint = format!("{base}/chat/completions");

    if model.trim().is_empty() {
        let msg = "No AI model selected. Open Settings to choose a loaded model.".to_string();
        let _ = window.emit(
            "lm-error",
            StreamErrorPayload {
                request_id: req_id,
                error: msg.clone(),
            },
        );
        return Err(msg);
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let payload = json!({
        "model": model.trim(),
        "messages": messages,
        "temperature": temperature.clamp(0.0, 2.0),
        "stream": true
    });

    let req = apply_auth(client.post(&endpoint), api_key.as_deref()).json(&payload);
    let response = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            let msg = format!("Failed to reach endpoint at {endpoint}: {e}");
            let _ = window.emit(
                "lm-error",
                StreamErrorPayload {
                    request_id: req_id,
                    error: msg.clone(),
                },
            );
            return Err(msg);
        }
    };

    if !response.status().is_success() {
        let status = response.status();
        let err_body = response.text().await.unwrap_or_default();
        let msg = format!("AI endpoint returned HTTP {status}: {err_body}");
        let _ = window.emit(
            "lm-error",
            StreamErrorPayload {
                request_id: req_id,
                error: msg.clone(),
            },
        );
        return Err(msg);
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut full_text = String::new();
    let mut finished = false;

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(bytes) => bytes,
            Err(e) => {
                let msg = format!("Stream read error: {e}");
                let _ = window.emit(
                    "lm-error",
                    StreamErrorPayload {
                        request_id: req_id,
                        error: msg.clone(),
                    },
                );
                return Err(msg);
            }
        };

        buffer.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl_idx) = buffer.find('\n') {
            let line = buffer[..nl_idx].trim().to_string();
            buffer.drain(..=nl_idx);

            if line.is_empty() || line.starts_with(':') {
                continue;
            }
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                finished = true;
                break;
            }

            if let Ok(parsed) = serde_json::from_str::<Value>(data) {
                if let Some(token) = parsed
                    .get("choices")
                    .and_then(|c| c.get(0))
                    .and_then(|c0| c0.get("delta"))
                    .and_then(|d| d.get("content"))
                    .and_then(|t| t.as_str())
                {
                    if !token.is_empty() {
                        full_text.push_str(token);
                        let _ = window.emit(
                            "lm-token",
                            StreamTokenPayload {
                                request_id: req_id.clone(),
                                token: token.to_string(),
                            },
                        );
                    }
                }
            }
        }

        if finished {
            break;
        }
    }

    let _ = window.emit(
        "lm-done",
        StreamDonePayload {
            request_id: req_id.clone(),
            full_text: full_text.clone(),
        },
    );

    Ok(full_text)
}

#[tauri::command]
pub async fn lm_expand_clade(
    app: AppHandle,
    pack_state: tauri::State<'_, TaxonomyPackState>,
    base_url: String,
    api_key: Option<String>,
    model: String,
    lineage: Vec<LineageRank>,
    existing_children: Vec<String>,
    existing_species: Option<Vec<String>>,
    temperature: Option<f32>,
) -> Result<ExpandCladeResult, String> {
    if model.trim().is_empty() {
        return Err("No AI model selected. Open Settings to select one.".to_string());
    }

    let base = normalize_base_url(&base_url);
    let endpoint = format!("{base}/chat/completions");

    let lineage_desc = lineage
        .iter()
        .filter(|l| l.rank.to_lowercase() != "root")
        .map(|l| format!("{}: {}", l.rank, l.name))
        .collect::<Vec<_>>()
        .join(" -> ");

    let existing_children_str = if existing_children.is_empty() {
        "None".to_string()
    } else {
        existing_children.join(", ")
    };

    let all_existing_names = existing_species.unwrap_or_default();
    let existing_species_str = if all_existing_names.is_empty() {
        "None".to_string()
    } else {
        all_existing_names
            .iter()
            .take(80)
            .cloned()
            .collect::<Vec<_>>()
            .join(", ")
    };

    let system_prompt = "You are a rigorous evolutionary biologist and taxonomist. Return ONLY a valid JSON array (no markdown fences, no commentary) of 3 to 5 real extant or well-known species belonging strictly under the given taxonomic lineage. Every object MUST contain these exact keys: domain, kingdom, phylum, class, order, family, genus, species, common, mya, fact. 'domain' must be Bacteria, Archaea, or Eukarya. 'species' must be a valid binomial scientific name. 'mya' must be a positive number (million years ago, 0.05 to 3800) representing approximate clade/lineage divergence age. 'fact' must be 1-2 crisp biological sentences.";

    let user_prompt = format!(
        "Selected lineage: {lineage_desc}\nExisting direct children: {existing_children_str}\nExisting species to avoid duplicating: {existing_species_str}\n\nGenerate 4 distinct real species strictly inside this lineage as a raw JSON array."
    );

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let payload = json!({
        "model": model.trim(),
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": temperature.unwrap_or(0.35).clamp(0.0, 1.5),
        "stream": false
    });

    let response = apply_auth(client.post(&endpoint), api_key.as_deref())
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Failed to reach endpoint at {endpoint}: {e}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let err_body = response.text().await.unwrap_or_default();
        return Err(format!("AI endpoint returned HTTP {status}: {err_body}"));
    }

    let body = response
        .json::<Value>()
        .await
        .map_err(|e| format!("Invalid JSON response: {e}"))?;

    let content = body
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c0| c0.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|s| s.as_str())
        .ok_or_else(|| "Response missing choices[0].message.content".to_string())?;

    let parsed = extract_species_json(content)?;
    let raw_count = parsed.len();

    let path = species_file_path(&app)?;
    let mut stored_custom = read_species_from_path(&path)?;

    let mut combined_existing = all_existing_names;
    for rec in &stored_custom {
        combined_existing.push(rec.species.clone());
    }

    let (accepted, skipped_count) =
        validate_and_filter_species(parsed, &lineage, &combined_existing);

    if accepted.is_empty() {
        return Err(format!(
            "Model returned {raw_count} candidate(s), but none matched the '{lineage_desc}' lineage or were duplicates"
        ));
    }

    stored_custom.extend(accepted.clone());
    write_species_to_path(&path, &stored_custom)?;

    // Also persist into user_data.db custom_taxa_overlays so AI branches survive pack hot-swaps
    let parent_name = lineage
        .last()
        .map(|l| l.name.clone())
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| "LUCA".to_string());
    let parent_ott_id = pack_state
        .with_active_conn(&app, |conn, _| {
            Ok(query_taxon_by_name_in_conn(conn, &parent_name)
                .ok()
                .flatten()
                .and_then(|t| t.ott_id))
        })
        .ok()
        .flatten();
    if let Ok(udb) = db_path(&app) {
        if let Ok(uconn) = open_db(&udb) {
            for rec in &accepted {
                let target_parent = if rec.genus.trim().eq_ignore_ascii_case(&parent_name) {
                    parent_name.clone()
                } else {
                    parent_name.clone()
                };
                let _ = upsert_custom_overlay(&uconn, rec, &target_parent, parent_ott_id);
            }
        }
    }

    Ok(ExpandCladeResult {
        added: accepted,
        all_custom: stored_custom,
        raw_count,
        skipped_count,
    })
}

#[tauri::command]
pub async fn lm_simulate_sandbox(
    base_url: String,
    api_key: Option<String>,
    model: String,
    temperature: Option<f32>,
    event_summary: String,
    pruned_clades: Vec<String>,
    surviving_sisters: Vec<String>,
) -> Result<Vec<SpeculativeTaxon>, String> {
    if model.trim().is_empty() {
        return Err("No AI model selected for Sandbox simulation.".to_string());
    }

    let base = normalize_base_url(&base_url);
    let endpoint = format!("{base}/chat/completions");

    let system_prompt = "You are a speculative evolutionary biologist modeling counterfactual macroevolution. Return ONLY a raw JSON array of 3 to 6 speculative descendant clades/species that radiate into ecological niches vacated after the given perturbation. Each object MUST contain exact keys: name (binomial or clade name), common, parent_clade (must match one of the surviving sister clades provided), mya (number 0..3800), fact (1-2 sentences on ecological niche), adaptations (array of 2-3 short trait strings).";

    let user_prompt = format!(
        "Counterfactual event: {event_summary}\nPruned/extinct clades: {}\nSurviving sister clades available as ancestors: {}\n\nGenerate 4 speculative descendant branches as raw JSON.",
        if pruned_clades.is_empty() { "None".to_string() } else { pruned_clades.join(", ") },
        if surviving_sisters.is_empty() { "Eukarya".to_string() } else { surviving_sisters.join(", ") }
    );

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let payload = json!({
        "model": model.trim(),
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": temperature.unwrap_or(0.65).clamp(0.0, 1.5),
        "stream": false
    });

    let response = apply_auth(client.post(&endpoint), api_key.as_deref())
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Failed to reach endpoint at {endpoint}: {e}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let err_body = response.text().await.unwrap_or_default();
        return Err(format!("AI endpoint returned HTTP {status}: {err_body}"));
    }

    let body = response
        .json::<Value>()
        .await
        .map_err(|e| format!("Invalid JSON response: {e}"))?;

    let content = body
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c0| c0.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|s| s.as_str())
        .ok_or_else(|| "Response missing choices[0].message.content".to_string())?;

    extract_sandbox_json(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_url_handles_variants() {
        assert_eq!(normalize_base_url(""), "http://localhost:1234/v1");
        assert_eq!(
            normalize_base_url("http://localhost:1234"),
            "http://localhost:1234/v1"
        );
        assert_eq!(
            normalize_base_url("http://localhost:1234/v1/"),
            "http://localhost:1234/v1"
        );
        assert_eq!(
            normalize_base_url("  http://192.168.1.10:8080/v1  "),
            "http://192.168.1.10:8080/v1"
        );
    }

    #[test]
    fn extract_species_handles_think_and_code_fence() {
        let raw = r#"<think>
Thinking about birds...
</think>
```json
[
  {
    "domain": "Eukarya",
    "kingdom": "Animalia",
    "phylum": "Chordata",
    "class": "Aves",
    "order": "Strigiformes",
    "family": "Strigidae",
    "genus": "Bubo",
    "species": "Bubo virginianus",
    "common": "Great Horned Owl",
    "mya": 5.0,
    "fact": "Adaptable nocturnal raptor widespread across the Americas."
  }
]
```"#;
        let res = extract_species_json(raw).unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].species, "Bubo virginianus");
        assert_eq!(res[0].class_name, "Aves");
    }

    #[test]
    fn extract_species_handles_wrapped_object() {
        let raw = r#"Here are the results:
{
  "species": [
    {
      "domain": "Eukarya",
      "kingdom": "Fungi",
      "phylum": "Basidiomycota",
      "class": "Agaricomycetes",
      "order": "Boletales",
      "family": "Boletaceae",
      "genus": "Boletus",
      "species": "Boletus edulis",
      "common": "Porcini",
      "mya": 45.0,
      "fact": "Prized ectomycorrhizal mushroom forming mutualisms with conifers and hardwoods."
    }
  ]
}
Hope this helps!"#;
        let res = extract_species_json(raw).unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].genus, "Boletus");
    }

    #[test]
    fn extract_sandbox_json_parses_speculative_branches() {
        let raw = r#"```json
[
  {
    "name": "Avisaurus rex",
    "common": "Crowned Terror Bird",
    "parent_clade": "Aves",
    "mya": 15.0,
    "fact": "Apex cursorial avian predator radiating in vacated savanna niches.",
    "adaptations": ["fused tarsometatarsus", "serrated tomia"]
  }
]
```"#;
        let branches = extract_sandbox_json(raw).unwrap();
        assert_eq!(branches.len(), 1);
        assert_eq!(branches[0].parent_clade, "Aves");
    }
}
