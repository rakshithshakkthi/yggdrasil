package com.yggdrasil.personalos.db

import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteProgram
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

class SqliteVault private constructor(private val db: SQLiteDatabase) {

    private data class ActiveInteractiveTx(
        val txId: String,
        val startedAtNanos: Long
    )

    private val lock = ReentrantLock()
    private var activeTx: ActiveInteractiveTx? = null

    companion object {
        private const val INTERACTIVE_TX_TIMEOUT_NANOS = 10_000_000_000L // 10 seconds

        fun open(dbFile: File): SqliteVault {
            dbFile.parentFile?.mkdirs()
            val database = SQLiteDatabase.openOrCreateDatabase(dbFile, null)
            database.enableWriteAheadLogging()
            database.setForeignKeyConstraintsEnabled(true)
            database.rawQuery("PRAGMA synchronous = NORMAL;", null).close()
            database.rawQuery("PRAGMA busy_timeout = 5000;", null).close()
            return SqliteVault(database)
        }
    }

    private fun sweepExpiredTxUnlocked() {
        val current = activeTx ?: return
        if (System.nanoTime() - current.startedAtNanos >= INTERACTIVE_TX_TIMEOUT_NANOS) {
            if (db.inTransaction()) {
                runCatching { db.endTransaction() }
            }
            activeTx = null
        }
    }

    private fun bindParameters(program: SQLiteProgram, params: JSONArray) {
        program.clearBindings()
        for (i in 0 until params.length()) {
            val bindIndex = i + 1
            if (params.isNull(i)) {
                program.bindNull(bindIndex)
                continue
            }
            when (val raw = params.get(i)) {
                is Boolean -> program.bindLong(bindIndex, if (raw) 1L else 0L)
                is Int -> program.bindLong(bindIndex, raw.toLong())
                is Long -> program.bindLong(bindIndex, raw)
                is Float -> program.bindDouble(bindIndex, raw.toDouble())
                is Double -> program.bindDouble(bindIndex, raw)
                is Number -> program.bindDouble(bindIndex, raw.toDouble())
                is String -> program.bindString(bindIndex, raw)
                is JSONArray -> {
                    val bytes = ByteArray(raw.length())
                    for (b in 0 until raw.length()) {
                        bytes[b] = (raw.getInt(b) and 0xFF).toByte()
                    }
                    program.bindBlob(bindIndex, bytes)
                }
                else -> throw IllegalArgumentException("Unsupported SQL parameter type at index $i")
            }
        }
    }

    private fun executeRawQueryUnlocked(sql: String, params: JSONArray): JSONArray {
        val cursor = db.rawQueryWithFactory(
            { _, masterQuery, editTable, query ->
                bindParameters(query, params)
                android.database.sqlite.SQLiteCursor(masterQuery, editTable, query)
            },
            sql,
            emptyArray(),
            ""
        )

        cursor.use { c ->
            val rows = JSONArray()
            val colCount = c.columnCount
            val colNames = Array(colCount) { idx -> c.getColumnName(idx) }

            while (c.moveToNext()) {
                val obj = JSONObject()
                for (col in 0 until colCount) {
                    val name = colNames[col]
                    when (c.getType(col)) {
                        Cursor.FIELD_TYPE_NULL -> obj.put(name, JSONObject.NULL)
                        Cursor.FIELD_TYPE_INTEGER -> obj.put(name, c.getLong(col))
                        Cursor.FIELD_TYPE_FLOAT -> obj.put(name, c.getDouble(col))
                        Cursor.FIELD_TYPE_STRING -> obj.put(name, c.getString(col))
                        Cursor.FIELD_TYPE_BLOB -> {
                            val blob = c.getBlob(col)
                            val arr = JSONArray()
                            for (b in blob) {
                                arr.put(b.toInt() and 0xFF)
                            }
                            obj.put(name, arr)
                        }
                    }
                }
                rows.put(obj)
            }
            return rows
        }
    }

    private fun executeDmlOrDdlUnlocked(sql: String, params: JSONArray): Int {
        val trimmedUpper = sql.trimStart().uppercase()
        val isPragma = trimmedUpper.startsWith("PRAGMA")
        if (isPragma && params.length() == 0) {
            db.rawQuery(sql, null).close()
            return 0
        }
        db.compileStatement(sql).use { stmt ->
            bindParameters(stmt, params)
            return if (
                trimmedUpper.startsWith("INSERT") ||
                trimmedUpper.startsWith("UPDATE") ||
                trimmedUpper.startsWith("DELETE")
            ) {
                stmt.executeUpdateDelete()
            } else {
                stmt.execute()
                0
            }
        }
    }

    fun query(sql: String, params: JSONArray = JSONArray()): JSONArray = lock.withLock {
        sweepExpiredTxUnlocked()
        check(activeTx == null) { "DB_INTERACTIVE_TX_ACTIVE" }
        executeRawQueryUnlocked(sql, params)
    }

    fun executeBatch(statements: JSONArray) = lock.withLock {
        if (statements.length() == 0) return@withLock
        sweepExpiredTxUnlocked()
        check(activeTx == null) { "DB_INTERACTIVE_TX_ACTIVE" }

        db.beginTransactionNonExclusive()
        try {
            for (i in 0 until statements.length()) {
                val item = statements.getJSONObject(i)
                val sql = item.getString("sql")
                val params = item.optJSONArray("params") ?: JSONArray()
                executeDmlOrDdlUnlocked(sql, params)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun txBegin(): String = lock.withLock {
        sweepExpiredTxUnlocked()
        check(activeTx == null) { "DB_TX_ALREADY_OPEN" }
        db.beginTransactionNonExclusive()
        val txId = UUID.randomUUID().toString()
        activeTx = ActiveInteractiveTx(txId = txId, startedAtNanos = System.nanoTime())
        txId
    }

    private fun verifyTxUnlocked(txId: String) {
        sweepExpiredTxUnlocked()
        val current = activeTx
        if (current == null || current.txId != txId) {
            throw IllegalStateException("DB_TX_INVALID_OR_EXPIRED")
        }
    }

    fun txQuery(txId: String, sql: String, params: JSONArray = JSONArray()): JSONArray =
        lock.withLock {
            verifyTxUnlocked(txId)
            executeRawQueryUnlocked(sql, params)
        }

    fun txExecute(txId: String, sql: String, params: JSONArray = JSONArray()): Int =
        lock.withLock {
            verifyTxUnlocked(txId)
            executeDmlOrDdlUnlocked(sql, params)
        }

    fun txCommit(txId: String) = lock.withLock {
        verifyTxUnlocked(txId)
        try {
            db.setTransactionSuccessful()
            db.endTransaction()
        } finally {
            activeTx = null
        }
    }

    fun txRollback(txId: String) = lock.withLock {
        val current = activeTx
        if (current == null || current.txId != txId) {
            throw IllegalStateException("DB_TX_INVALID_OR_EXPIRED")
        }
        try {
            if (db.inTransaction()) {
                db.endTransaction()
            }
        } finally {
            activeTx = null
        }
    }

    fun close() = lock.withLock {
        if (activeTx != null && db.inTransaction()) {
            runCatching { db.endTransaction() }
            activeTx = null
        }
        db.close()
    }
}
