/**
 * Printing on the phone.
 *
 * - ipp (Android): sends the file straight to a Wi-Fi printer over IPP, with copies / sides /
 *   colour / paper size, and waits for the printer to report the job completed. No dialog.
 *   A file with colour and black-and-white pages is split into same-colour parts, printed
 *   one after the other (like the desktop app).
 * - airprint (iOS): prints to the AirPrint printer chosen once in Settings, without a dialog.
 *   iOS does not let apps set colour or double-sided here; the printer's defaults apply.
 * - dialog: the system print dialog for each file; the shop confirms it printed.
 *
 * Every file is the server's print-ready PDF (`printUrl`): Word files and photos are
 * converted when they are uploaded.
 */
import { fetch as expoFetch } from 'expo/fetch';
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import { Platform } from 'react-native';
import { isAvailable, probePrinter, sendIpp, printRaster, getJobStatus } from '../../../modules/printer-discovery';
import * as ipp from './ipp';
import { isWrongNetwork } from './printerNetwork';
import { errorCode, isCertChanged, isUnsupported, toPrinterError, type Security } from './printerTrust';
import type { Job, JobFile } from './jobLogic';
import type { IppPrinter, PrinterEntry } from './printerModel';
import { isWholeFile, planSlotRuns } from './runs';
import { BLANK, isNaturalOrder, pageOrder, reverseOrderFor, usesSheetPairs } from './stackOrder';
import { renderOrderSummaryPdf } from './summary';

const IPP_TIMEOUT_MS = 30_000;
const JOB_WAIT_MS = 10 * 60_000;

async function doFetch(url: string, body: Uint8Array<ArrayBuffer>, timeoutMs: number) {
  if (isAvailable) {
    // The native client (pinned IPPS, bounded retries) decides; its errors are final. Sending
    // the request again over fetch could print a job twice.
    try {
      const nativeRes = await sendIpp(url, body);
      if (nativeRes) {
        return {
          status: nativeRes.status,
          ok: nativeRes.status >= 200 && nativeRes.status <= 299,
          bytes: async () => nativeRes.bytes,
          arrayBuffer: async () => nativeRes.bytes.buffer,
        };
      }
    } catch (err) {
      if (!isUnsupported(err)) throw err;
      // iOS: no native IPP client; use fetch below
    }
  }
  // One attempt only (a second one could print the job twice)
  return expoFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/ipp', Accept: 'application/ipp' },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function ippCall(httpUrl: string, body: Uint8Array<ArrayBuffer>, timeoutMs = IPP_TIMEOUT_MS) {
  let res;
  try {
    res = await doFetch(httpUrl, body, timeoutMs);
  } catch (err) {
    const code = errorCode(err);
    // Certificate changed, job maybe printed, not on the printer's Wi-Fi, ...: keep the native message and code
    if ((code && code !== 'PRINTER_UNREACHABLE') || isWrongNetwork(err)) throw toPrinterError(err);
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Printer not reachable (${detail}). If a VPN or Private DNS is active on this phone, please turn it off or enable local network bypass to reach 192.168.x.x.`
    );
  }
  if (res.status === 426) {
    // The printer enforces TLS/encrypted IPPS and raster formatting (e.g. Epson L-series)
    throw new Error('This Wi-Fi printer requires Android print services (Epson Print Enabler or Mopria). Tap "Use the system print dialog" below to print to it over Wi-Fi.');
  }
  if (!res.ok) throw new Error(`Printer answered HTTP ${res.status}`);
  const bytes = typeof res.bytes === 'function' ? await res.bytes() : new Uint8Array(await res.arrayBuffer());
  return ipp.decodeResponse(bytes);
}

/** Reads the printer's name, state and capabilities (prints nothing). */
export async function checkIppPrinter(address: string): Promise<{
  summary: { name: string; state: string; reasons: string[]; accepting: boolean };
  caps: ipp.PrinterCaps;
  uuid?: string;
  urls: { ipp: string; http: string };
  security: Security;
  fingerprint?: string;
}> {
  // Native probe (Android): IPPS first with the certificate pinned on first use, plain IPP
  // only for printers that never worked over IPPS. Its errors are final (e.g. CERT_CHANGED).
  if (isAvailable) {
    let probed;
    try {
      probed = await probePrinter(address);
    } catch (err) {
      if (!isUnsupported(err)) throw toPrinterError(err);
    }
    if (probed && probed.success) {
      const summary = { name: probed.name, state: probed.state, reasons: [], accepting: probed.accepting };
      const caps = { formats: probed.formats, sides: probed.sides, colorModes: probed.colorModes, media: probed.media };
      const security: Security = probed.security ?? (probed.useTls ? 'encrypted' : 'not-encrypted');
      // resolvedUrl is https:// when the printer answered over IPPS: keep it encrypted
      const urls = ipp.printerUrls(probed.resolvedUrl, { secure: security === 'encrypted' });
      return { summary, caps, uuid: probed.uuid, urls, security, fingerprint: probed.fingerprint ?? undefined };
    }
  }

  // No native IPP client (iOS): plain IPP over fetch, which cannot check printer certificates
  const urls = ipp.printerUrls(address, { secure: false });

  // Candidate paths to test: requested path first, followed by common printer endpoints
  const cleanHttp = urls.http.replace(/\/(ipp\/print|ipp\/printer|printers\/ipp)?\/?$/, '');
  const cleanIpp = urls.ipp.replace(/\/(ipp\/print|ipp\/printer|printers\/ipp)?\/?$/, '');
  const candidates: { http: string; ipp: string }[] = [
    urls,
    { http: `${cleanHttp}/ipp/print`, ipp: `${cleanIpp}/ipp/print` },
    { http: `${cleanHttp}/ipp/printer`, ipp: `${cleanIpp}/ipp/printer` },
    { http: `${cleanHttp}/printers/ipp`, ipp: `${cleanIpp}/printers/ipp` },
    { http: `${cleanHttp}/`, ipp: `${cleanIpp}/` },
  ];

  const seen = new Set<string>();
  const unique = candidates.filter((c) => {
    if (seen.has(c.http)) return false;
    seen.add(c.http);
    return true;
  });

  let lastError: Error | null = null;
  for (const candidate of unique) {
    try {
      const res = await ippCall(candidate.http, ipp.printerAttributesRequest(candidate.ipp), 5000);
      if (ipp.isSuccess(res.statusCode)) {
        return { summary: ipp.printerSummary(res), caps: ipp.capsFrom(res), uuid: ipp.printerUuid(res), urls: candidate, security: 'not-encrypted' };
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('Printer not reachable. Check it is on and on the same Wi-Fi as this phone.');
}

/** iOS: pick an AirPrint printer once; later jobs print to it without a dialog. */
export async function chooseAirPrintPrinter() {
  const printer = await Print.selectPrinterAsync();
  return { name: printer.name, url: printer.url };
}

const downloads = new Directory(Paths.cache, 'print-jobs');

export async function downloadJobFile(file: JobFile, key: string): Promise<File> {
  const url = file.printUrl;
  if (!url) throw new Error('The file is still being prepared on the server');
  if (!/^https:\/\//i.test(url)) throw new Error('File link is not secure');
  if (!downloads.exists) downloads.create({ intermediates: true });
  const target = new File(downloads, `${key.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
  return File.downloadFileAsync(url, target, { idempotent: true });
}

export function clearDownloads() {
  try {
    if (downloads.exists) downloads.delete();
  } catch {
    // nothing to clear
  }
}

async function waitForIppJob(urls: { ipp: string; http: string }, jobId: number, onStatus: (s: string) => void) {
  const deadline = Date.now() + JOB_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));

    // Prefer native status check with TLS / self-signed certificate trust
    if (isAvailable) {
      try {
        const nativeStatus = await getJobStatus(urls.http, jobId);
        if (nativeStatus && nativeStatus.state > 0) {
          if (nativeStatus.state === 9) return; // completed
          if (nativeStatus.state === 7 || nativeStatus.state === 8) {
            const reasons = nativeStatus.stateReasons.join(', ');
            throw new Error(`Printer ${nativeStatus.state === 7 ? 'cancelled' : 'stopped'} the job${reasons ? ` (${reasons})` : ''}`);
          }
          if (nativeStatus.state === 6) onStatus('Printer needs attention (paper, ink or a jam?)');
          else onStatus('Printing…');
          continue;
        }
      } catch (nativeErr) {
        if (nativeErr instanceof Error && /cancelled|stopped/.test(nativeErr.message)) throw nativeErr;
        if (isCertChanged(nativeErr)) throw toPrinterError(nativeErr);
        // Wi-Fi or query hiccup: continue waiting
        continue;
      }
    }

    let res;
    try {
      res = await ippCall(urls.http, ipp.jobAttributesRequest(urls.ipp, jobId), 10_000);
    } catch {
      continue; // printer busy or Wi-Fi hiccup; keep waiting
    }
    if (!ipp.isSuccess(res.statusCode)) return; // printer doesn't track jobs: treat as sent
    const state = Number(res.groups.job?.['job-state']?.[0] ?? 0);
    if (state === ipp.JobState.completed) return;
    if (state === ipp.JobState.canceled || state === ipp.JobState.aborted) {
      const reasons = (res.groups.job?.['job-state-reasons'] ?? []).join(', ');
      throw new Error(`Printer ${state === ipp.JobState.canceled ? 'cancelled' : 'stopped'} the job${reasons ? ` (${reasons})` : ''}`);
    }
    if (state === ipp.JobState.stopped || state === ipp.JobState.held) onStatus('Printer needs attention (paper, ink or a jam?)');
    else onStatus('Printing…');
  }
  // Very long jobs: the printer has it; don't print it again
}

/**
 * Prints one downloaded PDF. Resolves when printed (ipp/airprint) or when the dialog was
 * used (dialog: the caller asks the shop to confirm).
 */
export async function printFile(printer: PrinterEntry, file: File, opts: JobFile, jobName: string, onStatus: (s: string) => void) {
  if (printer.kind === 'ipp') {
    try {
      await printIpp(printer, file, opts, jobName, onStatus);
    } catch (err) {
      throw toPrinterError(err);
    }
    return;
  }

  const copies = Math.max(1, Math.min(20, opts.copies || 1));
  const printerUrl = printer.kind === 'airprint' ? printer.url : undefined;
  // AirPrint and the dialog take one copy at a time
  for (let i = 0; i < (printerUrl ? copies : 1); i++) {
    onStatus(copies > 1 && printerUrl ? `Printing copy ${i + 1} of ${copies}…` : 'Printing…');
    await Print.printAsync({ uri: file.uri, printerUrl });
  }
}

/** The printer's transport URLs: encrypted (https) when it was set up over IPPS. */
function urlsFor(printer: IppPrinter) {
  // iOS has no native IPP client, and fetch cannot check a printer's self-signed certificate
  return ipp.printerUrls(printer.address, Platform.OS === 'android' ? {} : { secure: false });
}


async function printIpp(printer: IppPrinter, file: File, opts: JobFile, jobName: string, onStatus: (s: string) => void) {
  const urls = urlsFor(printer);
  const caps = { formats: printer.formats, sides: printer.sides, colorModes: printer.colorModes, media: printer.media };
  const isRasterPrinter = !caps.formats.includes('application/pdf') && caps.formats.includes('image/pwg-raster');
  if (isRasterPrinter && isAvailable) {
    // Option A: In-App Direct Host (Native PWG Raster Engine)
    // Send the entire file in one cohesive print job so all pages (color, mixed, or B&W)
    // print continuously in order, without splitting into disjoint jobs that cause connection resets
    onStatus('Sending to printer…');
    const rasterRes = await printRaster(urls.http, file.uri, {
      copies: opts.copies || 1,
      // Sheet-pair order (and sides=two-sided) only on a printer that reports two-sided printing
      sided: usesSheetPairs(opts.sided, printer) ? 'double' : 'single',
      color: opts.color,
      colorPages: opts.colorPages,
      pageSize: opts.pageSize,
      dpi: printer.dpi || 300,
      jobName,
      reverseOrder: reverseOrderFor(printer).value,
      scaling: printer.scaling || 'fit',
    });
    if (rasterRes.jobId) {
      await waitForIppJob(urls, rasterRes.jobId, onStatus);
    }
    return;
  }
  const { extractPages, layoutPages, pageCount } = await import('./pdfPages'); // loaded when first needed, not at start-up
  const original = await file.bytes();
  let pages = Math.max(1, opts.pages || 1);
  let readable = true;
  try {
    pages = await pageCount(original);
  } catch {
    readable = false; // keep the server's page count; the file is sent whole below
  }
  // Same page order as the raster path (src/lib/stackOrder.ts): last page first for face-up trays,
  // sheet pairs with a blank back only when the printer duplexes
  const pairs = usesSheetPairs(opts.sided, printer);
  const order = readable ? pageOrder(pages, { reverse: reverseOrderFor(printer).value, pairs }) : pageOrder(pages);
  const bytes = isNaturalOrder(order) ? original : await layoutPages(original, order);
  const runs = planSlotRuns({ slots: order.map((i) => (i === BLANK ? null : i + 1)), colour: opts.color ?? 'bw', colorPages: opts.colorPages, pairs, copies: opts.copies ?? 1 });
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const part = runs.length > 1 ? `part ${i + 1} of ${runs.length} (${run.colour === 'color' ? 'colour' : 'B&W'})` : '';
    onStatus(part ? `Sending ${part}…` : 'Sending to printer…');
    const data = isWholeFile(run, order.length) ? bytes : await extractPages(bytes, run.pages);
    const res = await ippCall(
      urls.http,
      ipp.printJobRequest({
        printerUri: urls.ipp,
        jobName: runs.length > 1 ? `${jobName} (${i + 1}/${runs.length})` : jobName,
        format: 'application/pdf',
        jobAttrs: ipp.jobAttributes({ copies: run.copies, sided: opts.sided, color: run.colour, pageSize: opts.pageSize }, caps),
        data: data as Uint8Array<ArrayBuffer>,
      }),
      120_000
    );
    if (!ipp.isSuccess(res.statusCode)) throw new Error(`Printer refused the job: ${ipp.statusText(res.statusCode)}`);
    const printerJobId = Number(res.groups.job?.['job-id']?.[0] ?? 0);
    if (printerJobId) await waitForIppJob(urls, printerJobId, (s) => onStatus(part ? `${s} ${part}` : s));
  }
}

/**
 * Prints an A4 Order Summary Slip (ticket) after the document.
 * Because face-up trays (like Epson L3250) stack LIFO, printing this last places
 * it right on top of the physical tray for the shop and customer.
 */
export async function printOrderSummary(
  printer: PrinterEntry,
  job: Job,
  orderOrStatus?: any,
  onStatus?: (s: string) => void
) {
  const order = typeof orderOrStatus === 'object' && orderOrStatus !== null ? orderOrStatus : undefined;
  const statusCb = typeof orderOrStatus === 'function' ? orderOrStatus : (onStatus || (() => {}));
  const bytes = await renderOrderSummaryPdf(job, order);
  if (!downloads.exists) downloads.create({ intermediates: true });
  const summaryFile = new File(downloads, `summary_${job.jobId.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
  summaryFile.write(bytes);

  const jobFile: JobFile = {
    name: `Order Summary #${job.deliveryNumber || job.orderId}`,
    url: summaryFile.uri,
    printUrl: summaryFile.uri,
    pages: 1,
    pageSize: 'A4',
    sided: 'single',
    color: 'bw',
    copies: 1,
  };

  if (printer.kind === 'ipp') {
    const urls = urlsFor(printer);
    const caps = { formats: printer.formats, sides: printer.sides, colorModes: printer.colorModes, media: printer.media };
    const isRasterPrinter = !caps.formats.includes('application/pdf') && caps.formats.includes('image/pwg-raster');

    if (isRasterPrinter && isAvailable) {
      statusCb('Printing order summary…');
      const rasterRes = await printRaster(urls.http, summaryFile.uri, {
        copies: 1,
        sided: 'single',
        color: 'bw',
        pageSize: 'A4',
        dpi: (printer as IppPrinter).dpi || 300,
        jobName: `Summary #${job.deliveryNumber || job.orderId}`,
        reverseOrder: false,
        scaling: 'fit',
      });
      if (rasterRes.jobId) {
        await waitForIppJob(urls, rasterRes.jobId, statusCb);
      }
      return;
    }
  }

  await printFile(printer, summaryFile, jobFile, `Summary #${job.deliveryNumber || job.orderId}`, statusCb);
}
