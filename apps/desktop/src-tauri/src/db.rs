use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Number as JsonNumber, Value as JsonValue};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use uuid::Uuid;

const INTERACTIVE_TX_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SqlStatementInput {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<JsonValue>,
}

struct ActiveInteractiveTx {
    tx_id: String,
    started_at: Instant,
}

struct VaultInner {
    conn: Connection,
    active_tx: Option<ActiveInteractiveTx>,
}

pub struct SqliteVault {
    inner: Mutex<VaultInner>,
}

fn json_to_sql_value(value: &JsonValue) -> Result<SqlValue, String> {
    match value {
        JsonValue::Null => Ok(SqlValue::Null),
        JsonValue::Bool(b) => Ok(SqlValue::Integer(if *b { 1 } else { 0 })),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                Ok(SqlValue::Integer(i))
            } else if let Some(f) = n.as_f64() {
                Ok(SqlValue::Real(f))
            } else {
                Err("Unsupported numeric parameter value".to_string())
            }
        }
        JsonValue::String(s) => Ok(SqlValue::Text(s.clone())),
        JsonValue::Array(arr) => {
            let mut bytes = Vec::with_capacity(arr.len());
            for item in arr {
                let byte = item
                    .as_u64()
                    .and_then(|v| u8::try_from(v).ok())
                    .ok_or_else(|| "Blob array parameter must contain 0..255 byte integers".to_string())?;
                bytes.push(byte);
            }
            Ok(SqlValue::Blob(bytes))
        }
        JsonValue::Object(_) => Err("Object SQL parameters must be serialized to JSON text first".to_string()),
    }
}

fn convert_params(params: &[JsonValue]) -> Result<Vec<SqlValue>, String> {
    params.iter().map(json_to_sql_value).collect()
}

fn value_ref_to_json(val: ValueRef<'_>) -> JsonValue {
    match val {
        ValueRef::Null => JsonValue::Null,
        ValueRef::Integer(i) => JsonValue::Number(JsonNumber::from(i)),
        ValueRef::Real(f) => JsonNumber::from_f64(f)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        ValueRef::Text(bytes) => JsonValue::String(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(bytes) => {
            JsonValue::Array(bytes.iter().map(|b| JsonValue::Number((*b).into())).collect())
        }
    }
}

fn execute_query_on_conn(
    conn: &Connection,
    sql: &str,
    params: &[JsonValue],
) -> Result<Vec<JsonMap<String, JsonValue>>, String> {
    let sql_params = convert_params(params)?;
    let mut stmt = conn
        .prepare(sql)
        .map_err(|_| "DB_PREPARE_FAILED".to_string())?;
    let col_names: Vec<String> = stmt
        .column_names()
        .into_iter()
        .map(std::borrow::ToOwned::to_owned)
        .collect();

    let mut rows = stmt
        .query(params_from_iter(sql_params.iter()))
        .map_err(|_| "DB_QUERY_FAILED".to_string())?;

    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|_| "DB_ROW_FETCH_FAILED".to_string())? {
        let mut map = JsonMap::with_capacity(col_names.len());
        for (idx, name) in col_names.iter().enumerate() {
            let vref = row
                .get_ref(idx)
                .map_err(|_| "DB_COLUMN_READ_FAILED".to_string())?;
            map.insert(name.clone(), value_ref_to_json(vref));
        }
        out.push(map);
    }
    Ok(out)
}

impl SqliteVault {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        let conn = Connection::open(db_path).map_err(|_| "DB_OPEN_FAILED".to_string())?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 5000;",
        )
        .map_err(|_| "DB_PRAGMA_INIT_FAILED".to_string())?;

        Ok(Self {
            inner: Mutex::new(VaultInner {
                conn,
                active_tx: None,
            }),
        })
    }

    fn sweep_expired_tx(inner: &mut VaultInner) {
        if let Some(active) = &inner.active_tx {
            if active.started_at.elapsed() >= INTERACTIVE_TX_TIMEOUT {
                let _ = inner.conn.execute_batch("ROLLBACK;");
                inner.active_tx = None;
            }
        }
    }

    pub fn query(
        &self,
        sql: &str,
        params: &[JsonValue],
    ) -> Result<Vec<JsonMap<String, JsonValue>>, String> {
        let mut guard = self.inner.lock().map_err(|_| "DB_LOCK_POISONED".to_string())?;
        Self::sweep_expired_tx(&mut guard);
        if guard.active_tx.is_some() {
            return Err("DB_INTERACTIVE_TX_ACTIVE".to_string());
        }
        execute_query_on_conn(&guard.conn, sql, params)
    }

    pub fn execute_batch(&self, statements: &[SqlStatementInput]) -> Result<(), String> {
        if statements.is_empty() {
            return Ok(());
        }
        let mut guard = self.inner.lock().map_err(|_| "DB_LOCK_POISONED".to_string())?;
        Self::sweep_expired_tx(&mut guard);
        if guard.active_tx.is_some() {
            return Err("DB_INTERACTIVE_TX_ACTIVE".to_string());
        }

        let tx = guard
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| "DB_TX_BEGIN_FAILED".to_string())?;

        for item in statements {
            let sql_params = convert_params(&item.params)?;
            tx.execute(&item.sql, params_from_iter(sql_params.iter()))
                .map_err(|_| "DB_BATCH_STMT_FAILED".to_string())?;
        }

        tx.commit().map_err(|_| "DB_TX_COMMIT_FAILED".to_string())
    }

    pub fn tx_begin(&self) -> Result<String, String> {
        let mut guard = self.inner.lock().map_err(|_| "DB_LOCK_POISONED".to_string())?;
        Self::sweep_expired_tx(&mut guard);
        if guard.active_tx.is_some() {
            return Err("DB_TX_ALREADY_OPEN".to_string());
        }
        guard
            .conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION;")
            .map_err(|_| "DB_TX_BEGIN_FAILED".to_string())?;
        let tx_id = Uuid::new_v4().to_string();
        guard.active_tx = Some(ActiveInteractiveTx {
            tx_id: tx_id.clone(),
            started_at: Instant::now(),
        });
        Ok(tx_id)
    }

    fn verify_tx<'a>(inner: &'a mut VaultInner, tx_id: &str) -> Result<&'a mut Connection, String> {
        Self::sweep_expired_tx(inner);
        match &inner.active_tx {
            Some(active) if active.tx_id == tx_id => Ok(&mut inner.conn),
            _ => Err("DB_TX_INVALID_OR_EXPIRED".to_string()),
        }
    }

    pub fn tx_query(
        &self,
        tx_id: &str,
        sql: &str,
        params: &[JsonValue],
    ) -> Result<Vec<JsonMap<String, JsonValue>>, String> {
        let mut guard = self.inner.lock().map_err(|_| "DB_LOCK_POISONED".to_string())?;
        let conn = Self::verify_tx(&mut guard, tx_id)?;
        execute_query_on_conn(conn, sql, params)
    }

    pub fn tx_execute(
        &self,
        tx_id: &str,
        sql: &str,
        params: &[JsonValue],
    ) -> Result<usize, String> {
        let mut guard = self.inner.lock().map_err(|_| "DB_LOCK_POISONED".to_string())?;
        let conn = Self::verify_tx(&mut guard, tx_id)?;
        let sql_params = convert_params(params)?;
        conn.execute(sql, params_from_iter(sql_params.iter()))
            .map_err(|_| "DB_TX_STMT_FAILED".to_string())
    }

    pub fn tx_commit(&self, tx_id: &str) -> Result<(), String> {
        let mut guard = self.inner.lock().map_err(|_| "DB_LOCK_POISONED".to_string())?;
        let _ = Self::verify_tx(&mut guard, tx_id)?;
        let res = guard
            .conn
            .execute_batch("COMMIT;")
            .map_err(|_| "DB_TX_COMMIT_FAILED".to_string());
        guard.active_tx = None;
        res
    }

    pub fn tx_rollback(&self, tx_id: &str) -> Result<(), String> {
        let mut guard = self.inner.lock().map_err(|_| "DB_LOCK_POISONED".to_string())?;
        if let Some(active) = &guard.active_tx {
            if active.tx_id == tx_id {
                let _ = guard.conn.execute_batch("ROLLBACK;");
                guard.active_tx = None;
                return Ok(());
            }
        }
        Err("DB_TX_INVALID_OR_EXPIRED".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn persists_records_in_wal_mode_across_reopen_and_enforces_foreign_keys_and_atomic_rollback() {
        let dir = tempdir().expect("create temp dir");
        let db_file = dir.path().join("yggdrasil_macos_test.sqlite");

        // 1. Open vault, verify WAL & FK pragmas, create parent+child tables + oplog
        {
            let vault = SqliteVault::open(&db_file).expect("open vault");
            let fk_rows = vault.query("PRAGMA foreign_keys;", &[]).expect("pragma fk");
            assert_eq!(fk_rows[0].get("foreign_keys"), Some(&json!(1)));

            let journal_rows = vault
                .query("PRAGMA journal_mode;", &[])
                .expect("pragma journal");
            assert_eq!(journal_rows[0].get("journal_mode"), Some(&json!("wal")));

            vault
                .execute_batch(&[
                    SqlStatementInput {
                        sql: "CREATE TABLE semesters (id TEXT PRIMARY KEY, name TEXT NOT NULL)".into(),
                        params: vec![],
                    },
                    SqlStatementInput {
                        sql: "CREATE TABLE subjects (id TEXT PRIMARY KEY, semester_id TEXT NOT NULL REFERENCES semesters(id), name TEXT NOT NULL)".into(),
                        params: vec![],
                    },
                    SqlStatementInput {
                        sql: "CREATE TABLE sync_changes (op_id TEXT PRIMARY KEY, entity_id TEXT NOT NULL)".into(),
                        params: vec![],
                    },
                ])
                .expect("create schema");

            // Atomic insert of semester + subject + sync_changes
            vault
                .execute_batch(&[
                    SqlStatementInput {
                        sql: "INSERT INTO semesters (id, name) VALUES (?1, ?2)".into(),
                        params: vec![json!("sem-1"), json!("Semester 6")],
                    },
                    SqlStatementInput {
                        sql: "INSERT INTO subjects (id, semester_id, name) VALUES (?1, ?2, ?3)".into(),
                        params: vec![json!("sub-1"), json!("sem-1"), json!("Operating Systems")],
                    },
                    SqlStatementInput {
                        sql: "INSERT INTO sync_changes (op_id, entity_id) VALUES (?1, ?2)".into(),
                        params: vec![json!("op-1"), json!("sub-1")],
                    },
                ])
                .expect("insert valid hierarchy");

            // Attempt batch where statement 1 inserts sem-2 and statement 2 violates FK -> entire batch MUST roll back
            let failed_batch = vault.execute_batch(&[
                SqlStatementInput {
                    sql: "INSERT INTO semesters (id, name) VALUES (?1, ?2)".into(),
                    params: vec![json!("sem-should-rollback"), json!("Broken Batch")],
                },
                SqlStatementInput {
                    sql: "INSERT INTO subjects (id, semester_id, name) VALUES (?1, ?2, ?3)".into(),
                    params: vec![json!("sub-bad"), json!("nonexistent-semester"), json!("Orphan")],
                },
            ]);
            assert!(failed_batch.is_err());

            // Interactive transaction rollback verification
            let tx_id = vault.tx_begin().expect("begin interactive tx");
            vault
                .tx_execute(
                    &tx_id,
                    "INSERT INTO semesters (id, name) VALUES (?1, ?2)",
                    &[json!("sem-itx"), json!("Rolled Back Sem")],
                )
                .expect("insert in tx");
            vault.tx_rollback(&tx_id).expect("rollback interactive tx");
        }

        // 2. Re-open from disk and verify sem-1 survived while sem-should-rollback and sem-itx did not!
        {
            let reopened = SqliteVault::open(&db_file).expect("reopen vault");
            let sems = reopened
                .query("SELECT id, name FROM semesters ORDER BY id ASC", &[])
                .expect("select semesters");
            assert_eq!(sems.len(), 1);
            assert_eq!(sems[0].get("id"), Some(&json!("sem-1")));
            assert_eq!(sems[0].get("name"), Some(&json!("Semester 6")));

            let ops = reopened
                .query("SELECT op_id FROM sync_changes", &[])
                .expect("select sync_changes");
            assert_eq!(ops.len(), 1);
        }
    }
}
