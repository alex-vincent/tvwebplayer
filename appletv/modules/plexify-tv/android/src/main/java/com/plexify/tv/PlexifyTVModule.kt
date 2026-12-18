package com.plexify.tv

import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import com.plexify.tv.playback.PlexVideoView
import com.plexify.tv.playback.VideoSource
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Locale

internal class GuideRequest : Record {
  @Field val url: String = ""
  @Field val keys: List<String> = emptyList()
  @Field val from: Double = 0.0
  @Field val to: Double = 0.0
  @Field val pastKeys: List<String> = emptyList()
  @Field val pastFrom: Double = 0.0
  @Field val expectedBytes: Double = 0.0
}

/** The same to the app as PlexifyTVModule.swift. */
class PlexifyTVModule : Module() {
  private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val storage by lazy { Storage(context.applicationContext) }
  private val main = Handler(Looper.getMainLooper())
  private var setup: SetupServer? = null

  override fun definition() = ModuleDefinition {
    Name("PlexifyTV")

    Events("onGuideProgress", "onSetupMessage")

    Constant("locale") { Locale.getDefault().toLanguageTag() }
    Constant("version") { packageInfo().versionName ?: "" }
    @Suppress("DEPRECATION")
    Constant("build") { packageInfo().versionCode.toString() }

    // "French" for "fr", or as it's called in the TV's language
    Function("languageName") { code: String -> Locale.forLanguageTag(code).displayLanguage }

    // Small things, read straight away
    Function("localGet") { key: String -> storage.local(key) }
    Function("localSet") { key: String, value: String? -> storage.setLocal(key, value) }
    Function("secretGet") { key: String -> storage.secret(key) }
    Function("secretSet") { key: String, value: String? -> storage.setSecret(key, value) }

    // Big things, as files
    AsyncFunction("fileRead") { key: String -> storage.read(key) }
    AsyncFunction("fileWrite") { key: String, text: String -> storage.write(key, text) }
    AsyncFunction("fileDelete") { key: String -> storage.delete(key) }

    AsyncFunction("loadGuide") Coroutine { request: GuideRequest ->
      withContext(Dispatchers.IO) {
        val options = GuideOptions(request.keys.toSet(), request.from, request.to, request.pastKeys.toSet(), request.pastFrom)
        val guide = GuideLoader.load(request.url, options, request.expectedBytes) { sendEvent("onGuideProgress", mapOf("percent" to it)) }
        mapOf("json" to guide.json, "bytes" to guide.bytes.toDouble())
      }
    }

    AsyncFunction("keepAwake") { on: Boolean ->
      appContext.currentActivity?.window?.run {
        if (on) addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
      Unit
    }.runOnQueue(Queues.MAIN)

    // React's own way of giving a text box the focus opens the keyboard too
    AsyncFunction("focusView") { tag: Int ->
      appContext.findView<View>(tag)?.requestFocus()
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("startSetup") { page: String ->
      setup?.stop()
      val server = SetupServer(page) { id, body -> sendEvent("onSetupMessage", mapOf("id" to id, "body" to body)) }
      setup = server
      mapOf("url" to server.start(), "code" to server.code)
    }
    Function("answerSetup") { id: String, json: String -> setup?.respond(id, json) }
    Function("stopSetup") {
      setup?.stop()
      setup = null
    }

    OnCreate { main.post { keepFocusOffLists() } }
    OnActivityEntersBackground { PlexVideoView.leaveAll() }
    OnActivityEntersForeground {
      PlexVideoView.comeBackAll()
      keepFocusOffLists()
    }
    OnDestroy {
      setup?.stop()
      main.removeCallbacksAndMessages(null)
    }

    View(PlexVideoView::class) {
      Events("onState", "onTime", "onTracks")
      Prop("source") { view: PlexVideoView, source: VideoSource? -> view.source = source }
      Prop("paused") { view: PlexVideoView, paused: Boolean? -> view.paused = paused ?: false }
      Prop("subtitleLift") { view: PlexVideoView, share: Double? -> view.subtitleLift = share ?: 0.0 }
      OnViewDidUpdateProps { view: PlexVideoView -> view.update() }
      OnViewDestroys { view: PlexVideoView -> view.release() }
      AsyncFunction("seek") { view: PlexVideoView, seconds: Double -> view.seek(seconds) }
      AsyncFunction("selectAudio") { view: PlexVideoView, id: Int -> view.selectAudio(id) }
      AsyncFunction("selectSubtitle") { view: PlexVideoView, id: Int? -> view.selectSubtitle(id) }
      AsyncFunction("addSubtitle") { view: PlexVideoView, uri: String -> view.addSubtitle(uri) }
    }
  }

  /**
   * A list can have the focus itself on Android, where nothing shows it. It goes back to what had it, and the list is
   * passed over from then on.
   */
  private var watched: ViewTreeObserver? = null
  private val passOver = ViewTreeObserver.OnGlobalFocusChangeListener { old, new ->
    if (new is ScrollView || new is HorizontalScrollView) {
      new.isFocusable = false
      if (old != null && old.isAttachedToWindow) old.requestFocus()
    }
  }

  private fun keepFocusOffLists() {
    // As the app starts, its activity may be a moment behind
    val observer = appContext.currentActivity?.window?.decorView?.viewTreeObserver ?: run { main.postDelayed({ keepFocusOffLists() }, 250); return }
    if (observer === watched && observer.isAlive) return
    watched = observer
    observer.addOnGlobalFocusChangeListener(passOver)
  }

  private fun packageInfo() = context.packageManager.getPackageInfo(context.packageName, 0)
}
