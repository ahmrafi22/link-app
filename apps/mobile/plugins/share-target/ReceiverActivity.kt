package __PACKAGE__

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import java.io.File
import java.util.UUID
import org.json.JSONObject

private const val APP_NAME = __APP_NAME__

/**
 * The invisible entry with the app's name in the share sheet. Puts the share on disk,
 * says so, asks for its upload, and is gone: the app being shared from never
 * loses the screen.
 */
class ReceiverActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    ShareProcess.begin()
    val share = try {
      collect(intent)
    } catch (e: RuntimeException) {
      null // extras another app packed badly
    }
    if (share == null) {
      toast(APP_NAME + " saves links and text")
    } else if (ShareInbox.add(this, share)) {
      toast(if (ShareJobs.signedIn(this)) "Saved to " + APP_NAME else "Sign in to " + APP_NAME + " to see this save")
      ShareJobs.upload(this)
    } else {
      toast("Couldn't save it. Is your phone's storage full?")
    }
    finish()
  }

  override fun onDestroy() {
    super.onDestroy()
    ShareProcess.end()
  }

  private fun collect(intent: Intent?): JSONObject? {
    if (intent == null || intent.action != Intent.ACTION_SEND) return null
    if (intent.type?.startsWith("text/") != true) return null

    val subject = words(intent, Intent.EXTRA_SUBJECT)
    val title = words(intent, Intent.EXTRA_TITLE)
    var text = words(intent, Intent.EXTRA_TEXT)
    if (text.isBlank() && title.isBlank() && subject.isBlank()) {
      // some apps put the link only in ClipData
      val clip = intent.clipData
      if (clip != null && clip.itemCount > 0) {
        text = clip.getItemAt(0).coerceToText(this)?.toString() ?: ""
      }
    }
    if (text.isBlank() && title.isBlank() && subject.isBlank()) return null

    val share = JSONObject()
    share.put("receivedAt", System.currentTimeMillis())
    share.put("text", text)
    share.put("subject", subject)
    share.put("title", title)
    return share
  }

  private fun words(intent: Intent, extra: String): String =
    intent.getCharSequenceExtra(extra)?.toString() ?: ""

  private fun toast(message: String) {
    Toast.makeText(applicationContext, message, Toast.LENGTH_SHORT).show()
  }
}

/**
 * Shares waiting on this phone: one file each, whole or not there at all. The
 * upload job and the app both take from here, in different processes, and
 * neither can lose or cut off what the other is working on.
 */
internal object ShareInbox {
  fun add(activity: Activity, share: JSONObject): Boolean =
    try {
      val dir = folder(activity.filesDir)
      dir.mkdirs()
      val name = share.getLong("receivedAt").toString() + "-" + UUID.randomUUID()
      val partial = File(dir, "$name.part")
      partial.writeText(share.toString())
      partial.renameTo(File(dir, "$name.json"))
    } catch (e: Exception) {
      false
    }

  /** Oldest first. */
  fun waiting(filesDir: File): List<File> =
    (folder(filesDir).listFiles() ?: emptyArray<File>())
      .filter { it.name.endsWith(".json") }
      .sortedBy { it.name }

  /** Tells the app that a share is on the server and not in here. */
  fun markSent(filesDir: File) {
    try {
      File(filesDir, "linkvault/sent").writeText("1")
    } catch (e: Exception) {
      // the app finds it with its next regular sync
    }
  }

  private fun folder(filesDir: File) = File(filesDir, "linkvault/inbox")
}
