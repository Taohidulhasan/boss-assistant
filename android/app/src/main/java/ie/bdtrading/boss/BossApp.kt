package ie.bdtrading.boss

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager

class BossApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Store.init(this)
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(Notify.CHANNEL, "Requests and reminders", NotificationManager.IMPORTANCE_HIGH)
                .apply { description = "New WhatsApp and email requests, reminders and calls to make" }
        )
        Alarms.createChannel(this)
        CheckWorker.schedule(this)
    }
}
