package expo.modules.printerdiscovery

import android.content.Context
import expo.modules.printerdiscovery.IppPolicy.Failure
import expo.modules.printerdiscovery.IppPolicy.Scheme
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/** An error with a code for JavaScript (the promise is rejected with it). */
class PrinterException(val code: String, message: String, cause: Throwable? = null) : Exception(message, cause)

/**
 * Native IPP 1.1 client: IPPS with trust-on-first-use certificate pins (PrinterTrust.kt) and
 * PWG Raster streaming.
 *
 * Transport rules (decisions in IppPolicy.kt):
 * - HTTPS first when the URL is https/ipps or IPPS has worked for this printer before; once
 *   it has, plain HTTP is never used for that printer again.
 * - At most one fallback, plain HTTP -> HTTPS only, and only when the printer cannot have the
 *   document (connection not established, broken before the document, or HTTP 426).
 * - Nothing is sent again once document bytes were written: the printer may have the job.
 * - Connect and read timeouts on every request; a watchdog aborts a write the printer stops
 *   reading for [Timeouts.writeStallMs].
 */
object IppClient {

  internal data class Timeouts(val connectMs: Int, val readMs: Int, val writeStallMs: Long)

  private val PROBE = Timeouts(connectMs = 5_000, readMs = 10_000, writeStallMs = 30_000)
  private val REQUEST = Timeouts(connectMs = 10_000, readMs = 60_000, writeStallMs = 120_000)
  private val PRINT = Timeouts(connectMs = 10_000, readMs = 90_000, writeStallMs = 120_000)

  /** Largest IPP answer read from a printer (attributes are a few KB). */
  private const val MAX_RESPONSE_BYTES = 8 * 1024 * 1024

  // ── Transport ──────────────────────────────────────────────────────────

  /** One attempt failed: [failure] decides whether another attempt is allowed. */
  internal class AttemptFailure(val failure: Failure, val url: String, cause: Throwable?) :
    IOException(cause?.message ?: failure.name, cause)

  /** An IOException from the connection's own stream (not from reading the PDF). */
  private class TransportIOException(cause: IOException) : IOException(cause.message, cause)

  /** Marks the moment the first document byte is about to be written. */
  internal class DocumentProgress {
    @Volatile var started = false
      private set

    fun markDocument() {
      started = true
    }
  }

  private val watchdogScheduler = Executors.newSingleThreadScheduledExecutor { r ->
    Thread(r, "printer-write-watchdog").apply { isDaemon = true }
  }

  /** Calls [onStall] once when a single write stays blocked for [limitMs]. */
  private class StallWatchdog(private val limitMs: Long, private val onStall: () -> Unit) : Closeable {
    private val idle = Long.MIN_VALUE
    private val writeStartedAt = AtomicLong(idle)

    @Volatile var stalled = false
      private set

    private val task: ScheduledFuture<*> = watchdogScheduler.scheduleWithFixedDelay({ check() }, 1, 1, TimeUnit.SECONDS)

    private fun now() = System.nanoTime() / 1_000_000

    fun <T> guard(block: () -> T): T {
      writeStartedAt.set(now())
      try {
        return block()
      } finally {
        writeStartedAt.set(idle)
      }
    }

    private fun check() {
      try {
        val started = writeStartedAt.get().takeIf { it != idle }
        if (!stalled && IppPolicy.isStalled(started, now(), limitMs)) {
          stalled = true
          onStall()
        }
      } catch (_: Throwable) {
        // never let the shared scheduler die
      }
    }

    override fun close() {
      task.cancel(false)
    }
  }

  /** The connection's output stream, watched for stalls; its IOExceptions become TransportIOException. */
  private class GuardedOutputStream(private val out: OutputStream, private val watchdog: StallWatchdog) : OutputStream() {
    private inline fun io(crossinline block: () -> Unit) {
      try {
        watchdog.guard { block() }
      } catch (e: IOException) {
        throw TransportIOException(e)
      }
    }

    override fun write(b: Int) = io { out.write(b) }

    override fun write(b: ByteArray, off: Int, len: Int) = io { out.write(b, off, len) }

    override fun flush() = io { out.flush() }

    override fun close() = io { out.close() }
  }

  /** Sets [progress] on the first byte written through it (wraps the document part of a body). */
  private class DocumentStream(private val out: OutputStream, private val progress: DocumentProgress) : OutputStream() {
    override fun write(b: Int) {
      progress.markDocument()
      out.write(b)
    }

    override fun write(b: ByteArray, off: Int, len: Int) {
      if (len > 0) progress.markDocument()
      out.write(b, off, len)
    }

    override fun flush() = out.flush()

    override fun close() {
      // the request body is closed by the transport, not by the document writer
    }
  }

  internal class Exchange(
    val url: String,
    val code: Int,
    val body: ByteArray,
    val fingerprint: String?,
    val firstUse: Boolean,
  )

  private fun readBounded(stream: InputStream): ByteArray {
    val out = ByteArrayOutputStream()
    val buf = ByteArray(16 * 1024)
    stream.use {
      while (true) {
        val n = it.read(buf)
        if (n < 0) break
        if (out.size() + n > MAX_RESPONSE_BYTES) throw IOException("Printer answer too large")
        out.write(buf, 0, n)
      }
    }
    return out.toByteArray()
  }

  /**
   * One POST to [url]. [fixedLength] null = chunked streaming. [writeBody] gets the request
   * stream, the progress marker and a document stream (bytes written through it count as
   * document data). Throws [AttemptFailure] for transport failures; other exceptions (e.g.
   * the PDF cannot be read) pass through unchanged and are never retried.
   */
  private fun exchange(
    url: String,
    store: TlsPinStore,
    routes: PrinterRoutes,
    t: Timeouts,
    fixedLength: Int?,
    writeBody: (out: OutputStream, document: OutputStream, progress: DocumentProgress) -> Unit,
  ): Exchange {
    val scheme = Scheme.of(url)
    val opened = PrinterTrust.open(URL(url), store, routes, t.connectMs, t.readMs)
    val conn = opened.conn
    val watchdog = StallWatchdog(t.writeStallMs) { opened.abort() }
    try {
      conn.requestMethod = "POST"
      conn.doOutput = true
      conn.setRequestProperty("Content-Type", "application/ipp")
      conn.setRequestProperty("Accept", "application/ipp")
      if (fixedLength != null) conn.setFixedLengthStreamingMode(fixedLength) else conn.setChunkedStreamingMode(64 * 1024)

      try {
        conn.connect()
      } catch (e: IOException) {
        throw AttemptFailure(IppPolicy.classifyConnectFailure(scheme, e, opened.trust?.certChanged != null), url, e)
      }

      val progress = DocumentProgress()
      val raw = try {
        conn.outputStream
      } catch (e: IOException) {
        throw AttemptFailure(if (opened.trust?.certChanged != null) Failure.CERT_CHANGED else Failure.BEFORE_DOCUMENT, url, e)
      }
      val out = GuardedOutputStream(raw, watchdog)
      try {
        writeBody(out, DocumentStream(out, progress), progress)
        out.close()
      } catch (e: TransportIOException) {
        throw AttemptFailure(IppPolicy.classifyWriteFailure(watchdog.stalled, progress.started), url, e.cause)
      }

      val code = try {
        conn.responseCode
      } catch (e: IOException) {
        throw AttemptFailure(if (watchdog.stalled) Failure.STALLED else Failure.RESPONSE, url, e)
      }
      val body = try {
        val stream: InputStream? = if (code in 200..299) conn.inputStream else conn.errorStream
        stream?.let(::readBounded) ?: ByteArray(0)
      } catch (e: IOException) {
        throw AttemptFailure(Failure.RESPONSE, url, e)
      }
      return Exchange(url, code, body, opened.trust?.fingerprint, opened.trust?.firstUse == true)
    } finally {
      watchdog.close()
      try {
        conn.disconnect()
      } catch (_: Throwable) {
      }
    }
  }

  /**
   * [exchange] with the bounded scheme strategy: starts on HTTPS when the URL asks for it or
   * IPPS has worked for this printer, and allows one HTTP -> HTTPS upgrade (IppPolicy.nextScheme).
   * The loop is not recursive and ends after IppPolicy.MAX_ATTEMPTS attempts.
   */
  private fun exchangeWithFallback(
    startUrl: String,
    store: TlsPinStore,
    routes: PrinterRoutes,
    t: Timeouts,
    fixedLength: (url: String) -> Int?,
    writeBody: (url: String, out: OutputStream, document: OutputStream, progress: DocumentProgress) -> Unit,
  ): Exchange {
    val target = IppPolicy.parseTarget(startUrl)
    val key = IppPolicy.pinKey(target.host, target.port)
    var url = IppPolicy.withScheme(startUrl, IppPolicy.firstScheme(Scheme.of(startUrl), store.ippsWorked(key)))
    var attempts = 0
    while (true) {
      attempts++
      val scheme = Scheme.of(url)
      try {
        val attemptUrl = url
        val ex = exchange(attemptUrl, store, routes, t, fixedLength(attemptUrl)) { out, doc, progress -> writeBody(attemptUrl, out, doc, progress) }
        if (ex.code == 426 && scheme == Scheme.HTTP) {
          val next = IppPolicy.nextScheme(scheme, Failure.UPGRADE_REQUIRED, attempts)
          if (next != null) {
            url = IppPolicy.withScheme(url, next)
            continue
          }
        }
        if (scheme == Scheme.HTTPS && ex.code in 200..299) store.markIppsWorked(key)
        return ex
      } catch (e: AttemptFailure) {
        val next = IppPolicy.nextScheme(scheme, e.failure, attempts) ?: throw publicError(e)
        url = IppPolicy.withScheme(url, next)
      }
    }
  }

  private fun detail(e: Throwable): String = (e.cause?.message ?: e.message ?: e.javaClass.simpleName)

  /** A failed attempt as the error JavaScript sees. */
  internal fun publicError(e: AttemptFailure): PrinterException = when (e.failure) {
    Failure.CERT_CHANGED -> PrinterException("CERT_CHANGED", "printer certificate changed", e)
    Failure.CONNECT -> PrinterException("PRINTER_UNREACHABLE", "Printer not reachable (${detail(e)})", e)
    Failure.TLS -> PrinterException("TLS_FAILED", "Could not open an encrypted connection to the printer (${detail(e)})", e)
    Failure.UPGRADE_REQUIRED -> PrinterException("TLS_REQUIRED", "The printer only accepts encrypted connections", e)
    Failure.BEFORE_DOCUMENT -> PrinterException("PRINTER_UNREACHABLE", "Printer not reachable: it closed the connection before the job was sent (${detail(e)})", e)
    Failure.DOCUMENT_STARTED -> PrinterException(
      "SEND_INTERRUPTED",
      "The connection to the printer broke while sending the job (${detail(e)}). It may have printed part or all of it, so it was not sent again.",
      e
    )
    Failure.STALLED -> PrinterException(
      "PRINTER_STALLED",
      "The printer stopped taking data (paper, ink or a jam?). It may have printed part of the job, so it was not sent again.",
      e
    )
    Failure.RESPONSE -> PrinterException(
      "NO_RESPONSE",
      "The printer received the job but did not answer (${detail(e)}). It may still print, so it was not sent again.",
      e
    )
  }

  /** Any accepted address form -> "http(s)://host:port/path" (port always written, so pin keys match). */
  private fun toHttpUrl(address: String): String {
    val target = try {
      IppPolicy.parseTarget(address)
    } catch (e: IllegalArgumentException) {
      throw PrinterException("BAD_ADDRESS", e.message ?: "That does not look like a printer address", e)
    }
    return target.url(target.scheme ?: Scheme.HTTP)
  }

  // ── Operations ─────────────────────────────────────────────────────────

  /** Sends a raw IPP request (built in JavaScript) and returns the HTTP status and body. */
  fun sendIpp(urlStr: String, requestBytes: ByteArray, store: TlsPinStore, routes: PrinterRoutes): Pair<Int, ByteArray> {
    val ex = exchangeWithFallback(toHttpUrl(urlStr), store, routes, REQUEST, { requestBytes.size }) { _, _, doc, _ ->
      // The body is opaque here (it may carry a document): count all of it as document data
      doc.write(requestBytes)
    }
    return Pair(ex.code, ex.body)
  }

  /**
   * Asks the printer about itself (Get-Printer-Attributes). Tries IPPS first, then plain IPP
   * (unless IPPS has worked for this printer before, or worked during this probe), on the
   * usual IPP paths. Stops at once when the printer is not reachable or its pinned
   * certificate changed (CERT_CHANGED).
   */
  fun probePrinter(address: String, store: TlsPinStore, routes: PrinterRoutes): Map<String, Any?> {
    val target = try {
      IppPolicy.parseTarget(address)
    } catch (e: IllegalArgumentException) {
      throw PrinterException("BAD_ADDRESS", e.message ?: "That does not look like a printer address", e)
    }
    val key = IppPolicy.pinKey(target.host, target.port)
    val paths = listOf(target.path, "/ipp/print", "/ipp/printer", "/printers/ipp", "/").distinct()

    var tlsUsable = true
    var tlsWorked = store.ippsWorked(key)
    var last: Exception? = null

    for (path in paths) {
      val schemes = buildList<Scheme> {
        if (tlsUsable) add(Scheme.HTTPS)
        if (!tlsWorked) add(Scheme.HTTP)
      }
      for (scheme in schemes) {
        if (scheme == Scheme.HTTP && tlsWorked) continue
        val url = target.url(scheme, path)
        val request = buildGetPrinterAttributesRequest(IppPolicy.printerUri(url))
        val ex = try {
          exchange(url, store, routes, PROBE, request.size) { _, doc, _ -> doc.write(request) }
        } catch (e: AttemptFailure) {
          when (e.failure) {
            Failure.CERT_CHANGED, Failure.CONNECT -> throw publicError(e)
            Failure.TLS -> tlsUsable = false
            else -> Unit
          }
          last = publicError(e)
          continue
        }
        // An HTTP answer over TLS: this printer speaks IPPS, so don't fall back to plain IPP
        if (scheme == Scheme.HTTPS) tlsWorked = true
        if (ex.code !in 200..299 || ex.body.size < 8) {
          last = PrinterException("PROBE_FAILED", "Printer answered HTTP ${ex.code} at $path")
          continue
        }
        val parsed = try {
          decodeIppResponse(ex.body)
        } catch (e: Exception) {
          last = PrinterException("PROBE_FAILED", "Not an IPP answer at $path", e)
          continue
        }
        if (parsed.statusCode !in 0x0000..0x00FF) {
          last = PrinterException("PROBE_FAILED", "Printer refused (IPP status 0x${parsed.statusCode.toString(16)}) at $path")
          continue
        }
        if (scheme == Scheme.HTTPS) store.markIppsWorked(key)
        return probeResult(parsed, ex, scheme)
      }
    }
    throw last ?: PrinterException("PROBE_FAILED", "Printer not reachable at $address")
  }

  private fun probeResult(parsed: ParsedIppResponse, ex: Exchange, scheme: Scheme): Map<String, Any?> {
    val p = parsed.printerAttributes
    val name = (p["printer-make-and-model"]?.firstOrNull()
      ?: p["printer-name"]?.firstOrNull()
      ?: "Wi-Fi Printer").toString()
    val state = when ((p["printer-state"]?.firstOrNull() as? Number)?.toInt() ?: 0) {
      3 -> "idle"
      4 -> "printing"
      5 -> "stopped"
      else -> "unknown"
    }
    val secure = scheme == Scheme.HTTPS
    return mapOf(
      "success" to true,
      "name" to name,
      "state" to state,
      "accepting" to (p["printer-is-accepting-jobs"]?.firstOrNull() != false),
      "formats" to (p["document-format-supported"] ?: emptyList()).map { it.toString() },
      "colorModes" to (p["print-color-mode-supported"] ?: emptyList()).map { it.toString() },
      "sides" to (p["sides-supported"] ?: emptyList()).map { it.toString() },
      "media" to (p["media-supported"] ?: emptyList()).map { it.toString() },
      "uuid" to p["printer-uuid"]?.firstOrNull()?.toString()?.replace(Regex("^urn:uuid:", RegexOption.IGNORE_CASE), "")?.lowercase(),
      "resolvedUrl" to ex.url,
      "useTls" to secure,
      "security" to if (secure) "encrypted" else "not-encrypted",
      "fingerprint" to ex.fingerprint,
      "newPin" to ex.firstUse
    )
  }

  /**
   * Direct in-app host printing: rasterizes the PDF to PWG 5102.4 on the fly and streams it
   * to the printer in one Print-Job request (see the transport rules above).
   */
  fun printRaster(
    context: Context,
    printerUrl: String,
    pdfUri: String,
    options: Map<String, Any?>,
    store: TlsPinStore,
    routes: PrinterRoutes,
  ): Map<String, Any?> {
    val copies = ((options["copies"] as? Number)?.toInt() ?: 1).coerceIn(1, 99)
    val color = (options["color"] as? String) ?: "color"
    val sided = (options["sided"] as? String) ?: "single"
    val pageSize = (options["pageSize"] as? String) ?: "A4"
    val jobName = (options["jobName"] as? String) ?: "FunPrinting Job"
    val dpi = ((options["dpi"] as? Number)?.toInt() ?: 300).coerceIn(150, 600)
    val reverseOrder = (options["reverseOrder"] as? Boolean) ?: true
    val scaling = (options["scaling"] as? String) ?: "fit"

    val pages = (options["pages"] as? List<*>)?.mapNotNull { (it as? Number)?.toInt() }
    val colorPages = (options["colorPages"] as? List<*>)?.mapNotNull { (it as? Number)?.toInt() }

    val ex = exchangeWithFallback(toHttpUrl(printerUrl), store, routes, PRINT, { null }) { url, out, document, _ ->
      // 1. IPP Print-Job request header and attributes (not document data: safe to retry)
      // NOTE: For PWG Raster, copies are collated directly in the raster stream.
      // We set copies = 1 in the IPP attribute so the printer doesn't multiply the already-repeated stream.
      writePrintJobHeader(
        out = out,
        printerUri = IppPolicy.printerUri(url),
        jobName = jobName,
        format = "image/pwg-raster",
        copies = 1,
        sided = sided,
        color = color,
        pageSize = pageSize,
        scaling = scaling
      )
      // 2. PWG raster from the PDF straight into the socket (document data: never resent)
      PwgRasterEncoder.encodePdfToStream(
        context = context,
        pdfFileOrUri = pdfUri,
        outputStream = document,
        pageNumbers = pages,
        copies = copies,
        dpi = dpi,
        jobColor = color,
        colorPages = colorPages,
        isDuplex = (sided == "double"),
        pageSizeName = if (pageSize == "A3") "iso_a3_297x420mm" else "iso_a4_210x297mm",
        reverseOrder = reverseOrder,
        scaling = scaling
      )
      out.flush()
    }

    if (ex.code !in 200..299) {
      throw PrinterException("PRINTER_REJECTED", "Printer answered HTTP ${ex.code}")
    }
    val parsed = try {
      decodeIppResponse(ex.body)
    } catch (e: Exception) {
      throw PrinterException("NO_RESPONSE", "The printer received the job but its answer could not be read. It may still print, so it was not sent again.", e)
    }
    if (parsed.statusCode !in 0x0000..0x00FF) {
      throw PrinterException("PRINTER_REJECTED", "Printer rejected job: IPP status 0x${parsed.statusCode.toString(16)}")
    }
    val jobId = (parsed.jobAttributes["job-id"]?.firstOrNull() as? Number)?.toInt() ?: 0
    val secure = Scheme.of(ex.url) == Scheme.HTTPS
    return mapOf(
      "success" to true,
      "jobId" to jobId,
      "statusCode" to parsed.statusCode,
      "message" to "Job sent successfully",
      "url" to ex.url,
      "security" to if (secure) "encrypted" else "not-encrypted"
    )
  }

  fun getJobStatus(printerUrl: String, jobId: Int, store: TlsPinStore, routes: PrinterRoutes): Map<String, Any?> {
    val request = { url: String -> buildGetJobAttributesRequest(IppPolicy.printerUri(url), jobId) }
    val ex = exchangeWithFallback(toHttpUrl(printerUrl), store, routes, REQUEST, { url -> request(url).size }) { url, out, _, _ ->
      out.write(request(url))
    }
    if (ex.code in 200..299 && ex.body.size >= 8) {
      val parsed = decodeIppResponse(ex.body)
      val state = (parsed.jobAttributes["job-state"]?.firstOrNull() as? Number)?.toInt() ?: 0
      val reasons = (parsed.jobAttributes["job-state-reasons"] ?: emptyList()).map { it.toString() }
      return mapOf(
        "state" to state,
        "stateReasons" to reasons
      )
    }
    return mapOf("state" to 0, "stateReasons" to emptyList<String>())
  }

  // ── Binary IPP Builders ────────────────────────────────────────────────

  private fun buildGetPrinterAttributesRequest(printerUri: String): ByteArray {
    val baos = ByteArrayOutputStream()
    val bb = ByteBuffer.allocate(1024).order(ByteOrder.BIG_ENDIAN)

    bb.put(1.toByte())
    bb.put(1.toByte())
    bb.putShort(0x000B.toShort()) // Get-Printer-Attributes
    bb.putInt(1) // Request ID

    bb.put(0x01.toByte()) // Operation group
    writeAttr(bb, 0x47, "attributes-charset", "utf-8")
    writeAttr(bb, 0x48, "attributes-natural-language", "en")
    writeAttr(bb, 0x45, "printer-uri", printerUri)
    writeAttr(bb, 0x42, "requesting-user-name", "FunPrinting")

    // requested-attributes
    val attrs = listOf(
      "printer-name",
      "printer-make-and-model",
      "printer-uuid",
      "printer-state",
      "printer-state-reasons",
      "printer-is-accepting-jobs",
      "document-format-supported",
      "sides-supported",
      "print-color-mode-supported",
      "media-supported"
    )
    for (i in attrs.indices) {
      val attrName = if (i == 0) "requested-attributes" else ""
      writeAttr(bb, 0x44, attrName, attrs[i])
    }

    bb.put(0x03.toByte()) // End tag
    baos.write(bb.array(), 0, bb.position())
    return baos.toByteArray()
  }

  private fun buildGetJobAttributesRequest(printerUri: String, jobId: Int): ByteArray {
    val baos = ByteArrayOutputStream()
    val bb = ByteBuffer.allocate(512).order(ByteOrder.BIG_ENDIAN)

    bb.put(1.toByte())
    bb.put(1.toByte())
    bb.putShort(0x0009.toShort()) // Get-Job-Attributes
    bb.putInt(1)

    bb.put(0x01.toByte())
    writeAttr(bb, 0x47, "attributes-charset", "utf-8")
    writeAttr(bb, 0x48, "attributes-natural-language", "en")
    writeAttr(bb, 0x45, "printer-uri", printerUri)
    writeIntAttr(bb, 0x21, "job-id", jobId)

    writeAttr(bb, 0x44, "requested-attributes", "job-state")
    writeAttr(bb, 0x44, "", "job-state-reasons")

    bb.put(0x03.toByte())
    baos.write(bb.array(), 0, bb.position())
    return baos.toByteArray()
  }

  private fun writePrintJobHeader(
    out: OutputStream,
    printerUri: String,
    jobName: String,
    format: String,
    copies: Int,
    sided: String,
    color: String,
    pageSize: String,
    scaling: String = "fit"
  ) {
    val bb = ByteBuffer.allocate(2048).order(ByteOrder.BIG_ENDIAN)

    bb.put(1.toByte())
    bb.put(1.toByte())
    bb.putShort(0x0002.toShort()) // Print-Job
    bb.putInt(1)

    // Operation group
    bb.put(0x01.toByte())
    writeAttr(bb, 0x47, "attributes-charset", "utf-8")
    writeAttr(bb, 0x48, "attributes-natural-language", "en")
    writeAttr(bb, 0x45, "printer-uri", printerUri)
    writeAttr(bb, 0x42, "requesting-user-name", "FunPrinting")
    writeAttr(bb, 0x42, "job-name", jobName.take(255))
    writeAttr(bb, 0x49, "document-format", format)

    // Job group
    bb.put(0x02.toByte())
    if (copies > 1) {
      writeIntAttr(bb, 0x21, "copies", copies)
    }
    val sidesKeyword = if (sided == "double") "two-sided-long-edge" else "one-sided"
    writeAttr(bb, 0x44, "sides", sidesKeyword)

    val colorKeyword = when (color.lowercase()) {
      "bw" -> "monochrome"
      "mixed" -> "auto"
      else -> "color"
    }
    writeAttr(bb, 0x44, "print-color-mode", colorKeyword)

    val mediaKeyword = if (pageSize == "A3") "iso_a3_297x420mm" else "iso_a4_210x297mm"
    writeAttr(bb, 0x44, "media", mediaKeyword)

    // Standard IPP print-scaling keyword (PWG 5100.16)
    val scalingKeyword = when (scaling.lowercase()) {
      "none" -> "none"
      "shrink" -> "auto-fit"
      "fill" -> "fill"
      else -> "fit"
    }
    writeAttr(bb, 0x44, "print-scaling", scalingKeyword)

    // End tag
    bb.put(0x03.toByte())

    out.write(bb.array(), 0, bb.position())
  }

  private fun writeAttr(bb: ByteBuffer, tag: Int, name: String, value: String) {
    bb.put(tag.toByte())
    val nameBytes = name.toByteArray(Charsets.UTF_8)
    bb.putShort(nameBytes.size.toShort())
    bb.put(nameBytes)
    val valBytes = value.toByteArray(Charsets.UTF_8)
    bb.putShort(valBytes.size.toShort())
    bb.put(valBytes)
  }

  private fun writeIntAttr(bb: ByteBuffer, tag: Int, name: String, value: Int) {
    bb.put(tag.toByte())
    val nameBytes = name.toByteArray(Charsets.UTF_8)
    bb.putShort(nameBytes.size.toShort())
    bb.put(nameBytes)
    bb.putShort(4.toShort())
    bb.putInt(value)
  }

  // ── Binary IPP Parser ──────────────────────────────────────────────────

  data class ParsedIppResponse(
    val statusCode: Int,
    val requestId: Int,
    val printerAttributes: MutableMap<String, MutableList<Any>> = mutableMapOf(),
    val jobAttributes: MutableMap<String, MutableList<Any>> = mutableMapOf()
  )

  fun decodeIppResponse(buf: ByteArray): ParsedIppResponse {
    if (buf.size < 8) throw IllegalArgumentException("IPP response too short: ${buf.size} bytes")
    val bb = ByteBuffer.wrap(buf).order(ByteOrder.BIG_ENDIAN)
    val major = bb.get()
    val minor = bb.get()
    val statusCode = bb.short.toInt() and 0xFFFF
    val requestId = bb.int

    val res = ParsedIppResponse(statusCode, requestId)
    var currentGroup: MutableMap<String, MutableList<Any>>? = null
    var lastName = ""

    while (bb.hasRemaining()) {
      val tag = bb.get().toInt() and 0xFF
      if (tag == 0x03) break // End tag
      if (tag <= 0x0F) {
        currentGroup = when (tag) {
          0x02 -> res.jobAttributes
          0x04 -> res.printerAttributes
          else -> null
        }
        continue
      }

      if (bb.remaining() < 2) break
      val nameLen = bb.short.toInt() and 0xFFFF
      val name = if (nameLen > 0 && bb.remaining() >= nameLen) {
        val b = ByteArray(nameLen)
        bb.get(b)
        String(b, Charsets.UTF_8)
      } else ""

      if (bb.remaining() < 2) break
      val valLen = bb.short.toInt() and 0xFFFF
      val valBytes = if (valLen > 0 && bb.remaining() >= valLen) {
        val b = ByteArray(valLen)
        bb.get(b)
        b
      } else ByteArray(0)

      if (name.isNotEmpty()) {
        lastName = name
      }

      val value: Any = when {
        (tag == 0x21 || tag == 0x23) && valBytes.size == 4 -> {
          ByteBuffer.wrap(valBytes).order(ByteOrder.BIG_ENDIAN).int
        }
        tag == 0x22 && valBytes.isNotEmpty() -> {
          valBytes[0].toInt() == 1
        }
        else -> {
          String(valBytes, Charsets.UTF_8)
        }
      }

      if (currentGroup != null && lastName.isNotEmpty()) {
        currentGroup.getOrPut(lastName) { mutableListOf() }.add(value)
      }
    }

    return res
  }
}

