package com.plexify.tv

import java.io.InputStream

/**
 * Reads an XMLTV guide as it arrives, keeping only wanted channels and times. Scans the bytes directly rather than
 * with an XML parser: guides run past 100 MB, and one stray "&" in them would stop a strict parser. Same rules as
 * GuideParser.swift and the website's src/utils/epgWorker.js. Nothing of Android's, so it can be tested anywhere.
 */
class GuideOptions(
  val keys: Set<String>,
  val from: Double, // epoch ms
  val to: Double,
  val pastKeys: Set<String> = emptySet(), // channels with catch-up keep more of their past
  val pastFrom: Double = 0.0,
)

class GuideProgramme(val title: String, val subTitle: String?, val description: String, val startMs: Double, val endMs: Double)

/** `isGuide`: it looked like one, even if nothing in it was wanted. */
class Guide(val channels: Map<String, List<GuideProgramme>>, val isGuide: Boolean)

object GuideParser {
  private const val MAX_DESCRIPTION = 300
  private const val MAX_PROGRAMME = 4 shl 20 // one that's never closed
  private val OPEN = "<programme".toByteArray()
  private val CLOSE = "</programme>".toByteArray()

  fun parse(input: InputStream, options: GuideOptions): Guide {
    val out = HashMap<String, MutableList<GuideProgramme>>()
    val bytes = Window(input)
    var isGuide = String(bytes.start(4096), Charsets.ISO_8859_1).contains("<tv")
    var at = 0
    while (true) {
      val start = bytes.find(OPEN, at)
      if (start < 0) break
      isGuide = true
      at = bytes.dropBefore(start)
      val tagEnd = bytes.tagEnd(at + OPEN.size)
      if (tagEnd < 0) break
      val attributes = bytes.text(at + OPEN.size, tagEnd)
      val selfClosed = bytes[tagEnd - 1] == '/'.code.toByte()
      val bodyStart = tagEnd + 1
      var bodyEnd = bodyStart
      var next = bodyStart
      if (!selfClosed) {
        val close = bytes.find(CLOSE, bodyStart, MAX_PROGRAMME)
        bodyEnd = if (close < 0) bytes.size else close
        next = if (close < 0) bytes.size else close + CLOSE.size
      }
      at = next

      val channel = attribute("channel", attributes) ?: continue
      if (options.keys.isNotEmpty() && channel !in options.keys) continue
      val startMs = attribute("start", attributes)?.let(::time) ?: continue
      val endMs = attribute("stop", attributes)?.let(::time) ?: startMs
      val keepFrom = if (channel in options.pastKeys) minOf(options.pastFrom, options.from) else options.from
      if (endMs < keepFrom || startMs > options.to) continue

      val body = bytes.text(bodyStart, bodyEnd)
      val title = element("title", body)
      var description = element("desc", body)
      if (description.length > MAX_DESCRIPTION) {
        // Not through the middle of an emoji
        val cut = if (description[MAX_DESCRIPTION - 1].isHighSurrogate()) MAX_DESCRIPTION - 1 else MAX_DESCRIPTION
        description = description.substring(0, cut) + "…"
      }
      val sub = element("sub-title", body)
      out.getOrPut(channel) { ArrayList() }
        .add(GuideProgramme(title, sub.takeIf { it.isNotEmpty() && it != title }, description, startMs, endMs))
    }
    out.values.forEach { list -> list.sortBy { it.startMs } }
    return Guide(out, isGuide)
  }

  /** The part of the stream being looked at: grows to find the end of a programme, and lets go of those done with. */
  private class Window(private val input: InputStream) {
    private var buffer = ByteArray(1 shl 18)
    var size = 0
      private set
    private var ended = false

    operator fun get(i: Int) = buffer[i]

    private fun more(): Boolean {
      if (ended) return false
      if (size == buffer.size) buffer = buffer.copyOf(buffer.size * 2)
      val read = input.read(buffer, size, buffer.size - size)
      if (read < 0) { ended = true; return false }
      size += read
      return true
    }

    fun start(count: Int): ByteArray {
      while (size < count && more()) { /* until there's enough */ }
      return buffer.copyOf(minOf(count, size))
    }

    /** Makes `from` the start, once there's enough before it to be worth moving the rest. Returns where it is now. */
    fun dropBefore(from: Int): Int {
      if (from < buffer.size / 2) return from
      System.arraycopy(buffer, from, buffer, 0, size - from)
      size -= from
      return 0
    }

    /** Where `needle` next is, or -1. Without a limit, what's passed over is let go of as it goes. */
    fun find(needle: ByteArray, from: Int, limit: Int = Int.MAX_VALUE): Int {
      val first = needle[0]
      var i = from
      while (true) {
        val last = size - needle.size
        while (i <= last) {
          if (buffer[i] == first) {
            var n = 1
            while (n < needle.size && buffer[i + n] == needle[n]) n += 1
            if (n == needle.size) return i
          }
          i += 1
        }
        if (i - from > limit) return -1
        if (limit == Int.MAX_VALUE) i = dropBefore(i)
        if (!more()) return -1
      }
    }

    /** The ">" that ends a tag, skipping any inside quotes. */
    fun tagEnd(from: Int): Int {
      var quote = 0
      var i = from
      while (true) {
        while (i < size) {
          val c = buffer[i].toInt()
          if (quote != 0) {
            if (c == quote) quote = 0
          } else if (c == '"'.code || c == '\''.code) {
            quote = c
          } else if (c == '>'.code) {
            return i
          }
          i += 1
        }
        if (i - from > MAX_PROGRAMME || !more()) return -1
      }
    }

    fun text(from: Int, to: Int) = if (to > from) String(buffer, from, to - from, Charsets.UTF_8) else ""
  }

  fun attribute(name: String, attributes: String): String? {
    var search = 0
    while (true) {
      val found = attributes.indexOf(name, search)
      if (found < 0) return null
      search = found + name.length
      if (found > 0) {
        val before = attributes[found - 1]
        if (!before.isWhitespace() && before != '"' && before != '\'') continue
      }
      var i = search
      while (i < attributes.length && attributes[i].isWhitespace()) i += 1
      if (i >= attributes.length || attributes[i] != '=') continue
      i += 1
      while (i < attributes.length && attributes[i].isWhitespace()) i += 1
      if (i >= attributes.length || (attributes[i] != '"' && attributes[i] != '\'')) continue
      val end = attributes.indexOf(attributes[i], i + 1)
      return if (end < 0) null else decode(attributes.substring(i + 1, end))
    }
  }

  fun element(name: String, body: String): String {
    var search = 0
    while (true) {
      val open = body.indexOf("<$name", search)
      if (open < 0) return ""
      search = open + name.length + 1
      if (search >= body.length) return ""
      val next = body[search]
      if (next != '>' && next != '/' && !next.isWhitespace()) continue
      val tagEnd = body.indexOf('>', search)
      if (tagEnd < 0 || body[tagEnd - 1] == '/') return ""
      val close = body.indexOf("</$name>", tagEnd + 1)
      return if (close < 0) "" else decode(body.substring(tagEnd + 1, close))
    }
  }

  private val ENTITIES = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'")

  fun decode(text: String): String {
    var out = text
    if (out.contains("<![CDATA[")) out = out.replace("<![CDATA[", "").replace("]]>", "")
    if (out.contains('&')) {
      val result = StringBuilder(out.length)
      var i = 0
      while (i < out.length) {
        if (out[i] == '&') {
          val end = out.indexOf(';', i)
          val value = if (end in (i + 1)..(i + 11)) entity(out.substring(i + 1, end)) else null
          if (value != null) {
            result.append(value)
            i = end + 1
            continue
          }
        }
        result.append(out[i])
        i += 1
      }
      out = result.toString()
    }
    return out.trim()
  }

  private fun entity(code: String): String? {
    if (!code.startsWith("#")) return ENTITIES[code.lowercase()]
    val number = if (code.startsWith("#x", ignoreCase = true)) code.drop(2).toIntOrNull(16) else code.drop(1).toIntOrNull()
    return number?.takeIf { Character.isValidCodePoint(it) && it !in 0xD800..0xDFFF }?.let { String(Character.toChars(it)) }
  }

  /** XMLTV time "YYYYMMDDHHmmss +HHMM" as epoch ms (no offset: UTC). */
  fun time(value: String): Double? {
    val text = value.trim()
    fun number(from: Int, length: Int): Int? {
      if (from + length > text.length) return null
      var n = 0
      for (i in from until from + length) {
        val c = text[i]
        if (c !in '0'..'9') return null
        n = n * 10 + (c - '0')
      }
      return n
    }
    val year = number(0, 4) ?: return null
    val month = number(4, 2) ?: return null
    val day = number(6, 2) ?: return null
    val hour = number(8, 2) ?: return null
    val minute = number(10, 2) ?: return null
    val second = number(12, 2)
    var ms = days(year, month, day) * 86_400_000.0 + (hour * 3600 + minute * 60 + (second ?: 0)) * 1000.0
    var i = if (second == null) 12 else 14
    while (i < text.length && text[i] == ' ') i += 1
    if (i < text.length && (text[i] == '+' || text[i] == '-')) {
      val sign = if (text[i] == '+') -1 else 1
      val colon = if (i + 3 < text.length && text[i + 3] == ':') 1 else 0
      val h = number(i + 1, 2)
      val m = number(i + 3 + colon, 2)
      if (h != null && m != null) ms += sign * (h * 60 + m) * 60_000.0
    }
    return ms
  }

  /** Days since 1970-01-01 (proleptic Gregorian). */
  private fun days(year: Int, month: Int, day: Int): Int {
    val y = if (month <= 2) year - 1 else year
    val era = (if (y >= 0) y else y - 399) / 400
    val yoe = y - era * 400
    val doy = (153 * (month + (if (month > 2) -3 else 9)) + 2) / 5 + day - 1
    val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146_097 + doe - 719_468
  }
}
