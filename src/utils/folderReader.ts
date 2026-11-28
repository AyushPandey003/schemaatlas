import { isDrizzleSchemaContent } from '../parser/drizzleParser';

const SQL_EXTENSIONS = ['.sql', '.ddl', '.psql', '.mysql', '.sqlite', '.cql'];
const TS_EXTENSIONS = ['.ts', '.mts', '.cts'];
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.venv', '__pycache__']);
const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2MB per schema file cap

export interface RawSqlFile {
  path: string;
  content: string;
}

export function isSqlFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return SQL_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function isTsSchemaFileName(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.endsWith('.d.ts')) return false;
  return TS_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function isSupportedSchemaFileName(name: string): boolean {
  return isSqlFileName(name) || isTsSchemaFileName(name);
}

function shouldKeepFileContent(name: string, content: string): boolean {
  if (isSqlFileName(name)) return content.trim().length > 0;
  if (isTsSchemaFileName(name)) return isDrizzleSchemaContent(content);
  return false;
}

export async function readSqlFilesFromFileList(fileList: FileList): Promise<RawSqlFile[]> {
  const candidates: Array<{ path: string; name: string; file: File }> = [];

  for (let i = 0; i < fileList.length; i++) {
    const file = fileList[i];
    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const segments = relPath.split('/');
    if (segments.some((seg) => IGNORED_DIRS.has(seg))) continue;
    if (!isSupportedSchemaFileName(file.name)) continue;
    if (file.size > MAX_FILE_BYTES) continue;
    candidates.push({ path: relPath, name: file.name, file });
  }

  const read = await Promise.all(
    candidates.map(async ({ path, name, file }) => ({
      path,
      name,
      content: await file.text(),
    }))
  );

  return read
    .filter((f) => shouldKeepFileContent(f.name, f.content))
    .map(({ path, content }) => ({ path, content }));
}

interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: EntryLike[]) => void, err?: (e: unknown) => void) => void;
  };
}

async function readAllDirectoryEntries(dirEntry: EntryLike): Promise<EntryLike[]> {
  if (!dirEntry.createReader) return [];
  const reader = dirEntry.createReader();
  const entries: EntryLike[] = [];
  while (true) {
    const batch = await new Promise<EntryLike[]>((resolve) => {
      reader.readEntries(
        (res) => resolve(res),
        () => resolve([])
      );
    });
    if (!batch || batch.length === 0) break;
    entries.push(...batch);
  }
  return entries;
}

async function traverseEntry(entry: EntryLike, prefix: string, out: RawSqlFile[]): Promise<void> {
  if (entry.isDirectory) {
    if (IGNORED_DIRS.has(entry.name)) return;
    const children = await readAllDirectoryEntries(entry);
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    for (const child of children) {
      await traverseEntry(child, nextPrefix, out);
    }
    return;
  }

  if (entry.isFile && isSupportedSchemaFileName(entry.name) && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file!(
        (f) => resolve(f),
        () => resolve(null)
      );
    });
    if (file && file.size <= MAX_FILE_BYTES) {
      const content = await file.text();
      if (shouldKeepFileContent(entry.name, content)) {
        const path = prefix ? `${prefix}/${entry.name}` : entry.name;
        out.push({ path, content });
      }
    }
  }
}

export async function readSqlFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<RawSqlFile[]> {
  const items = dataTransfer.items;
  if (items && items.length > 0) {
    const entries: EntryLike[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as DataTransferItem & { webkitGetAsEntry?: () => EntryLike | null };
      if (typeof item.webkitGetAsEntry === 'function') {
        const entry = item.webkitGetAsEntry();
        if (entry) entries.push(entry);
      }
    }
    if (entries.length > 0) {
      const out: RawSqlFile[] = [];
      for (const entry of entries) {
        await traverseEntry(entry, '', out);
      }
      if (out.length > 0) return out;
    }
  }

  if (dataTransfer.files && dataTransfer.files.length > 0) {
    return readSqlFilesFromFileList(dataTransfer.files);
  }

  return [];
}
