# Security Specification — Tokqen Launcher (Phase 0 TDD)

## 1. Data Invariants
1. **Public Catalog Integrity (`/apps/{appId}`)**:
   - Any visitor (authenticated or anonymous guest) may read (`/apps` `get` and bounded `list` with `request.query.limit <= 100`) non-PII catalog documents so everyone opening the hosted URL sees published apps immediately.
   - Only a verified administrator (`request.auth.token.email_verified == true` AND either `request.auth.token.email == 'sargames12@gmail.com'` or an existing `/admins/{uid}` record) may `create`, `update`, or `delete` documents in `/apps/{appId}`.
   - Document ID `{appId}` MUST match `^[a-zA-Z0-9_-]{1,128}$` and equal `request.resource.data.id`.
   - `authorUid` MUST equal `request.auth.uid` on create and remain immutable on update.
   - `createdAt` MUST equal `request.time` on create and remain immutable on update; `updatedAt` MUST equal `request.time` on both create and update.
   - No PII (email, phone, address) is stored in `/apps/{appId}`.
   - Every string, array, and nested artifact is strictly bounded (`name <= 100`, `description <= 500`, `htmlContent <= 400000`, `wasmBinaryBase64 <= 700000`, `bundleFiles.size() <= 40`, `version.size() <= 32`, `versionNotes.size() <= 500`, `versionHistory.size() <= 20`) to prevent 1 MiB overflow or Denial-of-Wallet attacks.
   - Strict key allowlisting via `keys().hasAll(...)` + `keys().hasOnly(...)` on create and `diff(existing()).affectedKeys().hasOnly(...)` on update eliminates shadow fields.
2. **Admin Registry (`/admins/{adminId}`)**:
   - Only readable (`get`) by the matching verified user (`request.auth.uid == adminId`).
   - `list`, `create`, `update`, `delete` are completely denied from client SDKs to prevent privilege escalation.
3. **Default Deny Safety Net**:
   - Global `match /{document=**} { allow read, write: if false; }` blocks all unlisted paths.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Create**: Guest (`auth == null`) attempts to `create` `/apps/evil-app` -> `PERMISSION_DENIED`.
2. **Non-Admin Verified User Create**: Signed-in user `other@example.com` (`email_verified: true`) attempts to `create` `/apps/hijack-app` -> `PERMISSION_DENIED`.
3. **Spoofed Admin Unverified Email**: User with `email: 'sargames12@gmail.com'` and `email_verified: false` attempts to `create` `/apps/spoof-app` -> `PERMISSION_DENIED`.
4. **Ghost / Shadow Field Injection on Create**: Admin attempts to `create` `/apps/app-1` with extra key `isOfficial: true` -> `PERMISSION_DENIED`.
5. **Shadow Update / AffectedKeys Bypass**: Admin attempts to `update` `/apps/app-1` including unapproved key `authorUid: 'someone-else'` -> `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: Admin attempts to `create` `/apps/app-1` with forged `createdAt: new Date(0)` instead of server `request.time` -> `PERMISSION_DENIED`.
7. **Immutable `createdAt` Mutation on Update**: Admin attempts to `update` `/apps/app-1` changing `createdAt` -> `PERMISSION_DENIED`.
8. **ID Poisoning (Path/Body Mismatch or Oversized ID)**: Admin attempts to `create` `/apps/bad$id` or mismatched `id: 'other'` -> `PERMISSION_DENIED`.
9. **Oversized String / Resource Poisoning**: Admin attempts to `create` `/apps/app-big` with `name` of 500 chars or `htmlContent` > 400,000 chars -> `PERMISSION_DENIED`.
10. **Invalid Runtime Enum / Value Poisoning**: Admin attempts to `create` `/apps/app-enum` with `runtime: 'exe_hack'` -> `PERMISSION_DENIED`.
11. **Unbounded Array Poisoning**: Admin attempts to `create` `/apps/app-list` with `bundleFiles` containing > 40 entries or malformed element type -> `PERMISSION_DENIED`.
12. **Self-Assigned Admin Escalation**: Non-admin authenticated user attempts to `create` `/admins/{theirUid}` -> `PERMISSION_DENIED`.
