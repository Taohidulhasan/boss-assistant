package ie.bdtrading.boss

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Every 15 minutes: asks the office PC what's new and shows a notification. */
class CheckWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        if (!Store.loggedIn) return Result.success()
        return try {
            checkNow(applicationContext)
            Result.success()
        } catch (e: ApiException) {
            Result.success() // offline or logged out: try again next time
        } catch (e: Exception) {
            Result.retry()
        }
    }

    companion object {
        fun schedule(context: Context) {
            val req = PeriodicWorkRequestBuilder<CheckWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork("check", ExistingPeriodicWorkPolicy.KEEP, req)
        }

        suspend fun checkNow(context: Context) {
            val home = Api.get("/api/home")
            fun ring(key: String, count: Int, id: Int, title: (Int) -> String, screen: String) {
                val before = Store.lastCount(key)
                if (count > before) Notify.show(context, id, title(count - before), "Tap to open.", screen)
                Store.setLastCount(key, count)
            }
            ring("whatsapp", home.int("whatsapp"), 1, { n -> "$n new WhatsApp request${if (n > 1) "s" else ""}" }, "whatsapp")
            ring("email", home.int("email"), 2, { n -> "$n new email${if (n > 1) "s" else ""} with a reply ready" }, "email")

            // Reminders: set real phone alarms for each one (they ring by themselves at the right time).
            Alarms.sync(context, Api.get("/api/reminders").list())

            // Every new email gets its own notification with Claude's one-line summary.
            val emails = Api.get("/api/messages").list().filter { it.str("channel") != "whatsapp" }
            val newest = emails.maxOfOrNull { it.long("id") } ?: 0
            val seen = Store.lastEmailId
            if (seen >= 0) {
                emails.filter { it.long("id") > seen }.sortedBy { it.long("id") }.takeLast(5).forEach { m ->
                    val who = m.str("from_name").ifBlank { m.str("from_addr") }
                    val summary = m.obj("analysis").str("summary").ifBlank { m.str("subject") }
                    Notify.show(context, 5000 + (m.long("id") % 100000).toInt(), "✉️ $who", summary, "email")
                }
            }
            if (newest > seen) Store.lastEmailId = newest
        }
    }
}
