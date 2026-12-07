mod external_apis;
mod genomics;
mod lm_studio;
mod storage;
mod tts;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(tts::TtsPlayerState::default())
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
            external_apis::get_taxon_silhouette,
            external_apis::resolve_taxon_metadata,
            external_apis::list_cached_conservation,
            external_apis::get_fossil_occurrences,
            external_apis::get_molecular_sequence,
            external_apis::put_molecular_sequence,
            genomics::compare_molecular_markers,
            genomics::import_fasta_sequences,
            genomics::list_seeded_markers,
            tts::tts_speak,
            tts::tts_stop,
            tts::tts_test_voice
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
