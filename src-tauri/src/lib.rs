pub mod external_apis;
pub mod genomics;
pub mod lm_studio;
pub mod lod;
pub mod mcp_server;
pub mod pack_builder;
pub mod storage;
pub mod tts;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(tts::TtsPlayerState::default())
        .manage(storage::TaxonomyPackState::default())
        .manage(mcp_server::McpServerState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            if let Ok(cfg_path) = storage::config_file_path(&handle) {
                if let Ok(cfg) = storage::read_config_from_path(&cfg_path) {
                    if cfg.mcp_enabled {
                        let port = cfg.mcp_port;
                        tauri::async_runtime::spawn(async move {
                            let mcp_state = handle.state::<mcp_server::McpServerState>();
                            let _ = mcp_server::start_mcp_server_inner(&handle, &mcp_state, port)
                                .await;
                        });
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            lm_studio::lm_health_check,
            lm_studio::lm_chat_stream,
            lm_studio::lm_expand_clade,
            lm_studio::lm_simulate_sandbox,
            storage::load_config,
            storage::save_config,
            storage::load_custom_species,
            storage::save_custom_species,
            storage::list_workspaces,
            storage::save_workspace,
            storage::rename_workspace,
            storage::load_workspace,
            storage::delete_workspace,
            storage::save_field_note,
            storage::load_field_note,
            storage::list_field_notes,
            storage::search_taxa_fts,
            storage::get_taxon_lineage,
            storage::get_taxon_mrca,
            storage::get_taxon_children,
            storage::get_taxon_by_name,
            storage::get_active_pack_info,
            storage::pick_specimen_file,
            storage::import_local_specimen,
            storage::save_dropped_specimen_bytes,
            storage::save_challenge_score,
            storage::list_challenge_scores,
            storage::get_random_challenge_taxa,
            storage::detect_ffmpeg,
            storage::save_video_recording,
            pack_builder::list_installed_packs,
            pack_builder::switch_active_pack,
            pack_builder::delete_pack,
            pack_builder::cancel_pack_build,
            pack_builder::pick_pack_file,
            pack_builder::import_pack_file,
            pack_builder::build_full_life_pack,
            pack_builder::merge_pbdb_fossil_pack,
            lod::query_lod_viewport,
            lod::locate_taxon_world_coords,
            external_apis::get_taxon_silhouette,
            external_apis::resolve_taxon_metadata,
            external_apis::list_cached_conservation,
            external_apis::get_fossil_occurrences,
            external_apis::get_molecular_sequence,
            external_apis::put_molecular_sequence,
            external_apis::fetch_taxon_specimen,
            external_apis::get_inaturalist_media,
            external_apis::get_taxon_bioacoustics,
            genomics::compare_molecular_markers,
            genomics::import_fasta_sequences,
            genomics::list_seeded_markers,
            tts::tts_speak,
            tts::tts_stop,
            tts::tts_test_voice,
            tts::tts_synthesize_wav_base64,
            mcp_server::mcp_start,
            mcp_server::mcp_stop,
            mcp_server::mcp_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
