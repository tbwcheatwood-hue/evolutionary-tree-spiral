use crate::storage::{
    db_path, list_custom_overlays, open_db, query_lineage_by_id, query_mrca_by_ids,
    query_taxon_by_id, query_taxon_by_name_in_conn, row_to_taxon, CustomOverlayRow, PackInfo,
    TaxonRow, TaxonomyPackState, SELECT_TAXA_COLS,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};
use tauri::{AppHandle, State};

#[derive(Debug, Clone, Deserialize)]
pub struct LodQueryRequest {
    pub request_id: Option<u64>,
    pub layout: String,
    pub cam_x: f64,
    pub cam_y: f64,
    pub viewport_w: f64,
    pub viewport_h: f64,
    pub zoom: f64,
    pub max_mya: Option<f64>,
    pub show_extinct: Option<bool>,
    pub focus_node_id: Option<i64>,
    pub compare_ids: Option<Vec<i64>>,
    pub tour_taxon_names: Option<Vec<String>>,
    pub node_budget: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LodNodeDto {
    pub id: i64,
    pub parent_id: Option<i64>,
    pub scientific_name: String,
    pub common_name: Option<String>,
    pub rank: String,
    pub depth: i32,
    pub leaf_count: i64,
    pub divergence_mya: f64,
    pub extinct: bool,
    pub iucn_status: Option<String>,
    pub ott_id: Option<i64>,
    pub summary: Option<String>,
    pub is_custom: bool,
    pub is_bud: bool,
    pub hidden_species_count: i64,
    pub x: f64,
    pub y: f64,
    pub radius: f64,
    pub angle: f64,
    pub arc_start: Option<f64>,
    pub arc_end: Option<f64>,
    pub arc_inner: Option<f64>,
    pub arc_outer: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LodViewportBatch {
    pub request_id: u64,
    pub pack: PackInfo,
    pub layout: String,
    pub nodes: Vec<LodNodeDto>,
    pub total_in_pack: u64,
    pub truncated_by_budget: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocateTaxonResult {
    pub taxon: TaxonRow,
    pub lineage: Vec<TaxonRow>,
    pub x: f64,
    pub y: f64,
    pub radius: f64,
}

#[derive(Debug, Clone)]
struct LayoutBox {
    x: f64,
    y: f64,
    radius: f64,
    angle: f64,
    theta_start: f64,
    theta_end: f64,
    span_start: f64,
    span_end: f64,
    arc_inner: Option<f64>,
    arc_outer: Option<f64>,
}

#[derive(Debug, Clone)]
struct FrontierItem {
    node_idx: usize,
    priority: f64,
    forced: bool,
}

impl PartialEq for FrontierItem {
    fn eq(&self, other: &Self) -> bool {
        self.node_idx == other.node_idx
    }
}
impl Eq for FrontierItem {}

impl PartialOrd for FrontierItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for FrontierItem {
    fn cmp(&self, other: &Self) -> Ordering {
        self.forced
            .cmp(&other.forced)
            .then_with(|| {
                self.priority
                    .partial_cmp(&other.priority)
                    .unwrap_or(Ordering::Equal)
            })
            .then_with(|| other.node_idx.cmp(&self.node_idx))
    }
}

fn normalize_layout(raw: &str) -> &'static str {
    match raw.trim().to_lowercase().as_str() {
        "cladogram" => "cladogram",
        "chronogram" => "chronogram",
        "sunburst" => "sunburst",
        "radial" | "spiral" => "spiral",
        _ => "spiral",
    }
}

fn compute_child_layout_boxes(
    layout: &str,
    parent: &LayoutBox,
    parent_depth: i32,
    children: &[TaxonRow],
) -> Vec<LayoutBox> {
    if children.is_empty() {
        return Vec::new();
    }

    let total_weight: f64 = children
        .iter()
        .map(|c| (c.leaf_count.max(1) as f64).powf(0.75))
        .sum::<f64>()
        .max(1.0);
    let linear_weight: f64 = children
        .iter()
        .map(|c| c.leaf_count.max(1) as f64)
        .sum::<f64>()
        .max(1.0);

    let mut out = Vec::with_capacity(children.len());
    let n = children.len();

    match layout {
        "sunburst" => {
            let mut cur_theta = parent.theta_start;
            let theta_span = (parent.theta_end - parent.theta_start).max(1e-9);
            let ring_step = 36.0;
            let r_in = (parent_depth as f64) * ring_step + 14.0;
            let r_out = r_in + ring_step;
            let r_mid = 0.5 * (r_in + r_out);

            for child in children {
                let frac = (child.leaf_count.max(1) as f64) / linear_weight;
                let span = theta_span * frac;
                let t0 = cur_theta;
                let t1 = cur_theta + span;
                cur_theta = t1;
                let mid = 0.5 * (t0 + t1);
                let x = r_mid * mid.cos();
                let y = r_mid * mid.sin();
                let rad = ((ring_step * 0.45).min(r_mid * span * 0.45)).max(0.05);
                out.push(LayoutBox {
                    x,
                    y,
                    radius: rad,
                    angle: mid,
                    theta_start: t0,
                    theta_end: t1,
                    span_start: 0.0,
                    span_end: 0.0,
                    arc_inner: Some(r_in),
                    arc_outer: Some(r_out),
                });
            }
        }
        "cladogram" | "chronogram" => {
            let mut cur_y = parent.span_start;
            let total_y = (parent.span_end - parent.span_start).max(1e-9);
            let child_depth = (parent_depth + 1) as f64;
            let base_x = -440.0 + child_depth * 108.0;

            for child in children {
                let frac = (child.leaf_count.max(1) as f64) / linear_weight;
                let h = total_y * frac;
                let y0 = cur_y;
                let y1 = cur_y + h;
                cur_y = y1;
                let mid_y = 0.5 * (y0 + y1);
                let x = if layout == "chronogram" {
                    let cl_mya = child.divergence_mya.clamp(0.0, 3800.0);
                    460.0 - (cl_mya / 3800.0).sqrt() * 920.0
                } else {
                    base_x
                };
                let rad = (h * 0.42).min(46.0).max(0.05);
                out.push(LayoutBox {
                    x,
                    y: mid_y,
                    radius: rad,
                    angle: 0.0,
                    theta_start: 0.0,
                    theta_end: 0.0,
                    span_start: y0,
                    span_end: y1,
                    arc_inner: None,
                    arc_outer: None,
                });
            }
        }
        _ => {
            // Self-similar fractal logarithmic spiral
            let mut cur_theta = parent.theta_start;
            let theta_span = (parent.theta_end - parent.theta_start).max(1e-9);
            let golden_twist = (parent_depth as f64) * 0.35;

            for (idx, child) in children.iter().enumerate() {
                let w = (child.leaf_count.max(1) as f64).powf(0.75);
                let frac = w / total_weight;
                let slice = theta_span * frac;
                let t0 = cur_theta;
                let t1 = cur_theta + slice;
                cur_theta = t1;

                let angle = if n == 1 {
                    parent.angle + 0.42
                } else {
                    0.5 * (t0 + t1) + golden_twist + (idx as f64) * 0.06
                };

                let dist = if n == 1 {
                    parent.radius * 0.16
                } else {
                    parent.radius * (0.48 + 0.16 * (1.0 - frac).min(0.8))
                };

                let c_radius = if n == 1 {
                    parent.radius * 0.72
                } else {
                    (parent.radius * 0.42 * frac.sqrt().max(0.16))
                        .min(parent.radius * 0.56)
                };

                out.push(LayoutBox {
                    x: parent.x + angle.cos() * dist,
                    y: parent.y + angle.sin() * dist,
                    radius: c_radius.max(1e-6),
                    angle,
                    theta_start: t0,
                    theta_end: t1,
                    span_start: 0.0,
                    span_end: 0.0,
                    arc_inner: None,
                    arc_outer: None,
                });
            }
        }
    }

    out
}

fn overlay_to_child_taxon(ov: &CustomOverlayRow, parent: &TaxonRow) -> TaxonRow {
    TaxonRow {
        id: -(ov.id),
        parent_id: Some(parent.id),
        lft: parent.lft,
        rgt: parent.rgt,
        depth: parent.depth + 1,
        leaf_count: 1,
        scientific_name: ov.scientific_name.clone(),
        common_name: ov.common_name.clone(),
        rank: Some(ov.rank.clone()),
        divergence_mya: ov.divergence_mya.min(parent.divergence_mya.max(0.0)),
        extinct: ov.extinct,
        iucn_status: Some("NE".to_string()),
        ott_id: None,
        gbif_id: None,
        summary: ov.summary.clone(),
    }
}

fn fetch_children_with_overlays(
    conn: &Connection,
    parent: &TaxonRow,
    show_extinct: bool,
    by_ott: &HashMap<i64, Vec<CustomOverlayRow>>,
    by_name: &HashMap<String, Vec<CustomOverlayRow>>,
    max_children: usize,
) -> Result<(Vec<TaxonRow>, bool), String> {
    let mut children = Vec::new();
    let mut truncated = false;

    if parent.id > 0 {
        let extinct_clause = if show_extinct { "" } else { " AND extinct = 0" };
        let sql = format!(
            "SELECT {SELECT_TAXA_COLS} FROM taxa WHERE parent_id = ?1{extinct_clause} ORDER BY leaf_count DESC, scientific_name ASC LIMIT ?2"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("LOD child query prepare failed: {e}"))?;
        let rows = stmt
            .query_map(params![parent.id, (max_children + 1) as i64], row_to_taxon)
            .map_err(|e| format!("LOD child query failed: {e}"))?;
        for r in rows {
            let item = r.map_err(|e| format!("{e}"))?;
            if children.len() >= max_children {
                truncated = true;
                break;
            }
            children.push(item);
        }
    }

    let mut seen_sci: HashSet<String> = children
        .iter()
        .map(|c| c.scientific_name.to_lowercase())
        .collect();

    if let Some(ott) = parent.ott_id {
        if let Some(list) = by_ott.get(&ott) {
            for ov in list {
                if !show_extinct && ov.extinct {
                    continue;
                }
                if seen_sci.insert(ov.scientific_name.to_lowercase()) {
                    children.push(overlay_to_child_taxon(ov, parent));
                }
            }
        }
    }
    if let Some(list) = by_name.get(&parent.scientific_name.to_lowercase()) {
        for ov in list {
            if !show_extinct && ov.extinct {
                continue;
            }
            if seen_sci.insert(ov.scientific_name.to_lowercase()) {
                children.push(overlay_to_child_taxon(ov, parent));
            }
        }
    }

    Ok((children, truncated))
}

pub fn execute_lod_query(
    conn: &Connection,
    pack: &PackInfo,
    overlays: &[CustomOverlayRow],
    req: &LodQueryRequest,
) -> Result<LodViewportBatch, String> {
    let layout = normalize_layout(&req.layout);
    let show_extinct = req.show_extinct.unwrap_or(true);
    let budget = req.node_budget.unwrap_or(3500).clamp(100, 5000);
    let zoom = req.zoom.max(0.01);
    let half_w = req.viewport_w.max(320.0) * 0.5;
    let half_h = req.viewport_h.max(240.0) * 0.5;

    let mut by_ott: HashMap<i64, Vec<CustomOverlayRow>> = HashMap::new();
    let mut by_name: HashMap<String, Vec<CustomOverlayRow>> = HashMap::new();
    for ov in overlays {
        if let Some(ott) = ov.parent_ott_id {
            by_ott.entry(ott).or_default().push(ov.clone());
        }
        by_name
            .entry(ov.parent_name.to_lowercase())
            .or_default()
            .push(ov.clone());
    }

    // Collect forced lineage taxon IDs (focus node, compare pairs + MRCA, tour stops)
    let mut forced_ids: HashSet<i64> = HashSet::new();
    let mut seed_targets: Vec<i64> = Vec::new();
    if let Some(fid) = req.focus_node_id {
        if fid > 0 {
            seed_targets.push(fid);
        }
    }
    if let Some(ref cmp) = req.compare_ids {
        for &cid in cmp {
            if cid > 0 {
                seed_targets.push(cid);
            }
        }
        if cmp.len() >= 2 && cmp[0] > 0 && cmp[1] > 0 {
            if let Ok(Some(mrca)) = query_mrca_by_ids(conn, cmp[0], cmp[1]) {
                seed_targets.push(mrca.id);
            }
        }
    }
    if let Some(ref tour_names) = req.tour_taxon_names {
        for name in tour_names {
            if let Ok(Some(t)) = query_taxon_by_name_in_conn(conn, name) {
                seed_targets.push(t.id);
            }
        }
    }
    for tid in seed_targets {
        if let Ok(lin) = query_lineage_by_id(conn, tid) {
            for row in lin {
                forced_ids.insert(row.id);
            }
        }
    }

    // Load root taxon via idx_taxa_parent_leaves (O(1), zero table scan)
    let root_sql = format!(
        "SELECT {SELECT_TAXA_COLS} FROM taxa WHERE parent_id IS NULL ORDER BY id ASC LIMIT 1"
    );
    let root = match conn.query_row(&root_sql, [], row_to_taxon) {
        Ok(r) => r,
        Err(_) => {
            let fallback_sql = format!(
                "SELECT {SELECT_TAXA_COLS} FROM taxa WHERE depth = 0 ORDER BY id ASC LIMIT 1"
            );
            conn.query_row(&fallback_sql, [], row_to_taxon)
                .map_err(|e| format!("Failed to load root taxon: {e}"))?
        }
    };

    let root_box = root_layout_box(layout);

    struct PendingNode {
        taxon: TaxonRow,
        lbox: LayoutBox,
        is_custom: bool,
        is_bud: bool,
        hidden_species_count: i64,
    }

    let mut collected: Vec<PendingNode> = Vec::with_capacity(budget.min(4096));
    let mut heap: BinaryHeap<FrontierItem> = BinaryHeap::new();
    let mut truncated_by_budget = false;

    collected.push(PendingNode {
        taxon: root,
        lbox: root_box,
        is_custom: false,
        is_bud: false,
        hidden_species_count: 0,
    });
    heap.push(FrontierItem {
        node_idx: 0,
        priority: 1e12,
        forced: true,
    });

    while let Some(item) = heap.pop() {
        let remaining = budget.saturating_sub(collected.len());
        if remaining == 0 {
            truncated_by_budget = true;
            if collected[item.node_idx].taxon.leaf_count > 1 {
                collected[item.node_idx].is_bud = true;
                collected[item.node_idx].hidden_species_count =
                    collected[item.node_idx].taxon.leaf_count;
            }
            continue;
        }

        let parent_taxon = collected[item.node_idx].taxon.clone();
        let parent_box = collected[item.node_idx].lbox.clone();
        let sr = parent_box.radius * zoom;

        // Frustum intersection in float64 (camera-centered)
        let sx = (parent_box.x - req.cam_x) * zoom;
        let sy = (parent_box.y - req.cam_y) * zoom;
        let margin = sr * 1.8 + 180.0;
        let in_frustum =
            sx.abs() <= half_w + margin && sy.abs() <= half_h + margin;

        let should_expand = parent_taxon.depth == 0
            || item.forced
            || (in_frustum && sr >= 3.5);

        if !should_expand {
            if parent_taxon.leaf_count > 1 || (parent_taxon.rgt - parent_taxon.lft) > 1 {
                collected[item.node_idx].is_bud = true;
                collected[item.node_idx].hidden_species_count = parent_taxon.leaf_count.max(1);
            }
            continue;
        }

        let max_fanout = remaining.min(600);
        let (children, fanout_truncated) = fetch_children_with_overlays(
            conn,
            &parent_taxon,
            show_extinct,
            &by_ott,
            &by_name,
            max_fanout,
        )?;

        if children.is_empty() {
            continue;
        }

        if fanout_truncated {
            truncated_by_budget = true;
            collected[item.node_idx].is_bud = true;
            collected[item.node_idx].hidden_species_count = parent_taxon.leaf_count.max(1);
        }

        let child_boxes =
            compute_child_layout_boxes(layout, &parent_box, parent_taxon.depth, &children);

        for (child, cbox) in children.into_iter().zip(child_boxes.into_iter()) {
            if collected.len() >= budget {
                truncated_by_budget = true;
                collected[item.node_idx].is_bud = true;
                collected[item.node_idx].hidden_species_count = parent_taxon.leaf_count.max(1);
                break;
            }

            let c_forced = forced_ids.contains(&child.id);
            let c_sr = cbox.radius * zoom;
            let c_idx = collected.len();
            let has_descendants =
                child.leaf_count > 1 || (child.rgt - child.lft) > 1 || child.id < 0;
            let is_custom = child.id < 0;

            collected.push(PendingNode {
                taxon: child,
                lbox: cbox,
                is_custom,
                is_bud: false,
                hidden_species_count: 0,
            });

            if has_descendants {
                heap.push(FrontierItem {
                    node_idx: c_idx,
                    priority: c_sr + (collected[c_idx].taxon.leaf_count as f64).log10() * 2.0,
                    forced: c_forced,
                });
            }
        }
    }

    // Mark any remaining frontier internal nodes not expanded as buds
    while let Some(rem) = heap.pop() {
        let p = &mut collected[rem.node_idx];
        if p.taxon.leaf_count > 1 || (p.taxon.rgt - p.taxon.lft) > 1 {
            p.is_bud = true;
            p.hidden_species_count = p.taxon.leaf_count.max(1);
        }
    }

    let nodes = collected
        .into_iter()
        .map(|p| LodNodeDto {
            id: p.taxon.id,
            parent_id: p.taxon.parent_id,
            scientific_name: p.taxon.scientific_name,
            common_name: p.taxon.common_name,
            rank: p.taxon.rank.unwrap_or_else(|| "Clade".to_string()),
            depth: p.taxon.depth,
            leaf_count: p.taxon.leaf_count,
            divergence_mya: p.taxon.divergence_mya,
            extinct: p.taxon.extinct,
            iucn_status: p.taxon.iucn_status,
            ott_id: p.taxon.ott_id,
            summary: p.taxon.summary,
            is_custom: p.is_custom,
            is_bud: p.is_bud,
            hidden_species_count: p.hidden_species_count,
            x: p.lbox.x,
            y: p.lbox.y,
            radius: p.lbox.radius,
            angle: p.lbox.angle,
            arc_start: p.lbox.arc_inner.map(|_| p.lbox.theta_start),
            arc_end: p.lbox.arc_outer.map(|_| p.lbox.theta_end),
            arc_inner: p.lbox.arc_inner,
            arc_outer: p.lbox.arc_outer,
        })
        .collect();

    Ok(LodViewportBatch {
        request_id: req.request_id.unwrap_or(0),
        total_in_pack: pack.total_nodes,
        pack: pack.clone(),
        layout: layout.to_string(),
        nodes,
        truncated_by_budget,
    })
}

fn root_layout_box(layout: &str) -> LayoutBox {
    match layout {
        "cladogram" => LayoutBox {
            x: -440.0,
            y: 0.0,
            radius: 320.0,
            angle: 0.0,
            theta_start: 0.0,
            theta_end: std::f64::consts::TAU,
            span_start: -400.0,
            span_end: 400.0,
            arc_inner: None,
            arc_outer: None,
        },
        "chronogram" => LayoutBox {
            x: -460.0,
            y: 0.0,
            radius: 320.0,
            angle: 0.0,
            theta_start: 0.0,
            theta_end: std::f64::consts::TAU,
            span_start: -400.0,
            span_end: 400.0,
            arc_inner: None,
            arc_outer: None,
        },
        _ => LayoutBox {
            x: 0.0,
            y: 0.0,
            radius: 320.0,
            angle: 0.0,
            theta_start: 0.0,
            theta_end: std::f64::consts::TAU,
            span_start: -400.0,
            span_end: 400.0,
            arc_inner: None,
            arc_outer: None,
        },
    }
}

pub fn locate_taxon_world_coords_in_conn(
    conn: &Connection,
    taxon_id: i64,
    layout: &str,
    show_extinct: bool,
) -> Result<Option<LocateTaxonResult>, String> {
    let layout_norm = normalize_layout(layout);
    let Some(target) = query_taxon_by_id(conn, taxon_id)? else {
        return Ok(None);
    };
    let lineage = query_lineage_by_id(conn, taxon_id)?;
    if lineage.is_empty() {
        return Ok(None);
    }

    let mut cur_box = root_layout_box(layout_norm);
    let extinct_clause = if show_extinct { "" } else { " AND extinct = 0" };

    for window in lineage.windows(2) {
        let parent = &window[0];
        let child = &window[1];
        let sql = format!(
            "SELECT {SELECT_TAXA_COLS} FROM taxa WHERE parent_id = ?1{extinct_clause} ORDER BY leaf_count DESC, scientific_name ASC LIMIT 600"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Locate sibling prepare error: {e}"))?;
        let siblings: Vec<TaxonRow> = stmt
            .query_map(params![parent.id], row_to_taxon)
            .map_err(|e| format!("Locate sibling query error: {e}"))?
            .filter_map(|r| r.ok())
            .collect();

        let boxes = compute_child_layout_boxes(layout_norm, &cur_box, parent.depth, &siblings);
        if let Some(pos) = siblings.iter().position(|s| s.id == child.id) {
            if let Some(b) = boxes.get(pos) {
                cur_box = b.clone();
            }
        }
    }

    Ok(Some(LocateTaxonResult {
        taxon: target,
        lineage,
        x: cur_box.x,
        y: cur_box.y,
        radius: cur_box.radius,
    }))
}

#[tauri::command]
pub fn query_lod_viewport(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    request: LodQueryRequest,
) -> Result<LodViewportBatch, String> {
    let overlays = match db_path(&app).and_then(|p| open_db(&p)) {
        Ok(uconn) => list_custom_overlays(&uconn).unwrap_or_default(),
        Err(_) => Vec::new(),
    };

    pack_state.with_active_conn(&app, |conn, pack| {
        execute_lod_query(conn, pack, &overlays, &request)
    })
}

#[tauri::command]
pub fn locate_taxon_world_coords(
    app: AppHandle,
    pack_state: State<'_, TaxonomyPackState>,
    taxon_id: i64,
    layout: String,
    show_extinct: Option<bool>,
) -> Result<Option<LocateTaxonResult>, String> {
    let extinct = show_extinct.unwrap_or(true);
    pack_state.with_active_conn(&app, |conn, _pack| {
        locate_taxon_world_coords_in_conn(conn, taxon_id, &layout, extinct)
    })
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
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("ets_lod_{tag}_{}_{}", std::process::id(), nanos))
    }

    #[test]
    fn lod_query_respects_budget_and_emits_density_buds() {
        let mut newick = String::from("(");
        for c in 0..20 {
            if c > 0 {
                newick.push(',');
            }
            newick.push('(');
            for s in 0..30 {
                if s > 0 {
                    newick.push(',');
                }
                newick.push_str(&format!("Species_{c}_{s}"));
            }
            newick.push_str(&format!(")Genus_{c}"));
        }
        newick.push_str(")LUCA;");

        let mut arena = parse_newick_str(&newick).unwrap();
        enrich_arena_metadata(&mut arena, None, None);
        calibrate_and_interpolate_dates(&mut arena);
        compute_euler_tour(&mut arena);

        let dir = temp_dir("buds");
        let db = dir.join("taxonomy_buds.db");
        let pack = write_pack_database(&db, "buds", "Buds", "1.0", "test", &arena, None).unwrap();
        let conn = open_pack_readonly(&db).unwrap();

        let batch = execute_lod_query(
            &conn,
            &pack,
            &[],
            &LodQueryRequest {
                request_id: Some(7),
                layout: "spiral".to_string(),
                cam_x: 0.0,
                cam_y: 0.0,
                viewport_w: 1440.0,
                viewport_h: 900.0,
                zoom: 0.5, // zoomed out so deep branches remain collapsed buds or hit budget
                max_mya: None,
                show_extinct: Some(true),
                focus_node_id: None,
                compare_ids: None,
                tour_taxon_names: None,
                node_budget: Some(120),
            },
        )
        .unwrap();

        assert_eq!(batch.request_id, 7);
        assert!(batch.nodes.len() <= 120);
        assert!(batch.truncated_by_budget);
        let buds: Vec<_> = batch.nodes.iter().filter(|n| n.is_bud).collect();
        assert!(!buds.is_empty(), "expected unexpanded clades to be flagged is_bud");
        assert!(buds.iter().all(|b| b.hidden_species_count > 1));

        // Verify forced focus_node_id + coordinate determinism vs locate_taxon_world_coords
        let target_id: i64 = conn
            .query_row(
                "SELECT id FROM taxa WHERE scientific_name='Species 12 5'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let located = locate_taxon_world_coords_in_conn(&conn, target_id, "spiral", true)
            .unwrap()
            .unwrap();
        let focused_batch = execute_lod_query(
            &conn,
            &pack,
            &[],
            &LodQueryRequest {
                request_id: Some(8),
                layout: "spiral".to_string(),
                cam_x: located.x,
                cam_y: located.y,
                viewport_w: 1440.0,
                viewport_h: 900.0,
                zoom: 120.0,
                max_mya: None,
                show_extinct: Some(true),
                focus_node_id: Some(target_id),
                compare_ids: None,
                tour_taxon_names: None,
                node_budget: Some(3500),
            },
        )
        .unwrap();
        let in_batch = focused_batch
            .nodes
            .iter()
            .find(|n| n.id == target_id)
            .expect("focus_node_id must be force-included in LOD batch");
        assert!((in_batch.x - located.x).abs() < 1e-9);
        assert!((in_batch.y - located.y).abs() < 1e-9);
        assert!((in_batch.radius - located.radius).abs() < 1e-9);

        let _ = fs::remove_dir_all(&dir);
    }
}
