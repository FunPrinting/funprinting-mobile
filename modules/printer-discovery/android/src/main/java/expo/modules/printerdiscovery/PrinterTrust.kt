package expo.modules.printerdiscovery

import android.content.Context
import android.content.SharedPreferences
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.Socket
import java.net.URL
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager

/**
 * How the app trusts a printer's encrypted (IPPS) connection: trust on first use, like CUPS
 * and the desktop app (partner-desktop src/print/discovery/trust.js).
 *
 * Printers use self-signed certificates, so normal checking always fails. For local-network
 * hosts only (private / loopback / link-local IPv4, IPv6 ULA fc00::/7, link-local fe80::/10,
 * loopback, *.local names; judged by the address the socket is actually connected to), the
 * SHA-256 fingerprint of the leaf certificate is saved the first time and required every time
 * after. A different certificate fails the handshake with CERT_CHANGED before any request
 * byte is sent. Public hosts get normal platform certificate and hostname checking.
 * TLS 1.2 or newer only.
 */

/** Saved pins ("host:port" -> sha256 hex) and printers where IPPS has worked. */
class TlsPinStore(context: Context) {
  private val pins: SharedPreferences = context.getSharedPreferences("printer_tls_pins", Context.MODE_PRIVATE)
  private val ipps: SharedPreferences = context.getSharedPreferences("printer_ipps_ok", Context.MODE_PRIVATE)

  fun pin(key: String): String? = pins.getString(key, null)

  /** Reads the pin and, on first use, saves [seen]; one decision at a time. */
  @Synchronized
  fun decide(key: String, seen: String): IppPolicy.PinDecision {
    val decision = IppPolicy.decidePin(pins.getString(key, null), seen)
    if (decision is IppPolicy.PinDecision.FirstUse) pins.edit().putString(key, decision.fingerprint).commit()
    return decision
  }

  fun ippsWorked(key: String): Boolean = ipps.getBoolean(key, false)

  fun markIppsWorked(key: String) {
    if (!ipps.getBoolean(key, false)) ipps.edit().putBoolean(key, true).apply()
  }

  /**
   * "Trust again": forgets the pin and the "IPPS worked" mark, so the next connection
   * records the new printer's certificate (and a replacement printer without IPPS works).
   */
  @Synchronized
  fun forget(key: String) {
    pins.edit().remove(key).commit()
    ipps.edit().remove(key).commit()
  }
}

/** The printer's certificate is not the one pinned for it. */
class CertChangedException(val expected: String, val seen: String) :
  CertificateException("printer certificate changed")

/**
 * Per-connection trust manager for a host that looked local before connecting. Checks the
 * connected peer address again during the handshake; a non-local peer gets platform checks.
 */
internal class PinningTrustManager(
  private val host: String,
  private val key: String,
  private val store: TlsPinStore,
  private val platform: X509TrustManager,
) : X509ExtendedTrustManager() {

  /** True once the certificate was accepted by its pin (the hostname check is then skipped). */
  @Volatile var pinnedLocal = false
    private set

  @Volatile var fingerprint: String? = null
    private set

  /** True when this connection recorded the printer's first pin. */
  @Volatile var firstUse = false
    private set

  @Volatile var certChanged: CertChangedException? = null
    private set

  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) {
    val peer = socket?.inetAddress?.address
    if (!IppPolicy.isLocalPeer(host, peer)) {
      platformCheck(chain, authType, socket)
      return
    }
    checkPin(chain)
  }

  // HttpURLConnection uses sockets; these variants only run if a TLS stack calls them without
  // one. This trust manager is only created for hosts that resolved to local addresses.
  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) = checkPin(chain)

  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) = checkPin(chain)

  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = platform.checkClientTrusted(chain, authType)

  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) = platform.checkClientTrusted(chain, authType)

  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) = platform.checkClientTrusted(chain, authType)

  override fun getAcceptedIssuers(): Array<X509Certificate> = platform.acceptedIssuers

  private fun platformCheck(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) {
    if (platform is X509ExtendedTrustManager) {
      platform.checkServerTrusted(chain, authType, socket)
    } else {
      platform.checkServerTrusted(chain, authType)
    }
  }

  private fun checkPin(chain: Array<out X509Certificate>?) {
    val leaf = chain?.firstOrNull() ?: throw CertificateException("The printer sent no certificate")
    val seen = IppPolicy.fingerprintOf(leaf.encoded)
    fingerprint = seen
    when (val decision = store.decide(key, seen)) {
      is IppPolicy.PinDecision.FirstUse -> firstUse = true
      IppPolicy.PinDecision.Match -> Unit
      is IppPolicy.PinDecision.Mismatch -> {
        val err = CertChangedException(decision.expected, decision.seen)
        certChanged = err
        throw err
      }
    }
    pinnedLocal = true
  }
}

/** Creates sockets limited to TLS 1.2+, and remembers the last one (so a stalled write can be aborted). */
internal class Tls12SocketFactory(private val delegate: SSLSocketFactory) : SSLSocketFactory() {
  @Volatile var lastSocket: Socket? = null
    private set

  override fun getDefaultCipherSuites(): Array<String> = delegate.defaultCipherSuites

  override fun getSupportedCipherSuites(): Array<String> = delegate.supportedCipherSuites

  override fun createSocket(s: Socket?, host: String?, port: Int, autoClose: Boolean): Socket =
    restrict(delegate.createSocket(s, host, port, autoClose))

  override fun createSocket(): Socket = restrict(delegate.createSocket())

  override fun createSocket(host: String?, port: Int): Socket = restrict(delegate.createSocket(host, port))

  override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket =
    restrict(delegate.createSocket(host, port, localHost, localPort))

  override fun createSocket(host: InetAddress?, port: Int): Socket = restrict(delegate.createSocket(host, port))

  override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int): Socket =
    restrict(delegate.createSocket(address, port, localAddress, localPort))

  private fun restrict(socket: Socket): Socket {
    if (socket is SSLSocket) {
      val allowed = IppPolicy.allowedTlsProtocols(socket.supportedProtocols)
      if (allowed.isEmpty()) {
        try {
          socket.close()
        } catch (_: Exception) {
        }
        throw SSLException("TLS 1.2 or newer is not available")
      }
      socket.enabledProtocols = allowed
    }
    lastSocket = socket
    return socket
  }
}

/** An opened (not yet connected) connection and the TLS parts that belong to it. */
internal class PrinterConnection(
  val conn: HttpURLConnection,
  /** Set for HTTPS to a local host: the pin result of the handshake. */
  val trust: PinningTrustManager?,
  private val sockets: Tls12SocketFactory?,
) {
  /** Breaks a blocked write from another thread. */
  fun abort() {
    try {
      sockets?.lastSocket?.close()
    } catch (_: Throwable) {
    }
    try {
      conn.disconnect()
    } catch (_: Throwable) {
    }
  }
}

internal object PrinterTrust {
  private val platformTrustManager: X509TrustManager by lazy {
    val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    tmf.init(null as KeyStore?)
    tmf.trustManagers.filterIsInstance<X509TrustManager>().first()
  }

  /** Port of a URL, with the scheme default when none is given. */
  fun portOf(url: URL): Int = if (url.port != -1) url.port else url.defaultPort

  fun pinKey(url: URL): String = IppPolicy.pinKey(url.host, portOf(url))

  /**
   * Opens [url] on the network chosen by [routes]: a local printer on the Wi-Fi / Ethernet
   * network it is on (Network.openConnection), even when that Wi-Fi has no internet and
   * Android would send the app's traffic over mobile data; public hosts on the default network.
   * Throws PrinterException PRINTER_NETWORK_MISSING when the host is local but the phone is on
   * no network that can reach it. Whether the host is local is decided here, before connecting,
   * and checked again against the connected peer address in the TLS handshake.
   */
  fun open(url: URL, store: TlsPinStore, routes: PrinterRoutes, connectTimeoutMs: Int, readTimeoutMs: Int): PrinterConnection {
    val route = routes.routeFor(url.host)
    val conn = (route.network?.openConnection(url) ?: url.openConnection()) as HttpURLConnection
    conn.connectTimeout = connectTimeoutMs
    conn.readTimeout = readTimeoutMs
    conn.instanceFollowRedirects = false
    conn.useCaches = false
    if (conn !is HttpsURLConnection) return PrinterConnection(conn, null, null)

    if (!route.local) {
      // Public host: platform certificate and hostname checks, unchanged; TLS 1.2+ only
      val sockets = Tls12SocketFactory(HttpsURLConnection.getDefaultSSLSocketFactory())
      conn.sslSocketFactory = sockets
      return PrinterConnection(conn, null, sockets)
    }

    // A fresh context per connection: no TLS session resumption, so every handshake is checked
    val trust = PinningTrustManager(url.host, pinKey(url), store, platformTrustManager)
    val ctx = SSLContext.getInstance("TLS")
    ctx.init(null, arrayOf<TrustManager>(trust), null)
    val sockets = Tls12SocketFactory(ctx.socketFactory)
    conn.sslSocketFactory = sockets
    val platformVerifier = HttpsURLConnection.getDefaultHostnameVerifier()
    // The pin identifies the printer; self-signed printer certificates rarely name its address
    conn.hostnameVerifier = HostnameVerifier { hostname, session -> trust.pinnedLocal || platformVerifier.verify(hostname, session) }
    return PrinterConnection(conn, trust, sockets)
  }
}
