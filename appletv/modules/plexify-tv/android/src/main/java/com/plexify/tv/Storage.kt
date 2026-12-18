package com.plexify.tv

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
 * Where the app keeps things. Unlike on Apple TV, files stay until the app is removed. Small values are in preferences,
 * and logins too, encrypted with a key that never leaves the TV's keystore.
 */
internal class Storage(context: Context) {
  private val folder = File(context.filesDir, "store")
  private val plain: SharedPreferences = context.getSharedPreferences("app", Context.MODE_PRIVATE)
  private val secrets: SharedPreferences = context.getSharedPreferences("secrets", Context.MODE_PRIVATE)

  fun local(key: String): String? = plain.getString(key, null)

  fun setLocal(key: String, value: String?) = plain.edit().putString(key, value).apply() // null removes it

  // Files

  private fun file(key: String): File {
    val hash = MessageDigest.getInstance("SHA-256").digest(key.toByteArray())
    return File(folder, hash.joinToString("") { "%02x".format(it) })
  }

  fun read(key: String): String? = file(key).takeIf { it.isFile }?.readText()

  /** Written beside it and then put in its place, so it's never half there. */
  fun write(key: String, text: String) {
    folder.mkdirs()
    val to = file(key)
    val next = File(folder, "${to.name}.new")
    next.writeText(text)
    if (!next.renameTo(to)) {
      next.delete()
      throw java.io.IOException("Couldn't save to this TV's storage.")
    }
  }

  fun delete(key: String) { file(key).delete() }

  // Logins

  private fun key(): SecretKey {
    val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).run {
      init(
        KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .build()
      )
      generateKey()
    }
  }

  /** null when there's none, or the TV has lost its key: as if it had never been kept. */
  fun secret(key: String): String? = runCatching {
    val (iv, data) = secrets.getString(key, null)?.split(":")?.map { Base64.decode(it, Base64.NO_WRAP) } ?: return null
    val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
    String(cipher.doFinal(data))
  }.getOrNull()

  fun setSecret(key: String, value: String?): Boolean = runCatching {
    if (value == null) {
      secrets.edit().remove(key).apply()
      return true
    }
    val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
    val data = cipher.doFinal(value.toByteArray())
    secrets.edit().putString(key, listOf(cipher.iv, data).joinToString(":") { Base64.encodeToString(it, Base64.NO_WRAP) }).apply()
    true
  }.getOrDefault(false)

  private companion object {
    const val KEYSTORE = "AndroidKeyStore"
    const val ALIAS = "plexify"
    const val CIPHER = "AES/GCM/NoPadding"
  }
}
