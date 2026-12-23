package com.irosinmobile.responder.overlay

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

internal class LocationHistory(context: Context) : SQLiteOpenHelper(context, "location_history.db", null, 1) {
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE fixes (scope TEXT, ms INTEGER, payload TEXT NOT NULL, PRIMARY KEY(scope, ms))")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

  fun save(scope: String, point: JSONObject) {
    writableDatabase.execSQL("INSERT OR IGNORE INTO fixes VALUES (?, ?, ?)",
      arrayOf(scope, point.getLong("captured_at_ms"), point.toString()))
  }

  fun pending(scope: String) = JSONArray().apply {
    readableDatabase.rawQuery("SELECT payload FROM fixes WHERE scope=? ORDER BY ms LIMIT 120", arrayOf(scope)).use {
      while (it.moveToNext()) put(JSONObject(it.getString(0)))
    }
  }

  fun confirm(scope: String, points: JSONArray) {
    val ids = (0 until points.length()).map { points.getJSONObject(it).getLong("captured_at_ms").toString() }
    writableDatabase.delete("fixes", "scope=? AND ms IN (${ids.joinToString { "?" }})", arrayOf(scope, *ids.toTypedArray()))
  }
}
