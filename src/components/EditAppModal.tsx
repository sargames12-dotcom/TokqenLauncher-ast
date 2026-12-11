import { useState } from 'react';
import { X } from 'lucide-react';
import type { AppDownloads, LauncherApp, UrlOpenMode, WasmMode } from '../types/app';
import { NativeDownloadsEditor } from './NativeDownloadsEditor';
import { BLUEPRINT_LIMITS, isAllowedAssetUrl } from '../utils/cloudApps';

interface EditAppModalProps {
  app: LauncherApp | null;
  onClose: () => void;
  onSave: (
    updated: LauncherApp,
    onProgress?: (label: string, percent: number) => void,
  ) => Promise<void>;
}

const CATEGORIES = ['General', 'Utilidades', 'Juegos', 'Gráficos', 'Desarrollo', 'Productividad', 'Audio'];
const ACCENT_COLORS = ['#2563EB', '#7C3AED', '#0D9488', '#059669', '#D97706', '#DC2626', '#475569'];

export function EditAppModal({ app, onClose, onSave }: EditAppModalProps) {
  const [name, setName] = useState(app?.name ?? '');
  const [description, setDescription] = useState(app?.description ?? '');
  const [category, setCategory] = useState(app?.category ?? 'General');
  const [accentColor, setAccentColor] = useState(app?.accentColor ?? ACCENT_COLORS[0]);
  const [url, setUrl] = useState(app?.url ?? '');
  const [urlOpenMode, setUrlOpenMode] = useState<UrlOpenMode>(app?.urlOpenMode ?? 'external');
  const [htmlContent, setHtmlContent] = useState(app?.htmlContent ?? '');
  const [wasmMode, setWasmMode] = useState<WasmMode>(app?.wasmMode ?? 'library');
  const [downloads, setDownloads] = useState<AppDownloads | undefined>(app?.downloads);
  const [uploadProgress, setUploadProgress] = useState<{ label: string; percent: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  if (!app) return null;

  const handleSave = async () => {
    if (!name.trim()) return;
    setErrorMsg(null);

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

    setIsSaving(true);
    setUploadProgress(null);
    try {
      const updated: LauncherApp = {
        ...app,
        name: name.trim(),
        description: description.trim(),
        category,
        accentColor,
        url: app.runtime === 'url' ? url.trim() : app.url,
        urlOpenMode: app.runtime === 'url' ? urlOpenMode : app.urlOpenMode,
        htmlContent: app.runtime === 'html' && !app.htmlUrl ? htmlContent : app.htmlContent,
        sizeBytes:
          app.runtime === 'html' && !app.htmlUrl ? new Blob([htmlContent]).size : app.sizeBytes,
        wasmMode: app.runtime === 'wasm' ? wasmMode : app.wasmMode,
        downloads: cleanDesktop || cleanAndroid ? { desktop: cleanDesktop, android: cleanAndroid } : undefined,
      };
      await onSave(updated, (label, percent) => {
        setUploadProgress({ label, percent });
      });
      setUploadProgress(null);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudieron guardar los cambios.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              Editar {app.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {app.storageScope === 'cloud'
                ? 'Publicada en la nube · visible para todos'
                : 'Guardada solo en este navegador'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Nombre
              </label>
              <input
                type="text"
                value={name}
                maxLength={BLUEPRINT_LIMITS.MAX_NAME_LENGTH}
                onChange={(e) => setName(e.target.value)}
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
              Descripción
            </label>
            <input
              type="text"
              value={description}
              maxLength={BLUEPRINT_LIMITS.MAX_DESCRIPTION_LENGTH}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {app.runtime === 'url' && (
            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Link / URL
                </label>
                <input
                  type="url"
                  value={url}
                  maxLength={BLUEPRINT_LIMITS.MAX_URL_LENGTH}
                  onChange={(e) => setUrl(e.target.value)}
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

          {app.runtime === 'wasm' && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Modo de ejecución por defecto
              </label>
              <select
                value={wasmMode}
                onChange={(e) => setWasmMode(e.target.value as WasmMode)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="wasi">Consola WASI</option>
                <option value="library">Librería de funciones</option>
                <option value="canvas">Lienzo Pixel</option>
              </select>
            </div>
          )}

          {app.runtime === 'html' && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Código fuente HTML
              </label>
              <textarea
                rows={10}
                value={htmlContent}
                onChange={(e) => setHtmlContent(e.target.value)}
                spellCheck={false}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-950 p-3.5 text-xs font-mono leading-relaxed text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Color del icono:</span>
            <div className="flex items-center gap-2">
              {ACCENT_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setAccentColor(hex)}
                  aria-label={`Color ${hex}`}
                  className={`h-6 w-6 rounded-md transition-transform ${
                    accentColor === hex ? 'scale-110 ring-2 ring-slate-900 dark:ring-white ring-offset-2 dark:ring-offset-slate-950' : ''
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>

          <NativeDownloadsEditor value={downloads} onChange={setDownloads} />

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

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 dark:border-slate-800 px-6 py-4 bg-slate-50/60 dark:bg-slate-900/40">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSave()}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            Guardar cambios
          </button>
        </div>
      </div>
    </div>
  );
}
