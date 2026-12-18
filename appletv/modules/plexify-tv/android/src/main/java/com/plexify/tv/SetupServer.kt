package com.plexify.tv

import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * A small web page the TV serves on the home network, so a phone can type the sign-in. Requests
 * must carry the code shown on the TV; what's sent goes straight to the app and nowhere else.
 */
internal class SetupServer(private val page: String, private val onMessage: (id: String, body: String) -> Unit) {
  val code = "%06d".format(SecureRandom().nextInt(1_000_000))
  private val wrongCodes = AtomicInteger(0)
  private val waiting = ConcurrentHashMap<String, Socket>()
  private val workers = Executors.newFixedThreadPool(6) { Thread(it, "plexify-setup").apply { isDaemon = true } }
  private var server: ServerSocket? = null

  /** Starts listening; gives the address to open on the phone. */
  fun start(): String {
    val address = address() ?: throw Failure("This TV isn't connected to a home network.")
    val socket = ServerSocket(0)
    server = socket
    workers.execute {
      while (!socket.isClosed) {
        val connection = runCatching { socket.accept() }.getOrNull() ?: break
        runCatching { workers.execute { serve(connection) } }.onFailure { connection.close() }
      }
    }
    return "http://$address:${socket.localPort}/"
  }

  fun stop() {
    runCatching { server?.close() }
    server = null
    waiting.values.forEach { runCatching { it.close() } }
    waiting.clear()
    workers.shutdown()
  }

  /** Answers the phone once the app has tried what it sent. */
  fun respond(id: String, json: String) {
    val connection = waiting.remove(id) ?: return
    runCatching { workers.execute { send(connection, "200 OK", "application/json", json) } }
  }

  private class Received(val method: String, val path: String, val code: String, val body: String)

  private fun serve(connection: Socket) {
    try {
      connection.soTimeout = 20_000
      val request = read(connection)
      when {
        request == null -> connection.close()
        request.method == "GET" && (request.path == "/" || request.path.startsWith("/?")) ->
          send(connection, "200 OK", "text/html; charset=utf-8", page)
        request.method == "POST" && request.path == "/setup" -> {
          // A handful of guesses, then nothing until setup is opened again on the TV
          if (wrongCodes.get() >= 10 || request.code != code) {
            wrongCodes.incrementAndGet()
            send(connection, "403 Forbidden", "application/json", """{"error":"That code doesn't match the one on your TV."}""")
            return
          }
          val id = UUID.randomUUID().toString()
          waiting[id] = connection
          onMessage(id, request.body)
        }
        else -> send(connection, "404 Not Found", "text/plain", "Not found")
      }
    } catch (_: Exception) {
      runCatching { connection.close() }
    }
  }

  private fun read(connection: Socket): Received? {
    val input = connection.getInputStream()
    val head = ByteArrayOutputStream()
    while (true) {
      val byte = input.read()
      if (byte < 0 || head.size() > 32_000) return null
      head.write(byte)
      if (byte == '\n'.code && head.toString("UTF-8").endsWith("\r\n\r\n")) break
    }
    val lines = head.toString("UTF-8").trimEnd().split("\r\n")
    val first = lines[0].split(" ")
    if (first.size < 2) return null
    val headers = lines.drop(1).mapNotNull { line ->
      line.indexOf(':').takeIf { it > 0 }?.let { line.substring(0, it).lowercase() to line.substring(it + 1).trim() }
    }.toMap()
    val length = headers["content-length"]?.toIntOrNull() ?: 0
    if (length !in 0..200_000) return null
    val body = ByteArray(length)
    var at = 0
    while (at < length) {
      val read = input.read(body, at, length - at)
      if (read < 0) return null
      at += read
    }
    return Received(first[0], first[1], headers["x-setup-code"] ?: "", String(body))
  }

  private fun send(connection: Socket, status: String, type: String, body: String) {
    runCatching {
      val data = body.toByteArray()
      val head = "HTTP/1.1 $status\r\nContent-Type: $type\r\nContent-Length: ${data.size}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
      connection.getOutputStream().run { write(head.toByteArray() + data); flush() }
    }
    runCatching { connection.close() }
  }

  private companion object {
    /** This TV's address on the home network (Ethernet or Wi-Fi), not a VPN's. */
    fun address(): String? = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
      .filter { runCatching { it.isUp && !it.isLoopback && !it.isPointToPoint }.getOrDefault(false) }
      .sortedBy { if (it.name.startsWith("eth")) 0 else if (it.name.startsWith("wlan")) 1 else 2 }
      .flatMap { it.inetAddresses.toList() }
      .filterIsInstance<Inet4Address>()
      .firstOrNull { !it.isLoopbackAddress && !it.isLinkLocalAddress }
      ?.hostAddress
  }
}
