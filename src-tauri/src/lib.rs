mod lm_studio;
mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            lm_studio::lm_health_check,
            lm_studio::lm_chat_stream,
            lm_studio::lm_expand_clade,
            storage::load_config,
            storage::save_config,
            storage::load_custom_species,
            storage::save_custom_species
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
