package com.tvwebplayer.plexifytv

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.File
import java.io.IOException
import java.nio.ByteOrder
import java.util.Base64
import java.util.UUID
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * What Shazam knows a song by, made from a few seconds of it. Android has no ShazamKit, so this is how the app finds the
 * songs on the radio. It's the website's src/utils/shazam.js, which takes many seconds to run in the app's JavaScript,
 * and it has to give the same answer as that one, to the byte (see SongSignatureTest).
 */
object SongSignature {
  class Failure(message: String) : IOException(message)

  const val RATE = 16000
  const val SECONDS = 12 // what's used: the middle of a longer clip

  /** `start`: where in the clip the part used begins, in seconds. */
  class Signature(val uri: String, val milliseconds: Int, val start: Double)

  /** `audio`: AAC (ADTS) or MP3 frames. */
  fun make(audio: ByteArray, kind: String, cache: File): Signature {
    val (pcm, rate) = decode(audio, kind, cache)
    return fromPcm(pcm, rate)
  }

  /** Mono samples (-1..1) at any rate: the middle 12 seconds, as the website's signatureFromPcm. */
  fun fromPcm(pcm: FloatArray, rate: Int): Signature {
    val wanted = SECONDS * rate
    val start = if (pcm.size > wanted) (pcm.size - wanted) / 2 else 0
    val part = if (start > 0) pcm.copyOfRange(start, start + wanted) else pcm
    val made = fromSamples(resample(part, rate))
    return Signature(made.uri, made.milliseconds, made.start + start.toDouble() / rate)
  }

  /** 16 kHz samples. */
  fun fromSamples(samples: ShortArray): Signature {
    val length = SECONDS * RATE
    val start = if (samples.size > length) (samples.size shr 1) - (length shr 1) else 0
    val part = if (samples.size > length) samples.copyOfRange(start, start + length) else samples
    return Signature(
      uri = "data:audio/vnd.shazam.sig;base64," + Base64.getEncoder().encodeToString(encode(peaks(part), part.size)),
      milliseconds = ((part.size.toDouble() / RATE).toFloat() * 1000f).toInt(),
      start = start.toDouble() / RATE,
    )
  }

  // Samples

  /** Mono, at the sound's own rate. */
  fun decode(audio: ByteArray, kind: String, cache: File): Pair<FloatArray, Int> {
    val file = File(cache, "${UUID.randomUUID()}.${if (kind == "mp3") "mp3" else "aac"}")
    file.writeBytes(audio)
    val extractor = MediaExtractor()
    var codec: MediaCodec? = null
    try {
      extractor.setDataSource(file.absolutePath)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: throw Failure("The station's sound can't be read.")
      extractor.selectTrack(track)
      val format = extractor.getTrackFormat(track)
      val decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
      codec = decoder
      decoder.configure(format, null, null, 0)
      decoder.start()

      var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
      var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      var floats = false
      var out = FloatArray(rate * 30)
      var count = 0
      val info = MediaCodec.BufferInfo()
      var inputDone = false
      while (true) {
        if (!inputDone) {
          val index = decoder.dequeueInputBuffer(10_000)
          if (index >= 0) {
            val buffer = decoder.getInputBuffer(index)!!
            val size = extractor.readSampleData(buffer, 0)
            if (size < 0) {
              decoder.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              decoder.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
        val index = decoder.dequeueOutputBuffer(info, 10_000)
        if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          val now = decoder.outputFormat
          rate = now.getInteger(MediaFormat.KEY_SAMPLE_RATE)
          channels = now.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
          floats = now.containsKey(MediaFormat.KEY_PCM_ENCODING) && now.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
        } else if (index >= 0) {
          val buffer = decoder.getOutputBuffer(index)!!.order(ByteOrder.nativeOrder())
          buffer.position(info.offset)
          buffer.limit(info.offset + info.size)
          val frames = info.size / (channels * if (floats) 4 else 2)
          if (count + frames > out.size) out = out.copyOf(max(out.size * 2, count + frames))
          if (floats) {
            val values = buffer.asFloatBuffer()
            for (i in 0 until frames) {
              var sum = 0f
              for (c in 0 until channels) sum += values.get(i * channels + c)
              out[count++] = sum / channels
            }
          } else {
            val values = buffer.asShortBuffer()
            for (i in 0 until frames) {
              var sum = 0f
              for (c in 0 until channels) sum += values.get(i * channels + c) / 32768f
              out[count++] = sum / channels
            }
          }
          decoder.releaseOutputBuffer(index, false)
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
        }
      }
      if (count < rate * 3) throw Failure("There's too little sound to go by.")
      return out.copyOf(count) to rate
    } catch (e: Failure) {
      throw e
    } catch (e: Exception) {
      throw Failure("The station's sound can't be read.")
    } finally {
      try { codec?.stop() } catch (_: Exception) {}
      codec?.release()
      extractor.release()
      file.delete()
    }
  }

  /** The website's resampleTo16k: a windowed-sinc low-pass, so nothing above 8 kHz folds back. */
  fun resample(pcm: FloatArray, sampleRate: Int): ShortArray {
    val ratio = sampleRate.toDouble() / RATE
    val outLength = floor(pcm.size / ratio).toInt()
    val out = ShortArray(outLength)
    val cutoff = (0.475 * RATE) / sampleRate
    val halfWidth = max(8, ceil(8 * max(1.0, ratio)).toInt())
    val steps = 64
    val table = FloatArray(halfWidth * steps + 2)
    for (n in table.indices) {
      val d = n.toDouble() / steps
      val x = 2 * cutoff * d
      val sinc = if (x == 0.0) 1.0 else sin(PI * x) / (PI * x)
      val w = if (d >= halfWidth) 0.0 else 0.42 + 0.5 * cos((PI * d) / halfWidth) + 0.08 * cos((2 * PI * d) / halfWidth)
      table[n] = (sinc * w).toFloat()
    }
    for (i in 0 until outLength) {
      val t = i * ratio
      val first = max(0, ceil(t - halfWidth).toInt())
      val last = min(pcm.size - 1, floor(t + halfWidth).toInt())
      var sum = 0.0
      var weights = 0.0
      for (k in first..last) {
        val pos = abs(k - t) * steps
        val n = pos.toInt()
        val h = table[n].toDouble() + (table[n + 1].toDouble() - table[n].toDouble()) * (pos - n)
        sum += pcm[k].toDouble() * h
        weights += h
      }
      val y = if (weights != 0.0) sum / weights else 0.0
      out[i] = max(-32768.0, min(32767.0, truncate(y * 32767))).toInt().toShort()
    }
    return out
  }

  private fun truncate(x: Double) = if (x < 0) ceil(x) else floor(x)

  // Peaks

  private class Peak(val frame: Int, val magnitude: Int, val bin: Int)

  private const val FRAME = 2048
  private const val HOP = 128
  private const val BINS = FRAME / 2 + 1
  private const val HISTORY = 256
  private const val PEAK_LAG = 45
  private const val REFERENCE_LAG = 48
  private val FREQUENCY_NEIGHBOURS = intArrayOf(2, 3, 6, 9)
  private val TIME_NEIGHBOURS = intArrayOf(4, 7, 14, 21, 28, 35, 42)
  private val SPREAD_BACK = intArrayOf(1, 3, 6)

  private val HANN = FloatArray(FRAME) { sin(PI * (it + 1) / (FRAME + 1)).pow(2).toFloat() }
  private val REVERSED = IntArray(FRAME) { i ->
    var x = i
    var y = 0
    repeat(11) { y = (y shl 1) or (x and 1); x = x shr 1 }
    y
  }
  private val COS = DoubleArray(FRAME / 2) { cos(-2 * PI * it / FRAME) }
  private val SIN = DoubleArray(FRAME / 2) { sin(-2 * PI * it / FRAME) }

  private fun power(frame: DoubleArray, re: DoubleArray, im: DoubleArray, out: FloatArray) {
    for (i in 0 until FRAME) {
      re[REVERSED[i]] = frame[i]
      im[REVERSED[i]] = 0.0
    }
    var size = 2
    while (size <= FRAME) {
      val half = size shr 1
      val step = FRAME / size
      var start = 0
      while (start < FRAME) {
        for (k in 0 until half) {
          val c = COS[k * step]
          val s = SIN[k * step]
          val a = start + k
          val b = a + half
          val tr = re[b] * c - im[b] * s
          val ti = re[b] * s + im[b] * c
          re[b] = re[a] - tr
          im[b] = im[a] - ti
          re[a] += tr
          im[a] += ti
        }
        start += size
      }
      size = size shl 1
    }
    for (bin in 0 until BINS) out[bin] = max(((re[bin] * re[bin] + im[bin] * im[bin]) / 131072).toFloat().toDouble(), 1e-10).toFloat()
  }

  private fun logMagnitude(power: Float): Float = max(ln(power.toDouble()).toFloat(), 1f / 64) * 1477.3f + 6144f

  private fun toI32(x: Float): Int = if (x.isNaN()) 0 else x.toDouble().coerceIn(-2147483648.0, 2147483647.0).toInt()

  private fun refine(bin: Int, below: Float, peak: Float, above: Float): Int {
    val curvature = peak * 2 - below - above
    val shift = (above - below) * 32 / curvature
    return (bin * 64 + toI32(shift)) and 0xffff
  }

  private fun band(hz: Int): Int = when (hz) {
    in 250..519 -> 0
    in 520..1449 -> 1
    in 1450..3499 -> 2
    in 3500..5500 -> 3
    else -> -1
  }

  private fun peaks(samples: ShortArray): List<List<Peak>> {
    val power = Array(HISTORY) { FloatArray(BINS) }
    val spread = Array(HISTORY) { FloatArray(BINS) }
    val bands = List(4) { ArrayList<Peak>() }
    val window = ShortArray(FRAME)
    val windowed = DoubleArray(FRAME)
    val re = DoubleArray(FRAME)
    val im = DoubleArray(FRAME)
    var count = 0
    fun slot(lag: Int) = (count + HISTORY - 1 - lag) % HISTORY

    var offset = 0
    while (offset + HOP <= samples.size) {
      System.arraycopy(window, HOP, window, 0, FRAME - HOP)
      System.arraycopy(samples, offset, window, FRAME - HOP, HOP)
      for (i in 0 until FRAME) windowed[i] = (window[i] * HANN[i]).toDouble()
      offset += HOP
      count += 1

      val now = slot(0)
      val p = power[now]
      val s = spread[now]
      power(windowed, re, im, p)
      System.arraycopy(p, 0, s, 0, BINS)
      for (bin in 0 until BINS - 2) s[bin] = max(p[bin], max(p[bin + 1], p[bin + 2]))
      for (lag in SPREAD_BACK) {
        val earlier = spread[slot(lag)]
        for (bin in 0 until BINS) if (s[bin] > earlier[bin]) earlier[bin] = s[bin]
      }
      if (count <= PEAK_LAG) continue

      val frameIndex = count - 1 - PEAK_LAG
      val candidate = power[slot(PEAK_LAG)]
      val reference = spread[slot(REFERENCE_LAG)]
      val neighbours = TIME_NEIGHBOURS.flatMap { listOf(spread[slot(REFERENCE_LAG - it)], spread[slot(REFERENCE_LAG + it)]) }
      for (bin in 10..1014) {
        val value = candidate[bin]
        val below = bin - 1
        if (value < 1f / 64 || value < reference[below]) continue
        if (!FREQUENCY_NEIGHBOURS.all { value > reference[below - it] && value > reference[below + it] }) continue
        if (!neighbours.all { value > it[below] }) continue
        val magnitude = logMagnitude(value)
        val refined = refine(bin, logMagnitude(candidate[bin - 1]), magnitude, logMagnitude(candidate[bin + 1]))
        val b = band(refined * 125 / 1024)
        if (b < 0) continue
        bands[b].add(Peak(frameIndex, min(65535, magnitude.toInt()), refined))
      }
    }
    return bands
  }

  // Shazam's format

  private fun encode(bands: List<List<Peak>>, count: Int): ByteArray {
    val body = ArrayList<Byte>()
    fun word(list: MutableList<Byte>, v: Long) {
      for (shift in intArrayOf(0, 8, 16, 24)) list.add((v shr shift).toByte())
    }
    bands.forEachIndexed { band, peaks ->
      if (peaks.isEmpty()) return@forEachIndexed
      val bytes = ArrayList<Byte>()
      var previous = 0
      for (peak in peaks) {
        var delta = peak.frame - previous
        if (delta >= 0xff) {
          bytes.add(0xff.toByte())
          word(bytes, peak.frame.toLong())
          delta = 0
        }
        bytes.add(delta.toByte())
        bytes.add((peak.magnitude and 0xff).toByte())
        bytes.add((peak.magnitude shr 8).toByte())
        bytes.add((peak.bin and 0xff).toByte())
        bytes.add((peak.bin shr 8).toByte())
        previous = peak.frame
      }
      word(body, 0x60030040L + band)
      word(body, bytes.size.toLong())
      body.addAll(bytes)
      while (body.size % 4 != 0) body.add(0)
    }
    val length = (body.size + 8).toLong()
    val rest = ArrayList<Byte>()
    for (v in longArrayOf(length, 0x94119c00L, 0, 0, 0, 3L shl 27, 0, 0, (count + RATE * 24 / 100).toLong(), 0x007c0000L, 0x40000000L, length)) word(rest, v)
    rest.addAll(body)
    val restBytes = rest.toByteArray()
    val head = ArrayList<Byte>()
    word(head, 0xcafe2580L)
    word(head, crc32(restBytes))
    return head.toByteArray() + restBytes
  }

  private fun crc32(bytes: ByteArray): Long = java.util.zip.CRC32().apply { update(bytes) }.value
}
