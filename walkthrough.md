# Security Summary

**Athzu** is built with defense-in-depth protections across browser storage, API authentication, network routing, file-system sandboxing, and HTTP response headers:

- **Zero Secrets in Browser Storage**: Author passcodes and session tokens are never written to `localStorage` or `sessionStorage`. When Author mode is unlocked, the server verifies the passcode with a constant-time SHA-256 digest check (`crypto.timingSafeEqual`) and issues a short-lived HMAC-SHA256 token bound to the signed-in user's ID, stored strictly in JavaScript memory.
- **Brute-Force & API Rate Limiting**: Failed Author passcode attempts are throttled (5 failures per 10-minute window return HTTP 429 with `Retry-After`), alongside a general per-IP rate limit on `/api` endpoints.
- **Verified Identity & Server-Side Access Checks**: Every interactive `/api/*` endpoint verifies Firebase ID tokens via Firebase Admin (`requireAuth`), enforces verified email accounts, and gates Author endpoints behind Maker email verification or valid UID-bound HMAC Author tokens (`requireMaker`).
- **SSRF Protection on Local Model Routing**: User-configured `ollamaUrl` values are strictly validated (`sanitizeOllamaUrl`) to permit only `http://` or `https://` URLs targeting local loopback addresses (`127.0.0.1`, `localhost`, `::1`) without embedded credentials, blocking internal cloud metadata or LAN scanning requests on both configuration updates and model calls.
- **Symlink-Safe Workspace Sandboxing & Scrubbed Execution**: All Developer workspace file reads, writes, and command executions are confined to per-user `athz_workspace/{uid}` directories. Path resolution (`resolveSandboxedPath`) rejects null bytes, traversal sequences, sensitive system files, and external symbolic links via `fs.realpathSync`, while child processes (`runApprovedWorkspaceCommand`) run with scrubbed environment variables so server secrets cannot leak.
- **Hardened HTTP Headers & Safe Links**: Express disables `X-Powered-By` and enforces `Content-Security-Policy` (no `'unsafe-inline'` scripts in production, strict `frame-ancestors` for preview embedding), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy: same-origin-allow-popups`. Rendered Markdown links and web grounding citations restrict links to `http:` and `https:` schemes.
- **Firestore Rule Isolation**: Cloud Firestore enforces strict default-deny rules, owner-UID document scoping (`request.auth.uid == userId`), immutable Guardian audit logs, and Maker-only access for user directory management and header broadcasts.

## PoC Verification

All checks were executed directly against the running server on `http://127.0.0.1:3000` and server security modules:

1. **Unauthenticated Access Rejection**:
   - `GET /api/bootstrap` -> `401 Unauthorized`
   - `POST /api/author/verify` -> `401 Unauthorized`
   - `PUT /api/settings/privacy` -> `401 Unauthorized`
   - `DELETE /api/author/users/test_uid` -> `401 Unauthorized`
2. **HTTP Security Headers Verified (`GET /api/health` -> `200 OK`)**:
   - Confirmed presence of `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Content-Security-Policy`, and absence of `X-Powered-By`.
3. **SSRF, Token Forgery, Timing & Symlink Sandbox Assertions (`npx tsx -e ...`)**:
   - Confirmed `sanitizeOllamaUrl('http://169.254.169.254/latest/meta-data/')` and credentialed URLs throw validation errors while `http://127.0.0.1:11434/` normalizes cleanly.
   - Confirmed `verifyAuthorToken` accepts valid UID-bound HMAC tokens and rejects tokens presented under a different UID or altered signatures.
   - Confirmed `resolveSandboxedPath` rejects `../../etc/passwd`, null-byte paths, and symlinks pointing outside the per-user sandbox (`/etc`), exiting cleanly (`SECURITY_ASSERTIONS_PASSED`).
4. **Installable PWA Build & Assets**:
   - `npm run build` compiled `dist/manifest.webmanifest` (`display: standalone`, `short_name: Athzu`), `dist/sw.js` (24 precached entries), and `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, and `apple-touch-icon.png`.
   - `GET /manifest.webmanifest` and `GET /pwa-192x192.png` both returned `200 OK`.
5. **Dependency Vulnerability Audit**:
   - `bun audit` ran read-only; no runtime exploitable vulnerabilities were found in application code paths (remaining findings were transitive build/lint tooling packages such as `glob`/`minimatch` and unused mTLS configuration in `@grpc/grpc-js`).
