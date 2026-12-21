package ie.bdtrading.boss

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant

/**
 * Reminders ring on the phone like an alarm, at the exact time, even if the app is closed.
 * The list comes from the office PC; each time the app or the background check sees it, alarms are re-synced.
 */
object Alarms {
    const val CHANNEL = "boss_alarm"
    const val EXTRA_ID = "reminder_id"
    const val EXTRA_TEXT = "reminder_text"
    const val ACTION_FIRE = "ie.bdtrading.boss.REMINDER"
    const val ACTION_DONE = "ie.bdtrading.boss.REMINDER_DONE"
    const val ACTION_SNOOZE = "ie.bdtrading.boss.REMINDER_SNOOZE"

    fun createChannel(context: Context) {
        val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val ch = NotificationChannel(CHANNEL, "Reminder alarms", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Rings when a reminder is due"
            setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 300, 600, 300, 600)
        }
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
    }

    private fun pending(context: Context, id: Long, text: String): PendingIntent {
        val i = Intent(context, ReminderReceiver::class.java).setAction(ACTION_FIRE).putExtra(EXTRA_ID, id).putExtra(EXTRA_TEXT, text)
        return PendingIntent.getBroadcast(context, (id % Int.MAX_VALUE).toInt(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    fun canExact(context: Context): Boolean {
        val am = context.getSystemService(AlarmManager::class.java)
        return Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
    }

    fun schedule(context: Context, id: Long, text: String, at: Long) {
        val am = context.getSystemService(AlarmManager::class.java)
        val pi = pending(context, id, text)
        try {
            if (canExact(context)) {
                val show = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java).putExtra(Notify.EXTRA_SCREEN, "reminders"),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                am.setAlarmClock(AlarmManager.AlarmClockInfo(at, show), pi)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            }
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    fun cancel(context: Context, id: Long) {
        context.getSystemService(AlarmManager::class.java).cancel(pending(context, id, ""))
    }

    /** Makes the phone's alarms match the reminders on the office PC. */
    fun sync(context: Context, reminders: List<JsonElement>) {
        val now = System.currentTimeMillis()
        val want = HashMap<Long, Pair<Long, String>>()
        for (r in reminders) {
            if (r.str("status").let { it.isNotEmpty() && it != "scheduled" }) continue
            val id = r.long("id"); if (id <= 0) continue
            val at = runCatching { Instant.parse(r.str("due_at")).toEpochMilli() }.getOrNull() ?: continue
            if (at <= now - 60_000) continue
            want[id] = at to r.str("text")
        }
        val had = Store.alarms
        for (id in had.keys - want.keys) cancel(context, id)
        for ((id, v) in want) if (had[id] != v.first) schedule(context, id, v.second, v.first)
        Store.alarms = want.mapValues { it.value.first }
    }

    suspend fun refresh(context: Context) {
        runCatching { sync(context, Api.get("/api/reminders").list()) }
    }
}

/** Rings the reminder, and handles its Done / Snooze buttons. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Store.init(context)
        val id = intent.getLongExtra(Alarms.EXTRA_ID, -1)
        val text = intent.getStringExtra(Alarms.EXTRA_TEXT).orEmpty()
        val notifId = 1000 + (id % 100000).toInt()
        when (intent.action) {
            Alarms.ACTION_FIRE -> {
                if (!Notify.allowed(context)) return
                fun action(a: String, code: Int) = PendingIntent.getBroadcast(context, notifId * 10 + code,
                    Intent(context, ReminderReceiver::class.java).setAction(a).putExtra(Alarms.EXTRA_ID, id).putExtra(Alarms.EXTRA_TEXT, text),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                val open = PendingIntent.getActivity(context, notifId, Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra(Notify.EXTRA_SCREEN, "reminders"),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                val n = NotificationCompat.Builder(context, Alarms.CHANNEL)
                    .setSmallIcon(R.drawable.ic_notify).setColor(0xFF6D4AE0.toInt())
                    .setContentTitle("⏰ Reminder").setContentText(text.ifBlank { "Reminder" })
                    .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                    .setCategory(NotificationCompat.CATEGORY_ALARM).setPriority(NotificationCompat.PRIORITY_MAX)
                    .setContentIntent(open).setAutoCancel(true)
                    .addAction(0, "Done", action(Alarms.ACTION_DONE, 1))
                    .addAction(0, "Snooze 10 min", action(Alarms.ACTION_SNOOZE, 2))
                    .build()
                try { NotificationManagerCompat.from(context).notify(notifId, n) } catch (_: SecurityException) { }
                Store.alarms = Store.alarms - id
                Store.markReminder(id)
            }
            Alarms.ACTION_DONE, Alarms.ACTION_SNOOZE -> {
                NotificationManagerCompat.from(context).cancel(notifId)
                val snooze = intent.action == Alarms.ACTION_SNOOZE
                if (snooze) {
                    val at = System.currentTimeMillis() + 10 * 60_000
                    Alarms.schedule(context, id, text, at)
                    Store.alarms = Store.alarms + (id to at)
                }
                val done = goAsync()
                CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
                    try {
                        if (snooze) Api.post("/api/reminders/$id/snooze", buildJsonObject { put("minutes", 10) })
                        else Api.post("/api/reminders/$id/done")
                    } catch (_: Exception) { /* office PC not reachable: the phone alarm still works */ }
                    finally { done.finish() }
                }
            }
        }
    }
}

/** After the phone restarts, alarms are gone: fetch the reminders again and set them. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED") return
        Store.init(context)
        Store.alarms = emptyMap()
        WorkManager.getInstance(context).enqueue(OneTimeWorkRequestBuilder<CheckWorker>().build())
    }
}
