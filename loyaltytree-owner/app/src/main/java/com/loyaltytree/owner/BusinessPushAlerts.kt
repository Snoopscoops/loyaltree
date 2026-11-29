package com.loyaltytree.owner

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.util.UUID

internal object BusinessPushAlerts {
    const val OPEN = "business_notifications"
    const val BUSINESS = "lt_notification_business"
    private const val CHAT = "lt_support_chat_v1"
    private const val RECAP = "lt_weekly_recap_v1"

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        val chat = NotificationChannel(CHAT, "Support chat", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Replies from the LoyaltyTree team."
            lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
            setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), attributes)
        }
        val recap = NotificationChannel(RECAP, "Weekly business recaps", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "New weekly recap availability."
            lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
            setSound(null, null)
        }
        manager.createNotificationChannels(listOf(chat, recap))
    }

    @android.annotation.SuppressLint("MissingPermission")
    fun receive(context: Context, data: Map<String, String>) {
        val type = data["type"]
        if (type !in setOf("support_message", "weekly_recap") || data["audience"] != "merchant") return
        val session = OrderPush.session(context) ?: return
        if (session.isStaff || session.role != "owner" || data["business"] != session.slug) return
        val event = runCatching { UUID.fromString(data["event_id"]) }.getOrNull() ?: return
        if (!OrderAlerts.canNotify(context)) return
        val key = "seenBusinessEvents:${session.slug}"
        if (event.toString() !in OrderAlerts.claim(context, key, listOf(event.toString()), false)) return
        ensureChannels(context)
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        launch.putExtra(OrderAlerts.EXTRA_OPEN, OPEN)
        launch.putExtra(BUSINESS, session.slug)
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pending = PendingIntent.getActivity(context, event.hashCode(), launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val channel = if (type == "support_message") CHAT else RECAP
        val notification = NotificationCompat.Builder(context, channel)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle("LoyaltyTree")
            .setContentText(if (type == "support_message") "New support message" else "Your weekly recap is ready")
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(NotificationCompat.Builder(context, channel).setSmallIcon(android.R.drawable.ic_popup_reminder)
                .setContentTitle("LoyaltyTree").setContentText("New notification").build())
            .setAutoCancel(true).setOnlyAlertOnce(true).setContentIntent(pending)
        if (Build.VERSION.SDK_INT < 26 && type == "support_message") {
            notification.setPriority(NotificationCompat.PRIORITY_HIGH)
            notification.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
        }
        runCatching { NotificationManagerCompat.from(context).notify("lt-business",event.hashCode(),notification.build()) }
    }
}
