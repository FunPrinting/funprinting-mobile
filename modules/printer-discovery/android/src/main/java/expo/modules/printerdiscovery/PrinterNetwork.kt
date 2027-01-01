package expo.modules.printerdiscovery

import java.net.InetAddress

/**
 * Which network a connection to a local printer must use. Pure Kotlin (no Android types),
 * covered by plain JUnit tests (src/test/.../PrinterNetworkTest.kt); PrinterRoutes.kt feeds it
 * from ConnectivityManager.
 *
 * Why: when the Wi-Fi has no internet (a printer's own Wi-Fi Direct network, DIRECT-xx-EPSON)
 * and mobile data is on, Android sends the app's traffic over mobile data, so the printer at
 * 192.168.223.1 is never reached. Printer connections are opened on the Wi-Fi / Ethernet
 * network instead (android.net.Network.openConnection); the rest of the app keeps the
 * default network.
 *
 * Rule:
 * 1. A Wi-Fi / Ethernet network with an address whose subnet contains the printer (longest
 *    prefix wins; for IPv6 link-local with a scope, the network on that interface).
 * 2. Else, if the printer's address is local (IppPolicy.isLocalAddress) and there is exactly
 *    one Wi-Fi / Ethernet network, that one.
 * 3. Else null. Public addresses always give null: the caller keeps default routing.
 */
object PrinterNetwork {
  /** One address of a network and its prefix length (LinkAddress). */
  class Address(val bytes: ByteArray, val prefixLength: Int)

  /** A network the phone is connected to. [interfaceName] e.g. "wlan0", when known. */
  class Candidate(
    val id: String,
    val isWifiOrEthernet: Boolean,
    val addresses: List<Address>,
    val interfaceName: String? = null,
  )

  fun pick(networks: List<Candidate>, printer: InetAddress): String? {
    val scope = (printer as? java.net.Inet6Address)?.scopedInterface?.name
    return pick(networks, printer.address, scope)
  }

  /**
   * [printer]: raw IPv4 (4 bytes) or IPv6 (16 bytes) address. [scope]: interface name of a
   * scoped IPv6 address ("fe80::1%wlan0" -> "wlan0"), if any.
   */
  fun pick(networks: List<Candidate>, printer: ByteArray, scope: String? = null): String? {
    val addr = unmapIpv4(printer)
    if (!IppPolicy.isLocalAddress(addr)) return null
    val local = networks.filter { it.isWifiOrEthernet }
    if (scope != null) {
      local.firstOrNull { it.interfaceName == scope && it.addresses.any { a -> contains(a, addr) } }?.let { return it.id }
    }
    var best: Candidate? = null
    var bestPrefix = -1
    for (n in local) {
      for (a in n.addresses) {
        if (contains(a, addr) && a.prefixLength > bestPrefix) {
          best = n
          bestPrefix = a.prefixLength
        }
      }
    }
    if (best != null) return best.id
    return local.singleOrNull()?.id
  }

  /** True when [addr] is in the subnet of [network] (same family, same first prefixLength bits). */
  fun contains(network: Address, addr: ByteArray): Boolean {
    val net = unmapIpv4(network.bytes)
    val a = unmapIpv4(addr)
    if (net.size != a.size || net.size !in setOf(4, 16)) return false
    val prefix = network.prefixLength
    if (prefix < 0 || prefix > net.size * 8) return false
    val full = prefix / 8
    for (i in 0 until full) if (net[i] != a[i]) return false
    val rest = prefix % 8
    if (rest == 0) return true
    val mask = (0xFF shl (8 - rest)) and 0xFF
    return (net[full].toInt() and mask) == (a[full].toInt() and mask)
  }

  /** ::ffff:a.b.c.d -> a.b.c.d; anything else unchanged. */
  private fun unmapIpv4(a: ByteArray): ByteArray {
    if (a.size == 16 && (0 until 10).all { a[it].toInt() == 0 } && a[10] == 0xFF.toByte() && a[11] == 0xFF.toByte()) {
      return a.copyOfRange(12, 16)
    }
    return a
  }
}
