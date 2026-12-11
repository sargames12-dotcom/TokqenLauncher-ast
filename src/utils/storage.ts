import type { AppDownloadArtifact, AppDownloads, BundleFile, LauncherApp } from '../types/app';
import { createStarterApps } from './starterWasm';
import { normalizeDirectDownloadUrl } from './cloudApps';

const DB_NAME = 'appdeck_db';
const DB_VERSION = 1;
const STORE_NAME = 'apps';
const SEEDED_KEY = 'appdeck_starter_seeded_v1';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function getAllApps(): Promise<LauncherApp[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = (req.result as LauncherApp[]) || [];
      items.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.createdAt - a.createdAt;
      });
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveApp(app: LauncherApp): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(app);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteApp(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function seedStarterAppsIfNeeded(): Promise<LauncherApp[]> {
  const existing = await getAllApps();
  if (existing.length > 0 || localStorage.getItem(SEEDED_KEY) === '1') {
    return existing;
  }

  try {
    const res = await fetch('./catalog.json', { cache: 'no-store' });
    if (res.ok) {
      const text = await res.text();
      const parsed = JSON.parse(text) as { apps?: unknown[] };
      if (Array.isArray(parsed.apps) && parsed.apps.length > 0) {
        await importAppsFromJson(text);
        localStorage.setItem(SEEDED_KEY, '1');
        return getAllApps();
      }
    }
  } catch {
    // Fallback to built-in starter apps when catalog.json is empty or unavailable
  }

  const starters = createStarterApps();
  for (const app of starters) {
    await saveApp(app);
  }
  localStorage.setItem(SEEDED_KEY, '1');
  return getAllApps();
}

export async function resetStarterApps(): Promise<LauncherApp[]> {
  const starters = createStarterApps();
  for (const app of starters) {
    await saveApp(app);
  }
  localStorage.setItem(SEEDED_KEY, '1');
  return getAllApps();
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

interface SerializedBundleFile {
  path: string;
  mimeType: string;
  contentBase64: string;
}

interface SerializedDownloadArtifact extends Omit<AppDownloadArtifact, 'fileContent'> {
  fileContentBase64?: string;
}

interface SerializedApp extends Omit<LauncherApp, 'wasmBinary' | 'bundleFiles' | 'downloads'> {
  wasmBinaryBase64?: string;
  bundleFiles?: SerializedBundleFile[];
  downloads?: {
    desktop?: SerializedDownloadArtifact;
    android?: SerializedDownloadArtifact;
  };
}

function serializeArtifact(a?: AppDownloadArtifact): SerializedDownloadArtifact | undefined {
  if (!a) return undefined;
  const { fileContent, ...rest } = a;
  return {
    ...rest,
    fileContentBase64: fileContent ? arrayBufferToBase64(fileContent) : undefined,
  };
}

function deserializeArtifact(a?: SerializedDownloadArtifact): AppDownloadArtifact | undefined {
  if (!a) return undefined;
  const { fileContentBase64, ...rest } = a;
  return {
    ...rest,
    fileContent: fileContentBase64 ? base64ToArrayBuffer(fileContentBase64) : undefined,
  };
}

export function exportAppsToJson(apps: LauncherApp[]): string {
  const serialized: SerializedApp[] = apps.map((app) => {
    const { wasmBinary, bundleFiles, downloads, ...rest } = app;
    const item: SerializedApp = { ...rest };
    if (wasmBinary) {
      item.wasmBinaryBase64 = arrayBufferToBase64(wasmBinary);
    }
    if (bundleFiles) {
      item.bundleFiles = bundleFiles.map((f) => ({
        path: f.path,
        mimeType: f.mimeType,
        contentBase64: arrayBufferToBase64(f.content),
      }));
    }
    if (downloads && (downloads.desktop || downloads.android)) {
      item.downloads = {
        desktop: serializeArtifact(downloads.desktop),
        android: serializeArtifact(downloads.android),
      };
    }
    return item;
  });
  return JSON.stringify({ version: 1, exportedAt: Date.now(), apps: serialized }, null, 2);
}

export async function importAppsFromJson(jsonText: string): Promise<number> {
  const parsed = JSON.parse(jsonText) as { apps?: SerializedApp[] };
  if (!parsed.apps || !Array.isArray(parsed.apps)) {
    throw new Error('Formato de respaldo inválido.');
  }
  let count = 0;
  for (const item of parsed.apps) {
    const { wasmBinaryBase64, bundleFiles, downloads, ...rest } = item;
    const restoredDownloads: AppDownloads | undefined = downloads
      ? {
          desktop: deserializeArtifact(downloads.desktop),
          android: deserializeArtifact(downloads.android),
        }
      : undefined;
    const restored: LauncherApp = {
      ...rest,
      id: rest.id || crypto.randomUUID(),
      wasmBinary: wasmBinaryBase64 ? base64ToArrayBuffer(wasmBinaryBase64) : undefined,
      bundleFiles: bundleFiles
        ? bundleFiles.map(
            (f): BundleFile => ({
              path: f.path,
              mimeType: f.mimeType,
              content: base64ToArrayBuffer(f.contentBase64),
            }),
          )
        : undefined,
      downloads: restoredDownloads,
    };
    await saveApp(restored);
    count++;
  }
  return count;
}

export function triggerArtifactDownload(artifact: AppDownloadArtifact): void {
  if (artifact.fileContent) {
    const blob = new Blob([artifact.fileContent], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = artifact.fileName || (artifact.platform === 'android' ? 'app.apk' : 'app-escritorio.zip');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  if (artifact.externalUrl) {
    const resolvedUrl = normalizeDirectDownloadUrl(artifact.externalUrl);
    const a = document.createElement('a');
    a.href = resolvedUrl;
    if (!resolvedUrl.startsWith('/api/uploads/')) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    if (artifact.fileName) a.download = artifact.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
