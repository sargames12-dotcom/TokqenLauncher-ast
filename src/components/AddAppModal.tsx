import { useEffect, useRef, useState } from 'react';
import { X, Upload, FolderOpen, Code2, Globe, CheckCircle2 } from 'lucide-react';
import type { AppDownloads, BundleFile, LauncherApp, RuntimeType, UrlOpenMode, WasmMode } from '../types/app';
import { inspectWasmModule } from '../utils/wasiRuntime';
import { parseFolderFiles, parseZipBundle } from '../utils/bundleResolver';
import { formatBytes } from '../utils/storage';
import { NativeDownloadsEditor } from './NativeDownloadsEditor';

import { BLUEPRINT_LIMITS, isAllowedAssetUrl } from '../utils/cloudApps';
import { getUploadBackendStatus } from '../utils/fileUploader';
import { cleanVersionString } from '../utils/versioning';

interface AddAppModalProps {
  isOpen: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onAddApp: (
    app: LauncherApp,
    launchImmediately: boolean,
    targetScope: 'cloud' | 'local',
    onProgress?: (label: string, percent: number) => void,
  ) => Promise<void>;
  initialDroppedFiles?: FileList | null;
}

type AddSourceTab = 'file' | 'folder' | 'code' | 'url';

const CATEGORIES = ['General', 'Utilidades', 'Juegos', 'Gráficos', 'Desarrollo', 'Productividad', 'Audio'];
const ACCENT_COLORS = ['#2563EB', '#7C3AED', '#0D9488', '#059669', '#D97706', '#DC2626', '#475569'];

const DEFAULT_CODE_TEMPLATE = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Mi App</title>
  <style>
    body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #0f172a; }
    .box { text-align: center; padding: 32px; background: white; border: 1px solid #e2e8f0; border-radius: 12px; }
    button { margin-top: 12px; padding: 8px 16px; border: 0; border-radius: 6px; background: #2563eb; color: white; cursor: pointer; font-weight: 500; }
  </style>
</head>
<body>
  <div class="box">
    <h1>Hola desde Tokqen Launcher</h1>
    <p id="counter">Clics: 0</p>
    <button onclick="inc()">Sumar 1</button>
  </div>
  <script>
    let n = 0;
    function inc() {
      n++;
      document.getElementById('counter').textContent = 'Clics: ' + n;
      console.log('Nuevo valor:', n);
    }
  </script>
</body>
</html>`;

export function AddAppModal({ isOpen, isAdmin, onClose, onAddApp, initialDroppedFiles }: AddAppModalProps) {
  const [tab, setTab] = useState<AddSourceTab>('file');
  const [saveScope, setSaveScope] = useState<'cloud' | 'local'>('cloud');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('General');
  const [accentColor, setAccentColor] = useState(ACCENT_COLORS[0]);
  const [urlInput, setUrlInput] = useState('https://');
  const [urlOpenMode, setUrlOpenMode] = useState<UrlOpenMode>('external');
  const [codeInput, setCodeInput] = useState(DEFAULT_CODE_TEMPLATE);

  const [detectedRuntime, setDetectedRuntime] = useState<RuntimeType | null>(null);
  const [wasmBinary, setWasmBinary] = useState<ArrayBuffer | undefined>(undefined);
  const [pendingWasmFile, setPendingWasmFile] = useState<File | undefined>(undefined);
  const [wasmMode, setWasmMode] = useState<WasmMode>('library');
  const [wasmSummary, setWasmSummary] = useState<string>('');
  const [htmlContent, setHtmlContent] = useState<string | undefined>(undefined);
  const [pendingHtmlFile, setPendingHtmlFile] = useState<File | undefined>(undefined);
  const [bundleFiles, setBundleFiles] = useState<BundleFile[] | undefined>(undefined);
  const [pendingBundleFile, setPendingBundleFile] = useState<File | undefined>(undefined);
  const [entryPath, setEntryPath] = useState<string | undefined>(undefined);
  const [sizeBytes, setSizeBytes] = useState(0);
  const [fileStatus, setFileStatus] = useState<string>('');
  const [downloads, setDownloads] = useState<AppDownloads | undefined>(undefined);
  const [uploadProgress, setUploadProgress] = useState<{ label: string; percent: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [githubReleasesReady, setGithubReleasesReady] = useState<boolean | null>(null);
  const [version, setVersion] = useState('1.0.0');
  const [versionNotes, setVersionNotes] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen && initialDroppedFiles && initialDroppedFiles.length > 0) {
      void handleIncomingFiles(initialDroppedFiles);
    }
  }, [isOpen, initialDroppedFiles]);

  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    let cancelled = false;
    void getUploadBackendStatus().then((status) => {
      if (!cancelled) {
        setGithubReleasesReady(status.available ? status.githubReleasesConfigured : false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isAdmin]);

  if (!isOpen) return null;

  const effectiveScope: 'cloud' | 'local' = isAdmin ? saveScope : 'local';

  const resetPayload = () => {
    setDetectedRuntime(null);
    setWasmBinary(undefined);
    setPendingWasmFile(undefined);
    setHtmlContent(undefined);
    setPendingHtmlFile(undefined);
    setBundleFiles(undefined);
    setPendingBundleFile(undefined);
    setEntryPath(undefined);
    setSizeBytes(0);
    setFileStatus('');
    setWasmSummary('');
    setVersion('1.0.0');
    setVersionNotes('');
    setUploadProgress(null);
    setErrorMsg(null);
  };

  const handleIncomingFiles = async (fileList: FileList) => {
    resetPayload();
    try {
      if (fileList.length === 1) {
        const file = fileList[0];
        const lower = file.name.toLowerCase();
        const baseName = file.name.replace(/\.[^.]+$/, '');
        setName((prev) => prev || baseName);
        setSizeBytes(file.size);

        if (lower.endsWith('.wasm')) {
          const buf = await file.arrayBuffer();
          const info = await inspectWasmModule(buf);
          setDetectedRuntime('wasm');
          setWasmBinary(buf);
          setPendingWasmFile(file);
          setWasmMode(info.suggestedMode);
          const fnCount = info.exports.filter((e) => e.kind === 'function').length;
          setWasmSummary(
            `Módulo válido · ${fnCount} funciones exportadas · Modo sugerido: ${
              info.suggestedMode === 'wasi'
                ? 'Consola WASI'
                : info.suggestedMode === 'canvas'
                  ? 'Lienzo Pixel'
                  : 'Librería de funciones'
            }`,
          );
          setFileStatus(`${file.name} (${formatBytes(file.size)})`);
          setTab('file');
          return;
        }

        if (lower.endsWith('.html') || lower.endsWith('.htm')) {
          const text = await file.text();
          const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
          if (titleMatch?.[1]) setName(titleMatch[1].trim());
          setDetectedRuntime('html');
          setHtmlContent(text);
          setPendingHtmlFile(file);
          setFileStatus(`${file.name} (${formatBytes(file.size)})`);
          setTab('file');
          return;
        }

        if (lower.endsWith('.zip')) {
          const parsed = await parseZipBundle(file);
          if (parsed.detectedWasm && parsed.files.length === 1) {
            const info = await inspectWasmModule(parsed.detectedWasm.content);
            setDetectedRuntime('wasm');
            setWasmBinary(parsed.detectedWasm.content);
            setWasmMode(info.suggestedMode);
            setFileStatus(`${parsed.detectedWasm.path} extraído del ZIP`);
          } else {
            setDetectedRuntime('bundle');
            setBundleFiles(parsed.files);
            setPendingBundleFile(file);
            setEntryPath(parsed.entryPath);
            setFileStatus(`${file.name} (${formatBytes(file.size)}) · ${parsed.files.length} archivos · Entrada: ${parsed.entryPath}`);
          }
          setTab('file');
          return;
        }

        throw new Error('Formato no soportado. Usa archivos .wasm, .html, .zip o selecciona una carpeta.');
      }

      // Multiple files (folder upload)
      const parsed = await parseFolderFiles(fileList);
      const total = parsed.files.reduce((acc, f) => acc + f.content.byteLength, 0);
      setSizeBytes(total);
      setDetectedRuntime('bundle');
      setBundleFiles(parsed.files);
      setEntryPath(parsed.entryPath);
      setFileStatus(`Carpeta con ${parsed.files.length} archivos (${formatBytes(total)}) · Entrada: ${parsed.entryPath}`);
      if (!name) {
        setName('Proyecto web local');
      }
      setTab('folder');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo procesar el archivo.');
    }
  };

  const handleSubmit = async (launchImmediately: boolean) => {
    setErrorMsg(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('Escribe un nombre para identificar tu aplicación.');
      return;
    }

    let finalApp: LauncherApp | null = null;
    const now = Date.now();

    if (tab === 'file' || tab === 'folder') {
      if (!detectedRuntime) {
        setErrorMsg('Selecciona primero un archivo (.wasm, .html, .zip) o una carpeta.');
        return;
      }
      finalApp = {
        id: crypto.randomUUID(),
        name: trimmedName,
        description: description.trim() || `Aplicación ${detectedRuntime.toUpperCase()} importada localmente.`,
        runtime: detectedRuntime,
        category,
        pinned: false,
        createdAt: now,
        lastLaunchedAt: null,
        launchCount: 0,
        sizeBytes,
        accentColor,
        wasmBinary,
        wasmMode: detectedRuntime === 'wasm' ? wasmMode : undefined,
        htmlContent,
        bundleFiles,
        entryPath,
        pendingWasmFile,
        pendingHtmlFile,
        pendingBundleFile,
      };
    } else if (tab === 'code') {
      if (!codeInput.trim()) {
        setErrorMsg('El código HTML no puede estar vacío.');
        return;
      }
      const byteSize = new Blob([codeInput]).size;
      finalApp = {
        id: crypto.randomUUID(),
        name: trimmedName,
        description: description.trim() || 'Aplicación web creada desde el editor integrado.',
        runtime: 'html',
        category,
        pinned: false,
        createdAt: now,
        lastLaunchedAt: null,
        launchCount: 0,
        sizeBytes: byteSize,
        accentColor,
        htmlContent: codeInput,
      };
    }

    const cleanDesktop =
      downloads?.desktop &&
      (downloads.desktop.pendingFile || downloads.desktop.fileContent || downloads.desktop.externalUrl?.trim())
        ? {
            ...downloads.desktop,
            externalUrl: downloads.desktop.externalUrl?.trim() || undefined,
          }
        : undefined;
    const cleanAndroid =
      downloads?.android &&
      (downloads.android.pendingFile || downloads.android.fileContent || downloads.android.externalUrl?.trim())
        ? {
            ...downloads.android,
            externalUrl: downloads.android.externalUrl?.trim() || undefined,
          }
        : undefined;

    if (cleanDesktop?.externalUrl && !isAllowedAssetUrl(cleanDesktop.externalUrl)) {
      setErrorMsg('El enlace de descarga para Escritorio debe empezar por http:// o https://');
      return;
    }
    if (cleanAndroid?.externalUrl && !isAllowedAssetUrl(cleanAndroid.externalUrl)) {
      setErrorMsg('El enlace de descarga para Android debe empezar por http:// o https://');
      return;
    }

    if (tab === 'url') {
      const cleanUrl = urlInput.trim();
      const hasUrl = cleanUrl.length > 0 && cleanUrl !== 'https://' && cleanUrl !== 'http://';
      if (!hasUrl && (cleanDesktop || cleanAndroid)) {
        finalApp = {
          id: crypto.randomUUID(),
          name: trimmedName,
          description: description.trim() || 'Aplicación descargable para Escritorio / Android.',
          runtime: 'download',
          category,
          pinned: false,
          createdAt: now,
          lastLaunchedAt: null,
          launchCount: 0,
          sizeBytes: 0,
          accentColor,
        };
      } else {
        if (!/^https?:\/\/.+/i.test(cleanUrl)) {
          setErrorMsg('Ingresa una URL válida (http:// o https://) o adjunta una descarga para Escritorio/Android.');
          return;
        }
        finalApp = {
          id: crypto.randomUUID(),
          name: trimmedName,
          description: description.trim() || `Enlace web alojado en ${cleanUrl}`,
          runtime: 'url',
          category,
          pinned: false,
          createdAt: now,
          lastLaunchedAt: null,
          launchCount: 0,
          sizeBytes: 0,
          accentColor,
          url: cleanUrl,
          urlOpenMode,
        };
      }
    }

    if (!finalApp) return;

    finalApp.version = cleanVersionString(version);
    if (versionNotes.trim()) {
      finalApp.versionNotes = versionNotes.trim();
    }

    if (cleanDesktop || cleanAndroid) {
      finalApp.downloads = {
        desktop: cleanDesktop,
        android: cleanAndroid,
      };
    }

    setIsSaving(true);
    setUploadProgress(null);
    try {
      await onAddApp(finalApp, launchImmediately, effectiveScope, (label, percent) => {
        setUploadProgress({ label, percent });
      });
      setDownloads(undefined);
      setUploadProgress(null);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar la aplicación.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Añadir aplicación a Tokqen Launcher
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Source Selector */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => setTab('file')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'file'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              Archivo
            </button>
            <button
              type="button"
              onClick={() => setTab('folder')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'folder'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Carpeta
            </button>
            <button
              type="button"
              onClick={() => setTab('code')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'code'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              Código HTML
            </button>
            <button
              type="button"
              onClick={() => setTab('url')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'url'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              Link / URL
            </button>
          </div>

          {tab === 'file' && (
            <div className="space-y-3">
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files.length > 0) {
                    void handleIncomingFiles(e.dataTransfer.files);
                  }
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 px-6 py-8 text-center hover:border-blue-500 transition-colors"
              >
                <Upload className="mb-2 h-7 w-7 text-slate-400" />
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Haz clic o arrastra tu archivo aquí
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Soporta binarios WebAssembly (.wasm), apps en un archivo (.html) o paquetes compilados (.zip)
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".wasm,.html,.htm,.zip"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) void handleIncomingFiles(e.target.files);
                  }}
                />
              </div>
              {fileStatus && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <div className="font-medium">{fileStatus}</div>
                    {wasmSummary && <div className="mt-0.5 opacity-90">{wasmSummary}</div>}
                  </div>
                </div>
              )}
              {detectedRuntime === 'wasm' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Modo de ejecución WebAssembly
                  </label>
                  <select
                    value={wasmMode}
                    onChange={(e) => setWasmMode(e.target.value as WasmMode)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="wasi">Consola WASI (programas CLI con _start / stdout)</option>
                    <option value="library">Librería (invocar funciones exportadas)</option>
                    <option value="canvas">Lienzo Pixel (renderizado desde memoria RGBA)</option>
                  </select>
                </div>
              )}
            </div>
          )}

          {tab === 'folder' && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="flex w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 px-6 py-8 text-center hover:border-blue-500 transition-colors"
              >
                <FolderOpen className="mb-2 h-7 w-7 text-slate-400" />
                <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Seleccionar carpeta de proyecto
                </span>
                <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Importa una carpeta con index.html, scripts JS, estilos CSS, imágenes o módulos .wasm
                </span>
                <input
                  ref={folderInputRef}
                  type="file"
                  webkitdirectory=""
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) void handleIncomingFiles(e.target.files);
                  }}
                />
              </button>
              {fileStatus && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{fileStatus}</span>
                </div>
              )}
            </div>
          )}

          {tab === 'code' && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Código HTML / CSS / JavaScript
              </label>
              <textarea
                rows={9}
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                spellCheck={false}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-950 p-3.5 text-xs font-mono leading-relaxed text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          {tab === 'url' && (
            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Link o dirección web (opcional si solo adjuntas descargas abajo)
                </label>
                <input
                  type="url"
                  value={urlInput}
                  maxLength={BLUEPRINT_LIMITS.MAX_URL_LENGTH}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://mi-app.com o http://localhost:5173"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Al ejecutar este link
                </label>
                <div className="grid grid-cols-1 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setUrlOpenMode('external')}
                    className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                      urlOpenMode === 'external'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Abrir en otra pestaña del navegador
                  </button>
                  <button
                    type="button"
                    onClick={() => setUrlOpenMode('internal')}
                    className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                      urlOpenMode === 'internal'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Abrir en pestaña dentro de Tokqen Launcher
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Metadata Form */}
          <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Nombre de la aplicación
              </label>
              <input
                type="text"
                value={name}
                maxLength={BLUEPRINT_LIMITS.MAX_NAME_LENGTH}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Mi Juego Retro o Conversor"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Categoría
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Descripción breve (opcional)
            </label>
            <input
              type="text"
              value={description}
              maxLength={BLUEPRINT_LIMITS.MAX_DESCRIPTION_LENGTH}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Qué hace esta aplicación o qué proyecto es..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Versión inicial
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-xs font-mono text-slate-400 select-none">
                  v
                </span>
                <input
                  type="text"
                  value={version}
                  maxLength={BLUEPRINT_LIMITS.MAX_VERSION_LENGTH}
                  onChange={(e) => setVersion(e.target.value.replace(/^v/i, ''))}
                  placeholder="1.0.0"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-7 pr-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Notas de versión (opcional)
              </label>
              <input
                type="text"
                value={versionNotes}
                maxLength={BLUEPRINT_LIMITS.MAX_VERSION_NOTES_LENGTH}
                onChange={(e) => setVersionNotes(e.target.value)}
                placeholder="Ej: Lanzamiento inicial"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Color del icono:</span>
            <div className="flex items-center gap-2">
              {ACCENT_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setAccentColor(hex)}
                  aria-label={`Seleccionar color ${hex}`}
                  className={`h-6 w-6 rounded-md transition-transform ${
                    accentColor === hex ? 'scale-110 ring-2 ring-slate-900 dark:ring-white ring-offset-2 dark:ring-offset-slate-950' : ''
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>

          <NativeDownloadsEditor value={downloads} onChange={setDownloads} />

          {isAdmin ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Visibilidad de esta aplicación
              </div>
              <div className="grid grid-cols-1 gap-1.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setSaveScope('cloud')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    saveScope === 'cloud'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Pública en la nube (todos la ven)
                </button>
                <button
                  type="button"
                  onClick={() => setSaveScope('local')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    saveScope === 'local'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Solo en este navegador (local)
                </button>
              </div>
              {saveScope === 'cloud' && githubReleasesReady !== null && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {githubReleasesReady
                    ? 'Subidas pesadas conectadas directo a GitHub Releases (gratis y permanente hasta 500 MB por subida).'
                    : 'Subida temporal en el servidor. Añade GITHUB_TOKEN y GITHUB_ASSETS_REPO en Render para guardar archivos pesados gratis y permanentes en GitHub Releases.'}
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-400">
              Se guardará solo en este navegador para pruebas. Para publicarla para todos, inicia sesión como Administrador.
            </div>
          )}

          {uploadProgress && (
            <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium text-blue-800 dark:text-blue-300">
                <span className="truncate">{uploadProgress.label}</span>
                <span className="tabular-nums font-mono">{uploadProgress.percent}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-200 dark:bg-blue-900">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{ width: `${Math.min(100, Math.max(4, uploadProgress.percent))}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 border-t border-slate-200 dark:border-slate-800 px-6 py-4 bg-slate-50/60 dark:bg-slate-900/40">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSubmit(false)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            Guardar en biblioteca
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSubmit(true)}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
          >
            Guardar y ejecutar
          </button>
        </div>
      </div>
    </div>
  );
}
