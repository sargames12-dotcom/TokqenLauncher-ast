import JSZip from 'jszip';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type FieldValue,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { uploadLargeAppAsset } from './fileUploader';
import type {
  AppDownloadArtifact,
  AppDownloads,
  AppVersionHistoryEntry,
  BundleFile,
  LauncherApp,
  RuntimeType,
  UrlOpenMode,
  WasmMode,
} from '../types/app';

export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  MAX_ID_LENGTH: 128,
  MAX_NAME_LENGTH: 100,
  MAX_DESCRIPTION_LENGTH: 500,
  MAX_CATEGORY_LENGTH: 50,
  MAX_URL_LENGTH: 2000,
  MAX_HTML_LENGTH: 400000,
  MAX_WASM_BASE64_LENGTH: 700000,
  MAX_WASM_FN_LENGTH: 100,
  MAX_ENTRY_PATH_LENGTH: 260,
  MAX_BUNDLE_FILES: 40,
  MAX_BUNDLE_CONTENT_BASE64_LENGTH: 400000,
  MAX_DOWNLOAD_LABEL_LENGTH: 100,
  MAX_DOWNLOAD_FILENAME_LENGTH: 200,
  MAX_DOWNLOAD_BASE64_LENGTH: 700000,
  MAX_SIZE_BYTES: 524288000,
  MAX_FIRESTORE_DOC_BYTES: 850000,
  INLINE_BINARY_THRESHOLD_BYTES: 350000,
  ACCENT_PATTERN: /^#[0-9a-fA-F]{6}$/,
  MAX_VERSION_LENGTH: 32,
  MAX_VERSION_NOTES_LENGTH: 500,
  MAX_VERSION_HISTORY_ITEMS: 20,
} as const;

const APPS_COLLECTION = 'apps';
const ADMINS_COLLECTION = 'admins';
const STATS_KEY = 'tokqen_launch_stats_v1';

interface LocalLaunchStat {
  launchCount: number;
  lastLaunchedAt: number | null;
}

export function normalizeDirectDownloadUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    // Google Drive share link -> direct download URL
    if (u.hostname === 'drive.google.com') {
      const fileMatch = u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      const id = fileMatch?.[1] || u.searchParams.get('id');
      if (id) {
        return `https://drive.google.com/uc?export=download&id=${id}`;
      }
    }
    // Dropbox share link -> direct download URL
    if (u.hostname.endsWith('dropbox.com')) {
      u.searchParams.set('dl', '1');
      return u.toString();
    }
  } catch {
    // Keep non-URL or relative paths unchanged
  }
  return trimmed;
}

export function isAllowedAssetUrl(url: string): boolean {
  return (
    url.length <= BLUEPRINT_LIMITS.MAX_URL_LENGTH &&
    (/^https?:\/\/.+/i.test(url) || /^\/api\/uploads\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/.test(url))
  );
}

export function getLocalLaunchStats(): Record<string, LocalLaunchStat> {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, LocalLaunchStat>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function recordLocalLaunchStat(appId: string): LocalLaunchStat {
  const all = getLocalLaunchStats();
  const prev = all[appId] ?? { launchCount: 0, lastLaunchedAt: null };
  const next: LocalLaunchStat = {
    launchCount: prev.launchCount + 1,
    lastLaunchedAt: Date.now(),
  };
  all[appId] = next;
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(all));
  } catch {
    // Ignore localStorage quota failures
  }
  return next;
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

interface FirestoreDownloadArtifact {
  platform: 'desktop' | 'android';
  label: string;
  fileName?: string;
  fileSize?: number;
  fileContentBase64?: string;
  externalUrl?: string;
}

interface FirestoreBundleFile {
  path: string;
  mimeType: string;
  contentBase64: string;
}

function serializeArtifactForFirestore(art: AppDownloadArtifact): FirestoreDownloadArtifact {
  const out: FirestoreDownloadArtifact = {
    platform: art.platform,
    label: (art.label || (art.platform === 'desktop' ? 'Escritorio' : 'Android')).slice(
      0,
      BLUEPRINT_LIMITS.MAX_DOWNLOAD_LABEL_LENGTH,
    ),
  };
  if (art.fileName) {
    out.fileName = art.fileName.slice(0, BLUEPRINT_LIMITS.MAX_DOWNLOAD_FILENAME_LENGTH);
  }
  if (typeof art.fileSize === 'number' && Number.isFinite(art.fileSize)) {
    out.fileSize = Math.max(0, Math.min(Math.round(art.fileSize), BLUEPRINT_LIMITS.MAX_SIZE_BYTES));
  }
  if (art.externalUrl && art.externalUrl.trim()) {
    const url = normalizeDirectDownloadUrl(art.externalUrl);
    if (!isAllowedAssetUrl(url)) {
      throw new Error('La URL de descarga nativa debe empezar por http:// o https://');
    }
    out.externalUrl = url;
  } else if (art.fileContent) {
    const b64 = arrayBufferToBase64(art.fileContent);
    if (b64.length > BLUEPRINT_LIMITS.MAX_DOWNLOAD_BASE64_LENGTH) {
      throw new Error('El instalador excede el tamaño en línea y debe subirse como archivo adjunto.');
    }
    out.fileContentBase64 = b64;
  }
  return out;
}

function deserializeArtifact(raw?: FirestoreDownloadArtifact): AppDownloadArtifact | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  return {
    platform: raw.platform,
    label: raw.label,
    fileName: raw.fileName,
    fileSize: raw.fileSize,
    fileContent: raw.fileContentBase64 ? base64ToArrayBuffer(raw.fileContentBase64) : undefined,
    externalUrl: raw.externalUrl,
  };
}

export async function prepareCloudUploads(
  app: LauncherApp,
  onProgress?: (statusLabel: string, percent: number) => void,
): Promise<LauncherApp> {
  let next: LauncherApp = { ...app };

  if (next.pendingWasmFile) {
    const file = next.pendingWasmFile;
    if (file.size > BLUEPRINT_LIMITS.INLINE_BINARY_THRESHOLD_BYTES) {
      const uploaded = await uploadLargeAppAsset(file, file.name, next.id, (pct) =>
        onProgress?.(`Subiendo binario WebAssembly (${file.name})`, pct),
      );
      next = {
        ...next,
        wasmUrl: uploaded.url,
        wasmBinary: undefined,
        pendingWasmFile: undefined,
      };
    } else {
      const buf = await file.arrayBuffer();
      next = { ...next, wasmBinary: buf, wasmUrl: undefined, pendingWasmFile: undefined };
    }
  } else if (next.wasmBinary && next.wasmBinary.byteLength > BLUEPRINT_LIMITS.INLINE_BINARY_THRESHOLD_BYTES && !next.wasmUrl) {
    const blob = new Blob([next.wasmBinary], { type: 'application/wasm' });
    const uploaded = await uploadLargeAppAsset(blob, `${next.name || 'app'}.wasm`, next.id, (pct) =>
      onProgress?.('Subiendo binario WebAssembly', pct),
    );
    next = { ...next, wasmUrl: uploaded.url, wasmBinary: undefined };
  }

  if (next.pendingHtmlFile) {
    const file = next.pendingHtmlFile;
    if (file.size > BLUEPRINT_LIMITS.INLINE_BINARY_THRESHOLD_BYTES) {
      const uploaded = await uploadLargeAppAsset(file, file.name, next.id, (pct) =>
        onProgress?.(`Subiendo HTML (${file.name})`, pct),
      );
      next = {
        ...next,
        htmlUrl: uploaded.url,
        htmlContent: undefined,
        pendingHtmlFile: undefined,
      };
    } else {
      const text = await file.text();
      next = { ...next, htmlContent: text, htmlUrl: undefined, pendingHtmlFile: undefined };
    }
  } else if (next.htmlContent && next.htmlContent.length > BLUEPRINT_LIMITS.MAX_HTML_LENGTH && !next.htmlUrl) {
    const blob = new Blob([next.htmlContent], { type: 'text/html' });
    const uploaded = await uploadLargeAppAsset(blob, 'index.html', next.id, (pct) =>
      onProgress?.('Subiendo HTML pesado', pct),
    );
    next = { ...next, htmlUrl: uploaded.url, htmlContent: undefined };
  }

  if (next.pendingBundleFile) {
    const file = next.pendingBundleFile;
    const uploaded = await uploadLargeAppAsset(file, file.name, next.id, (pct) =>
      onProgress?.(`Subiendo paquete (${file.name})`, pct),
    );
    next = {
      ...next,
      bundleZipUrl: uploaded.url,
      bundleFiles: undefined,
      pendingBundleFile: undefined,
    };
  } else if (next.bundleFiles && next.bundleFiles.length > 0 && !next.bundleZipUrl) {
    const totalBytes = next.bundleFiles.reduce((acc, f) => acc + f.content.byteLength, 0);
    if (
      totalBytes > BLUEPRINT_LIMITS.INLINE_BINARY_THRESHOLD_BYTES ||
      next.bundleFiles.length > BLUEPRINT_LIMITS.MAX_BUNDLE_FILES ||
      next.bundleFiles.some((f) => f.content.byteLength > 250_000)
    ) {
      onProgress?.('Empaquetando archivos en ZIP...', 10);
      const zip = new JSZip();
      for (const f of next.bundleFiles) {
        zip.file(f.path, f.content);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const uploaded = await uploadLargeAppAsset(zipBlob, `${next.name || 'bundle'}.zip`, next.id, (pct) =>
        onProgress?.('Subiendo paquete ZIP', pct),
      );
      next = { ...next, bundleZipUrl: uploaded.url, bundleFiles: undefined };
    }
  }

  if (next.downloads) {
    const updatedDownloads: AppDownloads = { ...next.downloads };
    for (const platform of ['desktop', 'android'] as const) {
      const art = updatedDownloads[platform];
      if (!art) continue;
      if (art.pendingFile) {
        const uploaded = await uploadLargeAppAsset(art.pendingFile, art.pendingFile.name, next.id, (pct) =>
          onProgress?.(`Subiendo ${platform === 'desktop' ? 'versión Escritorio' : 'APK Android'}`, pct),
        );
        updatedDownloads[platform] = {
          platform,
          label: art.label,
          fileName: art.fileName || art.pendingFile.name,
          fileSize: art.fileSize ?? art.pendingFile.size,
          externalUrl: uploaded.url,
        };
      } else if (
        art.fileContent &&
        art.fileContent.byteLength > BLUEPRINT_LIMITS.INLINE_BINARY_THRESHOLD_BYTES &&
        !art.externalUrl
      ) {
        const blob = new Blob([art.fileContent], { type: 'application/octet-stream' });
        const uploaded = await uploadLargeAppAsset(
          blob,
          art.fileName || (platform === 'android' ? 'app.apk' : 'app-escritorio.zip'),
          next.id,
          (pct) => onProgress?.(`Subiendo ${platform === 'desktop' ? 'Escritorio' : 'Android'}`, pct),
        );
        updatedDownloads[platform] = {
          platform,
          label: art.label,
          fileName: art.fileName,
          fileSize: art.fileSize ?? art.fileContent.byteLength,
          externalUrl: uploaded.url,
        };
      }
    }
    next = { ...next, downloads: updatedDownloads };
  }

  return next;
}

function buildValidatedBasePayload(app: LauncherApp): Record<string, unknown> {
  const cleanId = app.id.trim();
  if (!cleanId || cleanId.length > BLUEPRINT_LIMITS.MAX_ID_LENGTH || !BLUEPRINT_LIMITS.ID_PATTERN.test(cleanId)) {
    throw new Error('El identificador de la aplicación no es válido.');
  }

  const cleanName = app.name.trim().slice(0, BLUEPRINT_LIMITS.MAX_NAME_LENGTH);
  if (!cleanName) {
    throw new Error('El nombre de la aplicación es obligatorio.');
  }

  const cleanDesc = (app.description ?? '').trim().slice(0, BLUEPRINT_LIMITS.MAX_DESCRIPTION_LENGTH);
  const cleanCategory = (app.category || 'General').trim().slice(0, BLUEPRINT_LIMITS.MAX_CATEGORY_LENGTH);
  const cleanColor = BLUEPRINT_LIMITS.ACCENT_PATTERN.test(app.accentColor) ? app.accentColor : '#2563EB';
  const cleanSize = Math.max(0, Math.min(Math.round(app.sizeBytes || 0), BLUEPRINT_LIMITS.MAX_SIZE_BYTES));

  const payload: Record<string, unknown> = {
    id: cleanId,
    name: cleanName,
    description: cleanDesc,
    runtime: app.runtime,
    category: cleanCategory,
    pinned: Boolean(app.pinned),
    sizeBytes: cleanSize,
    accentColor: cleanColor,
  };

  if (app.url !== undefined && app.url.trim()) {
    const cleanUrl = app.url.trim();
    if (!isAllowedAssetUrl(cleanUrl)) {
      throw new Error('La URL debe empezar por http:// o https:// y tener menos de 2000 caracteres.');
    }
    payload.url = cleanUrl;
  }

  if (app.urlOpenMode) {
    payload.urlOpenMode = app.urlOpenMode;
  }

  if (app.htmlUrl && isAllowedAssetUrl(app.htmlUrl)) {
    payload.htmlUrl = app.htmlUrl;
  } else if (app.htmlContent !== undefined) {
    if (app.htmlContent.length > BLUEPRINT_LIMITS.MAX_HTML_LENGTH) {
      throw new Error('El HTML excede 400 KB; súbelo como archivo para alojarlo automáticamente.');
    }
    payload.htmlContent = app.htmlContent;
  }

  if (app.wasmUrl && isAllowedAssetUrl(app.wasmUrl)) {
    payload.wasmUrl = app.wasmUrl;
  } else if (app.wasmBinary) {
    const wasmB64 = arrayBufferToBase64(app.wasmBinary);
    if (wasmB64.length > BLUEPRINT_LIMITS.MAX_WASM_BASE64_LENGTH) {
      throw new Error('El binario WASM debe subirse por enlace o archivo adjunto pesado.');
    }
    payload.wasmBinaryBase64 = wasmB64;
  }

  if (app.wasmMode) {
    payload.wasmMode = app.wasmMode;
  }

  if (app.wasmDefaultFn) {
    payload.wasmDefaultFn = app.wasmDefaultFn.slice(0, BLUEPRINT_LIMITS.MAX_WASM_FN_LENGTH);
  }

  if (app.entryPath) {
    payload.entryPath = app.entryPath.slice(0, BLUEPRINT_LIMITS.MAX_ENTRY_PATH_LENGTH);
  }

  if (app.bundleZipUrl && isAllowedAssetUrl(app.bundleZipUrl)) {
    payload.bundleZipUrl = app.bundleZipUrl;
  } else if (app.bundleFiles && app.bundleFiles.length > 0) {
    if (app.bundleFiles.length > BLUEPRINT_LIMITS.MAX_BUNDLE_FILES) {
      throw new Error(`Máximo ${BLUEPRINT_LIMITS.MAX_BUNDLE_FILES} archivos en línea; usa subida ZIP.`);
    }
    const serializedFiles: FirestoreBundleFile[] = app.bundleFiles.map((f) => {
      const contentBase64 = arrayBufferToBase64(f.content);
      if (contentBase64.length > BLUEPRINT_LIMITS.MAX_BUNDLE_CONTENT_BASE64_LENGTH) {
        throw new Error(`El archivo "${f.path}" supera el tamaño en línea.`);
      }
      return {
        path: f.path.slice(0, BLUEPRINT_LIMITS.MAX_ENTRY_PATH_LENGTH),
        mimeType: (f.mimeType || 'application/octet-stream').slice(0, 120),
        contentBase64,
      };
    });
    payload.bundleFiles = serializedFiles;
  }

  if (app.downloads && (app.downloads.desktop || app.downloads.android)) {
    const downloadsOut: Record<string, FirestoreDownloadArtifact> = {};
    if (app.downloads.desktop) {
      downloadsOut.desktop = serializeArtifactForFirestore(app.downloads.desktop);
    }
    if (app.downloads.android) {
      downloadsOut.android = serializeArtifactForFirestore(app.downloads.android);
    }
    payload.downloads = downloadsOut;
  }

  const cleanVersion = (app.version || '1.0.0').trim().slice(0, BLUEPRINT_LIMITS.MAX_VERSION_LENGTH) || '1.0.0';
  payload.version = cleanVersion;

  if (app.versionNotes && app.versionNotes.trim()) {
    payload.versionNotes = app.versionNotes.trim().slice(0, BLUEPRINT_LIMITS.MAX_VERSION_NOTES_LENGTH);
  }

  if (Array.isArray(app.versionHistory) && app.versionHistory.length > 0) {
    payload.versionHistory = app.versionHistory
      .slice(0, BLUEPRINT_LIMITS.MAX_VERSION_HISTORY_ITEMS)
      .map((entry) => ({
        version: String(entry.version || '1.0.0').slice(0, BLUEPRINT_LIMITS.MAX_VERSION_LENGTH),
        releasedAt:
          typeof entry.releasedAt === 'number' && Number.isFinite(entry.releasedAt)
            ? Math.round(entry.releasedAt)
            : Date.now(),
        notes: (entry.notes ?? '').slice(0, BLUEPRINT_LIMITS.MAX_VERSION_NOTES_LENGTH),
        sizeBytes:
          typeof entry.sizeBytes === 'number' && Number.isFinite(entry.sizeBytes)
            ? Math.max(0, Math.min(Math.round(entry.sizeBytes), BLUEPRINT_LIMITS.MAX_SIZE_BYTES))
            : 0,
      }));
  }

  if (typeof app.isStarter === 'boolean') {
    payload.isStarter = app.isStarter;
  }

  const estimatedBytes = new Blob([JSON.stringify(payload)]).size;
  if (estimatedBytes > BLUEPRINT_LIMITS.MAX_FIRESTORE_DOC_BYTES) {
    throw new Error('Los metadatos superan el límite por documento en Firestore.');
  }

  return payload;
}

export function deserializeFirestoreApp(data: Record<string, unknown>): LauncherApp {
  const createdTs = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now();
  const stats = getLocalLaunchStats()[String(data.id)] ?? { launchCount: 0, lastLaunchedAt: null };

  const rawBundle = Array.isArray(data.bundleFiles)
    ? (data.bundleFiles as FirestoreBundleFile[])
    : undefined;
  const bundleFiles: BundleFile[] | undefined = rawBundle?.map((f) => ({
    path: f.path,
    mimeType: f.mimeType,
    content: base64ToArrayBuffer(f.contentBase64),
  }));

  const rawDownloads = data.downloads as
    | { desktop?: FirestoreDownloadArtifact; android?: FirestoreDownloadArtifact }
    | undefined;
  const downloads: AppDownloads | undefined = rawDownloads
    ? {
        desktop: deserializeArtifact(rawDownloads.desktop),
        android: deserializeArtifact(rawDownloads.android),
      }
    : undefined;

  return {
    id: String(data.id),
    name: String(data.name ?? ''),
    description: String(data.description ?? ''),
    runtime: data.runtime as RuntimeType,
    category: String(data.category ?? 'General'),
    pinned: Boolean(data.pinned),
    createdAt: createdTs,
    lastLaunchedAt: stats.lastLaunchedAt,
    launchCount: stats.launchCount,
    sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
    accentColor: String(data.accentColor ?? '#2563EB'),
    url: typeof data.url === 'string' ? data.url : undefined,
    urlOpenMode: data.urlOpenMode as UrlOpenMode | undefined,
    htmlContent: typeof data.htmlContent === 'string' ? data.htmlContent : undefined,
    htmlUrl: typeof data.htmlUrl === 'string' ? data.htmlUrl : undefined,
    wasmBinary:
      typeof data.wasmBinaryBase64 === 'string' && data.wasmBinaryBase64.length > 0
        ? base64ToArrayBuffer(data.wasmBinaryBase64)
        : undefined,
    wasmUrl: typeof data.wasmUrl === 'string' ? data.wasmUrl : undefined,
    wasmMode: data.wasmMode as WasmMode | undefined,
    wasmDefaultFn: typeof data.wasmDefaultFn === 'string' ? data.wasmDefaultFn : undefined,
    bundleFiles,
    bundleZipUrl: typeof data.bundleZipUrl === 'string' ? data.bundleZipUrl : undefined,
    entryPath: typeof data.entryPath === 'string' ? data.entryPath : undefined,
    downloads: downloads && (downloads.desktop || downloads.android) ? downloads : undefined,
    isStarter: typeof data.isStarter === 'boolean' ? data.isStarter : undefined,
    version: typeof data.version === 'string' && data.version ? data.version : '1.0.0',
    versionNotes: typeof data.versionNotes === 'string' ? data.versionNotes : undefined,
    versionHistory: Array.isArray(data.versionHistory)
      ? (data.versionHistory as AppVersionHistoryEntry[]).map((v) => ({
          version: String(v.version || '1.0.0'),
          releasedAt: typeof v.releasedAt === 'number' ? v.releasedAt : Date.now(),
          notes: typeof v.notes === 'string' ? v.notes : undefined,
          sizeBytes: typeof v.sizeBytes === 'number' ? v.sizeBytes : undefined,
        }))
      : undefined,
    storageScope: 'cloud',
    authorUid: typeof data.authorUid === 'string' ? data.authorUid : undefined,
  };
}

export async function checkIsAdminRecord(uid: string): Promise<boolean> {
  const path = `${ADMINS_COLLECTION}/${uid}`;
  try {
    const snap = await getDoc(doc(db, ADMINS_COLLECTION, uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribePublicApps(
  onData: (apps: LauncherApp[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const path = APPS_COLLECTION;
  const q = query(collection(db, APPS_COLLECTION), orderBy('createdAt', 'desc'), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => deserializeFirestoreApp(d.data() as Record<string, unknown>));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        } else {
          throw wrapped;
        }
      }
    },
  );
}

export async function createCloudApp(
  app: LauncherApp,
  authorUid: string,
  onProgress?: (statusLabel: string, percent: number) => void,
): Promise<LauncherApp> {
  const prepared = await prepareCloudUploads(app, onProgress);
  const payload = buildValidatedBasePayload(prepared);
  const path = `${APPS_COLLECTION}/${String(payload.id)}`;
  try {
    await setDoc(doc(db, APPS_COLLECTION, String(payload.id)), {
      ...payload,
      authorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return prepared;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

const OPTIONAL_APP_KEYS = [
  'url',
  'urlOpenMode',
  'htmlContent',
  'htmlUrl',
  'wasmBinaryBase64',
  'wasmUrl',
  'wasmMode',
  'wasmDefaultFn',
  'entryPath',
  'bundleFiles',
  'bundleZipUrl',
  'downloads',
  'isStarter',
  'version',
  'versionNotes',
  'versionHistory',
] as const;

export async function updateCloudApp(
  app: LauncherApp,
  onProgress?: (statusLabel: string, percent: number) => void,
): Promise<LauncherApp> {
  const prepared = await prepareCloudUploads(app, onProgress);
  const payload = buildValidatedBasePayload(prepared);
  const id = String(payload.id);
  const path = `${APPS_COLLECTION}/${id}`;

  const updateData: Record<string, unknown | FieldValue> = {
    name: payload.name,
    description: payload.description,
    runtime: payload.runtime,
    category: payload.category,
    pinned: payload.pinned,
    sizeBytes: payload.sizeBytes,
    accentColor: payload.accentColor,
    updatedAt: serverTimestamp(),
  };

  for (const key of OPTIONAL_APP_KEYS) {
    if (key in payload) {
      updateData[key] = payload[key];
    } else {
      updateData[key] = deleteField();
    }
  }

  try {
    await updateDoc(doc(db, APPS_COLLECTION, id), updateData);
    return prepared;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudApp(appId: string): Promise<void> {
  const path = `${APPS_COLLECTION}/${appId}`;
  try {
    await deleteDoc(doc(db, APPS_COLLECTION, appId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
