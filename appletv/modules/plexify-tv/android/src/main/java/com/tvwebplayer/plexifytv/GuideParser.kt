package com.tvwebplayer.plexifytv

/**
 * Reads an XMLTV guide, keeping only wanted channels and times. Scans the bytes directly rather than with an
 * XML parser: guides run past 100 MB, and one stray "&" in them would stop a strict parser. The same rules as
 * GuideParser.swift and the website's src/utils/epgWorker.js.
 */
class GuideOptions(
  val keys: Set<String>,
  val from: Double, // epoch ms
  val to: Double,
  val pastKeys: Set<String> = emptySet(), // channels with catch-up keep more of their past
  val pastFrom: Double = 0.0,
)

data class GuideProgramme(
  val title: String,
  val subTitle: String?,
  val description: String,
  val startMs: Double,
  val endMs: Double,
)

object GuideParser {
  private const val MAX_DESCRIPTION = 300
  private val OPEN = "<programme".toByteArray()
  private val CLOSE = "</programme>".toByteArray()

  fun parse(data: ByteArray, count: Int = data.size, options: GuideOptions, progress: ((Double) -> Unit)? = null): Map<String, List<GuideProgramme>> {
    val out = HashMap<String, MutableList<GuideProgramme>>()
    var at = 0
    var seen = 0
    while (true) {
      val start = find(OPEN, data, at, count)
      if (start < 0) break
      seen += 1
      if (seen % 5000 == 0) progress?.invoke(start.toDouble() / maxOf(count, 1))
      val tagEnd = tagEnd(data, start + OPEN.size, count)
      if (tagEnd < 0) break
      val selfClosed = data[tagEnd - 1] == '/'.code.toByte()
      val attributes = text(data, start + OPEN.size, tagEnd)
      val bodyStart = tagEnd + 1
      val bodyEnd = if (selfClosed) bodyStart else find(CLOSE, data, bodyStart, count).let { if (it < 0) count else it }
      at = if (selfClosed) bodyStart else minOf(count, bodyEnd + CLOSE.size)

      val channel = attribute("channel", attributes) ?: continue
      if (options.keys.isNotEmpty() && channel !in options.keys) continue
      val startMs = attribute("start", attributes)?.let(::time) ?: continue
      val endMs = attribute("stop", attributes)?.let(::time) ?: startMs
      val keepFrom = if (channel in options.pastKeys) minOf(options.pastFrom, options.from) else options.from
      if (endMs < keepFrom || startMs > options.to) continue

      val body = text(data, bodyStart, bodyEnd)
      val title = element("title", body)
      var description = element("desc", body)
      if (description.length > MAX_DESCRIPTION) description = description.substring(0, MAX_DESCRIPTION) + "…"
      val sub = element("sub-title", body)
      out.getOrPut(channel) { ArrayList() }.add(
        GuideProgramme(title, if (sub.isEmpty() || sub == title) null else sub, description, startMs, endMs)
      )
    }
    for (list in out.values) list.sortBy { it.startMs }
    return out
  }

  // Scanning

  private fun find(needle: ByteArray, data: ByteArray, from: Int, count: Int): Int {
    val first = needle[0]
    val last = count - needle.size
    var i = from
    outer@ while (i <= last) {
      if (data[i] != first) {
        i += 1
        continue
      }
      for (j in 1 until needle.size) {
        if (data[i + j] != needle[j]) {
          i += 1
          continue@outer
        }
      }
      return i
    }
    return -1
  }

  /** The ">" that ends a tag, skipping any inside quotes. */
  private fun tagEnd(data: ByteArray, from: Int, count: Int): Int {
    var quote = 0
    var i = from
    while (i < count) {
      val c = data[i].toInt()
      if (quote != 0) {
        if (c == quote) quote = 0
      } else if (c == 0x22 || c == 0x27) {
        quote = c
      } else if (c == 0x3E) {
        return i
      }
      i += 1
    }
    return -1
  }

  private fun text(data: ByteArray, from: Int, to: Int): String =
    if (to > from) String(data, from, to - from, Charsets.UTF_8) else ""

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
      var i = found + name.length
      while (i < attributes.length && attributes[i].isWhitespace()) i++
      if (i >= attributes.length || attributes[i] != '=') continue
      i++
      while (i < attributes.length && attributes[i].isWhitespace()) i++
      if (i >= attributes.length || (attributes[i] != '"' && attributes[i] != '\'')) continue
      val quote = attributes[i]
      val end = attributes.indexOf(quote, i + 1)
      if (end < 0) return null
      return decode(attributes.substring(i + 1, end))
    }
  }

  fun element(name: String, body: String): String {
    var search = 0
    while (true) {
      val open = body.indexOf("<$name", search)
      if (open < 0) return ""
      val after = open + name.length + 1
      search = after
      if (after >= body.length) return ""
      val next = body[after]
      if (next != '>' && next != '/' && !next.isWhitespace()) continue
      val tagEnd = body.indexOf('>', after)
      if (tagEnd < 0) return ""
      if (body[tagEnd - 1] == '/') return ""
      val close = body.indexOf("</$name>", tagEnd + 1)
      if (close < 0) return ""
      return decode(body.substring(tagEnd + 1, close))
    }
  }

  private val ENTITIES = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'")

  fun decode(input: String): String {
    var out = input
    if (out.contains("<![CDATA[")) out = out.replace("<![CDATA[", "").replace("]]>", "")
    if (out.contains('&')) {
      val result = StringBuilder(out.length)
      var i = 0
      while (i < out.length) {
        if (out[i] == '&') {
          var end = i + 1
          val limit = minOf(out.length, i + 12)
          while (end < limit && out[end] != ';') end++
          if (end < limit) {
            val value = entity(out.substring(i + 1, end))
            if (value != null) {
              result.append(value)
              i = end + 1
              continue
            }
          }
        }
        result.append(out[i])
        i++
      }
      out = result.toString()
    }
    return out.trim()
  }

  private fun entity(code: String): String? {
    if (code.startsWith("#")) {
      val digits = code.substring(1)
      val number = if (digits.startsWith("x") || digits.startsWith("X")) digits.substring(1).toIntOrNull(16) else digits.toIntOrNull()
      return number?.takeIf { Character.isValidCodePoint(it) }?.let { String(Character.toChars(it)) }
    }
    return ENTITIES[code.lowercase()]
  }

  /** XMLTV time "YYYYMMDDHHmmss +HHMM" as epoch ms (no offset: UTC). */
  fun time(value: String): Double? {
    val chars = value.trim()
    fun number(from: Int, length: Int): Int? {
      if (from + length > chars.length) return null
      var n = 0
      for (k in from until from + length) {
        val c = chars[k]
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
    var ms = days(year, month, day).toDouble() * 86_400_000 + (hour * 3600 + minute * 60 + (second ?: 0)).toDouble() * 1000
    var i = if (second == null) 12 else 14
    while (i < chars.length && chars[i] == ' ') i++
    if (i < chars.length && (chars[i] == '+' || chars[i] == '-')) {
      val sign = if (chars[i] == '+') -1.0 else 1.0
      val colon = if (i + 3 < chars.length && chars[i + 3] == ':') 1 else 0
      val h = number(i + 1, 2)
      val m = number(i + 3 + colon, 2)
      if (h != null && m != null) ms += sign * (h * 60 + m) * 60_000
    }
    return ms
  }

  /** Days since 1970-01-01 (proleptic Gregorian). */
  private fun days(year: Int, month: Int, day: Int): Int {
    val y = if (month <= 2) year - 1 else year
    val era = (if (y >= 0) y else y - 399) / 400
    val yoe = y - era * 400
    val doy = (153 * (month + if (month > 2) -3 else 9) + 2) / 5 + day - 1
    val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146_097 + doe - 719_468
  }
}
