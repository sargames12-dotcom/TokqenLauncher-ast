import JSZip from 'jszip';
import type { BundleFile } from '../types/app';

const MIME_MAP: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  js: 'application/javascript',
  mjs: 'application/javascript',
  cjs: 'application/javascript',
  css: 'text/css',
  json: 'application/json',
  wasm: 'application/wasm',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  txt: 'text/plain',
  md: 'text/markdown',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};

export function guessMimeType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  return MIME_MAP[ext] ?? 'application/octet-stream';
}

function normalizeArchivePaths(rawPaths: { path: string; content: ArrayBuffer }[]): BundleFile[] {
  const cleaned = rawPaths
    .map((item) => ({
      path: item.path.replace(/^\/+/, '').replace(/\\/g, '/'),
      content: item.content,
    }))
    .filter(
      (item) =>
        item.path.length > 0 &&
        !item.path.startsWith('__MACOSX/') &&
        !item.path.endsWith('/.DS_Store') &&
        item.path !== '.DS_Store',
    );

  if (cleaned.length === 0) return [];

  // Strip shared single root folder if present (e.g. "my-app/index.html" -> "index.html")
  const firstSegments = new Set(cleaned.map((c) => (c.path.includes('/') ? c.path.split('/')[0] : '')));
  let stripPrefix = '';
  if (firstSegments.size === 1) {
    const onlySeg = Array.from(firstSegments)[0];
    if (onlySeg) stripPrefix = `${onlySeg}/`;
  }

  return cleaned.map((item) => {
    const finalPath = stripPrefix ? item.path.slice(stripPrefix.length) : item.path;
    return {
      path: finalPath,
      mimeType: guessMimeType(finalPath),
      content: item.content,
    };
  });
}

function detectEntry(files: BundleFile[]): { entryPath: string; detectedWasm?: BundleFile } {
  const htmlFiles = files.filter((f) => /\.html?$/i.test(f.path));
  const rootIndex = htmlFiles.find((f) => f.path.toLowerCase() === 'index.html');
  if (rootIndex) return { entryPath: rootIndex.path };
  if (htmlFiles.length > 0) return { entryPath: htmlFiles[0].path };

  const wasmFile = files.find((f) => /\.wasm$/i.test(f.path));
  if (wasmFile) return { entryPath: wasmFile.path, detectedWasm: wasmFile };

  throw new Error('No se encontró ningún archivo index.html, .html o .wasm dentro del paquete.');
}

export async function parseZipBundle(
  file: File,
): Promise<{ files: BundleFile[]; entryPath: string; detectedWasm?: BundleFile }> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const rawEntries: { path: string; content: ArrayBuffer }[] = [];

  const entries = Object.values(zip.files);
  for (const entry of entries) {
    if (entry.dir) continue;
    const content = await entry.async('arraybuffer');
    rawEntries.push({ path: entry.name, content });
  }

  const files = normalizeArchivePaths(rawEntries);
  const { entryPath, detectedWasm } = detectEntry(files);
  return { files, entryPath, detectedWasm };
}

export async function parseFolderFiles(
  fileList: FileList,
): Promise<{ files: BundleFile[]; entryPath: string; detectedWasm?: BundleFile }> {
  const rawEntries: { path: string; content: ArrayBuffer }[] = [];
  for (let i = 0; i < fileList.length; i++) {
    const file = fileList[i];
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const content = await file.arrayBuffer();
    rawEntries.push({ path: rel, content });
  }
  const files = normalizeArchivePaths(rawEntries);
  const { entryPath, detectedWasm } = detectEntry(files);
  return { files, entryPath, detectedWasm };
}

function resolveRelativePath(baseDir: string, rel: string): string {
  if (!rel || /^(https?:|data:|blob:|mailto:|#|\/\/)/i.test(rel)) {
    return rel;
  }
  const cleanRel = rel.split('#')[0].split('?')[0].replace(/^\.\//, '').replace(/^\/+/, '');
  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const relParts = cleanRel.split('/').filter(Boolean);
  const stack = [...baseParts];
  for (const part of relParts) {
    if (part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

const BRIDGE_SCRIPT = `<script>
(function(){
  if (window.__appdeckBridge) return;
  window.__appdeckBridge = true;
  const send = (level, args) => {
    try {
      const msg = Array.from(args).map(a => {
        if (typeof a === 'string') return a;
        try { return JSON.stringify(a); } catch { return String(a); }
      }).join(' ');
      window.parent.postMessage({ type: 'APPDECK_CONSOLE', level, message: msg }, '*');
    } catch {}
  };
  ['log','info','warn','error'].forEach(lvl => {
    const orig = console[lvl];
    console[lvl] = function(...args) {
      send(lvl, args);
      return orig.apply(console, args);
    };
  });
  window.addEventListener('error', (e) => {
    send('error', [e.message + (e.filename ? ' (' + e.filename + ':' + e.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', (e) => {
    send('error', ['Promise rechazada: ' + (e.reason?.message || String(e.reason))]);
  });
})();
</script>`;

export function injectConsoleBridge(html: string): string {
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${BRIDGE_SCRIPT}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${BRIDGE_SCRIPT}</head>`);
  }
  return `${BRIDGE_SCRIPT}\n${html}`;
}

export function buildRunnableHtmlFromBundle(
  files: BundleFile[],
  entryPath: string,
): { html: string; revoke: () => void } {
  const urlMap = new Map<string, string>();
  const createdUrls: string[] = [];

  // First pass: rewrite CSS files so url(...) resolves inside CSS too
  const entryDir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/')) : '';

  for (const file of files) {
    const blob = new Blob([file.content], { type: file.mimeType });
    const url = URL.createObjectURL(blob);
    urlMap.set(file.path, url);
    urlMap.set(file.path.toLowerCase(), url);
    createdUrls.push(url);
  }

  // Second pass: if there are CSS files, rewrite relative url(...) inside them
  for (const file of files) {
    if (file.mimeType === 'text/css') {
      const cssText = new TextDecoder().decode(file.content);
      const cssDir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
      const rewrittenCss = cssText.replace(/url\((['"]?)([^'")]+)\1\)/g, (full, q, ref) => {
        const resolved = resolveRelativePath(cssDir, ref.trim());
        const mapped = urlMap.get(resolved) || urlMap.get(resolved.toLowerCase());
        return mapped ? `url(${q}${mapped}${q})` : full;
      });
      const oldUrl = urlMap.get(file.path);
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      const newUrl = URL.createObjectURL(new Blob([rewrittenCss], { type: 'text/css' }));
      urlMap.set(file.path, newUrl);
      urlMap.set(file.path.toLowerCase(), newUrl);
      createdUrls.push(newUrl);
    }
  }

  const entryFile =
    files.find((f) => f.path === entryPath) ||
    files.find((f) => f.path.toLowerCase() === entryPath.toLowerCase());

  if (!entryFile) {
    return {
      html: '<html><body><p>Archivo de entrada no encontrado.</p></body></html>',
      revoke: () => createdUrls.forEach((u) => URL.revokeObjectURL(u)),
    };
  }

  let html = new TextDecoder().decode(entryFile.content);

  // Rewrite src="..." and href="..." attributes
  html = html.replace(/(src|href|poster|data)=["']([^"']+)["']/gi, (full, attr, ref) => {
    const resolved = resolveRelativePath(entryDir, ref.trim());
    const mapped = urlMap.get(resolved) || urlMap.get(resolved.toLowerCase());
    return mapped ? `${attr}="${mapped}"` : full;
  });

  // Inject virtual fetch interceptor + console bridge so relative fetch('./app.wasm') works
  const serializableMap: Record<string, string> = {};
  urlMap.forEach((blobUrl, key) => {
    serializableMap[key] = blobUrl;
  });

  const fetchInterceptor = `<script>
(function(){
  const __map = ${JSON.stringify(serializableMap)};
  const __origFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    if (typeof input === 'string' && !/^(https?:|data:|blob:)/i.test(input)) {
      const clean = input.split('?')[0].split('#')[0].replace(/^\\.\\//, '').replace(/^\\/+/, '');
      if (__map[clean]) return __origFetch(__map[clean], init);
      if (__map[clean.toLowerCase()]) return __origFetch(__map[clean.toLowerCase()], init);
    }
    return __origFetch(input, init);
  };
})();
</script>`;

  html = injectConsoleBridge(html);
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${fetchInterceptor}`);
  } else {
    html = `${fetchInterceptor}\n${html}`;
  }

  return {
    html,
    revoke: () => {
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}
