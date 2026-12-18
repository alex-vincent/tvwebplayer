package com.plexify.tv

import android.content.Context
import android.content.res.Configuration
import android.util.DisplayMetrics
import android.view.Display
import android.view.WindowManager
import com.facebook.react.config.ReactFeatureFlags
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Proxy
import kotlin.math.ceil

/**
 * The app's pages are drawn for a screen 1920 points wide, as an Apple TV's is. Android calls most TVs 960 wide, whatever
 * their resolution. So the app is told of a density that makes it 1920, on a 4K screen too. plugins/android-tv.js has the
 * app and its activity ask here.
 */
object TvScreen {
  private const val WIDTH = 1920

  @JvmStatic
  fun wrap(base: Context): Context {
    val screen = DisplayMetrics()
    @Suppress("DEPRECATION")
    (base.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay.getRealMetrics(screen)
    val pixels = maxOf(screen.widthPixels, screen.heightPixels)
    if (pixels <= 0) return base
    val configuration = Configuration(base.resources.configuration)
    configuration.densityDpi = ceil(pixels * 160.0 / WIDTH).toInt()
    configuration.fontScale = 1f // the sizes are already for a sofa's distance, and the layouts count on them
    return base.createConfigurationContext(configuration)
  }

  /**
   * React Native asks the display itself for its density, which isn't changed by the above, and only uses the app's when
   * that fails. So it fails, for React Native alone.
   */
  @JvmStatic
  fun service(name: String, service: Any?): Any? {
    if (name != Context.WINDOW_SERVICE || service !is WindowManager) return service
    return Proxy.newProxyInstance(WindowManager::class.java.classLoader, arrayOf(WindowManager::class.java)) { _, method, args ->
      if (method.returnType == Display::class.java && Throwable().stackTrace.any { it.className.endsWith(".DisplayMetricsHolder") }) {
        throw UnsupportedOperationException("The app's own density is used")
      }
      try {
        method.invoke(service, *(args ?: emptyArray()))
      } catch (err: InvocationTargetException) {
        throw err.targetException
      }
    }
  }

  /** The remote's buttons are told of as they go down, as on Apple TV, not as they come up. */
  @JvmStatic
  fun setUpRemote() { ReactFeatureFlags.enableKeyDownEvents = true }
}
