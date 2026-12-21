package ie.bdtrading.boss

import android.content.Context
import android.content.SharedPreferences

/** Server address and login token, kept on the phone. */
object Store {
    private lateinit var prefs: SharedPreferences

    fun init(context: Context) {
        prefs = context.getSharedPreferences("boss", Context.MODE_PRIVATE)
    }

    var serverUrl: String
        get() = prefs.getString("server", "") ?: ""
        set(v) = prefs.edit().putString("server", normaliseUrl(v)).apply()

    var token: String
        get() = prefs.getString("token", "") ?: ""
        set(v) = prefs.edit().putString("token", v).apply()

    /** Counts already notified, so the same item doesn't ring twice. */
    fun lastCount(key: String): Int = prefs.getInt("count_$key", 0)
    fun setLastCount(key: String, v: Int) = prefs.edit().putInt("count_$key", v).apply()
    fun notifiedReminder(id: Long): Boolean = prefs.getBoolean("rem_$id", false)
    fun markReminder(id: Long) = prefs.edit().putBoolean("rem_$id", true).apply()

    /** Reminder ids that have a phone alarm set, with their due time, so changed or deleted ones can be cancelled. */
    var alarms: Map<Long, Long>
        get() = (prefs.getStringSet("alarms", emptySet()) ?: emptySet()).mapNotNull { e ->
            val (a, b) = e.split("@").let { if (it.size == 2) it else return@mapNotNull null }
            a.toLongOrNull()?.let { id -> b.toLongOrNull()?.let { id to it } }
        }.toMap()
        set(v) = prefs.edit().putStringSet("alarms", v.map { "${it.key}@${it.value}" }.toSet()).apply()

    /** Newest email already announced, so each email notifies once. */
    var lastEmailId: Long
        get() = prefs.getLong("last_email_id", -1)
        set(v) = prefs.edit().putLong("last_email_id", v).apply()

    val loggedIn: Boolean get() = serverUrl.isNotBlank() && token.isNotBlank()

    fun logout() = prefs.edit().remove("token").apply()

    fun normaliseUrl(raw: String): String {
        var u = raw.trim().trimEnd('/')
        if (u.isEmpty()) return u
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "http://$u"
        return u
    }
}
