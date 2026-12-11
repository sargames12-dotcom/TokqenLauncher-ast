import { auth } from '../firebase';

export interface UploadResult {
  url: string;
  provider: 'server' | 'github-releases';
}

export interface UploadBackendStatus {
  available: boolean;
  githubReleasesConfigured: boolean;
}

function sanitizeStorageName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '');
  return (cleaned || 'archivo.bin').slice(0, 100);
}

export async function getUploadBackendStatus(): Promise<UploadBackendStatus> {
  try {
    const res = await fetch('./api/admin/status', { cache: 'no-store' });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return { available: false, githubReleasesConfigured: false };
    }
    const data = (await res.json()) as { githubReleasesConfigured?: boolean };
    return {
      available: true,
      githubReleasesConfigured: Boolean(data.githubReleasesConfigured),
    };
  } catch {
    return { available: false, githubReleasesConfigured: false };
  }
}

export async function fetchRemoteAssetWithFallback(url: string): Promise<Response> {
  const isGithubReleaseDownload =
    url.startsWith('https://github.com/') && url.includes('/releases/download/');

  try {
    const res = await fetch(url);
    if (res.ok || !isGithubReleaseDownload) {
      return res;
    }
  } catch (err) {
    if (!isGithubReleaseDownload) {
      throw err;
    }
  }

  return fetch(`./api/release-proxy?url=${encodeURIComponent(url)}`);
}

async function uploadToServerEndpoint(
  file: Blob,
  safeName: string,
  idToken: string,
  onProgress?: (percent: number) => void,
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', './api/uploads');
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.setRequestHeader('x-file-name', encodeURIComponent(safeName));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      const contentType = xhr.getResponseHeader('content-type') || '';
      if (xhr.status >= 200 && xhr.status < 300 && contentType.includes('application/json')) {
        try {
          const parsed = JSON.parse(xhr.responseText) as {
            ok?: boolean;
            url?: string;
            provider?: 'server' | 'github-releases';
            error?: string;
          };
          if (parsed.ok && parsed.url) {
            resolve({
              url: parsed.url,
              provider: parsed.provider === 'github-releases' ? 'github-releases' : 'server',
            });
            return;
          }
          reject(new Error(parsed.error || 'Error al subir archivo al servidor.'));
          return;
        } catch {
          reject(new Error('Respuesta inválida del servidor de archivos.'));
          return;
        }
      }
      if (xhr.status === 404 || !contentType.includes('application/json')) {
        reject(new Error('STATIC_HOST_NO_UPLOAD_BACKEND'));
        return;
      }
      try {
        const parsed = JSON.parse(xhr.responseText) as { error?: string };
        reject(new Error(parsed.error || `Error HTTP ${xhr.status} al subir el archivo.`));
      } catch {
        reject(new Error(`Error HTTP ${xhr.status} al subir el archivo.`));
      }
    };

    xhr.onerror = () => reject(new Error('Error de red al subir el archivo.'));
    xhr.send(file);
  });
}

export async function uploadLargeAppAsset(
  file: Blob,
  fileName: string,
  _appId: string,
  onProgress?: (percent: number) => void,
): Promise<UploadResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Inicia sesión como Administrador para subir archivos.');
  }

  const status = await getUploadBackendStatus();
  if (!status.available) {
    throw new Error(
      'Este hosting es estático y no guarda binarios pesados. Sube tu archivo gratis a GitHub Releases (hasta 2 GB), Google Drive o Dropbox y pega el enlace directo.',
    );
  }

  const safeName = sanitizeStorageName(fileName);
  const idToken = await user.getIdToken();
  return uploadToServerEndpoint(file, safeName, idToken, onProgress);
}
