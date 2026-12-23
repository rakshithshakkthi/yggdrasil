package com.yggdrasil.personalos.db

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SqliteVaultTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun stmt(sql: String, vararg params: Any?): JSONObject {
        val arr = JSONArray()
        for (p in params) {
            arr.put(p ?: JSONObject.NULL)
        }
        return JSONObject()
            .put("sql", sql)
            .put("params", arr)
    }

    @Test
    fun persistsRecordsAcrossReopenAndEnforcesForeignKeysAndAtomicRollback() {
        val dbFile = tempFolder.newFolder("databases").resolve("yggdrasil.sqlite")

        // 1. Initialize vault, verify PRAGMA foreign_keys = 1, commit atomic hierarchy + oplog
        run {
            val vault = SqliteVault.open(dbFile)
            try {
                val fkRows = vault.query("PRAGMA foreign_keys;")
                assertEquals(1L, fkRows.getJSONObject(0).getLong("foreign_keys"))

                vault.executeBatch(
                    JSONArray()
                        .put(stmt("CREATE TABLE semesters (id TEXT PRIMARY KEY, name TEXT NOT NULL)"))
                        .put(stmt("CREATE TABLE subjects (id TEXT PRIMARY KEY, semester_id TEXT NOT NULL REFERENCES semesters(id), name TEXT NOT NULL)"))
                        .put(stmt("CREATE TABLE sync_changes (op_id TEXT PRIMARY KEY, entity_id TEXT NOT NULL)"))
                )

                vault.executeBatch(
                    JSONArray()
                        .put(stmt("INSERT INTO semesters (id, name) VALUES (?, ?)", "sem-1", "Semester 6"))
                        .put(stmt("INSERT INTO subjects (id, semester_id, name) VALUES (?, ?, ?)", "sub-1", "sem-1", "Compiler Design"))
                        .put(stmt("INSERT INTO sync_changes (op_id, entity_id) VALUES (?, ?)", "op-1", "sub-1"))
                )

                // Batch with FK violation on statement 2 MUST roll back statement 1
                try {
                    vault.executeBatch(
                        JSONArray()
                            .put(stmt("INSERT INTO semesters (id, name) VALUES (?, ?)", "sem-rolled-back", "Should Not Persist"))
                            .put(stmt("INSERT INTO subjects (id, semester_id, name) VALUES (?, ?, ?)", "sub-orphan", "missing-sem", "Orphan"))
                    )
                    fail("Expected foreign key constraint violation to abort batch")
                } catch (_: Exception) {
                    // Expected rollback
                }

                // Interactive transaction rollback check
                val txId = vault.txBegin()
                val affected = vault.txExecute(
                    txId,
                    "INSERT INTO semesters (id, name) VALUES (?, ?)",
                    JSONArray().put("sem-itx").put("Interactive Rollback")
                )
                assertEquals(1, affected)
                vault.txRollback(txId)
            } finally {
                vault.close()
            }
        }

        // 2. Re-open on-disk SQLite file and verify survival of committed data and absence of rolled-back rows
        run {
            val reopened = SqliteVault.open(dbFile)
            try {
                assertTrue(dbFile.exists())
                val sems = reopened.query("SELECT id, name FROM semesters ORDER BY id ASC")
                assertEquals(1, sems.length())
                assertEquals("sem-1", sems.getJSONObject(0).getString("id"))
                assertEquals("Semester 6", sems.getJSONObject(0).getString("name"))

                val ops = reopened.query("SELECT op_id FROM sync_changes")
                assertEquals(1, ops.length())
            } finally {
                reopened.close()
            }
        }
    }
}
