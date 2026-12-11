import { useEffect, useState } from 'react';
import { X, Lock, Download, Eye, EyeOff, FileJson } from 'lucide-react';
import type { LauncherApp } from '../types/app';
import { exportAppsToJson } from '../utils/storage';

interface AdminExportModalProps {
  isOpen: boolean;
  apps: LauncherApp[];
  onClose: () => void;
  onDownloaded: (msg: string) => void;
}

interface AdminStatus {
  configured: boolean;
  source: 'env' | 'claimed' | 'unset';
}

export function AdminExportModal({ isOpen, apps, onClose, onDownloaded }: AdminExportModalProps) {
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [isStaticHost, setIsStaticHost] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPassword('');
    setShowPassword(false);
    setErrorMsg(null);
    setIsStaticHost(false);
    setLoadingStatus(true);

    fetch('/api/admin/status')
      .then(async (res) => {
        const contentType = res.headers.get('content-type') ?? '';
        if (!res.ok || !contentType.includes('application/json')) {
          setIsStaticHost(true);
          return null;
        }
        return (await res.json()) as AdminStatus;
      })
      .then((data) => {
        if (data) setStatus(data);
      })
      .catch(() => {
        setIsStaticHost(true);
      })
      .finally(() => setLoadingStatus(false));
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDownloadCatalog = () => {
    const json = exportAppsToJson(apps);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'catalog.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onDownloaded('Catálogo catalog.json descargado para tu hosting.');
  };

  const triggerZipDownload = async (adminPassword: string) => {
    const res = await fetch('/api/admin/export-source', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: adminPassword }),
    });

    if (!res.ok) {
      let msg = 'Contraseña incorrecta o acceso denegado.';
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) msg = body.error;
      } catch {
        // ignore json parse error
      }
      throw new Error(msg);
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tokqen-launcher-codigo-fuente.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!password) {
      setErrorMsg('Introduce la contraseña de administrador.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (status && !status.configured) {
        const claimRes = await fetch('/api/admin/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password }),
        });
        if (!claimRes.ok) {
          const body = (await claimRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || 'No se pudo registrar la contraseña.');
        }
      }

      await triggerZipDownload(password);
      onDownloaded('Código fuente de Tokqen Launcher descargado en ZIP.');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al descargar el código.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Lock className="h-4 w-4 text-slate-600 dark:text-slate-300" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Exportar Tokqen Launcher
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isStaticHost ? (
          <div className="p-6 space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Estás usando la versión desplegada en hosting estático (sin servidor Node.js activo). Puedes descargar aquí tu archivo <code className="font-mono text-xs">catalog.json</code> para actualizar las apps visibles en tu sitio web.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={handleDownloadCatalog}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                <FileJson className="h-3.5 w-3.5" />
                Descargar catalog.json
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
            {loadingStatus ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Verificando configuración del servidor...
              </p>
            ) : (
              <>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {status && !status.configured
                    ? 'Primer uso: registra tu contraseña de administrador para activar y descargar todo el proyecto de Tokqen Launcher en un archivo .zip listo para subir a tu hosting.'
                    : 'Ingresa la contraseña de administrador para empaquetar y descargar todo el código fuente de Tokqen Launcher en formato .zip.'}
                </p>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Contraseña de administrador
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Introduce la contraseña..."
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 pl-3.5 pr-10 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </>
            )}

            {errorMsg && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={handleDownloadCatalog}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FileJson className="h-3.5 w-3.5" />
                Solo catalog.json
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || loadingStatus}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {isSubmitting
                    ? 'Empaquetando...'
                    : status && !status.configured
                      ? 'Activar y descargar .zip'
                      : 'Descargar .zip'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
