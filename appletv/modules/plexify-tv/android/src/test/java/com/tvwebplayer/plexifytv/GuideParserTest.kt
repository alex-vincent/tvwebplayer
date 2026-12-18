package com.tvwebplayer.plexifytv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The same cases as the Apple TV app's tests/swift guide tests. */
class GuideParserTest {
  private val xml = """<?xml version="1.0" encoding="UTF-8"?>
<tv>
<channel id="one"><display-name>One</display-name></channel>
<programme start="20260101120000 +0100" stop="20260101130000 +0100" channel="one"><title lang="en">News &amp; Weather</title><sub-title>News &amp; Weather</sub-title><desc>Today&#39;s &#x41; news</desc></programme>
<programme start="20260101100000 +0000" stop="20260101110000 +0000" channel="one"><title><![CDATA[Morning]]></title><sub-title>Part 2</sub-title></programme>
<programme start="20260101100000 +0000" stop="20260101110000 +0000" channel="two"><title>Elsewhere</title></programme>
<programme channel='one' start='20260105100000' stop='20260105110000'/>
</tv>""".toByteArray()

  private val from = GuideParser.time("20260101000000 +0000")!!
  private val to = GuideParser.time("20260102000000 +0000")!!

  @Test
  fun keepsWantedChannelsAndTimes() {
    val guide = GuideParser.parse(xml, options = GuideOptions(setOf("one"), from, to))
    assertEquals(setOf("one"), guide.keys)
    val list = guide["one"]!!
    assertEquals(listOf("Morning", "News & Weather"), list.map { it.title })
    assertEquals("Part 2", list[0].subTitle)
    assertNull(list[1].subTitle) // the same as the title
    assertEquals("Today's A news", list[1].description)
  }

  @Test
  fun readsTimesWithOffsets() {
    assertEquals(GuideParser.time("20260101110000 +0000"), GuideParser.time("20260101120000 +0100"))
    assertEquals(GuideParser.time("20260101133000 +0000"), GuideParser.time("20260101120000 -01:30"))
    assertEquals(1767268800000.0, GuideParser.time("20260101120000")!!, 0.0)
    assertNull(GuideParser.time("2026"))
  }

  @Test
  fun everyChannelWhenNoneAreNamed() {
    val guide = GuideParser.parse(xml, options = GuideOptions(emptySet(), from, to))
    assertEquals(setOf("one", "two"), guide.keys)
  }

  @Test
  fun writesJson() {
    val json = GuideLoader.json(mapOf("a\"b" to listOf(GuideProgramme("T\n", null, "d", 1.0, 2.0))))
    assertEquals("""{"a\"b":[{"title":"T\n","description":"d","startMs":1,"endMs":2}]}""", json)
  }
}
