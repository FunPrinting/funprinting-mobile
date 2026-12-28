package expo.modules.printerdiscovery

import expo.modules.printerdiscovery.IppPolicy.Failure
import expo.modules.printerdiscovery.IppPolicy.PinDecision
import expo.modules.printerdiscovery.IppPolicy.Scheme
import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.NoRouteToHostException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IppPolicyTest {
  // InetAddress.getByName on a literal parses it; no DNS lookup
  private fun ip(literal: String): ByteArray = InetAddress.getByName(literal).address

  // ── Address classification ─────────────────────────────────────────────

  @Test
  fun privateAndLoopbackIpv4AreLocal() {
    for (a in listOf("10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.254", "192.168.1.20", "127.0.0.1", "169.254.10.10")) {
      assertTrue(a, IppPolicy.isLocalAddress(ip(a)))
    }
  }

  @Test
  fun publicIpv4IsNotLocal() {
    for (a in listOf("8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.0.1", "100.64.0.1", "11.0.0.1", "0.0.0.0")) {
      assertFalse(a, IppPolicy.isLocalAddress(ip(a)))
    }
  }

  @Test
  fun ipv6UlaLinkLocalAndLoopbackAreLocal() {
    for (a in listOf("fd00::1", "fc00::1", "fdab:cdef::5", "fe80::1", "febf::1", "::1", "::ffff:192.168.1.9")) {
      assertTrue(a, IppPolicy.isLocalAddress(ip(a)))
    }
  }

  @Test
  fun publicIpv6IsNotLocal() {
    for (a in listOf("2001:db8::1", "2606:4700::1111", "fec0::1", "fe00::1", "::ffff:8.8.8.8", "::")) {
      assertFalse(a, IppPolicy.isLocalAddress(ip(a)))
    }
  }

  @Test
  fun hostDecisionUsesResolvedAddressesButTrustsDotLocal() {
    assertTrue(IppPolicy.isLocalHost("EPSON1234.local", emptyList()))
    assertTrue(IppPolicy.isLocalHost("epson.local.", emptyList()))
    assertTrue(IppPolicy.isLocalHost("printer.lan", listOf(ip("192.168.1.9"))))
    // A name that looks private but resolves to a public address is public
    assertFalse(IppPolicy.isLocalHost("192-168-1-9.example.com", listOf(ip("93.184.216.34"))))
    // Every resolved address must be local
    assertFalse(IppPolicy.isLocalHost("mixed.example", listOf(ip("192.168.1.9"), ip("8.8.8.8"))))
    assertFalse(IppPolicy.isLocalHost("unknown.example", emptyList()))
  }

  @Test
  fun peerDecisionUsesTheConnectedAddress() {
    assertTrue(IppPolicy.isLocalPeer("192.168.1.9", ip("192.168.1.9")))
    assertFalse(IppPolicy.isLocalPeer("printer.lan", ip("8.8.8.8")))
    assertFalse(IppPolicy.isLocalPeer("printer.lan", null))
    assertTrue(IppPolicy.isLocalPeer("printer.local", null))
  }

  // ── Pins ───────────────────────────────────────────────────────────────

  @Test
  fun pinDecisionFirstUseMatchMismatch() {
    val fp = "ab".repeat(32)
    assertEquals(PinDecision.FirstUse(fp), IppPolicy.decidePin(null, fp))
    assertEquals(PinDecision.FirstUse(fp), IppPolicy.decidePin("", fp))
    assertEquals(PinDecision.Match, IppPolicy.decidePin(fp, fp))
    // colons and case are ignored
    assertEquals(PinDecision.Match, IppPolicy.decidePin("AB:".repeat(31) + "AB", fp))
    val other = "cd".repeat(32)
    assertEquals(PinDecision.Mismatch(fp, other), IppPolicy.decidePin(fp, other))
  }

  @Test
  fun fingerprintIsSha256OfDer() {
    // sha256("abc")
    assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", IppPolicy.fingerprintOf("abc".toByteArray()))
  }

  @Test
  fun pinKeyIsHostPortNormalised() {
    assertEquals("printer.local:631", IppPolicy.pinKey("Printer.LOCAL", 631))
    assertEquals("fd00::5:631", IppPolicy.pinKey("[FD00::5]", 631))
    assertEquals("fe80::1:631", IppPolicy.pinKey("fe80::1%wlan0", 631))
  }

  @Test
  fun onlyTls12AndNewerAreEnabled() {
    assertArrayEquals(arrayOf("TLSv1.2", "TLSv1.3"), IppPolicy.allowedTlsProtocols(arrayOf("SSLv3", "TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3")))
    assertArrayEquals(emptyArray<String>(), IppPolicy.allowedTlsProtocols(arrayOf("TLSv1", "TLSv1.1")))
  }

  // ── Retries ────────────────────────────────────────────────────────────

  @Test
  fun httpsFirstWhenAskedOrWhenIppsWorked() {
    assertEquals(Scheme.HTTPS, IppPolicy.firstScheme(Scheme.HTTPS, ippsWorked = false))
    assertEquals(Scheme.HTTPS, IppPolicy.firstScheme(Scheme.HTTP, ippsWorked = true))
    assertEquals(Scheme.HTTP, IppPolicy.firstScheme(Scheme.HTTP, ippsWorked = false))
  }

  @Test
  fun httpUpgradesOnceWhenThePrinterCannotHaveTheDocument() {
    for (f in listOf(Failure.CONNECT, Failure.BEFORE_DOCUMENT, Failure.UPGRADE_REQUIRED)) {
      assertEquals(f.name, Scheme.HTTPS, IppPolicy.nextScheme(Scheme.HTTP, f, attemptsMade = 1))
      // only one fallback
      assertNull(f.name, IppPolicy.nextScheme(Scheme.HTTP, f, attemptsMade = 2))
    }
  }

  @Test
  fun neverResendAfterTheDocumentStarted() {
    for (f in listOf(Failure.DOCUMENT_STARTED, Failure.STALLED, Failure.RESPONSE, Failure.CERT_CHANGED, Failure.TLS)) {
      assertNull(f.name, IppPolicy.nextScheme(Scheme.HTTP, f, attemptsMade = 1))
    }
  }

  @Test
  fun httpsIsNeverDowngraded() {
    for (f in Failure.values()) {
      assertNull(f.name, IppPolicy.nextScheme(Scheme.HTTPS, f, attemptsMade = 1))
    }
  }

  @Test
  fun anyChainOfDecisionsEndsWithinTwoAttempts() {
    for (start in Scheme.values()) for (f in Failure.values()) {
      var scheme: Scheme? = start
      var attempts = 0
      while (scheme != null) {
        attempts++
        scheme = IppPolicy.nextScheme(scheme, f, attempts)
      }
      assertTrue("$start/$f", attempts <= IppPolicy.MAX_ATTEMPTS)
    }
  }

  @Test
  fun connectFailureClassification() {
    assertEquals(Failure.CONNECT, IppPolicy.classifyConnectFailure(Scheme.HTTP, SocketException("reset"), false))
    assertEquals(Failure.CONNECT, IppPolicy.classifyConnectFailure(Scheme.HTTPS, ConnectException("refused"), false))
    assertEquals(Failure.CONNECT, IppPolicy.classifyConnectFailure(Scheme.HTTPS, NoRouteToHostException(), false))
    assertEquals(Failure.CONNECT, IppPolicy.classifyConnectFailure(Scheme.HTTPS, UnknownHostException(), false))
    assertEquals(Failure.TLS, IppPolicy.classifyConnectFailure(Scheme.HTTPS, SSLHandshakeException("bad"), false))
    assertEquals(Failure.TLS, IppPolicy.classifyConnectFailure(Scheme.HTTPS, SocketTimeoutException(), false))
    assertEquals(Failure.CERT_CHANGED, IppPolicy.classifyConnectFailure(Scheme.HTTPS, SSLHandshakeException("x"), true))
    assertEquals(Failure.CERT_CHANGED, IppPolicy.classifyConnectFailure(Scheme.HTTPS, IOException("x"), true))
  }

  @Test
  fun writeFailureClassification() {
    assertEquals(Failure.STALLED, IppPolicy.classifyWriteFailure(stalled = true, documentStarted = true))
    assertEquals(Failure.DOCUMENT_STARTED, IppPolicy.classifyWriteFailure(stalled = false, documentStarted = true))
    assertEquals(Failure.BEFORE_DOCUMENT, IppPolicy.classifyWriteFailure(stalled = false, documentStarted = false))
  }

  @Test
  fun watchdogFiresOnlyForABlockedWrite() {
    assertFalse(IppPolicy.isStalled(null, 1_000_000, 120_000))
    assertFalse(IppPolicy.isStalled(0, 119_999, 120_000))
    assertTrue(IppPolicy.isStalled(0, 120_000, 120_000))
  }

  // ── Addresses ──────────────────────────────────────────────────────────

  @Test
  fun parseTargetAcceptsTheUsualForms() {
    assertEquals(IppPolicy.Target("192.168.1.20", 631, "/ipp/print", null), IppPolicy.parseTarget("192.168.1.20"))
    assertEquals(IppPolicy.Target("printer.local", 8631, "/printers/x", Scheme.HTTP), IppPolicy.parseTarget("ipp://printer.local:8631/printers/x"))
    assertEquals(IppPolicy.Target("fd00::5", 631, "/ipp/print", Scheme.HTTPS), IppPolicy.parseTarget("ipps://[fd00::5]:631/ipp/print"))
    assertEquals(IppPolicy.Target("fd00::5", 631, "/ipp/print", null), IppPolicy.parseTarget("[fd00::5]"))
    assertEquals("https://[fd00::5]:631/ipp/print", IppPolicy.parseTarget("[fd00::5]").url(Scheme.HTTPS))
  }

  @Test
  fun schemeHelpers() {
    assertEquals(Scheme.HTTPS, Scheme.of("ipps://h:631/x"))
    assertEquals(Scheme.HTTP, Scheme.of("ipp://h:631/x"))
    assertEquals("https://h:631/x", IppPolicy.withScheme("http://h:631/x", Scheme.HTTPS))
    assertEquals("ipps://h:631/x", IppPolicy.printerUri("https://h:631/x"))
    assertEquals("ipp://h:631/x", IppPolicy.printerUri("http://h:631/x"))
  }
}
