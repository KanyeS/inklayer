/**
 * Reads .zip files in the browser: the entries stored as they are or compressed with deflate (what every zip tool
 * writes), inflated with the browser's own DecompressionStream, so there's no library to ship. Folders, encrypted
 * entries and ZIP64 archives aren't read; anything else unusual is skipped rather than failing the whole file.
 */

export interface ZipEntry {
  /** The path inside the zip, with / between folders. */
  path: string;
  data: Uint8Array;
}

/** Limits, so a hostile zip can't fill the browser's memory. */
export const UNZIP_LIMITS = { entries: 2000, totalBytes: 200 * 1024 * 1024 };

const textDecoder = new TextDecoder();
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * An entry's name. Bit 11 says it's UTF-8; without it, many tools still write UTF-8, so that's tried before the old DOS
 * code page (close enough to Latin-1 for the names that aren't).
 */
function entryName(bytes: Uint8Array, utf8Flag: boolean): string {
  if (utf8Flag) return textDecoder.decode(bytes);
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return String.fromCharCode(...bytes);
  }
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(data as BodyInit).body!.pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** One entry's central directory record, and where the next one starts. */
function centralHeader(view: DataView, bytes: Uint8Array, at: number) {
  const flags = view.getUint16(at + 8, true);
  const nameLength = view.getUint16(at + 28, true);
  const nameBytes = bytes.subarray(at + 46, at + 46 + nameLength);
  return {
    flags,
    method: view.getUint16(at + 10, true),
    compressed: view.getUint32(at + 20, true),
    size: view.getUint32(at + 24, true),
    offset: view.getUint32(at + 42, true),
    path: entryName(nameBytes, Boolean(flags & 0x0800)).replace(/\\/g, "/"),
    next: at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true),
  };
}

/** An entry's contents (null if damaged or compressed some way other than deflate). */
async function entryData(
  view: DataView,
  bytes: Uint8Array,
  offset: number,
  compressed: number,
  method: number,
): Promise<Uint8Array | null> {
  // The local header repeats the name and extra field, maybe with different lengths.
  if (view.getUint32(offset, true) !== 0x04034b50) return null;
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  const raw = bytes.subarray(start, start + compressed);
  try {
    if (method === 0) return raw.slice();
    if (method === 8) return await inflate(raw);
  } catch {
    // damaged: skipped
  }
  return null;
}

/** The files in a zip (not its folders), in the order the zip lists them. Throws if it isn't a zip. */
export async function unzip(file: Blob | ArrayBuffer | Uint8Array): Promise<ZipEntry[]> {
  const bytes =
    file instanceof Uint8Array ? file : new Uint8Array(file instanceof Blob ? await file.arrayBuffer() : file);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // The end-of-central-directory record: in the last 64 KB (it may be followed by a comment).
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("this isn't a .zip file");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count > UNZIP_LIMITS.entries) throw new Error(`the zip has more than ${UNZIP_LIMITS.entries} files`);

  const entries: ZipEntry[] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) break;
    const header = centralHeader(view, bytes, at);
    const { flags, method, compressed, size, offset, path } = header;
    at = header.next;

    const encrypted = flags & 0x0001;
    if (path.endsWith("/") || encrypted || compressed === 0xffffffff) continue;
    if (path.split("/").some((part) => part === "..")) continue;
    total += size;
    if (total > UNZIP_LIMITS.totalBytes) throw new Error("the zip's files are too big to import at once");

    const data = await entryData(view, bytes, offset, compressed, method);
    if (data) entries.push({ path, data });
  }
  return entries;
}
