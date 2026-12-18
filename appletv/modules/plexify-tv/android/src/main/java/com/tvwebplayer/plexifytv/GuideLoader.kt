package com.tvwebplayer.plexifytv

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.zip.GZIPInputStream
import kotlin.math.exp

/** Downloads an XMLTV guide to a file, unzips it if needed and reads it, off the main thread. As GuideLoader.swift. */
class GuideLoader(private val cache: File, private val expectedBytes: Double, private val onProgress: (Double) -> Unit) {
  class Failure(message: String) : IOException(message)

  fun download(address: String, redirects: Int = 0): File {
    val connection = URL(address).openConnection() as HttpURLConnection
    connection.connectTimeout = 30_000
    connection.readTimeout = 60_000 // nothing arriving for this long
    connection.instanceFollowRedirects = true
    connection.setRequestProperty("Accept", "application/xml, text/xml, */*")
    try {
      val status = connection.responseCode
      // HttpURLConnection doesn't follow http <-> https
      if (status in 300..399 && redirects < 5) {
        val next = connection.getHeaderField("Location") ?: throw Failure("The guide server answered with an error ($status).")
        return download(URL(URL(address), next).toString(), redirects + 1)
      }
      if (status !in 200..299) throw Failure("The guide server answered with an error ($status).")
      val total = maxOf(connection.contentLengthLong.toDouble(), expectedBytes)
      val kept = File(cache, "guide-${UUID.randomUUID()}.xml")
      val started = System.nanoTime()
      try {
        connection.inputStream.use { input ->
          kept.outputStream().use { output ->
            val buffer = ByteArray(1 shl 16)
            var written = 0L
            var told = 0L
            while (true) {
              val n = input.read(buffer)
              if (n < 0) break
              output.write(buffer, 0, n)
              written += n
              if (written - told > 256 * 1024) {
                told = written
                val w = written.toDouble()
                onProgress(if (total > 0) minOf(0.97, w / total) else 0.9 * (1 - exp(-w / 40e6)))
              }
              if (System.nanoTime() - started > 15L * 60 * 1_000_000_000) throw Failure("The guide took too long to download.")
            }
          }
        }
      } catch (e: Exception) {
        kept.delete()
        throw e
      }
      return kept
    } finally {
      connection.disconnect()
    }
  }

  companion object {
    /** A .gz file's contents; other files as they are. Gives the bytes and how many of them are used. */
    fun contents(file: File): Pair<ByteArray, Int> {
      val gz = file.inputStream().use { val a = it.read(); val b = it.read(); a == 0x1F && b == 0x8B }
      if (!gz) return file.readBytes().let { it to it.size }
      return try {
        GZIPInputStream(file.inputStream().buffered(1 shl 16), 1 shl 16).use { readAll(it, file.length() * 8) }
      } catch (e: IOException) {
        throw Failure("The guide file is damaged.")
      }
    }

    private fun readAll(input: InputStream, guess: Long): Pair<ByteArray, Int> {
      var buffer = ByteArray(minOf(guess, Int.MAX_VALUE.toLong() - 64).toInt().coerceAtLeast(1 shl 20))
      var count = 0
      while (true) {
        if (count == buffer.size) buffer = buffer.copyOf(minOf(Int.MAX_VALUE - 64L, buffer.size * 2L).toInt())
        val n = input.read(buffer, count, buffer.size - count)
        if (n < 0) break
        count += n
      }
      return buffer to count
    }

    fun json(guide: Map<String, List<GuideProgramme>>): String {
      val out = StringBuilder(guide.values.sumOf { it.size } * 200)
      out.append('{')
      var firstChannel = true
      for ((channel, list) in guide) {
        if (!firstChannel) out.append(',')
        firstChannel = false
        quote(out, channel)
        out.append(":[")
        list.forEachIndexed { index, p ->
          if (index > 0) out.append(',')
          out.append("{\"title\":")
          quote(out, p.title)
          out.append(",\"description\":")
          quote(out, p.description)
          out.append(",\"startMs\":").append(p.startMs.toLong())
          out.append(",\"endMs\":").append(p.endMs.toLong())
          p.subTitle?.let {
            out.append(",\"subTitle\":")
            quote(out, it)
          }
          out.append('}')
        }
        out.append(']')
      }
      out.append('}')
      return out.toString()
    }

    private fun quote(out: StringBuilder, text: String) {
      out.append('"')
      for (c in text) {
        when {
          c == '"' -> out.append("\\\"")
          c == '\\' -> out.append("\\\\")
          c == '\n' -> out.append("\\n")
          c == '\r' -> out.append("\\r")
          c == '\t' -> out.append("\\t")
          c < ' ' || c == '\u2028' || c == '\u2029' -> out.append("\\u%04x".format(c.code))
          else -> out.append(c)
        }
      }
      out.append('"')
    }
  }
}
