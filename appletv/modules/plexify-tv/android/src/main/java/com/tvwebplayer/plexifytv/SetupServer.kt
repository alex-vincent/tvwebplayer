package com.tvwebplayer.plexifytv

import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * A small web page the TV serves on the home network, so a phone can type the sign-in. Requests must carry the code
 * shown on the TV; what's sent goes straight to the app and nowhere else. As SetupServer.swift.
 */
class SetupServer(private val page: String, private val onMessage: (String, String) -> Unit) {
  val code: String = "%06d".format(SecureRandom().nextInt(1_000_000))
  private var server: ServerSocket? = null
  private val pool = Executors.newCachedThreadPool()
  private val waiting = ConcurrentHashMap<String, Socket>()
  private val wrongCodes = AtomicInteger(0)

  /** Starts listening; gives the address to open on the phone. */
  fun start(): String {
    val address = address() ?: throw GuideLoader.Failure("This TV isn't connected to a home network.")
    val socket = ServerSocket()
    socket.reuseAddress = true
    socket.bind(InetSocketAddress(0))
    server = socket
    pool.execute {
      while (!socket.isClosed) {
        val connection = try { socket.accept() } catch (e: Exception) { break }
        pool.execute { handle(connection) }
      }
    }
    return "http://$address:${socket.localPort}/"
  }

  fun stop() {
    try { server?.close() } catch (_: Exception) {}
    server = null
    waiting.values.forEach { try { it.close() } catch (_: Exception) {} }
    waiting.clear()
    pool.shutdown()
  }

  /** Answers the phone once the app has tried what it sent. */
  fun respond(id: String, json: String) {
    val connection = waiting.remove(id) ?: return
    pool.execute { send(connection, "200 OK", "application/json", json) }
  }

  private class Request(val method: String, val path: String, val code: String, val body: String)

  private fun handle(connection: Socket) {
    try {
      connection.soTimeout = 30_000
      val request = read(connection) ?: return connection.close()
      if (request.method == "GET" && (request.path == "/" || request.path.startsWith("/?"))) {
        send(connection, "200 OK", "text/html; charset=utf-8", page)
      } else if (request.method == "POST" && request.path == "/setup") {
        // A handful of guesses, then nothing until setup is opened again on the TV
        if (wrongCodes.get() >= 10 || request.code != code) {
          wrongCodes.incrementAndGet()
          send(connection, "403 Forbidden", "application/json", """{"error":"That code doesn't match the one on your TV."}""")
          return
        }
        val id = UUID.randomUUID().toString()
        connection.soTimeout = 0
        waiting[id] = connection
        onMessage(id, request.body)
      } else {
        send(connection, "404 Not Found", "text/plain", "Not found")
      }
    } catch (e: Exception) {
      try { connection.close() } catch (_: Exception) {}
    }
  }

  /** Null when the connection closes before a whole request has arrived. */
  private fun read(connection: Socket): Request? {
    val input = connection.getInputStream()
    val data = ByteArrayOutputStream()
    val buffer = ByteArray(16384)
    while (data.size() < 200_000) {
      val bytes = data.toByteArray()
      val split = indexOf(bytes, "\r\n\r\n".toByteArray())
      if (split >= 0) {
        val lines = String(bytes, 0, split, Charsets.UTF_8).split("\r\n")
        val first = lines[0].split(" ")
        if (first.size < 2) return null
        val headers = HashMap<String, String>()
        for (line in lines.drop(1)) {
          val colon = line.indexOf(':')
          if (colon > 0) headers[line.substring(0, colon).lowercase()] = line.substring(colon + 1).trim()
        }
        val length = headers["content-length"]?.toIntOrNull() ?: 0
        if (bytes.size - split - 4 >= length) {
          return Request(first[0], first[1], headers["x-setup-code"] ?: "", String(bytes, split + 4, length, Charsets.UTF_8))
        }
      }
      val n = input.read(buffer)
      if (n < 0) return null
      data.write(buffer, 0, n)
    }
    return null
  }

  private fun indexOf(data: ByteArray, needle: ByteArray): Int {
    outer@ for (i in 0..data.size - needle.size) {
      for (j in needle.indices) if (data[i + j] != needle[j]) continue@outer
      return i
    }
    return -1
  }

  private fun send(connection: Socket, status: String, type: String, body: String) {
    try {
      val data = body.toByteArray(Charsets.UTF_8)
      val head = "HTTP/1.1 $status\r\nContent-Type: $type\r\nContent-Length: ${data.size}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
      connection.getOutputStream().apply {
        write(head.toByteArray(Charsets.UTF_8))
        write(data)
        flush()
      }
    } catch (_: Exception) {
    } finally {
      try { connection.close() } catch (_: Exception) {}
    }
  }

  companion object {
    /** This TV's address on the home network: Ethernet first, then Wi-Fi. */
    fun address(): String? {
      val found = sortedMapOf<String, String>()
      for (face in NetworkInterface.getNetworkInterfaces()?.toList() ?: emptyList()) {
        if (!face.isUp || face.isLoopback || face.isVirtual) continue
        val name = face.name
        if (!(name.startsWith("eth") || name.startsWith("wlan") || name.startsWith("en"))) continue
        for (address in face.inetAddresses.toList()) {
          if (address !is Inet4Address || address.isLoopbackAddress || address.isLinkLocalAddress) continue
          found[name] = address.hostAddress ?: continue
        }
      }
      return found.values.firstOrNull()
    }
  }
}
