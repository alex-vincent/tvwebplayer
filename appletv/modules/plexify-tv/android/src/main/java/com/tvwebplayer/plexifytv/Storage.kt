package com.tvwebplayer.plexifytv

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Where the app keeps things, as Storage.swift does on the Apple TV. Small values in SharedPreferences, logins
 * there too but sealed with a key in the Android Keystore, and the big, replaceable things (channels, guide,
 * catalogs) as files. Android doesn't empty the app's files the way tvOS empties caches.
 */
class Storage(context: Context) {
  private val prefs: SharedPreferences = context.getSharedPreferences("app", Context.MODE_PRIVATE)
  private val secrets: SharedPreferences = context.getSharedPreferences("secrets", Context.MODE_PRIVATE)
  private val folder = File(context.filesDir, "store").apply { mkdirs() }

  fun localGet(key: String): String? = prefs.getString(key, null)

  fun localSet(key: String, value: String?) {
    prefs.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply()
  }

  private fun file(key: String): File {
    val name = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
    return File(folder, name)
  }

  fun read(key: String): String? = file(key).takeIf { it.exists() }?.readText()

  fun write(key: String, text: String) {
    folder.mkdirs()
    val target = file(key)
    val temporary = File(folder, "${target.name}.tmp")
    temporary.writeText(text)
    if (!temporary.renameTo(target)) {
      target.delete()
      temporary.renameTo(target)
    }
  }

  fun delete(key: String) {
    file(key).delete()
  }

  // Logins

  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    )
    return generator.generateKey()
  }

  fun secret(key: String): String? {
    val sealed = secrets.getString(key, null) ?: return null
    return try {
      val bytes = Base64.decode(sealed, Base64.NO_WRAP)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, IV))
      String(cipher.doFinal(bytes, IV, bytes.size - IV), Charsets.UTF_8)
    } catch (e: Exception) {
      null // a key lost with a restore from another device: sign in again
    }
  }

  fun setSecret(key: String, value: String?): Boolean {
    if (value == null) {
      secrets.edit().remove(key).apply()
      return true
    }
    return try {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.ENCRYPT_MODE, key())
      val sealed = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
      secrets.edit().putString(key, Base64.encodeToString(sealed, Base64.NO_WRAP)).apply()
      true
    } catch (e: Exception) {
      false
    }
  }

  companion object {
    private const val ALIAS = "plexify"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV = 12
  }
}
