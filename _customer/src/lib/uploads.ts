/**
 * Order file uploads, the same three steps as the website (FunPrinting-Web
 * src/lib/order/client.ts uploadFile):
 *   1. POST /api/upload-presign { fileName, contentType, fileSize, purpose: 'order' }
 *        → { success, supported, uploadUrl, fileUrl, key, contentType }
 *   2. PUT the file to uploadUrl (Cloudflare R2) with that Content-Type
 *   3. POST /api/upload-finalize { fileUrl, fileName, fileType }
 *        → { success, fileURL, fileType, originalFileName, fileSize, pageCount, pageCountEstimated, receipt }
 * The receipt is what /api/checkout and /api/photo-sheet accept.
 */
import { File } from 'expo-file-system';
import { api } from './session';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export type UploadReceipt = {
  receipt: string;
  fileUrl: string;
  fileType: string;
  name: string;
  size: number;
  pages: number;
  pagesEstimated: boolean;
};

export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadError';
  }
}

const EXT_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

export function guessMime(name: string, given?: string | null): string {
  const clean = (given || '').split(';')[0].trim().toLowerCase();
  if (clean && clean !== 'application/octet-stream') return clean;
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return EXT_MIME[ext] ?? 'application/octet-stream';
}

export async function uploadOrderFile(
  source: { uri: string; name: string; mimeType?: string | null; size?: number | null },
  onProgress: (fraction: number) => void,
  signal?: AbortSignal
): Promise<UploadReceipt> {
  const file = new File(source.uri);
  const size = source.size ?? file.size ?? 0;
  if (!size) throw new UploadError(`“${source.name}” is empty or could not be read.`);
  if (size > MAX_UPLOAD_BYTES) throw new UploadError(`“${source.name}” is too large. The limit is 50 MB.`);
  const contentType = guessMime(source.name, source.mimeType);

  const presign = await api<any>('/api/upload-presign', { method: 'POST', body: { fileName: source.name, contentType, fileSize: size, purpose: 'order' } });
  if (presign.status === 413) throw new UploadError(`“${source.name}” is too large. The limit is 50 MB.`);
  if (!presign.ok) throw new UploadError(presign.data?.error || `Upload failed (${presign.status})`);
  if (!presign.data?.supported || !presign.data.uploadUrl || !presign.data.fileUrl) {
    throw new UploadError('Uploads from the app are not available right now. Please try again later.');
  }
  const putType: string = presign.data.contentType || contentType;
  onProgress(0.02);
  const put = await file.upload(presign.data.uploadUrl, {
    httpMethod: 'PUT',
    headers: { 'Content-Type': putType },
    mimeType: putType,
    signal,
    onProgress: ({ bytesSent, totalBytes }) => {
      if (totalBytes > 0) onProgress(0.02 + 0.88 * Math.min(1, bytesSent / totalBytes));
    },
  });
  if (put.status < 200 || put.status >= 300) throw new UploadError(`Upload failed (${put.status}). Please try again.`);
  onProgress(0.92);

  // Server-side page counting and PDF conversion can take a while for big Word files
  const fin = await api<any>('/api/upload-finalize', { method: 'POST', body: { fileUrl: presign.data.fileUrl, fileName: source.name, fileType: putType }, timeoutMs: 120_000 });
  if (!fin.ok || !fin.data?.receipt) throw new UploadError(fin.data?.error || `Could not process “${source.name}” (${fin.status}).`);
  onProgress(1);
  return {
    receipt: fin.data.receipt,
    fileUrl: fin.data.fileURL,
    fileType: fin.data.fileType,
    name: fin.data.originalFileName || source.name,
    size: fin.data.fileSize ?? size,
    pages: Math.max(1, Number(fin.data.pageCount) || 1),
    pagesEstimated: Boolean(fin.data.pageCountEstimated),
  };
}
