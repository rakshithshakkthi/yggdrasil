pub mod db;
pub mod identity_net;

use db::{SqlStatementInput, SqliteVault};
use identity_net::{
    detect_private_lan_ipv4, discover_mdns_peers, load_or_create_keychain_identity,
    DeviceIdentityPublic, DiscoveredPeerInfo,
};
use serde_json::{Map as JsonMap, Value as JsonValue};
use tauri::{Manager, State};

#[tauri::command]
fn ygg_db_query(
    vault: State<'_, SqliteVault>,
    sql: String,
    params: Vec<JsonValue>,
) -> Result<Vec<JsonMap<String, JsonValue>>, String> {
    vault.query(&sql, &params)
}

#[tauri::command]
fn ygg_db_execute_batch(
    vault: State<'_, SqliteVault>,
    statements: Vec<SqlStatementInput>,
) -> Result<(), String> {
    vault.execute_batch(&statements)
}

#[tauri::command]
fn ygg_db_tx_begin(vault: State<'_, SqliteVault>) -> Result<String, String> {
    vault.tx_begin()
}

#[tauri::command]
fn ygg_db_tx_query(
    vault: State<'_, SqliteVault>,
    tx_id: String,
    sql: String,
    params: Vec<JsonValue>,
) -> Result<Vec<JsonMap<String, JsonValue>>, String> {
    vault.tx_query(&tx_id, &sql, &params)
}

#[tauri::command]
fn ygg_db_tx_execute(
    vault: State<'_, SqliteVault>,
    tx_id: String,
    sql: String,
    params: Vec<JsonValue>,
) -> Result<usize, String> {
    vault.tx_execute(&tx_id, &sql, &params)
}

#[tauri::command]
fn ygg_db_tx_commit(vault: State<'_, SqliteVault>, tx_id: String) -> Result<(), String> {
    vault.tx_commit(&tx_id)
}

#[tauri::command]
fn ygg_db_tx_rollback(vault: State<'_, SqliteVault>, tx_id: String) -> Result<(), String> {
    vault.tx_rollback(&tx_id)
}

#[tauri::command]
fn ygg_net_ensure_identity(device_id: String) -> Result<DeviceIdentityPublic, String> {
    let material = load_or_create_keychain_identity(&device_id)?;
    Ok(DeviceIdentityPublic {
        device_id: material.device_id,
        cert_pem: material.cert_pem,
        cert_fingerprint_sha256: material.cert_fingerprint_sha256,
    })
}

#[tauri::command]
fn ygg_net_get_lan_ip() -> Option<String> {
    detect_private_lan_ipv4()
}

#[tauri::command]
fn ygg_net_discover_mdns(timeout_ms: Option<u64>) -> Result<Vec<DiscoveredPeerInfo>, String> {
    discover_mdns_peers(timeout_ms.unwrap_or(1500))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|_| "Failed to resolve macOS application data directory")?;
            std::fs::create_dir_all(&app_data_dir)
                .map_err(|_| "Failed to create macOS application data directory")?;
            let db_path = app_data_dir.join("yggdrasil.sqlite");
            let vault = SqliteVault::open(&db_path)
                .map_err(|_| "Failed to open local Yggdrasil SQLite vault")?;
            app.manage(vault);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ygg_db_query,
            ygg_db_execute_batch,
            ygg_db_tx_begin,
            ygg_db_tx_query,
            ygg_db_tx_execute,
            ygg_db_tx_commit,
            ygg_db_tx_rollback,
            ygg_net_ensure_identity,
            ygg_net_get_lan_ip,
            ygg_net_discover_mdns,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Yggdrasil desktop application");
}
