export type RuntimeType = 'wasm' | 'html' | 'bundle' | 'url' | 'download';

export type UrlOpenMode = 'external' | 'internal';

export type WasmMode = 'wasi' | 'library' | 'canvas';

export type DownloadPlatform = 'desktop' | 'android';

export interface AppDownloadArtifact {
  platform: DownloadPlatform;
  label: string;
  fileName?: string;
  fileSize?: number;
  fileContent?: ArrayBuffer;
  pendingFile?: File;
  externalUrl?: string;
}

export interface AppDownloads {
  desktop?: AppDownloadArtifact;
  android?: AppDownloadArtifact;
}

export interface BundleFile {
  path: string;
  mimeType: string;
  content: ArrayBuffer;
}

export interface AppVersionHistoryEntry {
  version: string;
  releasedAt: number;
  notes?: string;
  sizeBytes?: number;
}

export interface LauncherApp {
  id: string;
  name: string;
  description: string;
  runtime: RuntimeType;
  category: string;
  pinned: boolean;
  createdAt: number;
  lastLaunchedAt: number | null;
  launchCount: number;
  sizeBytes: number;
  accentColor: string;
  version?: string;
  versionNotes?: string;
  versionHistory?: AppVersionHistoryEntry[];
  url?: string;
  urlOpenMode?: UrlOpenMode;
  htmlContent?: string;
  htmlUrl?: string;
  wasmBinary?: ArrayBuffer;
  wasmUrl?: string;
  wasmMode?: WasmMode;
  wasmDefaultFn?: string;
  bundleFiles?: BundleFile[];
  bundleZipUrl?: string;
  entryPath?: string;
  downloads?: AppDownloads;
  isStarter?: boolean;
  storageScope?: 'cloud' | 'local';
  authorUid?: string;
  pendingHtmlFile?: File;
  pendingWasmFile?: File;
  pendingBundleFile?: File;
}

export interface RunningInstance {
  instanceId: string;
  appId: string;
  startedAt: number;
  reloadKey: number;
}

export interface ConsoleEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error';
  message: string;
  timestamp: number;
}
