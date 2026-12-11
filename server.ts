import 'dotenv/config';
import crypto from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import JSZip from 'jszip';

const PORT = Number(process.env.PORT) || 3000;
const PROJECT_ROOT = path.resolve(process.cwd());
const UPLOADS_DIR = path.resolve(PROJECT_ROOT, '.tokqen-uploads');
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const ADMIN_EMAIL = 'sargames12@gmail.com';

const IGNORED_DIRS = new Set(['node_modules', 'dist', '.git', '.tokqen-uploads']);
const IGNORED_FILES = new Set(['.env', '.env.local', '.env.production', '.DS_Store', 'server.js']);

interface ClaimedCredential {
  salt: Buffer;
  hash: Buffer;
}

let claimedCredential: ClaimedCredential | null = null;

// Simple in-memory rate limiter for admin auth attempts
const attemptWindow = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = attemptWindow.get(ip);
  if (!entry || now > entry.resetAt) {
    attemptWindow.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 12) {
    return false;
  }
  entry.count += 1;
  return true;
}

function getEnvAdminPassword(): string {
  return process.env.ADMIN_EXPORT_PASSWORD?.trim() ?? '';
}

function verifyPassword(submitted: string): boolean {
  const envPass = getEnvAdminPassword();
  if (envPass.length > 0) {
    const a = crypto.createHash('sha256').update(submitted, 'utf8').digest();
    const b = crypto.createHash('sha256').update(envPass, 'utf8').digest();
    return crypto.timingSafeEqual(a, b);
  }
  if (claimedCredential) {
    const derived = crypto.scryptSync(submitted, claimedCredential.salt, 64);
    return crypto.timingSafeEqual(derived, claimedCredential.hash);
  }
  return false;
}

async function addDirectoryToZip(zip: JSZip, currentDir: string): Promise<void> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const resolved = path.resolve(currentDir, entry.name);
    if (!resolved.startsWith(PROJECT_ROOT + path.sep)) continue;

    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      await addDirectoryToZip(zip, resolved);
    } else if (entry.isFile()) {
      if (IGNORED_FILES.has(entry.name)) continue;
      const relPath = path.relative(PROJECT_ROOT, resolved).split(path.sep).join('/');
      const data = await fs.readFile(resolved);
      zip.file(relPath, data);
    }
  }
}

async function getFirebaseApiKey(): Promise<string> {
  try {
    const raw = await fs.readFile(path.resolve(PROJECT_ROOT, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    return typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
  } catch {
    return '';
  }
}

async function verifyAdminFirebaseToken(authHeader: string | undefined): Promise<boolean> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 8192) return false;
  const apiKey = await getFirebaseApiKey();
  if (!apiKey) return false;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!res.ok) return false;
    const data = (await res.json()) as {
      users?: Array<{ email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    return Boolean(user?.emailVerified && user.email?.toLowerCase() === ADMIN_EMAIL);
  } catch {
    return false;
  }
}

function sanitizeUploadFileName(rawHeader: string | string[] | undefined): string {
  const raw = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  let decoded = 'archivo.bin';
  if (typeof raw === 'string' && raw.trim()) {
    try {
      decoded = decodeURIComponent(raw.trim());
    } catch {
      decoded = raw.trim();
    }
  }
  const base = path.basename(decoded);
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '');
  return (cleaned || 'archivo.bin').slice(0, 100);
}

interface GithubReleasesConfig {
  token: string;
  owner: string;
  repo: string;
  tag: string;
}

function getGithubConfig(): GithubReleasesConfig | null {
  const token = process.env.GITHUB_TOKEN?.trim() ?? '';
  const repoSlug = process.env.GITHUB_ASSETS_REPO?.trim() ?? '';
  const tag = (process.env.GITHUB_ASSETS_TAG?.trim() || 'tokqen-assets').slice(0, 64);
  if (!token || !repoSlug) return null;
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repoSlug)) return null;
  if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(tag)) return null;
  const [owner, repo] = repoSlug.split('/');
  return { token, owner, repo, tag };
}

async function ensureGithubRelease(cfg: GithubReleasesConfig): Promise<{ id: number }> {
  const headers = {
    Authorization: `Bearer ${cfg.token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Tokqen-Launcher',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const getRes = await fetch(
    `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/releases/tags/${encodeURIComponent(cfg.tag)}`,
    { headers },
  );
  if (getRes.ok) {
    const data = (await getRes.json()) as { id: number };
    return { id: data.id };
  }
  if (getRes.status !== 404) {
    const errText = await getRes.text();
    throw new Error(`GitHub Releases respondió ${getRes.status}: ${errText.slice(0, 180)}`);
  }

  const createRes = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}/releases`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: cfg.tag,
      name: 'Tokqen Launcher Assets',
      body: 'Archivos y ejecutables alojados para Tokqen Launcher',
      draft: false,
      prerelease: false,
    }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`No se pudo crear el Release "${cfg.tag}" en GitHub (${createRes.status}): ${errText.slice(0, 180)}`);
  }
  const created = (await createRes.json()) as { id: number };
  return { id: created.id };
}

function streamFileToGithubRelease(
  cfg: GithubReleasesConfig,
  releaseId: number,
  filePath: string,
  assetName: string,
  sizeBytes: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const uploadPath = `/repos/${cfg.owner}/${cfg.repo}/releases/${releaseId}/assets?name=${encodeURIComponent(assetName)}`;
    const req = https.request(
      {
        hostname: 'uploads.github.com',
        path: uploadPath,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(sizeBytes),
          'User-Agent': 'Tokqen-Launcher',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
      (ghRes) => {
        const chunks: Buffer[] = [];
        ghRes.on('data', (c: Buffer) => chunks.push(c));
        ghRes.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (ghRes.statusCode && ghRes.statusCode >= 200 && ghRes.statusCode < 300) {
            try {
              const parsed = JSON.parse(body) as { browser_download_url?: string };
              if (parsed.browser_download_url) {
                resolve(parsed.browser_download_url);
                return;
              }
            } catch {
              // fall through
            }
            reject(new Error('GitHub Releases no devolvió la URL de descarga.'));
            return;
          }
          reject(new Error(`Error subiendo a GitHub Releases (${ghRes.statusCode}): ${body.slice(0, 180)}`));
        });
      },
    );

    req.on('error', (err) => reject(err));
    const readStream = createReadStream(filePath);
    readStream.on('error', (err) => {
      req.destroy(err);
      reject(err);
    });
    readStream.pipe(req);
  });
}

async function fetchGithubReleaseWithSafeRedirects(
  targetUrl: string,
  redirectsLeft = 3,
): Promise<Response> {
  const parsed = new URL(targetUrl);
  const host = parsed.hostname.toLowerCase();
  const isAllowedHost =
    host === 'github.com' ||
    host === 'objects.githubusercontent.com' ||
    host === 'release-assets.githubusercontent.com' ||
    host.endsWith('.githubusercontent.com');

  if (parsed.protocol !== 'https:' || !isAllowedHost) {
    throw new Error('Dominio no permitido.');
  }

  const res = await fetch(targetUrl, {
    redirect: 'manual',
    headers: { 'User-Agent': 'Tokqen-Launcher' },
  });

  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get('location');
    await res.body?.cancel();
    if (!loc || redirectsLeft <= 0) {
      throw new Error('Demasiadas redirecciones.');
    }
    const nextUrl = new URL(loc, targetUrl).toString();
    return fetchGithubReleaseWithSafeRedirects(nextUrl, redirectsLeft - 1);
  }
  return res;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/admin/status', (_req, res) => {
    const githubReleasesConfigured = Boolean(getGithubConfig());
    const envPass = getEnvAdminPassword();
    if (envPass.length > 0) {
      res.json({ configured: true, source: 'env', githubReleasesConfigured });
      return;
    }
    if (claimedCredential) {
      res.json({ configured: true, source: 'claimed', githubReleasesConfigured });
      return;
    }
    res.json({ configured: false, source: 'unset', githubReleasesConfigured });
  });

  app.post('/api/admin/claim', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
      return;
    }

    if (getEnvAdminPassword().length > 0 || claimedCredential !== null) {
      res.status(409).json({ error: 'La contraseña de administrador ya está configurada.' });
      return;
    }

    const password = (req.body as { password?: unknown })?.password;
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'La contraseña debe tener entre 6 y 128 caracteres.' });
      return;
    }

    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, 64);
    claimedCredential = { salt, hash };
    res.json({ ok: true });
  });

  app.post('/api/admin/export-source', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
      return;
    }

    const envPass = getEnvAdminPassword();
    if (envPass.length === 0 && claimedCredential === null) {
      res.status(403).json({ error: 'Configura primero la contraseña de administrador.' });
      return;
    }

    const password = (req.body as { password?: unknown })?.password;
    if (typeof password !== 'string' || password.length === 0 || password.length > 128) {
      res.status(400).json({ error: 'Ingresa una contraseña válida.' });
      return;
    }

    if (!verifyPassword(password)) {
      res.status(401).json({ error: 'Contraseña de administrador incorrecta.' });
      return;
    }

    try {
      const zip = new JSZip();
      await addDirectoryToZip(zip, PROJECT_ROOT);
      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="tokqen-launcher-codigo-fuente.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'No se pudo empaquetar el código fuente.' });
    }
  });

  app.post('/api/uploads', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
      return;
    }

    const isAdmin = await verifyAdminFirebaseToken(req.headers.authorization);
    if (!isAdmin) {
      res.status(401).json({ error: 'Solo el administrador verificado puede subir archivos al servidor.' });
      return;
    }

    const safeName = sanitizeUploadFileName(req.headers['x-file-name']);
    const fileId = crypto.randomUUID();
    const folderPath = path.resolve(UPLOADS_DIR, fileId);
    const targetPath = path.resolve(folderPath, safeName);

    if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Ruta de archivo inválida.' });
      return;
    }

    try {
      await fs.mkdir(folderPath, { recursive: true });
    } catch {
      res.status(500).json({ error: 'No se pudo preparar el directorio de carga.' });
      return;
    }

    let receivedBytes = 0;
    let aborted = false;
    const outStream = createWriteStream(targetPath);

    const cleanupPartial = async () => {
      try {
        await fs.rm(folderPath, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    };

    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_UPLOAD_BYTES) {
        aborted = true;
        outStream.destroy();
        req.pause();
        void cleanupPartial();
        if (!res.headersSent) {
          res.status(413).json({ error: 'El archivo supera el límite de 500 MB por subida.' });
        }
        return;
      }
      if (!outStream.write(chunk)) {
        req.pause();
      }
    });

    outStream.on('drain', () => {
      if (!aborted) req.resume();
    });

    req.on('end', () => {
      if (aborted) return;
      outStream.end(async () => {
        if (res.headersSent) return;

        const ghCfg = getGithubConfig();
        if (!ghCfg) {
          res.json({
            ok: true,
            url: `/api/uploads/${fileId}/${safeName}`,
            provider: 'server',
            fileName: safeName,
            sizeBytes: receivedBytes,
          });
          return;
        }

        try {
          const release = await ensureGithubRelease(ghCfg);
          const uniqueAssetName = `${fileId.slice(0, 8)}-${safeName}`;
          const downloadUrl = await streamFileToGithubRelease(
            ghCfg,
            release.id,
            targetPath,
            uniqueAssetName,
            receivedBytes,
          );
          res.json({
            ok: true,
            url: downloadUrl,
            provider: 'github-releases',
            fileName: safeName,
            sizeBytes: receivedBytes,
          });
        } catch (err) {
          res.status(502).json({
            error:
              err instanceof Error
                ? err.message
                : 'No se pudo subir el archivo a GitHub Releases.',
          });
        } finally {
          await cleanupPartial();
        }
      });
    });

    req.on('error', () => {
      aborted = true;
      outStream.destroy();
      void cleanupPartial();
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error de red durante la subida.' });
      }
    });

    outStream.on('error', () => {
      aborted = true;
      void cleanupPartial();
      if (!res.headersSent) {
        res.status(500).json({ error: 'No se pudo guardar el archivo en el servidor.' });
      }
    });
  });

  app.get('/api/uploads/:fileId/:fileName', async (req, res) => {
    const { fileId, fileName } = req.params;
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(fileId) || !/^[a-zA-Z0-9._-]{1,120}$/.test(fileName)) {
      res.status(400).json({ error: 'Parámetros inválidos.' });
      return;
    }

    const targetPath = path.resolve(UPLOADS_DIR, fileId, fileName);
    if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(403).json({ error: 'Acceso denegado.' });
      return;
    }

    try {
      const stat = await fs.stat(targetPath);
      if (!stat.isFile()) {
        res.status(404).json({ error: 'Archivo no encontrado.' });
        return;
      }
    } catch {
      res.status(404).json({ error: 'Archivo no encontrado.' });
      return;
    }

    const lower = fileName.toLowerCase();
    const contentType = lower.endsWith('.wasm')
      ? 'application/wasm'
      : lower.endsWith('.zip')
        ? 'application/zip'
        : 'application/octet-stream';

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (contentType === 'application/octet-stream') {
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    }
    res.sendFile(targetPath);
  });

  app.get('/api/release-proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!/^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/releases\/download\/.+$/.test(rawUrl)) {
      res.status(400).json({ error: 'URL de GitHub Releases inválida.' });
      return;
    }

    try {
      const upstream = await fetchGithubReleaseWithSafeRedirects(rawUrl);
      if (!upstream.ok || !upstream.body) {
        res.status(upstream.status || 502).json({ error: 'No se pudo descargar el recurso desde GitHub Releases.' });
        return;
      }

      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('Cache-Control', 'public, max-age=3600');

      const reader = upstream.body.getReader();
      let clientClosed = false;
      res.on('close', () => {
        clientClosed = true;
        void reader.cancel();
      });

      let streamedBytes = 0;
      while (!clientClosed) {
        const { done, value } = await reader.read();
        if (done || clientClosed) break;
        if (value) {
          streamedBytes += value.byteLength;
          if (streamedBytes > MAX_UPLOAD_BYTES) {
            await reader.cancel();
            res.destroy();
            return;
          }
          const canContinue = res.write(Buffer.from(value));
          if (!canContinue) {
            await new Promise<void>((resolve) => {
              res.once('drain', resolve);
              res.once('close', resolve);
            });
          }
        }
      }
      if (!clientClosed) {
        res.end();
      }
    } catch {
      if (!res.headersSent) {
        res.status(502).json({ error: 'Error conectando con GitHub Releases.' });
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(PROJECT_ROOT, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tokqen Launcher server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
