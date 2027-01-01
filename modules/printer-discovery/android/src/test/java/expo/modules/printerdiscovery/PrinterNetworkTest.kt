package expo.modules.printerdiscovery

import expo.modules.printerdiscovery.PrinterNetwork.Address
import expo.modules.printerdiscovery.PrinterNetwork.Candidate
import java.net.InetAddress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PrinterNetworkTest {
  // InetAddress.getByName on a literal parses it; no DNS lookup
  private fun ip(literal: String): ByteArray = InetAddress.getByName(literal).address

  private fun addr(literal: String, prefix: Int) = Address(ip(literal), prefix)

  private fun wifi(id: String, vararg a: Address, iface: String? = null) = Candidate(id, true, a.toList(), iface)

  private fun cellular(id: String, vararg a: Address) = Candidate(id, false, a.toList(), "rmnet0")

  // The bug: Epson L3250 Wi-Fi Direct (DIRECT-xx-EPSON, printer 192.168.223.1, no internet) + mobile data
  private val epsonWifi = wifi("wifi", addr("192.168.223.2", 24), addr("fe80::1234", 64), iface = "wlan0")
  private val mobileData = cellular("cell", addr("10.116.97.131", 30), addr("2409:4050::1", 64))

  @Test
  fun epsonWifiDirectWithMobileDataPicksTheWifi() {
    assertEquals("wifi", PrinterNetwork.pick(listOf(mobileData, epsonWifi), ip("192.168.223.1")))
    assertEquals("wifi", PrinterNetwork.pick(listOf(epsonWifi, mobileData), InetAddress.getByName("192.168.223.1")))
  }

  @Test
  fun twoWifiNetworksPickTheOneWithThePrintersSubnet() {
    val shop = wifi("shop", addr("192.168.1.40", 24))
    val direct = wifi("direct", addr("192.168.223.2", 24))
    assertEquals("direct", PrinterNetwork.pick(listOf(shop, direct, mobileData), ip("192.168.223.1")))
    assertEquals("shop", PrinterNetwork.pick(listOf(shop, direct, mobileData), ip("192.168.1.20")))
  }

  @Test
  fun longestMatchingPrefixWins() {
    val wide = wifi("wide", addr("10.0.0.5", 8))
    val narrow = wifi("narrow", addr("10.1.2.5", 24))
    assertEquals("narrow", PrinterNetwork.pick(listOf(wide, narrow), ip("10.1.2.9")))
    assertEquals("wide", PrinterNetwork.pick(listOf(wide, narrow), ip("10.9.9.9")))
  }

  @Test
  fun onlyMobileDataGivesNull() {
    assertNull(PrinterNetwork.pick(listOf(mobileData), ip("192.168.223.1")))
    // even when the cellular subnet contains the address
    assertNull(PrinterNetwork.pick(listOf(mobileData), ip("10.116.97.130")))
    assertNull(PrinterNetwork.pick(emptyList(), ip("192.168.223.1")))
  }

  @Test
  fun theOnlyWifiIsUsedWithoutASubnetMatch() {
    val odd = wifi("wifi", addr("172.20.0.9", 16))
    assertEquals("wifi", PrinterNetwork.pick(listOf(odd, mobileData), ip("192.168.223.1")))
  }

  @Test
  fun twoWifiNetworksWithoutASubnetMatchGiveNull() {
    val a = wifi("a", addr("172.20.0.9", 16))
    val b = wifi("b", addr("10.0.0.9", 24))
    assertNull(PrinterNetwork.pick(listOf(a, b), ip("192.168.223.1")))
  }

  @Test
  fun publicHostsAreNotHandled() {
    assertNull(PrinterNetwork.pick(listOf(epsonWifi, mobileData), ip("8.8.8.8")))
    // even when a Wi-Fi subnet contains it (public IPv6 on the Wi-Fi): default routing
    val v6 = wifi("wifi", addr("2001:db8::2", 64))
    assertNull(PrinterNetwork.pick(listOf(v6), ip("2001:db8::9")))
  }

  @Test
  fun ipv6LinkLocalPrinter() {
    assertEquals("wifi", PrinterNetwork.pick(listOf(mobileData, epsonWifi), ip("fe80::aa:bbff:fecc:dd01")))
    // Two Wi-Fi networks both have fe80::/64: the scope (interface) decides
    val other = wifi("other", addr("fe80::9", 64), iface = "wlan1")
    assertEquals("other", PrinterNetwork.pick(listOf(epsonWifi, other), ip("fe80::5"), "wlan1"))
    assertEquals("wifi", PrinterNetwork.pick(listOf(epsonWifi, other), ip("fe80::5"), "wlan0"))
    val scoped = InetAddress.getByName("fe80::5%1")
    assertEquals("wifi", PrinterNetwork.pick(listOf(mobileData, epsonWifi), scoped))
  }

  @Test
  fun ipv6UniqueLocalPrinter() {
    val v6 = wifi("wifi", addr("fd12:3456:789a::2", 64))
    assertEquals("wifi", PrinterNetwork.pick(listOf(mobileData, v6, wifi("x", addr("192.168.1.2", 24))), ip("fd12:3456:789a::50")))
  }

  @Test
  fun ipv4MappedIpv6PrinterMatchesTheIpv4Subnet() {
    val mapped = ByteArray(16).also {
      it[10] = 0xFF.toByte()
      it[11] = 0xFF.toByte()
      it[12] = 192.toByte()
      it[13] = 168.toByte()
      it[14] = 223.toByte()
      it[15] = 1
    }
    val shop = wifi("shop", addr("192.168.1.40", 24))
    assertEquals("wifi", PrinterNetwork.pick(listOf(shop, epsonWifi), mapped))
  }

  @Test
  fun subnetContains() {
    assertTrue(PrinterNetwork.contains(addr("192.168.223.2", 24), ip("192.168.223.1")))
    assertFalse(PrinterNetwork.contains(addr("192.168.223.2", 24), ip("192.168.224.1")))
    assertTrue(PrinterNetwork.contains(addr("172.16.5.5", 12), ip("172.31.0.1")))
    assertFalse(PrinterNetwork.contains(addr("172.16.5.5", 12), ip("172.32.0.1")))
    assertTrue(PrinterNetwork.contains(addr("10.0.0.1", 0), ip("10.9.9.9")))
    assertFalse(PrinterNetwork.contains(addr("192.168.1.1", 24), ip("fe80::1")))
    assertFalse(PrinterNetwork.contains(addr("192.168.1.1", 33), ip("192.168.1.1")))
  }
}
