# Guía para desplegar Tokqen Launcher en Render (100% gratis)

Ya incluye `render.yaml` y `.node-version` (`22.23.5`) listos para subir a Render.

## Pasos en Render
1. Sube el código (puedes descargarlo desde el botón **Código fuente** de la esquina) a un repositorio de GitHub.
2. En **Render -> New + -> Web Service**, conecta tu repo:
   - **Build Command:** `npm install --legacy-peer-deps && npm run build`
   - **Start Command:** `NODE_ENV=production node --experimental-strip-types server.ts`
   - **Environment Variable (opcional):** `ADMIN_EXPORT_PASSWORD` con tu contraseña de descarga de código.
3. **Paso obligatorio para tu botón Acceso Admin (Google):**
   - Copia tu URL de Render (ej. `tokqen-launcher.onrender.com`).
   - Ve a **Firebase Console -> Authentication -> Settings -> Authorized domains -> Add domain** y pega tu dominio de Render. Sin esto, Google Auth bloqueará el login desde tu dominio `.onrender.com`.

## Conectar GitHub Releases directo al botón de subida (0 €, sin tarjeta y permanente)
En Render Free el disco local se borra al reiniciar o dormirse. Si conectas GitHub Releases, cada `.exe`, `.apk`, `.zip` o `.wasm` que subas como Administrador desde Tokqen Launcher se guarda automáticamente en un Release de GitHub (0 € reales y descarga directa para todos):

1. En GitHub, ve a **Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens -> Generate new token**:
   - Selecciona tu repositorio público (por ejemplo `tu-usuario/tokqen-assets` o el mismo repo del launcher).
   - En **Repository permissions -> Contents**, pon **Read and write**.
2. En **Render -> Environment**, añade estas 2 variables:
   - `GITHUB_TOKEN` = el token que generaste.
   - `GITHUB_ASSETS_REPO` = `tu-usuario/tu-repo`
   - *(Opcional)* `GITHUB_ASSETS_TAG` = `tokqen-assets` (ya viene por defecto).
3. Guarda cambios y deja que Render reinicie. Desde ese momento, al subir cualquier binario desde el modal de **Añadir aplicación**, irá directo a GitHub Releases y funcionará incluso si Render se duerme o reinicia.
