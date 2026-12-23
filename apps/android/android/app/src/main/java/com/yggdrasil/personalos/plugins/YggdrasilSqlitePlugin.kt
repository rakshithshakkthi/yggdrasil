package com.yggdrasil.personalos.plugins

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.yggdrasil.personalos.db.SqliteVault
import org.json.JSONArray

@CapacitorPlugin(name = "YggdrasilSqlite")
class YggdrasilSqlitePlugin : Plugin() {

    private lateinit var vault: SqliteVault

    override fun load() {
        super.load()
        val dbFile = context.getDatabasePath("yggdrasil.sqlite")
        vault = SqliteVault.open(dbFile)
    }

    @PluginMethod
    fun query(call: PluginCall) {
        val sql = call.getString("sql")
        if (sql.isNullOrBlank()) {
            call.reject("SQL query string is required", "ANDROID_SQL_EMPTY")
            return
        }
        val params = call.getArray("params") ?: JSArray()
        try {
            val rows = vault.query(sql, JSONArray(params.toString()))
            val ret = JSObject()
            ret.put("rows", JSArray(rows.toString()))
            call.resolve(ret)
        } catch (_: Exception) {
            call.reject("SQLite query failed", "ANDROID_QUERY_FAILED")
        }
    }

    @PluginMethod
    fun executeBatch(call: PluginCall) {
        val statements = call.getArray("statements")
        if (statements == null) {
            call.reject("Batch statements array is required", "ANDROID_BATCH_EMPTY")
            return
        }
        try {
            vault.executeBatch(JSONArray(statements.toString()))
            call.resolve()
        } catch (_: Exception) {
            call.reject("SQLite batch transaction rolled back", "ANDROID_BATCH_ROLLBACK")
        }
    }

    @PluginMethod
    fun txBegin(call: PluginCall) {
        try {
            val txId = vault.txBegin()
            val ret = JSObject()
            ret.put("txId", txId)
            call.resolve(ret)
        } catch (_: Exception) {
            call.reject("Could not start interactive transaction", "ANDROID_TX_BEGIN_FAILED")
        }
    }

    @PluginMethod
    fun txQuery(call: PluginCall) {
        val txId = call.getString("txId")
        val sql = call.getString("sql")
        if (txId.isNullOrBlank() || sql.isNullOrBlank()) {
            call.reject("txId and sql are required", "ANDROID_TX_ARGS_INVALID")
            return
        }
        val params = call.getArray("params") ?: JSArray()
        try {
            val rows = vault.txQuery(txId, sql, JSONArray(params.toString()))
            val ret = JSObject()
            ret.put("rows", JSArray(rows.toString()))
            call.resolve(ret)
        } catch (_: Exception) {
            call.reject("Interactive transaction query failed", "ANDROID_TX_QUERY_FAILED")
        }
    }

    @PluginMethod
    fun txExecute(call: PluginCall) {
        val txId = call.getString("txId")
        val sql = call.getString("sql")
        if (txId.isNullOrBlank() || sql.isNullOrBlank()) {
            call.reject("txId and sql are required", "ANDROID_TX_ARGS_INVALID")
            return
        }
        val params = call.getArray("params") ?: JSArray()
        try {
            val affected = vault.txExecute(txId, sql, JSONArray(params.toString()))
            val ret = JSObject()
            ret.put("rowsAffected", affected)
            call.resolve(ret)
        } catch (_: Exception) {
            call.reject("Interactive transaction write failed", "ANDROID_TX_EXEC_FAILED")
        }
    }

    @PluginMethod
    fun txCommit(call: PluginCall) {
        val txId = call.getString("txId")
        if (txId.isNullOrBlank()) {
            call.reject("txId is required", "ANDROID_TX_ARGS_INVALID")
            return
        }
        try {
            vault.txCommit(txId)
            call.resolve()
        } catch (_: Exception) {
            call.reject("Interactive transaction commit failed", "ANDROID_TX_COMMIT_FAILED")
        }
    }

    @PluginMethod
    fun txRollback(call: PluginCall) {
        val txId = call.getString("txId")
        if (txId.isNullOrBlank()) {
            call.reject("txId is required", "ANDROID_TX_ARGS_INVALID")
            return
        }
        try {
            vault.txRollback(txId)
            call.resolve()
        } catch (_: Exception) {
            call.reject("Interactive transaction rollback failed", "ANDROID_TX_ROLLBACK_FAILED")
        }
    }

    override fun handleOnDestroy() {
        if (::vault.isInitialized) {
            runCatching { vault.close() }
        }
        super.handleOnDestroy()
    }
}
