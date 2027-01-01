package expo.modules.printerdiscovery

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.SystemClock
import java.net.InetAddress
import java.net.NetworkInterface
import java.util.concurrent.ConcurrentHashMap

/**
 * Chooses the network each printer connection is opened on (see PrinterNetwork.kt for the
 * rule and why). Only printer connections use it, through Network.openConnection; the
 * process keeps the default network (no bindProcessToNetwork).
 */
class PrinterRoutes(context: Context) {
  /**
   * [network]: open the connection on it; null = default routing.
   * [local]: the host is on the local network (self-signed certificates pinned on first use;
   * re-checked against the connected peer address in the TLS handshake).
   */
  class Route(val network: Network?, val local: Boolean)

  private class Cached(val network: Network, val atMs: Long)

  private class Snapshot(val network: Network, val candidate: PrinterNetwork.Candidate)

  private val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

  /** Host name -> network chosen for it, reused for [CACHE_MS] while that network is connected. */
  private val cache = ConcurrentHashMap<String, Cached>()

  private companion object {
    const val CACHE_MS = 30_000L
    val IPV4_LITERAL = Regex("^\\d{1,3}(\\.\\d{1,3}){3}$")

    fun missing() = PrinterException("PRINTER_NETWORK_MISSING", "This phone isn't on the printer's Wi-Fi")
  }

  /** The networks the phone is connected to; Wi-Fi / Ethernet ones (not VPNs) are candidates. */
  private fun snapshot(): List<Snapshot> {
    @Suppress("DEPRECATION")
    val all = try {
      cm.allNetworks.toList()
    } catch (_: SecurityException) {
      emptyList()
    }
    return all.mapNotNull { n ->
      val caps = cm.getNetworkCapabilities(n) ?: return@mapNotNull null
      val lp = cm.getLinkProperties(n) ?: return@mapNotNull null
      val wifiOrEthernet = !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
        (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
      val addresses = lp.linkAddresses.map { PrinterNetwork.Address(it.address.address, it.prefixLength) }
      Snapshot(n, PrinterNetwork.Candidate(n.toString(), wifiOrEthernet, addresses, lp.interfaceName))
    }
  }

  /** The Wi-Fi / Ethernet networks the phone is connected to now (where printers are searched for). */
  fun localNetworks(): List<Network> = snapshot().filter { it.candidate.isWifiOrEthernet }.map { it.network }

  private fun stillConnected(n: Network): Boolean {
    val caps = cm.getNetworkCapabilities(n) ?: return false
    return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
  }

  /** "[fe80::1%wlan0]" -> "wlan0". */
  private fun scopeOf(rawHost: String): String? =
    rawHost.removePrefix("[").removeSuffix("]").substringAfter('%', "").ifEmpty { null }

  /** An IP literal, parsed without any DNS lookup; null for names. */
  private fun literal(host: String): InetAddress? {
    if (!host.contains(':') && !IPV4_LITERAL.matches(host)) return null
    return try {
      InetAddress.getByName(host)
    } catch (_: Exception) {
      null
    }
  }

  fun routeFor(rawHost: String): Route {
    val host = IppPolicy.normaliseHost(rawHost)
    literal(host)?.let { return routeForAddress(it, scopeOf(rawHost), snapshot(), mdns = false) }

    val mdns = IppPolicy.isMdnsName(host)
    cache[host]?.let { c ->
      if (SystemClock.elapsedRealtime() - c.atMs < CACHE_MS && stillConnected(c.network)) return Route(c.network, true)
      cache.remove(host)
    }

    val nets = snapshot()
    val candidates = nets.map { it.candidate }
    val local = nets.filter { it.candidate.isWifiOrEthernet }

    // 1. Resolve the name on each Wi-Fi / Ethernet network (its own DNS / mDNS)
    for (s in local) {
      val addrs = try {
        s.network.getAllByName(host).toList()
      } catch (_: Exception) {
        emptyList()
      }
      if (addrs.isEmpty()) continue
      if (!mdns && !addrs.all { IppPolicy.isLocalAddress(it.address) }) return Route(null, false)
      val id = addrs.firstNotNullOfOrNull { PrinterNetwork.pick(candidates, it) }
      if (id == s.candidate.id) return remember(host, s.network)
    }
    // 2. A *.local name not resolved there: the only Wi-Fi, if there is exactly one
    if (mdns) local.singleOrNull()?.let { return remember(host, it.network) }

    // 3. The default resolver
    val resolved = try {
      InetAddress.getAllByName(host).toList()
    } catch (_: Exception) {
      emptyList()
    }
    if (resolved.isEmpty()) {
      // Unknown name: a *.local printer with no Wi-Fi at all is on a network this phone isn't on;
      // any other name fails to connect (PRINTER_UNREACHABLE) as before
      if (mdns && local.isEmpty()) throw missing()
      return Route(null, mdns)
    }
    if (!mdns && !resolved.all { IppPolicy.isLocalAddress(it.address) }) return Route(null, false)
    val route = routeForAddress(resolved.firstOrNull { IppPolicy.isLocalAddress(it.address) } ?: resolved.first(), null, nets, mdns)
    route.network?.let { remember(host, it) }
    return route
  }

  private fun remember(host: String, n: Network): Route {
    cache[host] = Cached(n, SystemClock.elapsedRealtime())
    return Route(n, true)
  }

  private fun routeForAddress(addr: InetAddress, scope: String?, nets: List<Snapshot>, mdns: Boolean): Route {
    val bytes = addr.address
    if (!IppPolicy.isLocalAddress(bytes)) return Route(null, mdns)
    if (addr.isLoopbackAddress) return Route(null, true)
    val id = PrinterNetwork.pick(nets.map { it.candidate }, bytes, scope ?: (addr as? java.net.Inet6Address)?.scopedInterface?.name)
    nets.firstOrNull { it.candidate.id == id }?.let { return Route(it.network, true) }
    // Not on any Wi-Fi / Ethernet network Android knows: a printer on this phone's own hotspot
    // (a directly connected subnet, routed for every app) keeps default routing
    val otherInterfaces = nets.filter { !it.candidate.isWifiOrEthernet }.mapNotNull { it.candidate.interfaceName }.toSet()
    if (onDirectlyConnectedSubnet(bytes, otherInterfaces)) return Route(null, true)
    throw missing()
  }

  /** True when an up interface (not loopback, not mobile data / VPN) has a subnet containing [addr]. */
  private fun onDirectlyConnectedSubnet(addr: ByteArray, exclude: Set<String>): Boolean = try {
    NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
      .filter { it.isUp && !it.isLoopback && it.name !in exclude }
      .any { iface ->
        iface.interfaceAddresses.any { ia ->
          ia.address?.let { a -> PrinterNetwork.contains(PrinterNetwork.Address(a.address, ia.networkPrefixLength.toInt()), addr) } ?: false
        }
      }
  } catch (_: Exception) {
    false
  }
}
