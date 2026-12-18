package com.plexify.tv.playback

import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.text.Cue
import androidx.media3.common.util.UnstableApi
import androidx.media3.extractor.text.CuesWithTiming
import androidx.media3.extractor.text.DefaultSubtitleParserFactory
import androidx.media3.extractor.text.SubtitleParser
import com.plexify.tv.GuideLoader
import okhttp3.Request
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.util.zip.GZIPInputStream

/** A subtitle file from somewhere else (a Stremio addon), shown over whichever player has the video. */
@OptIn(UnstableApi::class)
internal class ExternalSubtitles private constructor(private val cues: List<CuesWithTiming>) {
  fun at(seconds: Double): List<Cue> {
    val us = (seconds * 1_000_000).toLong()
    return cues.filter { it.startTimeUs <= us && us < end(it) }.flatMap { it.cues }
  }

  private fun end(cue: CuesWithTiming) = if (cue.endTimeUs == androidx.media3.common.C.TIME_UNSET) Long.MAX_VALUE else cue.endTimeUs

  companion object {
    private const val MAX_BYTES = 8L shl 20

    /** Not on the main thread. */
    fun load(address: String): ExternalSubtitles {
      val bytes = GuideLoader.http.newCall(Request.Builder().url(address).build()).execute().use { response ->
        if (!response.isSuccessful) throw IOException("The subtitles' server answered with an error (${response.code}).")
        response.body?.source()?.apply { request(MAX_BYTES) }?.buffer?.readByteArray() ?: ByteArray(0)
      }
      return parse(words(bytes))
    }

    fun parse(text: String): ExternalSubtitles {
      val start = text.take(2000).trimStart()
      val type = when {
        start.startsWith("WEBVTT") -> MimeTypes.TEXT_VTT
        start.contains("[Script Info]", ignoreCase = true) -> MimeTypes.TEXT_SSA
        start.startsWith("<") -> MimeTypes.APPLICATION_TTML
        else -> MimeTypes.APPLICATION_SUBRIP
      }
      val out = ArrayList<CuesWithTiming>()
      DefaultSubtitleParserFactory().create(Format.Builder().setSampleMimeType(type).build())
        .parse(text.toByteArray(), SubtitleParser.OutputOptions.allCues()) { if (it.cues.isNotEmpty()) out += it }
      return ExternalSubtitles(out)
    }

    /** Subtitle files don't say how they're written: UTF-8 if it can be, or else as Windows does. */
    private fun words(raw: ByteArray): String {
      val bytes = if (raw.size > 2 && raw[0] == 0x1F.toByte() && raw[1] == 0x8B.toByte()) GZIPInputStream(raw.inputStream()).readBytes() else raw
      fun starts(vararg mark: Int) = bytes.size >= mark.size && mark.indices.all { bytes[it] == mark[it].toByte() }
      if (starts(0xFF, 0xFE) || starts(0xFE, 0xFF)) return String(bytes, Charsets.UTF_16)
      return try {
        Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString().removePrefix("﻿")
      } catch (_: java.nio.charset.CharacterCodingException) {
        String(bytes, Charset.forName("windows-1252"))
      }
    }
  }
}
