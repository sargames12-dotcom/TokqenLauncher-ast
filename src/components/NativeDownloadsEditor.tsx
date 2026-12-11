import { useRef, useState } from 'react';
import { Monitor, Smartphone, Upload, Link2, Trash2 } from 'lucide-react';
import type { AppDownloadArtifact, AppDownloads, DownloadPlatform } from '../types/app';
import { formatBytes } from '../utils/storage';

interface NativeDownloadsEditorProps {
  value: AppDownloads | undefined;
  onChange: (next: AppDownloads | undefined) => void;
}

type PlatformSourceMode = 'none' | 'file' | 'url';

interface PlatformRowProps {
  platform: DownloadPlatform;
  title: string;
  accept: string;
  defaultLabel: string;
  urlPlaceholder: string;
  artifact: AppDownloadArtifact | undefined;
  onUpdate: (next: AppDownloadArtifact | undefined) => void;
}

function PlatformRow({
  platform,
  title,
  accept,
  defaultLabel,
  urlPlaceholder,
  artifact,
  onUpdate,
}: PlatformRowProps) {
  const hasLocalFile = Boolean(artifact?.pendingFile || artifact?.fileContent);
  const initialMode: PlatformSourceMode = hasLocalFile
    ? 'file'
    : artifact?.externalUrl !== undefined
      ? 'url'
      : 'none';

  const [mode, setMode] = useState<PlatformSourceMode>(initialMode);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleModeChange = (nextMode: PlatformSourceMode) => {
    setMode(nextMode);
    if (nextMode === 'none') {
      onUpdate(undefined);
    } else if (nextMode === 'url') {
      onUpdate({
        platform,
        label: artifact?.label || defaultLabel,
        externalUrl: artifact?.externalUrl || '',
      });
    } else {
      if (artifact?.pendingFile || artifact?.fileContent) {
        onUpdate(artifact);
      } else {
        onUpdate(undefined);
      }
    }
  };

  const handleFileChange = (file: File) => {
    onUpdate({
      platform,
      label: artifact?.label || defaultLabel,
      fileName: file.name,
      fileSize: file.size,
      pendingFile: file,
    });
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {platform === 'desktop' ? (
            <Monitor className="h-4 w-4 text-slate-500" />
          ) : (
            <Smartphone className="h-4 w-4 text-slate-500" />
          )}
          <span>{title}</span>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-0.5">
          {(
            [
              { id: 'none', label: 'Sin descarga' },
              { id: 'file', label: 'Archivo' },
              { id: 'url', label: 'Enlace' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleModeChange(opt.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                mode === opt.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {mode === 'file' && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            {hasLocalFile && artifact ? (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs">
                <span className="truncate font-mono text-slate-700 dark:text-slate-200">
                  {artifact.fileName} (
                  {formatBytes(
                    artifact.fileSize ??
                      artifact.pendingFile?.size ??
                      artifact.fileContent?.byteLength ??
                      0,
                  )}
                  )
                </span>
                <button
                  type="button"
                  onClick={() => onUpdate(undefined)}
                  className="text-slate-400 hover:text-red-600"
                  title="Quitar archivo"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Ningún instalador seleccionado ({accept})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            {hasLocalFile ? 'Cambiar archivo' : 'Elegir archivo'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={accept}
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.[0]) {
                handleFileChange(e.target.files[0]);
                e.target.value = '';
              }
            }}
          />
        </div>
      )}

      {mode === 'url' && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="sm:col-span-2 relative">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="url"
              value={artifact?.externalUrl ?? ''}
              onChange={(e) =>
                onUpdate({
                  platform,
                  label: artifact?.label || defaultLabel,
                  externalUrl: e.target.value,
                })
              }
              placeholder={urlPlaceholder}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1.5 pl-8 pr-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <input
            type="text"
            value={artifact?.label ?? defaultLabel}
            onChange={(e) =>
              onUpdate({
                platform,
                label: e.target.value,
                externalUrl: artifact?.externalUrl ?? '',
              })
            }
            placeholder={defaultLabel}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      )}
    </div>
  );
}

export function NativeDownloadsEditor({ value, onChange }: NativeDownloadsEditorProps) {
  const updatePlatform = (platform: DownloadPlatform, nextArtifact: AppDownloadArtifact | undefined) => {
    const next: AppDownloads = {
      desktop: platform === 'desktop' ? nextArtifact : value?.desktop,
      android: platform === 'android' ? nextArtifact : value?.android,
    };
    const hasDesktop = Boolean(
      next.desktop?.pendingFile || next.desktop?.fileContent || next.desktop?.externalUrl?.trim(),
    );
    const hasAndroid = Boolean(
      next.android?.pendingFile || next.android?.fileContent || next.android?.externalUrl?.trim(),
    );
    if (!hasDesktop && !hasAndroid && !next.desktop && !next.android) {
      onChange(undefined);
    } else {
      onChange(next);
    }
  };

  return (
    <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
      <div>
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          Descargas nativas (opcional)
        </h3>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Adjunta un archivo o pega un enlace gratis (GitHub Releases hasta 2 GB, Google Drive o Dropbox; se convierten a descarga directa).
        </p>
      </div>

      <PlatformRow
        platform="desktop"
        title="Versión de Escritorio"
        accept=".exe,.msi,.zip,.dmg,.pkg,.AppImage,.deb,.tar.gz"
        defaultLabel="Escritorio (PC / Mac / Linux)"
        urlPlaceholder="https://.../mi-app-windows.zip"
        artifact={value?.desktop}
        onUpdate={(next) => updatePlatform('desktop', next)}
      />

      <PlatformRow
        platform="android"
        title="Versión Android"
        accept=".apk,.aab,.zip"
        defaultLabel="Android (.apk)"
        urlPlaceholder="https://.../mi-app-android.apk"
        artifact={value?.android}
        onUpdate={(next) => updatePlatform('android', next)}
      />
    </div>
  );
}
