package __PACKAGE__

import android.app.Activity
import android.app.Application
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import java.io.File

/**
 * Sharing runs in a process of its own (android:process=":share"), so that a
 * share never starts React Native. It ends itself once there is nothing left
 * to do.
 */
internal object ShareProcess {
  /** Long enough for the "Saved" message to finish. */
  private const val IDLE_MS = 4_000L

  private val main = Handler(Looper.getMainLooper())
  private var busy = 0
  private val leave = Runnable {
    // after whatever has already arrived, such as the next share
    Looper.myQueue().addIdleHandler {
      if (busy == 0 && isCurrent()) Process.killProcess(Process.myPid())
      false
    }
  }

  /** Something started here. Every begin() is followed by one end(). */
  fun begin() {
    main.post {
      busy += 1
      main.removeCallbacks(leave)
    }
  }

  fun end() {
    main.post {
      busy -= 1
      if (busy == 0) main.postDelayed(leave, IDLE_MS)
    }
  }

  fun isCurrent(): Boolean {
    val name = if (Build.VERSION.SDK_INT >= 28) {
      Application.getProcessName()
    } else {
      try {
        File("/proc/self/cmdline").readText().trim { it <= ' ' }
      } catch (e: Exception) {
        ""
      }
    }
    return name.endsWith(":share")
  }
}

/** Runs in the app itself: has it closed when nobody has looked at it for a while. */
internal object AwayWatch : Application.ActivityLifecycleCallbacks {
  private var visible = 0

  fun start(app: Application) {
    // a development build is worth more open than closed
    if (!BuildConfig.DEBUG) app.registerActivityLifecycleCallbacks(this)
  }

  override fun onActivityStarted(activity: Activity) {
    visible += 1
    if (visible == 1) ShareJobs.stayOpen(activity)
  }

  override fun onActivityStopped(activity: Activity) {
    visible -= 1
    if (visible == 0) ShareJobs.closeLater(activity)
  }

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
  override fun onActivityResumed(activity: Activity) {}
  override fun onActivityPaused(activity: Activity) {}
  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
  override fun onActivityDestroyed(activity: Activity) {}
}
