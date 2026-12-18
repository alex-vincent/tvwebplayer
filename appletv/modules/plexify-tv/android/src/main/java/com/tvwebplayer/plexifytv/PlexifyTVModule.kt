package com.tvwebplayer.plexifytv

import android.os.Build
import android.view.WindowManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Locale

class GuideRequest : Record {
  @Field val url: String = ""
  @Field val keys: List<String> = emptyList()
  @Field val from: Double = 0.0
  @Field val to: Double = 0.0
  @Field val pastKeys: List<String> = emptyList()
  @Field val pastFrom: Double = 0.0
  @Field val expectedBytes: Double = 0.0
}

class PlexifyError(message: String) : CodedException(message)

private fun noShazamKit(): Map<String, Any>? = throw PlexifyError("ShazamKit is only on Apple devices.")

/** The Android TV side of PlexifyTVModule.swift: the same names, so the app's JavaScript is the same. */
class PlexifyTVModule : Module() {
  private var setup: SetupServer? = null
  private val context get() = appContext.reactContext ?: throw PlexifyError("The app isn't ready.")
  private val storage by lazy { Storage(context) }

  override fun definition() = ModuleDefinition {
    Name("PlexifyTV")

    Events("onGuideProgress", "onSetupMessage")

    Constant("locale") { Locale.getDefault().toLanguageTag() }
    Constant("version") {
      val c = appContext.reactContext
      c?.packageManager?.getPackageInfo(c.packageName, 0)?.versionName ?: ""
    }
    Constant("build") {
      val c = appContext.reactContext ?: return@Constant ""
      val info = c.packageManager.getPackageInfo(c.packageName, 0)
      (if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()).toString()
    }

    // Hermes has no Intl.DisplayNames on Android: "English" for "en", in the TV's language (see app/globals.js)
    Function("languageName") { code: String ->
      val name = Locale.forLanguageTag(code).getDisplayLanguage(Locale.getDefault())
      if (name.isEmpty() || name.equals(code, true)) null else name.replaceFirstChar { it.titlecase(Locale.getDefault()) }
    }

    // Small things, read straight away
    Function("localGet") { key: String -> storage.localGet(key) }
    Function("localSet") { key: String, value: String? -> storage.localSet(key, value) }
    Function("secretGet") { key: String -> storage.secret(key) }
    Function("secretSet") { key: String, value: String? -> storage.setSecret(key, value) }

    // Big things, as files
    AsyncFunction("fileRead") { key: String -> storage.read(key) }
    AsyncFunction("fileWrite") { key: String, text: String -> storage.write(key, text) }
    AsyncFunction("fileDelete") { key: String -> storage.delete(key) }

    AsyncFunction("loadGuide") Coroutine { request: GuideRequest ->
      withContext(Dispatchers.IO) {
        var last = -1
        val report = { share: Double ->
          val percent = minOf(99, (share * 100).toInt())
          if (percent > last) {
            last = percent
            sendEvent("onGuideProgress", mapOf("percent" to percent))
          }
        }
        val file = try {
          GuideLoader(context.cacheDir, request.expectedBytes) { report(it * 0.85) }.download(request.url)
        } catch (e: java.net.MalformedURLException) {
          throw PlexifyError("The guide's address isn't valid.")
        } catch (e: java.io.IOException) {
          throw PlexifyError(e.message ?: "The guide couldn't be downloaded.")
        }
        try {
          val (data, count) = GuideLoader.contents(file)
          val head = String(data, 0, minOf(count, 4096), Charsets.UTF_8)
          if (!head.contains("<tv") && !String(data, 0, minOf(count, 1 shl 20), Charsets.ISO_8859_1).contains("<programme")) {
            throw PlexifyError("The address didn't answer with a TV guide.")
          }
          val guide = GuideParser.parse(
            data, count,
            GuideOptions(request.keys.toSet(), request.from, request.to, request.pastKeys.toSet(), request.pastFrom),
          ) { report(0.85 + it * 0.14) }
          mapOf("json" to GuideLoader.json(guide), "bytes" to count.toDouble())
        } catch (e: OutOfMemoryError) {
          throw PlexifyError("The guide is too big for this TV.")
        } finally {
          file.delete()
        }
      }
    }

    // Android has no ShazamKit: the app asks Shazam the way the website does, with songSignature
    AsyncFunction("findSong") { _: ByteArray, _: String -> noShazamKit() }
    AsyncFunction("songSignature") { audio: ByteArray, kind: String ->
      val made = try {
        SongSignature.make(audio, kind, context.cacheDir)
      } catch (e: java.io.IOException) {
        throw PlexifyError(e.message ?: "The station's sound can't be read.")
      }
      mapOf("uri" to made.uri, "samplems" to made.milliseconds, "start" to made.start)
    }

    AsyncFunction("keepAwake") { on: Boolean ->
      val window = appContext.currentActivity?.window ?: return@AsyncFunction
      if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }.runOnQueue(Queues.MAIN)

    // The app's text boxes don't open it as the remote lands on them, only when OK is pressed (see Field in app/ui/kit.js)
    AsyncFunction("showKeyboard") {
      val activity = appContext.currentActivity
      val view = activity?.currentFocus
      if (activity != null && view != null) {
        val keyboard = activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager
        keyboard.showSoftInput(view, 0)
      }
      null
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("startSetup") { page: String ->
      setup?.stop()
      val server = SetupServer(page) { id, body -> sendEvent("onSetupMessage", mapOf("id" to id, "body" to body)) }
      setup = server
      val url = try { server.start() } catch (e: java.io.IOException) { throw PlexifyError(e.message ?: "Setup couldn't start.") }
      mapOf("url" to url, "code" to server.code)
    }
    Function("answerSetup") { id: String, json: String -> setup?.respond(id, json) }
    Function("stopSetup") {
      setup?.stop()
      setup = null
    }

    OnDestroy {
      setup?.stop()
      setup = null
    }

    View(PlexVideoView::class) {
      Events("onState", "onTime", "onTracks")
      Prop("source") { view: PlexVideoView, source: VideoSource? -> view.source = source }
      Prop("paused") { view: PlexVideoView, paused: Boolean? -> view.paused = paused ?: false }
      Prop("subtitleLift") { view: PlexVideoView, share: Double? -> view.subtitleLift = share ?: 0.0 }
      OnViewDidUpdateProps { view -> view.update() }
      AsyncFunction("seek") { view: PlexVideoView, seconds: Double -> view.seek(seconds) }
      AsyncFunction("selectAudio") { view: PlexVideoView, id: Int -> view.selectAudio(id) }
      AsyncFunction("selectSubtitle") { view: PlexVideoView, id: Int? -> view.selectSubtitle(id) }
      AsyncFunction("addSubtitle") { view: PlexVideoView, uri: String -> view.addSubtitle(uri) }
    }
  }
}
