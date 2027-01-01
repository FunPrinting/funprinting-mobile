package expo.modules.printerdiscovery

import android.content.Context
import android.net.Network
import android.net.nsd.DiscoveryRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.ArrayDeque
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Finds IPP printers on the local network (Bonjour / mDNS service types _ipp._tcp and _ipps._tcp)
 * and provides native in-app raster printing (PWG Raster 5102.4) and IPPS TLS communication.
 */
class PrinterDiscoveryModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val pinStore: TlsPinStore by lazy { TlsPinStore(context.applicationContext) }

  /** Which network each printer connection uses (the printer's Wi-Fi, not mobile data). */
  private val routes: PrinterRoutes by lazy { PrinterRoutes(context.applicationContext) }

  override fun definition() = ModuleDefinition {
    Name("PrinterDiscovery")

    AsyncFunction("scan") { timeoutMs: Int, promise: Promise ->
      val once = SettleOnce(promise)
      try {
        Scan(context, routes, timeoutMs.toLong().coerceIn(1000, 15000)) { once.resolve(it) }.start()
      } catch (t: Throwable) {
        once.fail(t, "SCAN_FAILED", "Printer search failed")
      }
    }

    AsyncFunction("probePrinter") { address: String, promise: Promise ->
      background(promise, "PROBE_FAILED", "Printer probe failed") {
        IppClient.probePrinter(address, pinStore, routes)
      }
    }

    AsyncFunction("sendIpp") { url: String, requestBase64: String, promise: Promise ->
      background(promise, "IPP_SEND_FAILED", "IPP request failed") {
        val reqBytes = Base64.decode(requestBase64, Base64.DEFAULT)
        val (code, respBytes) = IppClient.sendIpp(url, reqBytes, pinStore, routes)
        mapOf(
          "status" to code,
          "responseBase64" to Base64.encodeToString(respBytes, Base64.NO_WRAP)
        )
      }
    }

    AsyncFunction("printRaster") { printerUrl: String, pdfUri: String, options: Map<String, Any?>, promise: Promise ->
      background(promise, "RASTER_PRINT_FAILED", "Raster printing failed") {
        IppClient.printRaster(context, printerUrl, pdfUri, options, pinStore, routes)
      }
    }

    AsyncFunction("getJobStatus") { printerUrl: String, jobId: Int, promise: Promise ->
      background(promise, "JOB_STATUS_FAILED", "Get job status failed") {
        IppClient.getJobStatus(printerUrl, jobId, pinStore, routes)
      }
    }

    /** The saved certificate fingerprint (sha256 hex) for host:port, or null. */
    AsyncFunction("getPrinterPin") { host: String, port: Int, promise: Promise ->
      background(promise, "PIN_FAILED", "Could not read the printer certificate") {
        pinStore.pin(IppPolicy.pinKey(host, port))
      }
    }

    /** "Trust again": forgets the pin (and the IPPS-worked mark) for host:port. */
    AsyncFunction("forgetPrinterPin") { host: String, port: Int, promise: Promise ->
      background(promise, "PIN_FAILED", "Could not forget the printer certificate") {
        pinStore.forget(IppPolicy.pinKey(host, port))
        true
      }
    }

    AsyncFunction("startStationService") { title: String, message: String, promise: Promise ->
      try {
        StationForegroundService.start(context, title, message)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("START_SERVICE_FAILED", e.message ?: "Failed to start station service", e)
      }
    }

    AsyncFunction("stopStationService") { promise: Promise ->
      try {
        StationForegroundService.stop(context)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("STOP_SERVICE_FAILED", e.message ?: "Failed to stop station service", e)
      }
    }

    AsyncFunction("isStationServiceRunning") { promise: Promise ->
      promise.resolve(StationForegroundService.isServiceRunning())
    }

    AsyncFunction("requestNotificationPermission") { promise: Promise ->
      val activity = appContext.currentActivity
      if (Build.VERSION.SDK_INT >= 33 && activity != null) {
        if (activity.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
          activity.requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 4002)
        }
      }
      promise.resolve(true)
    }
  }
}

/** Resolves or rejects a promise once; later calls are ignored. */
private class SettleOnce(private val promise: Promise) {
  private val settled = AtomicBoolean(false)

  fun resolve(value: Any?) {
    if (!settled.compareAndSet(false, true)) return
    try {
      promise.resolve(value)
    } catch (t: Throwable) {
      // The value could not be passed to JavaScript: the promise is still open
      promise.reject(if (t is OutOfMemoryError) "OUT_OF_MEMORY" else "INTERNAL", "Could not return the result (${t.javaClass.simpleName})", null)
    }
  }

  fun reject(code: String, message: String, cause: Throwable?) {
    if (settled.compareAndSet(false, true)) promise.reject(code, message, cause)
  }

  /**
   * Any Throwable -> a rejection: PrinterException keeps its code, other exceptions get
   * [code], OutOfMemoryError -> OUT_OF_MEMORY, any other Error -> INTERNAL.
   */
  fun fail(t: Throwable, code: String, fallbackMessage: String) {
    when (t) {
      is PrinterException -> reject(t.code, t.message ?: fallbackMessage, t)
      is Exception -> reject(code, t.message ?: fallbackMessage, t)
      // No cause attached: memory is short, keep the rejection small
      is OutOfMemoryError -> reject("OUT_OF_MEMORY", "Not enough memory on this phone to finish ($fallbackMessage). Try a lower print resolution (DPI).", null)
      else -> reject("INTERNAL", "$fallbackMessage: internal error (${t.javaClass.simpleName})", null)
    }
  }
}

/** Runs [block] on a new worker thread and settles [promise] exactly once with its result or error. */
private fun background(promise: Promise, code: String, fallbackMessage: String, block: () -> Any?) {
  val once = SettleOnce(promise)
  val worker = Runnable {
    try {
      once.resolve(block())
    } catch (t: Throwable) {
      try {
        once.fail(t, code, fallbackMessage)
      } catch (_: Throwable) {
        once.reject("INTERNAL", fallbackMessage, null)
      }
    }
  }
  try {
    Thread(worker, "printer-discovery-worker").start()
  } catch (t: Throwable) {
    // e.g. "unable to create new native thread" (OutOfMemoryError)
    once.fail(t, code, fallbackMessage)
  }
}

private class Scan(
  private val context: Context,
  private val routes: PrinterRoutes,
  private val timeoutMs: Long,
  private val done: (List<Map<String, Any?>>) -> Unit
) {
  private val main = Handler(Looper.getMainLooper())
  private val onMain = Executor { main.post(it) }
  private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
  private val results = LinkedHashMap<String, Map<String, Any?>>()
  private val pending = ArrayDeque<NsdServiceInfo>()
  private val listeners = ArrayList<NsdManager.DiscoveryListener>()
  private var resolving = false
  private var finished = false
  private var lock: WifiManager.MulticastLock? = null

  fun start() {
    main.post {
      try {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        lock = wifi.createMulticastLock("funprinting-printer-discovery").apply {
          setReferenceCounted(false)
          acquire()
        }
      } catch (_: Exception) {
      }
      // Android 14+: search on each Wi-Fi / Ethernet network explicitly, so a printer's own Wi-Fi
      // without internet (DIRECT-xx-EPSON) is searched even when mobile data is the default
      // network. Older Android: unchanged (the system picks the networks).
      val networks: List<Network?> = if (Build.VERSION.SDK_INT >= 34) {
        (try { routes.localNetworks() } catch (_: Exception) { emptyList() }).ifEmpty { listOf(null) }
      } else {
        listOf(null)
      }
      for (type in listOf("_ipp._tcp", "_ipps._tcp")) {
        for (network in networks) {
          val listener = object : NsdManager.DiscoveryListener {
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onServiceLost(info: NsdServiceInfo) {}
            override fun onServiceFound(info: NsdServiceInfo) {
              main.post {
                if (!finished) {
                  pending.add(info)
                  resolveNext()
                }
              }
            }
          }
          listeners.add(listener)
          try {
            discover(type, network, listener)
          } catch (_: Exception) {
          }
        }
      }
      main.postDelayed({ finish() }, timeoutMs)
    }
  }

  /** Starts one search; [network] null = all networks (the only form before Android 14). */
  private fun discover(type: String, network: Network?, listener: NsdManager.DiscoveryListener) {
    if (network != null && Build.VERSION.SDK_INT >= 35) {
      nsd.discoverServices(DiscoveryRequest.Builder(type).setNetwork(network).build(), onMain, listener)
    } else if (network != null && Build.VERSION.SDK_INT >= 34) {
      // DiscoveryRequest is Android 15+; on 14 the (type, protocol, network) form does the same
      nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, network, onMain, listener)
    } else {
      nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener)
    }
  }

  private fun resolveNext() {
    if (resolving || finished) return
    val info = pending.poll() ?: return
    resolving = true
    // A service found by a per-network search carries that network (NsdServiceInfo.network):
    // it is resolved there too
    val listener = object : NsdManager.ResolveListener {
      override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
        main.post {
          resolving = false
          resolveNext()
        }
      }

      override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
        main.post {
          record(serviceInfo)
          resolving = false
          resolveNext()
        }
      }
    }
    try {
      if (Build.VERSION.SDK_INT >= 34) {
        @Suppress("DEPRECATION")
        nsd.resolveService(info, onMain, listener)
      } else {
        @Suppress("DEPRECATION")
        nsd.resolveService(info, listener)
      }
    } catch (_: Exception) {
      resolving = false
      resolveNext()
    }
  }

  private fun record(info: NsdServiceInfo) {
    val addresses = ArrayList<String>()
    if (Build.VERSION.SDK_INT >= 34) {
      info.hostAddresses.forEach { it.hostAddress?.let(addresses::add) }
    } else {
      @Suppress("DEPRECATION")
      info.host?.hostAddress?.let(addresses::add)
    }
    val usable = addresses.map { it.substringBefore('%') }.filter { !it.startsWith("fe80:") && !it.startsWith("169.254.") }
    val txt = HashMap<String, String>()
    for ((k, v) in info.attributes) txt[k] = if (v == null) "" else String(v, Charsets.UTF_8)
    val type = if (info.serviceType.contains("_ipps")) "ipps" else "ipp"
    results["$type|${info.serviceName}"] = mapOf(
      "name" to info.serviceName,
      "type" to type,
      "port" to info.port,
      "addresses" to usable,
      "txt" to txt
    )
  }

  private fun finish() {
    if (finished) return
    finished = true
    for (l in listeners) {
      try {
        nsd.stopServiceDiscovery(l)
      } catch (_: Exception) {
      }
    }
    try {
      lock?.release()
    } catch (_: Exception) {
    }
    done(results.values.toList())
  }
}
