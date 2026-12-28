package expo.modules.printerdiscovery

import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.PortUnreachableException
import java.net.UnknownHostException
import java.security.MessageDigest

/**
 * The decisions behind printer connections, with no Android dependencies so they are
 * covered by plain JUnit tests (src/test/.../IppPolicyTest.kt):
 *
 * - which addresses count as the local network (where self-signed printer certificates
 *   are accepted, pinned on first use),
 * - the trust-on-first-use pin decision,
 * - whether a failed attempt may be retried, and over which scheme.
 *
 * Same rules as the desktop app (partner-desktop src/print/discovery/trust.js, probe.js).
 */
object IppPolicy {

  // ── Local network ────────────────────────────────────────────────────

  /** "[FD00::1%wlan0]" -> "fd00::1"; "Printer.LOCAL" -> "printer.local". */
  fun normaliseHost(host: String): String =
    host.trim().removePrefix("[").removeSuffix("]").substringBefore('%').lowercase()

  /** mDNS names (*.local) are on the local network by definition. */
  fun isMdnsName(host: String): Boolean {
    val h = normaliseHost(host).removeSuffix(".")
    return h.endsWith(".local")
  }

  /**
   * A raw IPv4 (4 bytes) or IPv6 (16 bytes) address on a private / local network:
   * IPv4 10/8, 172.16/12, 192.168/16, loopback 127/8, link-local 169.254/16;
   * IPv6 loopback ::1, link-local fe80::/10, unique local fc00::/7, and IPv4-mapped
   * forms of the IPv4 ranges. Everything else (including CGNAT 100.64/10) is public.
   */
  fun isLocalAddress(addr: ByteArray): Boolean = when (addr.size) {
    4 -> isLocalIpv4(addr, 0)
    16 -> isLocalIpv6(addr)
    else -> false
  }

  private fun u(b: Byte) = b.toInt() and 0xFF

  private fun isLocalIpv4(a: ByteArray, o: Int): Boolean {
    val first = u(a[o])
    val second = u(a[o + 1])
    return first == 10 ||
      first == 127 ||
      (first == 172 && second in 16..31) ||
      (first == 192 && second == 168) ||
      (first == 169 && second == 254)
  }

  private fun isLocalIpv6(a: ByteArray): Boolean {
    // ::1
    if ((0 until 15).all { a[it].toInt() == 0 } && a[15].toInt() == 1) return true
    // fe80::/10
    if (u(a[0]) == 0xFE && (u(a[1]) and 0xC0) == 0x80) return true
    // fc00::/7 (fc.. and fd..)
    if ((u(a[0]) and 0xFE) == 0xFC) return true
    // ::ffff:a.b.c.d
    if ((0 until 10).all { a[it].toInt() == 0 } && u(a[10]) == 0xFF && u(a[11]) == 0xFF) return isLocalIpv4(a, 12)
    return false
  }

  /**
   * Decided before connecting: a *.local name, or a host whose resolved addresses are all
   * local. An empty resolution (unknown host) is not local.
   */
  fun isLocalHost(host: String, resolved: List<ByteArray>): Boolean =
    isMdnsName(host) || (resolved.isNotEmpty() && resolved.all { isLocalAddress(it) })

  /**
   * Decided during the TLS handshake, from the address the socket is actually connected to
   * (so a name that resolved to a local address earlier but to a public one now is not
   * trusted as a printer). Null peer: unknown, not local.
   */
  fun isLocalPeer(host: String, peer: ByteArray?): Boolean =
    isMdnsName(host) || (peer != null && isLocalAddress(peer))

  // ── TLS ───────────────────────────────────────────────────────────────

  private val ALLOWED_TLS = setOf("TLSv1.2", "TLSv1.3")

  /** TLS 1.2 or newer only. */
  fun allowedTlsProtocols(supported: Array<String>): Array<String> =
    supported.filter { it in ALLOWED_TLS }.toTypedArray()

  // ── Certificate pins (trust on first use) ─────────────────────────────

  /** SharedPreferences key of a printer's pin: "host:port", host normalised. */
  fun pinKey(host: String, port: Int): String = "${normaliseHost(host)}:$port"

  /** "AB:CD:..." / "abcd..." -> "abcd...". */
  fun normaliseFingerprint(fp: String): String = fp.replace(":", "").trim().lowercase()

  /** SHA-256 of the leaf certificate's DER encoding, lowercase hex. */
  fun fingerprintOf(der: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(der).joinToString("") { "%02x".format(it) }

  sealed class PinDecision {
    /** No pin yet: accept and record this one. */
    data class FirstUse(val fingerprint: String) : PinDecision()

    /** Same certificate as last time. */
    object Match : PinDecision()

    /** A different certificate: refuse (CERT_CHANGED) before any request is sent. */
    data class Mismatch(val expected: String, val seen: String) : PinDecision()
  }

  fun decidePin(stored: String?, seen: String): PinDecision {
    val s = normaliseFingerprint(seen)
    val pin = stored?.let { normaliseFingerprint(it) }?.takeIf { it.isNotEmpty() } ?: return PinDecision.FirstUse(s)
    return if (MessageDigest.isEqual(pin.toByteArray(), s.toByteArray())) PinDecision.Match else PinDecision.Mismatch(pin, s)
  }

  // ── Scheme choice and retries ─────────────────────────────────────────

  enum class Scheme {
    HTTP,
    HTTPS;

    companion object {
      /** http:// and ipp:// -> HTTP; https:// and ipps:// -> HTTPS. */
      fun of(url: String): Scheme =
        if (url.startsWith("https://", true) || url.startsWith("ipps://", true)) HTTPS else HTTP
    }
  }

  /** How one attempt failed. */
  enum class Failure {
    /** TCP connection not established (refused, no route, unknown host, connect timeout). */
    CONNECT,

    /** TLS handshake failed (not a certificate change). */
    TLS,

    /** The printer's pinned certificate changed. */
    CERT_CHANGED,

    /** The printer answered HTTP 426 Upgrade Required: it did not process the request. */
    UPGRADE_REQUIRED,

    /** The connection broke before any byte of the document was written. */
    BEFORE_DOCUMENT,

    /** The connection broke after document bytes were written: the printer may have the job. */
    DOCUMENT_STARTED,

    /** A write was blocked longer than the watchdog limit (the printer stopped reading). */
    STALLED,

    /** The whole request was sent but no (readable) answer came back. */
    RESPONSE,
  }

  /** At most one fallback: two attempts in total. */
  const val MAX_ATTEMPTS = 2

  /** HTTPS when asked for, or once IPPS has worked for this printer (never downgrade). */
  fun firstScheme(requested: Scheme, ippsWorked: Boolean): Scheme =
    if (requested == Scheme.HTTPS || ippsWorked) Scheme.HTTPS else Scheme.HTTP

  /**
   * The scheme of the next attempt, or null to give up. Only plain HTTP is ever upgraded to
   * HTTPS, at most once, and only when the printer cannot have received the document
   * (connection not established, broken before the document, or an explicit 426).
   * HTTPS is never downgraded to HTTP.
   */
  fun nextScheme(current: Scheme, failure: Failure, attemptsMade: Int): Scheme? {
    if (attemptsMade >= MAX_ATTEMPTS) return null
    if (current != Scheme.HTTP) return null
    return when (failure) {
      Failure.CONNECT, Failure.BEFORE_DOCUMENT, Failure.UPGRADE_REQUIRED -> Scheme.HTTPS
      else -> null
    }
  }

  /**
   * Classifies an exception from establishing the connection (TCP connect plus, for HTTPS,
   * the TLS handshake). For HTTPS only clear "host not reachable" errors count as CONNECT;
   * anything else (handshake errors, resets, handshake timeouts) means TLS did not work.
   */
  fun classifyConnectFailure(scheme: Scheme, e: IOException, certChanged: Boolean): Failure {
    if (certChanged) return Failure.CERT_CHANGED
    if (scheme == Scheme.HTTP) return Failure.CONNECT
    return when (e) {
      is ConnectException, is NoRouteToHostException, is UnknownHostException, is PortUnreachableException -> Failure.CONNECT
      else -> Failure.TLS
    }
  }

  /** Failure of a write: stalled beats everything; otherwise did the document start? */
  fun classifyWriteFailure(stalled: Boolean, documentStarted: Boolean): Failure = when {
    stalled -> Failure.STALLED
    documentStarted -> Failure.DOCUMENT_STARTED
    else -> Failure.BEFORE_DOCUMENT
  }

  /** The write watchdog: a write that started at [writeStartedAtMs] (null = no write in progress). */
  fun isStalled(writeStartedAtMs: Long?, nowMs: Long, limitMs: Long): Boolean =
    writeStartedAtMs != null && nowMs - writeStartedAtMs >= limitMs

  // ── Addresses ─────────────────────────────────────────────────────────

  data class Target(val host: String, val port: Int, val path: String, val scheme: Scheme?) {
    /** host as it goes in a URL: IPv6 in brackets. */
    val urlHost: String get() = if (host.contains(':')) "[$host]" else host

    fun url(scheme: Scheme, path: String = this.path): String =
      "${if (scheme == Scheme.HTTPS) "https" else "http"}://$urlHost:$port$path"
  }

  /**
   * "192.168.1.20", "printer.local:631/ipp/print", "[fd00::5]:631/ipp/print" or a full
   * ipp(s):// / http(s):// URL -> host (no brackets), port (default 631), path (default
   * /ipp/print) and the scheme that was given, if any.
   */
  fun parseTarget(address: String): Target {
    val raw = address.trim()
    val scheme = when {
      Regex("^(ipps|https)://", RegexOption.IGNORE_CASE).containsMatchIn(raw) -> Scheme.HTTPS
      Regex("^(ipp|http)://", RegexOption.IGNORE_CASE).containsMatchIn(raw) -> Scheme.HTTP
      else -> null
    }
    val rest = raw.replace(Regex("^(ipps?|https?)://", RegexOption.IGNORE_CASE), "")
    val slash = rest.indexOf('/')
    val hostPort = if (slash == -1) rest else rest.substring(0, slash)
    val path = if (slash == -1) "/ipp/print" else rest.substring(slash)
    val host: String
    val portText: String?
    if (hostPort.startsWith("[")) {
      val end = hostPort.indexOf(']')
      require(end > 0) { "That does not look like a printer address" }
      host = hostPort.substring(1, end)
      portText = hostPort.substring(end + 1).removePrefix(":").ifEmpty { null }
    } else if (hostPort.count { it == ':' } == 1) {
      host = hostPort.substringBefore(':')
      portText = hostPort.substringAfter(':')
    } else {
      host = hostPort // a name, an IPv4 address or a bare IPv6 address
      portText = null
    }
    require(host.isNotBlank()) { "Enter the printer address" }
    val port = portText?.toIntOrNull()?.takeIf { it in 1..65535 } ?: 631
    return Target(normaliseHost(host), port, path, scheme)
  }

  /** Replaces the URL's scheme (http/https/ipp/ipps) with [scheme] as http(s). */
  fun withScheme(url: String, scheme: Scheme): String {
    val rest = url.replace(Regex("^(ipps?|https?)://", RegexOption.IGNORE_CASE), "")
    return "${if (scheme == Scheme.HTTPS) "https" else "http"}://$rest"
  }

  /** The printer-uri attribute for a transport URL: http -> ipp, https -> ipps. */
  fun printerUri(url: String): String {
    val rest = url.replace(Regex("^(ipps?|https?)://", RegexOption.IGNORE_CASE), "")
    return "${if (Scheme.of(url) == Scheme.HTTPS) "ipps" else "ipp"}://$rest"
  }
}
