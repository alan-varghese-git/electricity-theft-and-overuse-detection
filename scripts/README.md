# Local Firebase Admin Script

`admin-claims-and-seed.ts` sets Firebase Auth custom claims (`admin: true` or `meterId`) and seeds Firestore datasets (`us_cities`, `sgcc`, `default`) from your local machine.

**Never commit a service account JSON key to this repository.** Keep it outside the project directory (for example `~/secrets/firebase-key.json`).

## Prerequisites

1. Download a service account key from **Firebase Console -> Project Settings -> Service accounts -> Generate new private key** and save it outside this repo.
2. Install `firebase-admin` without adding it to the browser app's `package.json`:
   ```bash
   npm install --no-save firebase-admin
   ```
3. Export the key path in your terminal:
   - macOS/Linux:
     ```bash
     export GOOGLE_APPLICATION_CREDENTIALS="$HOME/secrets/firebase-key.json"
     ```
   - PowerShell:
     ```powershell
     $env:GOOGLE_APPLICATION_CREDENTIALS="$HOME\secrets\firebase-key.json"
     ```

## Commands

```bash
# 1. Seed Firestore (run once before signing in as admin/consumer)
npx tsx scripts/admin-claims-and-seed.ts seed --dataset us_cities

# 2. Grant admin=true custom claim to an existing admin Auth account
npx tsx scripts/admin-claims-and-seed.ts set-admin --email admin@example.com

# 3. Assign meterId claim to an existing consumer account
npx tsx scripts/admin-claims-and-seed.ts set-consumer --email home1@example.com --meterId US-ATX-101

# 4. Create a consumer account AND assign meterId claim in one step
npx tsx scripts/admin-claims-and-seed.ts set-consumer --email home1@example.com --meterId US-ATX-101 --create --password "StrongPassword123!"

# 5. Revoke custom claims for a user
npx tsx scripts/admin-claims-and-seed.ts clear-claims --email user@example.com
```
