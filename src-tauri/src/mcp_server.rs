use crate::external_apis::fetch_fossils_cached_or_fallback;
use crate::storage::{
    config_file_path, db_path, query_lineage_by_id, query_mrca_by_ids,
    query_taxon_by_name_in_conn, read_config_from_path, search_taxa_fts_in_conn, TaxonomyPackState,
    DEFAULT_MCP_PORT,
};
use axum::extract::State as AxumState;
use axum::http::StatusCode;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::routing::{get, post};
use axum::{Json, Router};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::convert::Infallible;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::oneshot;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpStatus {
    pub running: bool,
    pub port: u16,
    pub endpoint: String,
    pub tool_calls: u64,
    pub client_config: String,
    pub error: Option<String>,
}

pub struct McpRunningHandle {
    pub port: u16,
    pub shutdown_tx: oneshot::Sender<()>,
}

#[derive(Default)]
pub struct McpServerState {
    pub running: Mutex<Option<McpRunningHandle>>,
    pub tool_calls: Arc<AtomicU64>,
    pub last_error: Mutex<Option<String>>,
}

#[derive(Clone)]
struct McpRouterAppState {
    app: AppHandle,
    tool_calls: Arc<AtomicU64>,
}

pub fn build_mcp_client_config(port: u16) -> String {
    serde_json::to_string_pretty(&json!({
        "mcpServers": {
            "evolutionary-tree-spiral": {
                "type": "http",
                "url": format!("http://127.0.0.1:{port}/mcp")
            }
        }
    }))
    .unwrap_or_default()
}

pub fn mcp_tools_schema() -> Value {
    json!([
        {
            "name": "search_species",
            "description": "Search taxa across the active Tree of Life SQLite pack (up to 2.35M+ nodes) using FTS5.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Scientific name, common name, or rank prefix" },
                    "limit": { "type": "integer", "description": "Max results (1-50, default 10)" }
                },
                "required": ["query"]
            }
        },
        {
            "name": "get_mrca",
            "description": "Compute Most Recent Common Ancestor (MRCA), divergence MYA, and lineages between two taxa.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "taxon_a": { "type": "string" },
                    "taxon_b": { "type": "string" }
                },
                "required": ["taxon_a", "taxon_b"]
            }
        },
        {
            "name": "get_lineage",
            "description": "Return full evolutionary path from LUCA to the requested taxon.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "taxon": { "type": "string" }
                },
                "required": ["taxon"]
            }
        },
        {
            "name": "get_fossils",
            "description": "Return cached or Paleobiology Database fallback fossil occurrences for a taxon.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "taxon": { "type": "string" }
                },
                "required": ["taxon"]
            }
        },
        {
            "name": "fly_camera_to_taxon",
            "description": "Fly the live desktop application camera to a taxon (optionally switching layout).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "taxon": { "type": "string" },
                    "layout": { "type": "string", "enum": ["spiral", "cladogram", "chronogram", "sunburst", "helix3d"] }
                },
                "required": ["taxon"]
            }
        },
        {
            "name": "compare_clades_live",
            "description": "Open Compare Clades and highlight MRCA between two taxa in the live app UI.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "taxon_a": { "type": "string" },
                    "taxon_b": { "type": "string" }
                },
                "required": ["taxon_a", "taxon_b"]
            }
        },
        {
            "name": "set_time_scrubber",
            "description": "Move the Deep Time Scrubber and Paleo-Map horizon to the specified MYA (0..3800).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "mya": { "type": "number" }
                },
                "required": ["mya"]
            }
        }
    ])
}

pub struct McpDispatchCtx<'a> {
    pub pack_conn: &'a Connection,
    pub user_db_path: Option<&'a PathBuf>,
    pub app: Option<&'a AppHandle>,
}

fn resolve_taxon_name_or_fts(conn: &Connection, query: &str) -> Result<Option<crate::storage::TaxonRow>, String> {
    if let Some(exact) = query_taxon_by_name_in_conn(conn, query)? {
        return Ok(Some(exact));
    }
    let hits = search_taxa_fts_in_conn(conn, query, 1)?;
    if let Some(h) = hits.first() {
        return crate::storage::query_taxon_by_id(conn, h.id);
    }
    Ok(None)
}

fn call_mcp_tool(name: &str, args: &Value, ctx: &McpDispatchCtx<'_>) -> Result<Value, String> {
    match name {
        "search_species" => {
            let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(10) as usize;
            let hits = search_taxa_fts_in_conn(ctx.pack_conn, query, limit.clamp(1, 50))?;
            Ok(json!({ "hits": hits }))
        }
        "get_mrca" => {
            let a_q = args
                .get("taxon_a")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "Missing 'taxon_a'".to_string())?;
            let b_q = args
                .get("taxon_b")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "Missing 'taxon_b'".to_string())?;
            let a = resolve_taxon_name_or_fts(ctx.pack_conn, a_q)?
                .ok_or_else(|| format!("Taxon not found: {a_q}"))?;
            let b = resolve_taxon_name_or_fts(ctx.pack_conn, b_q)?
                .ok_or_else(|| format!("Taxon not found: {b_q}"))?;
            let mrca = query_mrca_by_ids(ctx.pack_conn, a.id, b.id)?
                .ok_or_else(|| "MRCA not found".to_string())?;
            let lin_a = query_lineage_by_id(ctx.pack_conn, a.id)?;
            let lin_b = query_lineage_by_id(ctx.pack_conn, b.id)?;
            Ok(json!({
                "mrca": mrca,
                "divergence_mya": mrca.divergence_mya,
                "lineage_a": lin_a.into_iter().map(|r| r.scientific_name).collect::<Vec<_>>(),
                "lineage_b": lin_b.into_iter().map(|r| r.scientific_name).collect::<Vec<_>>(),
            }))
        }
        "get_lineage" => {
            let t_q = args
                .get("taxon")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "Missing 'taxon'".to_string())?;
            let t = resolve_taxon_name_or_fts(ctx.pack_conn, t_q)?
                .ok_or_else(|| format!("Taxon not found: {t_q}"))?;
            let lin = query_lineage_by_id(ctx.pack_conn, t.id)?;
            Ok(json!({ "taxon": t, "lineage": lin }))
        }
        "get_fossils" => {
            let t_q = args
                .get("taxon")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "Missing 'taxon'".to_string())?;
            if let Some(udb) = ctx.user_db_path {
                let res = fetch_fossils_cached_or_fallback(udb, t_q)?;
                Ok(serde_json::to_value(res).unwrap_or(json!({})))
            } else {
                Ok(json!({ "taxon_name": t_q, "occurrences": [] }))
            }
        }
        "fly_camera_to_taxon" => {
            let taxon = args
                .get("taxon")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "Missing 'taxon'".to_string())?;
            let layout = args.get("layout").and_then(|v| v.as_str());
            let resolved = resolve_taxon_name_or_fts(ctx.pack_conn, taxon)?;
            let payload = json!({
                "taxon": resolved.as_ref().map(|r| r.scientific_name.as_str()).unwrap_or(taxon),
                "taxon_id": resolved.as_ref().map(|r| r.id),
                "layout": layout,
            });
            if let Some(app) = ctx.app {
                let _ = app.emit("mcp-fly-to-taxon", &payload);
            }
            Ok(json!({ "ok": true, "dispatched": payload }))
        }
        "compare_clades_live" => {
            let a_q = args
                .get("taxon_a")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "Missing 'taxon_a'".to_string())?;
            let b_q = args
                .get("taxon_b")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "Missing 'taxon_b'".to_string())?;
            let a = resolve_taxon_name_or_fts(ctx.pack_conn, a_q)?;
            let b = resolve_taxon_name_or_fts(ctx.pack_conn, b_q)?;
            let payload = json!({
                "taxon_a": a.as_ref().map(|r| r.scientific_name.as_str()).unwrap_or(a_q),
                "taxon_b": b.as_ref().map(|r| r.scientific_name.as_str()).unwrap_or(b_q),
                "taxon_a_id": a.as_ref().map(|r| r.id),
                "taxon_b_id": b.as_ref().map(|r| r.id),
            });
            if let Some(app) = ctx.app {
                let _ = app.emit("mcp-compare-clades", &payload);
            }
            Ok(json!({ "ok": true, "dispatched": payload }))
        }
        "set_time_scrubber" => {
            let mya = args
                .get("mya")
                .and_then(|v| v.as_f64())
                .ok_or_else(|| "Missing numeric 'mya'".to_string())?
                .clamp(0.0, 3800.0);
            if let Some(app) = ctx.app {
                let _ = app.emit("mcp-set-time", json!({ "mya": mya }));
            }
            Ok(json!({ "ok": true, "mya": mya }))
        }
        other => Err(format!("Unknown MCP tool '{other}'")),
    }
}

pub fn dispatch_mcp_jsonrpc(req: &Value, ctx: &McpDispatchCtx<'_>) -> Value {
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");

    match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": {
                    "name": "evolutionary-tree-spiral",
                    "version": "1.0.0"
                }
            }
        }),
        "notifications/initialized" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {}
        }),
        "tools/list" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "tools": mcp_tools_schema()
            }
        }),
        "tools/call" => {
            let params = req.get("params").cloned().unwrap_or(json!({}));
            let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match call_mcp_tool(tool_name, &args, ctx) {
                Ok(data) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{
                            "type": "text",
                            "text": serde_json::to_string_pretty(&data).unwrap_or_default()
                        }]
                    }
                }),
                Err(err) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "isError": true,
                        "content": [{ "type": "text", "text": err }]
                    }
                }),
            }
        }
        other => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": -32601,
                "message": format!("Method not found: {other}")
            }
        }),
    }
}

async fn mcp_post_handler(
    AxumState(state): AxumState<McpRouterAppState>,
    Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
    if body.get("method").and_then(|v| v.as_str()) == Some("tools/call") {
        state.tool_calls.fetch_add(1, Ordering::Relaxed);
    }

    let udb = db_path(&state.app).ok();
    let pack_state = state.app.state::<TaxonomyPackState>();
    let res = pack_state.with_active_conn(&state.app, |conn, _pack| {
        let ctx = McpDispatchCtx {
            pack_conn: conn,
            user_db_path: udb.as_ref(),
            app: Some(&state.app),
        };
        Ok(dispatch_mcp_jsonrpc(&body, &ctx))
    });

    match res {
        Ok(val) => (StatusCode::OK, Json(val)),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({
                "jsonrpc": "2.0",
                "id": body.get("id").cloned().unwrap_or(Value::Null),
                "error": { "code": -32000, "message": err }
            })),
        ),
    }
}

async fn mcp_sse_handler(
    AxumState(state): AxumState<McpRouterAppState>,
) -> Sse<impl futures_util::Stream<Item = Result<Event, Infallible>>> {
    let endpoint_info = json!({
        "server": "evolutionary-tree-spiral",
        "tool_calls": state.tool_calls.load(Ordering::Relaxed),
        "tools": mcp_tools_schema()
    })
    .to_string();

    let stream = futures_util::stream::once(async move {
        Ok::<Event, Infallible>(Event::default().event("endpoint").data(endpoint_info))
    });
    Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
}

async fn mcp_health_handler() -> Json<Value> {
    Json(json!({ "status": "ok", "server": "evolutionary-tree-spiral-mcp" }))
}

pub async fn start_mcp_server_inner(
    app: &AppHandle,
    mcp_state: &McpServerState,
    port: u16,
) -> Result<McpStatus, String> {
    let bind_port = if port < 1024 { DEFAULT_MCP_PORT } else { port };
    stop_mcp_server_inner(mcp_state);

    let addr: SocketAddr = ([127, 0, 0, 1], bind_port).into();
    let listener = tokio::net::TcpListener::bind(addr).await.map_err(|e| {
        let msg = format!("Failed to bind MCP server on 127.0.0.1:{bind_port}: {e}");
        if let Ok(mut err_g) = mcp_state.last_error.lock() {
            *err_g = Some(msg.clone());
        }
        msg
    })?;

    let router_state = McpRouterAppState {
        app: app.clone(),
        tool_calls: mcp_state.tool_calls.clone(),
    };
    let router = Router::new()
        .route("/mcp", post(mcp_post_handler).get(mcp_sse_handler))
        .route("/health", get(mcp_health_handler))
        .with_state(router_state);

    let (tx, rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await;
    });

    if let Ok(mut err_g) = mcp_state.last_error.lock() {
        *err_g = None;
    }
    if let Ok(mut guard) = mcp_state.running.lock() {
        *guard = Some(McpRunningHandle {
            port: bind_port,
            shutdown_tx: tx,
        });
    }

    Ok(current_mcp_status(mcp_state, bind_port))
}

pub fn stop_mcp_server_inner(mcp_state: &McpServerState) {
    if let Ok(mut guard) = mcp_state.running.lock() {
        if let Some(handle) = guard.take() {
            let _ = handle.shutdown_tx.send(());
        }
    }
}

pub fn current_mcp_status(mcp_state: &McpServerState, fallback_port: u16) -> McpStatus {
    let running_port = mcp_state
        .running
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|h| h.port));
    let port = running_port.unwrap_or(fallback_port);
    let last_error = mcp_state.last_error.lock().ok().and_then(|g| g.clone());
    McpStatus {
        running: running_port.is_some(),
        port,
        endpoint: format!("http://127.0.0.1:{port}/mcp"),
        tool_calls: mcp_state.tool_calls.load(Ordering::Relaxed),
        client_config: build_mcp_client_config(port),
        error: last_error,
    }
}

#[tauri::command]
pub async fn mcp_start(
    app: AppHandle,
    mcp_state: State<'_, McpServerState>,
    port: Option<u16>,
) -> Result<McpStatus, String> {
    let p = port.unwrap_or(DEFAULT_MCP_PORT);
    start_mcp_server_inner(&app, &mcp_state, p).await
}

#[tauri::command]
pub fn mcp_stop(
    app: AppHandle,
    mcp_state: State<'_, McpServerState>,
) -> Result<McpStatus, String> {
    stop_mcp_server_inner(&mcp_state);
    let cfg_port = config_file_path(&app)
        .and_then(|p| read_config_from_path(&p))
        .map(|c| c.mcp_port)
        .unwrap_or(DEFAULT_MCP_PORT);
    Ok(current_mcp_status(&mcp_state, cfg_port))
}

#[tauri::command]
pub fn mcp_status(
    app: AppHandle,
    mcp_state: State<'_, McpServerState>,
) -> Result<McpStatus, String> {
    let cfg_port = config_file_path(&app)
        .and_then(|p| read_config_from_path(&p))
        .map(|c| c.mcp_port)
        .unwrap_or(DEFAULT_MCP_PORT);
    Ok(current_mcp_status(&mcp_state, cfg_port))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pack_builder::{
        calibrate_and_interpolate_dates, compute_euler_tour, enrich_arena_metadata,
        parse_newick_str, write_pack_database,
    };
    use crate::storage::open_pack_readonly;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn mcp_jsonrpc_dispatches_initialize_list_and_core_tools() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("ets_mcp_test_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        let db = dir.join("taxonomy_mcp.db");

        let mut arena = parse_newick_str(
            "((Homo_sapiens_ott770315:0.3,Pan_troglodytes_ott417950:5.0)Hominidae:15.0,Vulpes_vulpes_ott39200:55.0)LUCA;",
        )
        .unwrap();
        enrich_arena_metadata(&mut arena, None, None);
        calibrate_and_interpolate_dates(&mut arena);
        compute_euler_tour(&mut arena);
        write_pack_database(&db, "mcp_test", "MCP Test", "1.0", "test", &arena, None).unwrap();

        let conn = open_pack_readonly(&db).unwrap();
        let ctx = McpDispatchCtx {
            pack_conn: &conn,
            user_db_path: None,
            app: None,
        };

        let init = dispatch_mcp_jsonrpc(
            &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }),
            &ctx,
        );
        assert_eq!(init["result"]["serverInfo"]["name"], "evolutionary-tree-spiral");

        let list = dispatch_mcp_jsonrpc(
            &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
            &ctx,
        );
        let tools = list["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 7);

        let search = dispatch_mcp_jsonrpc(
            &json!({
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": { "name": "search_species", "arguments": { "query": "Red Fox" } }
            }),
            &ctx,
        );
        let search_txt = search["result"]["content"][0]["text"].as_str().unwrap();
        assert!(search_txt.contains("Vulpes vulpes"));

        let mrca = dispatch_mcp_jsonrpc(
            &json!({
                "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                "params": { "name": "get_mrca", "arguments": { "taxon_a": "Homo sapiens", "taxon_b": "Pan troglodytes" } }
            }),
            &ctx,
        );
        let mrca_txt = mrca["result"]["content"][0]["text"].as_str().unwrap();
        assert!(mrca_txt.contains("Hominidae"));

        let lin = dispatch_mcp_jsonrpc(
            &json!({
                "jsonrpc": "2.0", "id": 5, "method": "tools/call",
                "params": { "name": "get_lineage", "arguments": { "taxon": "Homo sapiens" } }
            }),
            &ctx,
        );
        let lin_txt = lin["result"]["content"][0]["text"].as_str().unwrap();
        assert!(lin_txt.contains("LUCA"));
        assert!(lin_txt.contains("Homo sapiens"));

        let _ = fs::remove_dir_all(&dir);
    }
}
