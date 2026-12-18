package com.plexify.tv.playback

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.text.Layout
import android.text.SpannableString
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextPaint
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.text.style.UnderlineSpan
import android.view.View
import androidx.annotation.OptIn
import androidx.media3.common.text.Cue
import androidx.media3.common.util.UnstableApi
import kotlin.math.ceil
import kotlin.math.min

/** Draws subtitles as the Apple TV app does (AetherPlayback.swift): words on a dark backing, pictures in their place. */
@OptIn(UnstableApi::class)
internal class CaptionView(context: Context) : View(context) {
  private var cues: List<Cue> = emptyList()
  /** How far up those at the bottom go, as a share of the height. */
  var lift = 0.0
    set(value) { if (field != value) { field = value; invalidate() } }

  private val words = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    color = 0xFFFFFFFF.toInt()
    typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
  }
  private val backing = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x99000000.toInt() }
  private val pictures = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)

  fun show(next: List<Cue>) {
    if (next == cues) return
    cues = next
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    val w = width.toFloat()
    val h = height.toFloat()
    if (h <= 0 || cues.isEmpty()) return
    var top = h * 0.06f
    var bottom = h * (0.94f - lift.toFloat())
    for (cue in cues) {
      if (cue.bitmap != null) { picture(canvas, cue, w, h); continue }
      val text = plain(cue.text ?: continue)
      if (text.isBlank()) continue
      words.textSize = h / 24 // in a guide-sized picture too
      words.setShadowLayer(words.textSize / 12, 0f, words.textSize / 24, 0xFF000000.toInt())
      val layout = StaticLayout.Builder.obtain(text, 0, text.length, words, (w * 0.8f).toInt())
        .setAlignment(Layout.Alignment.ALIGN_CENTER).setIncludePad(false).build()
      // On a dark backing: captions are often over white graphics
      val padX = h / 60
      val padY = h / 180
      val wide = ceil((0 until layout.lineCount).maxOf(layout::getLineWidth)) + padX * 2
      val high = layout.height + padY * 2
      val atTop = cue.line != Cue.DIMEN_UNSET && cue.lineType == Cue.LINE_TYPE_FRACTION && cue.line < 0.4f && cue.lineAnchor != Cue.ANCHOR_TYPE_END
      if (!atTop) bottom -= high
      val y = if (atTop) top else bottom
      if (atTop) top += high
      canvas.drawRoundRect(RectF((w - wide) / 2, y, (w + wide) / 2, y + high), h / 110, h / 110, backing)
      canvas.save()
      canvas.translate((w - layout.width) / 2, y + padY)
      layout.draw(canvas)
      canvas.restore()
    }
  }

  /** Its colors, italics and underlines, and nothing else it asks for. */
  private fun plain(text: CharSequence): CharSequence {
    val trimmed = text.trim()
    if (trimmed !is Spanned) return trimmed.toString()
    val out = SpannableString(trimmed.toString())
    for (span in trimmed.getSpans(0, trimmed.length, Any::class.java)) {
      if (span is ForegroundColorSpan || span is StyleSpan || span is UnderlineSpan) out.setSpan(span, trimmed.getSpanStart(span), trimmed.getSpanEnd(span), 0)
    }
    return out
  }

  /** Its place is in shares of its canvas, which is as wide as the picture and centred on it. */
  private fun picture(canvas: Canvas, cue: Cue, w: Float, h: Float) {
    val bitmap = cue.bitmap ?: return
    val scale = min(w / 16, h / 9)
    val cw = 16 * scale
    val ch = 9 * scale
    val wide = if (cue.size != Cue.DIMEN_UNSET) cue.size * cw else bitmap.width * ch / 1080
    val high = if (cue.bitmapHeight != Cue.DIMEN_UNSET) cue.bitmapHeight * ch else wide * bitmap.height / bitmap.width
    fun before(anchor: Int, length: Float) = when (anchor) { Cue.ANCHOR_TYPE_END -> length; Cue.ANCHOR_TYPE_MIDDLE -> length / 2; else -> 0f }
    val x = (if (cue.position != Cue.DIMEN_UNSET) cue.position else 0.5f) * cw - before(if (cue.position != Cue.DIMEN_UNSET) cue.positionAnchor else Cue.ANCHOR_TYPE_MIDDLE, wide)
    var y = (if (cue.line != Cue.DIMEN_UNSET) cue.line else 0.94f) * ch - before(if (cue.line != Cue.DIMEN_UNSET) cue.lineAnchor else Cue.ANCHOR_TYPE_END, high)
    if (y + high / 2 > ch / 2) y -= h * lift.toFloat()
    val left = (w - cw) / 2 + x
    val topEdge = (h - ch) / 2 + y
    canvas.drawBitmap(bitmap, null, RectF(left, topEdge, left + wide, topEdge + high), pictures)
  }
}
