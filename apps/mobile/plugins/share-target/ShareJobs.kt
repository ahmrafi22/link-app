package __PACKAGE__

import android.app.ActivityManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Process
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import org.json.JSONObject

/**
 * Everything the app does while it is closed, as jobs that Android runs when it
 * suits the battery. Nothing here polls, keeps the phone awake, or loads React
 * Native, and the process ends as soon as a job is done (see ShareProcess).
 *
 *  - UPLOAD sends waiting shares to the server: right after the share, or, when
 *    there is no connection, once there is one.
 *  - CLOSE ends the app itself after it has been out of sight for a while.
 */
class ShareJobs : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    ShareProcess.begin()
    if (params.jobId == CLOSE) {
      try {
        closeApp()
      } catch (e: RuntimeException) {
        // Android closes it whenever it needs the room
      }
      ShareProcess.end()
      return false
    }

    synchronized(STATE) { sending = true }
    Thread {
      val tryAgain = try {
        // one at a time, should Android start this again before the last run ended
        synchronized(SENDER) { sendWaiting() }
      } catch (e: Exception) {
        false // the shares stay where they are; the app sends them when it opens
      }
      synchronized(STATE) { sending = false }
      jobFinished(params, tryAgain)
      ShareProcess.end()
    }.start()
    return true
  }

  /** The connection went away, or time is up. Android runs the job again later. */
  override fun onStopJob(params: JobParameters): Boolean = params.jobId == UPLOAD

  /** True if some are left that a later try could send. */
  private fun sendWaiting(): Boolean {
    val token = accountToken(this) ?: return false
    val refused = HashSet<String>()
    while (true) {
      val share = synchronized(STATE) {
        val next = ShareInbox.waiting(filesDir).firstOrNull { it.name !in refused }
        if (next == null) sending = false
        next
      } ?: return false
      when (send(share, token)) {
        Reply.TAKEN -> {
          ShareInbox.markSent(filesDir)
          share.delete()
        }
        // signed out, or something the server can't use: the app deals with it
        Reply.REFUSED -> refused.add(share.name)
        Reply.NONE -> return true
      }
    }
  }

  private enum class Reply { TAKEN, REFUSED, NONE }

  private fun send(file: File, token: String): Reply {
    val body = try {
      request(JSONObject(file.readText())).toString().toByteArray(Charsets.UTF_8)
    } catch (e: Exception) {
      return Reply.REFUSED // most likely gone: the app has just taken it over
    }
    val connection = try {
      URL(API_URL + "/api/captures").openConnection() as HttpURLConnection
    } catch (e: IOException) {
      return Reply.REFUSED
    }
    return try {
      connection.requestMethod = "POST"
      connection.setRequestProperty("Authorization", "Bearer " + token)
      connection.setRequestProperty("Content-Type", "application/json")
      connection.connectTimeout = 10_000
      connection.readTimeout = 20_000
      connection.doOutput = true
      connection.setFixedLengthStreamingMode(body.size)
      connection.outputStream.use { it.write(body) }
      val code = connection.responseCode
      when {
        code in 200..299 -> Reply.TAKEN
        code == 408 || code == 429 || code >= 500 -> Reply.NONE
        else -> Reply.REFUSED
      }
    } catch (e: IOException) {
      Reply.NONE
    } finally {
      connection.disconnect()
    }
  }

  /** A share in the shape POST /api/captures takes. */
  private fun request(share: JSONObject): JSONObject {
    val title = share.optString("title")
    val text = share.optString("text").ifBlank { share.optString("subject") }.ifBlank { title }
    val url = LINK.find(text)?.value?.trimEnd('.', ',', ';', ':', '!', '?', ')', ']')

    val body = JSONObject()
    if (url != null) body.put("url", url)
    val caption = if (url == null) text else text.replace(url, " ").trim()
    if (caption.isNotBlank()) body.put("text", caption)
    if (title.isNotBlank()) body.put("title", title)
    val time = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
    time.timeZone = TimeZone.getTimeZone("UTC")
    body.put("capturedAt", time.format(Date(share.getLong("receivedAt"))))
    return body
  }

  private fun closeApp() {
    val manager = getSystemService(ActivityManager::class.java) ?: return
    val app = manager.runningAppProcesses?.firstOrNull { it.processName == packageName } ?: return
    // on screen, or busy with something Android knows about
    if (app.importance < ActivityManager.RunningAppProcessInfo.IMPORTANCE_CACHED) return
    // a page opened from a save is still up: going back from it must find the app
    val reading = manager.appTasks.any { task ->
      val top = task.taskInfo?.topActivity
      top != null && top.packageName != packageName
    }
    if (!reading) Process.killProcess(app.pid)
  }

  companion object {
    private const val UPLOAD = 1
    private const val CLOSE = 2
    private const val CLOSE_AFTER_MS = 5 * 60_000L

    private const val API_URL = __API_URL__

    /** The same link the app finds in a text (URL_REGEX in src/lib/store.ts). */
    private val LINK = Regex("https?://[^\\s<>\"')\\]]+", RegexOption.IGNORE_CASE)

    private val SENDER = Any()
    private val STATE = Any()
    /** A run is under way that will still look for new shares. */
    private var sending = false

    /**
     * What the server knows this phone by, or null while nobody is signed in:
     * then shares wait for the app. Written by the app (src/lib/account.ts).
     */
    private fun accountToken(context: Context): String? =
      try {
        val account = JSONObject(File(context.filesDir, "linkvault/account.json").readText())
        if (account.isNull("token")) null else account.getString("token").ifBlank { null }
      } catch (e: Exception) {
        null
      }

    fun signedIn(context: Context) = accountToken(context) != null

    /** Send what is waiting, now if there is a connection. */
    fun upload(context: Context) {
      if (API_URL.isBlank() || !signedIn(context)) return
      synchronized(STATE) { if (sending) return }
      try {
        val jobs = context.getSystemService(JobScheduler::class.java) ?: return
        if (Build.VERSION.SDK_INT >= 31) {
          val now = uploadJob(context).setExpedited(true).build()
          if (jobs.schedule(now) == JobScheduler.RESULT_SUCCESS) return
        }
        jobs.schedule(uploadJob(context).build())
      } catch (e: RuntimeException) {
        // the app sends it when it opens
      }
    }

    private fun uploadJob(context: Context) =
      JobInfo.Builder(UPLOAD, ComponentName(context, ShareJobs::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)

    /** The app went out of sight. */
    fun closeLater(context: Context) {
      try {
        context.getSystemService(JobScheduler::class.java)?.schedule(
          JobInfo.Builder(CLOSE, ComponentName(context, ShareJobs::class.java))
            .setMinimumLatency(CLOSE_AFTER_MS)
            .setOverrideDeadline(2 * CLOSE_AFTER_MS)
            .build()
        )
      } catch (e: RuntimeException) {
        // stays open until Android needs the room
      }
    }

    /** The app is back. */
    fun stayOpen(context: Context) {
      try {
        context.getSystemService(JobScheduler::class.java)?.cancel(CLOSE)
      } catch (e: RuntimeException) {
        // closeApp() looks again before it closes anything
      }
    }
  }
}
