# Security Specification: ENER STRYX Multi-Source Theft & Overuse Detection

## 1. Access Control & Custom Claims
- **Admins**: Must hold a verified Firebase Auth ID token with custom claim `admin == true`. Checked on login, on session restore (`onAuthStateChanged` + `getIdTokenResult(true)`), before privileged client writes, and enforced server-side in `firestore.rules`. Never derived from `localStorage`.
- **Consumers**: Must hold a verified Firebase Auth account carrying a valid `meterId` custom claim (`^[a-zA-Z0-9_\-]{1,128}$`). Legacy Meter ID + PIN login is removed.
- **Authorization Matrix (`firestore.rules`)**:
  - Default deny catch-all (`match /{document=**} { allow read, write: if false; }`).
  - `/meters/{meterId}`: Admins read/write all; consumers can `get` only their own `request.auth.token.meterId` document (no `list`, no writes).
  - `/incidents/{incidentId}`: Admins read/write all; consumers can `get`/`list` only incidents where `resource.data.meterId == request.auth.token.meterId` (no writes).
  - `/transformers/{transformerId}`, `/admins/{adminId}`, `/auth_sessions/{sessionId}`, `/test/{docId}`: Admins only (except `/test/{docId}` is read-only for admins).
  - Unauthenticated users or authenticated users without `admin == true` or a valid `meterId` claim receive no access to any collection.

## 2. Data Invariants
- **Meters (`/meters/{meterId}`)**: Strict `hasAll`/`hasOnly` keys, `id == meterId`, `^[a-zA-Z0-9_\-]+$`, bounded string lengths, non-negative numbers, valid enums for `classification`, `consumerType`, `occupancyStatus`, and `tamperState`.
- **Incidents (`/incidents/{incidentId}`)**: Strict `hasAll`/`hasOnly` keys, `id == incidentId`, non-empty `meterId`, bounded string lengths, valid enums for `type`, `severity`, and `status`.
- **Transformers (`/transformers/{transformerId}`)**: Strict `hasAll`/`hasOnly` keys, `id == transformerId`, non-negative `capacityKva`/`currentLoadKw`, valid `status`.
- **Auth Sessions (`/auth_sessions/{sessionId}`)**: Admins only, strict `hasAll`/`hasOnly` keys, `firebaseUid` required and bound to `request.auth.uid` on create and immutable on update.

## 3. Additional Hardening
- **CSV Exports**: Shared `escapeCsvCell` / `downloadSafeCsv` helper prefixes values beginning with `=`, `+`, `-`, `@`, tab, or carriage return (including after leading whitespace) with a single quote to prevent formula injection, and applies RFC 4180 quoting.
- **No Automatic Seeding / Non-Admin Writes**: Client startup never seeds Firestore. Dataset switching, resets, meter creation, incident updates, and simulation telemetry writes are restricted to verified `admin == true` users.
- **Android APK Signing**: `.github/workflows/build-android-apk.yml` has no default keystore passwords or self-signed fallback; the build fails if any required signing secret is missing.
