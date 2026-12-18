package com.plexify.tv

import expo.modules.kotlin.exception.CodedException
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.BufferedInputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

/** A sentence for the person at the TV. */
internal class Failure(message: String) : CodedException("ERR_PLEXIFY", message, null)

/** Downloads an XMLTV guide, unzipping it if needed and reading it as it comes. */
internal object GuideLoader {
  val http: OkHttpClient by lazy {
    OkHttpClient.Builder()
      .connectTimeout(30, TimeUnit.SECONDS)
      .readTimeout(60, TimeUnit.SECONDS) // nothing arriving for this long
      .callTimeout(15, TimeUnit.MINUTES)
      .build()
  }

  class Result(val json: String, val bytes: Long)

  fun load(address: String, options: GuideOptions, expectedBytes: Double, onProgress: (Int) -> Unit): Result {
    val url = address.toHttpUrlOrNull() ?: throw Failure("The guide's address isn't valid.")
    val request = Request.Builder().url(url).header("Accept", "application/xml, text/xml, */*").build()
    try {
      http.newCall(request).execute().use { response ->
        if (!response.isSuccessful) throw Failure("The guide server answered with an error (${response.code}).")
        val body = response.body ?: throw Failure("The guide server sent nothing.")
        val total = max(body.contentLength().toDouble(), expectedBytes)
        var last = -1
        val counted = Counted(body.byteStream()) { read ->
          val share = if (total > 0) min(0.97, read / total) else 0.9 * (1 - exp(-read / 40e6))
          val percent = (share * 100).toInt()
          if (percent > last) { last = percent; onProgress(percent) }
        }
        val guide = GuideParser.parse(unzipped(counted), options)
        if (!guide.isGuide) throw Failure("The address didn't answer with a TV guide.")
        return Result(json(guide), counted.read)
      }
    } catch (err: IOException) {
      throw Failure("The guide couldn't be downloaded. ${err.message ?: ""}".trim())
    }
  }

  private class Counted(input: InputStream, private val onRead: (Long) -> Unit) : FilterInputStream(input) {
    var read = 0L
      private set

    override fun read(): Int = super.read().also { if (it >= 0) count(1) }
    override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, len).also { if (it > 0) count(it) }
    private fun count(n: Int) { read += n; onRead(read) }
  }

  private fun unzipped(input: InputStream): InputStream {
    val buffered = BufferedInputStream(input, 1 shl 16)
    buffered.mark(2)
    val zipped = buffered.read() == 0x1F && buffered.read() == 0x8B
    buffered.reset()
    return if (zipped) GZIPInputStream(buffered, 1 shl 16) else buffered
  }

  fun json(guide: Guide): String {
    val out = StringBuilder(1 shl 16)
    out.append('{')
    var firstChannel = true
    for ((channel, list) in guide.channels) {
      if (!firstChannel) out.append(',')
      firstChannel = false
      quote(out, channel)
      out.append(":[")
      list.forEachIndexed { i, p ->
        if (i > 0) out.append(',')
        out.append("{\"title\":")
        quote(out, p.title)
        p.subTitle?.let { out.append(",\"subTitle\":"); quote(out, it) }
        out.append(",\"description\":")
        quote(out, p.description)
        out.append(",\"startMs\":").append(p.startMs.toLong()).append(",\"endMs\":").append(p.endMs.toLong()).append('}')
      }
      out.append(']')
    }
    return out.append('}').toString()
  }

  private fun quote(out: StringBuilder, text: String) {
    out.append('"')
    for (c in text) {
      when {
        c == '"' || c == '\\' -> out.append('\\').append(c)
        c < ' ' || c == ' ' || c == ' ' -> out.append("\\u").append(c.code.toString(16).padStart(4, '0'))
        else -> out.append(c)
      }
    }
    out.append('"')
  }
}
