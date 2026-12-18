package com.plexify.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.InputStream

/** The same as tests/swift/Tests/GuideTests, for the Android reader. */
class GuideTest {
  /** Gives a few bytes at a time, as a slow server does. */
  private class Slow(private val data: ByteArray, private val step: Int) : InputStream() {
    private var at = 0
    override fun read() = if (at < data.size) data[at++].toInt() and 0xFF else -1
    override fun read(b: ByteArray, off: Int, len: Int): Int {
      if (at >= data.size) return -1
      val n = minOf(len, step, data.size - at)
      System.arraycopy(data, at, b, off, n)
      at += n
      return n
    }
  }

  private fun guide(xml: String, keys: Set<String> = emptySet(), from: Double = 0.0, to: Double = Double.MAX_VALUE, pastKeys: Set<String> = emptySet(), pastFrom: Double = 0.0, step: Int = 7) =
    GuideParser.parse(Slow(xml.toByteArray(), step), GuideOptions(keys, from, to, pastKeys, pastFrom))

  private fun parse(xml: String) = guide(xml).channels

  @Test fun times() {
    assertEquals(1_797_357_600_000.0, GuideParser.time("20261215180000 +0000")!!, 0.0)
    assertEquals(1_797_352_200_000.0, GuideParser.time("20261215180000 +0130")!!, 0.0)
    assertEquals(1_797_375_600_000.0, GuideParser.time("20261215180000 -05:00")!!, 0.0)
    assertEquals(1_797_357_600_000.0, GuideParser.time("20261215180000")!!, 0.0)
    assertEquals(1_797_357_600_000.0, GuideParser.time("202612151800 +0000")!!, 0.0)
    assertNull(GuideParser.time("soon"))
  }

  @Test fun readsProgrammes() {
    val xml = """
      <?xml version="1.0"?><tv><channel id="a&amp;b"><display-name>A</display-name></channel>
      <programme channel="a&amp;b" start="20261215190000 +0000" stop="20261215200000 +0000"><title lang="en">Second</title></programme>
      <programme start='20261215180000 +0000' stop='20261215190000 +0000' channel='a&amp;b'>
        <title lang="en"><![CDATA[First & foremost]]></title><sub-title>Part 1</sub-title><desc>It&#39;s a test &#x2014; R&D &unknown;</desc>
      </programme></tv>
    """
    val list = parse(xml)["a&b"]!!
    assertEquals(listOf("First & foremost", "Second"), list.map { it.title })
    assertEquals("Part 1", list[0].subTitle)
    assertEquals("It's a test — R&D &unknown;", list[0].description)
    assertEquals(1_797_361_200_000.0, list[0].endMs, 0.0)
    assertNull(list[1].subTitle)
  }

  @Test fun keepsOnlyWhatsWanted() {
    fun entry(ch: String, start: String, stop: String) = "<programme start=\"$start +0000\" stop=\"$stop +0000\" channel=\"$ch\"><title>$ch$start</title></programme>"
    val xml = "<tv>" + entry("a", "20261215100000", "20261215110000") + entry("a", "20261215180000", "20261215190000") + entry("b", "20261215100000", "20261215110000") +
      entry("c", "20261215180000", "20261215190000") + entry("a", "20261225180000", "20261225190000") + "</tv>"
    val now = GuideParser.time("20261215183000")!!
    val found = guide(xml, setOf("a", "b"), now, now + 36 * 3_600_000, setOf("b"), now - 96 * 3_600_000).channels
    assertEquals(1, found["a"]!!.size)
    assertEquals("catch-up channels keep their past", 1, found["b"]!!.size)
    assertNull(found["c"])
  }

  @Test fun oddFiles() {
    assertTrue(parse("").isEmpty())
    assertTrue(parse("<tv><programme start=").isEmpty())
    assertEquals(2, parse("<tv><programme start=\"20261215180000\" channel=\"a\"/><programme start=\"20261215190000\" channel=\"a\"><title>x")["a"]!!.size)
    assertEquals("5 > 3", parse("<tv><programme start=\"20261215180000\" channel=\"a\"><title>5 > 3</title><desc/></programme></tv>")["a"]!![0].title)
    assertFalse("a web page isn't a guide", guide("<!doctype html><html><body>Not found</body></html>").isGuide)
    assertTrue("an empty guide is", guide("<?xml version=\"1.0\"?><tv></tv>").isGuide)
  }

  @Test fun longGuide() {
    val one = "<programme start=\"20261215180000 +0000\" stop=\"20261215190000 +0000\" channel=\"%s\"><title>A programme</title><desc>Something of the usual length for a description, more or less.</desc></programme>\n"
    val data = (one.format("x").repeat(200_000) + one.format("y")).toByteArray()
    val started = System.nanoTime()
    val found = GuideParser.parse(data.inputStream(), GuideOptions(setOf("y"), 0.0, Double.MAX_VALUE))
    println("${data.size / 1_000_000} MB in ${(System.nanoTime() - started) / 1_000_000} ms")
    assertEquals(1, found.channels["y"]!!.size)
    assertEquals(1, found.channels.size)
  }

  @Test fun json() {
    val text = GuideLoader.json(Guide(mapOf("a\"b" to listOf(GuideProgramme("Line\nbreak \\ ü", null, "x", 1_797_361_200_000.0, 1_797_361_200_001.0))), true))
    assertEquals("{\"a\\\"b\":[{\"title\":\"Line\\u000abreak \\\\ ü\",\"description\":\"x\",\"startMs\":1797361200000,\"endMs\":1797361200001}]}", text)
  }
}
