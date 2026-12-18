package com.tvwebplayer.plexifytv

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The Kotlin signature has to be the website's (src/utils/shazam.js), to the byte. signatures.json is what the website's
 * makes of the same made-up sound: tests/android/signature-fixture.mjs writes it.
 */
class SongSignatureTest {
  private fun sound(rate: Int, seconds: Int): FloatArray {
    val pcm = FloatArray(rate * seconds)
    var seed = 12345
    val periods = intArrayOf(rate / 220, rate / 440, rate / 1250, rate / 2600, rate / 4100)
    for (i in pcm.indices) {
      seed = seed * 1103515245 + 12345
      val noise = ((seed ushr 16) and 0x7fff) - 16384
      val beat = i / (rate shr 2)
      var tone = 0
      periods.forEachIndexed { k, p -> if ((beat + k) % 3 != 0) tone += (i % p) * 8192 / p - 4096 }
      pcm[i] = ((tone + (noise shr 3)).toDouble() / 32768).toFloat()
    }
    return pcm
  }

  @Test
  fun matchesTheWebsite() {
    val json = javaClass.classLoader!!.getResource("signatures.json")!!.readText()
    val cases = Regex("""\{\s*"rate":\s*(\d+),\s*"seconds":\s*(\d+),\s*"uri":\s*"([^"]+)",\s*"samplems":\s*(\d+),\s*"start":\s*([\d.]+)\s*\}""").findAll(json).toList()
    assertEquals(3, cases.size)
    for (case in cases) {
      val (rate, seconds, uri, samplems, start) = case.destructured
      val made = SongSignature.fromPcm(sound(rate.toInt(), seconds.toInt()), rate.toInt())
      assertEquals("signature at $rate Hz", uri, made.uri)
      assertEquals(samplems.toInt(), made.milliseconds)
      assertEquals(start.toDouble(), made.start, 1e-9)
    }
  }
}
