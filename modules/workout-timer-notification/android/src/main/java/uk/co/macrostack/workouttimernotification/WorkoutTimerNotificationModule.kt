package uk.co.macrostack.workouttimernotification

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Locale

class WorkoutTimerNotificationModule : Module() {
  companion object {
    private const val CHANNEL_ID = "workout_live_timer"
    private const val CHANNEL_NAME = "Workout Timer"
    private const val NOTIFICATION_ID = 4201
    private const val ACCENT_COLOUR = 0xFF059669.toInt()
  }

  override fun definition() = ModuleDefinition {
    Name("WorkoutTimerNotification")

    Function("showOrUpdate") { options: Map<String, Any?> ->
      showOrUpdateInternal(options)
    }

    Function("dismiss") {
      dismissInternal()
    }
  }

  private fun showOrUpdateInternal(options: Map<String, Any?>) {
    val context = appContext.reactContext ?: return
    if (!hasNotificationPermission(context)) {
      return
    }

    ensureChannel(context)

    val mode = (options["mode"] as? String)?.trim() ?: "workout_active"
    val rawTitle = (options["workoutTitle"] as? String)?.trim().orEmpty()
    val workoutTitle = if (rawTitle.isNotEmpty()) rawTitle.take(60) else "Active Workout"
    val exerciseName = (options["exerciseName"] as? String)?.trim().orEmpty().take(60)
    val targetEpochMs = (options["targetEpochMs"] as? Number)?.toLong() ?: System.currentTimeMillis()
    val pausedRemainingSeconds = (options["pausedRemainingSeconds"] as? Number)?.toInt() ?: 0

    val tapIntent = Intent(Intent.ACTION_VIEW, Uri.parse("macrostack://workout/live?resume=1")).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
      setPackage(context.packageName)
    }
    val pendingIntent = PendingIntent.getActivity(
      context,
      NOTIFICATION_ID,
      tapIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val resolvedIcon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    val smallIcon = if (resolvedIcon != 0) resolvedIcon else context.applicationInfo.icon

    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(smallIcon)
      .setColor(ACCENT_COLOUR)
      .setContentIntent(pendingIntent)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setAutoCancel(false)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(NotificationCompat.CATEGORY_WORKOUT)
      .setSilent(true)

    when (mode) {
      "rest_countdown" -> {
        val title = if (exerciseName.isNotEmpty()) "Rest - $exerciseName" else "Rest Timer"
        val remainingMs = maxOf(1000L, targetEpochMs - System.currentTimeMillis())
        builder
          .setContentTitle(title)
          .setContentText(workoutTitle)
          .setUsesChronometer(true)
          .setChronometerCountDown(true)
          .setShowWhen(true)
          .setWhen(targetEpochMs)
          .setTimeoutAfter(remainingMs)
      }
      "rest_paused" -> {
        val clampedSecs = maxOf(0, pausedRemainingSeconds)
        val mins = clampedSecs / 60
        val secs = clampedSecs % 60
        val formatted = String.format(Locale.UK, "%02d:%02d", mins, secs)
        val title = if (exerciseName.isNotEmpty()) exerciseName else workoutTitle
        builder
          .setContentTitle(title)
          .setContentText("Rest paused - $formatted")
          .setUsesChronometer(false)
          .setShowWhen(false)
      }
      else -> {
        val subtext = if (exerciseName.isNotEmpty()) "Current: $exerciseName" else "Workout in progress"
        builder
          .setContentTitle(workoutTitle)
          .setContentText(subtext)
          .setUsesChronometer(true)
          .setChronometerCountDown(false)
          .setShowWhen(true)
          .setWhen(targetEpochMs)
      }
    }

    try {
      NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build())
    } catch (_: SecurityException) {
      // Silent no-op if OS revokes POST_NOTIFICATIONS mid-session
    }
  }

  private fun dismissInternal() {
    val context = appContext.reactContext ?: return
    try {
      NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    } catch (_: SecurityException) {
      // Silent no-op
    }
  }

  private fun hasNotificationPermission(context: Context): Boolean {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
      return false
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val granted = ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.POST_NOTIFICATIONS
      ) == PackageManager.PERMISSION_GRANTED
      if (!granted) return false
    }
    return true
  }

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      val existing = manager.getNotificationChannel(CHANNEL_ID)
      if (existing != null) return
      val channel = NotificationChannel(
        CHANNEL_ID,
        CHANNEL_NAME,
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "Ongoing workout and rest timer status"
        setShowBadge(false)
        enableLights(false)
        enableVibration(false)
        setSound(null, null)
      }
      manager.createNotificationChannel(channel)
    }
  }
}
