package com.tvwebplayer.plexifytv

import android.content.Context
import android.content.res.Configuration
import android.util.DisplayMetrics
import android.view.WindowManager
import com.facebook.react.uimanager.DisplayMetricsHolder

/**
 * The app is laid out for a screen 1920 points wide, as tvOS gives every Apple TV app. Android TV gives 960 (or 1280,
 * or 1920) depending on the TV, so React Native is told a density that makes the screen 1920 wide here too, whatever
 * the TV. The activity is given a context with that density (wrap), which React Native lays out with, and React
 * Native's own record of it is set again after it reads the TV's (apply; see plugins/android-tv.js).
 */
object TvScale {
  const val WIDTH = 1920f

  @Suppress("DEPRECATION")
  private fun real(context: Context): DisplayMetrics {
    val metrics = DisplayMetrics()
    metrics.setTo(context.resources.displayMetrics)
    try {
      (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay.getRealMetrics(metrics)
    } catch (_: Exception) {
    }
    return metrics
  }

  private fun scaled(from: DisplayMetrics, wide: Int): DisplayMetrics {
    val density = wide / WIDTH
    return DisplayMetrics().apply {
      setTo(from)
      this.density = density
      // Text is sized as on the Apple TV, which has no larger-text setting for apps
      scaledDensity = density
      densityDpi = (density * DisplayMetrics.DENSITY_DEFAULT).toInt()
    }
  }

  /** A context for the activity whose screen is 1920 wide. */
  @JvmStatic
  fun wrap(base: Context): Context {
    val screen = real(base)
    val wide = maxOf(screen.widthPixels, screen.heightPixels)
    if (wide <= 0) return base
    val config = Configuration(base.resources.configuration)
    config.densityDpi = maxOf(1, Math.round(wide / WIDTH * DisplayMetrics.DENSITY_DEFAULT))
    config.fontScale = 1f
    config.screenWidthDp = Math.round(WIDTH)
    config.screenHeightDp = Math.round(minOf(screen.widthPixels, screen.heightPixels) * WIDTH / wide)
    config.smallestScreenWidthDp = config.screenHeightDp
    return base.createConfigurationContext(config)
  }

  @JvmStatic
  fun apply(context: Context) {
    val screen = real(context.applicationContext)
    val wide = maxOf(screen.widthPixels, screen.heightPixels)
    if (wide <= 0) return
    DisplayMetricsHolder.setScreenDisplayMetrics(scaled(screen, wide))
    DisplayMetricsHolder.setWindowDisplayMetrics(scaled(context.resources.displayMetrics, wide))
  }
}
