# ATT Upload Approval System

A GitHub Pages-compatible public upload request page plus a private Google-sign-in admin page. A trusted Firebase Functions backend approves requests, reserves a daily quota, issues a short-lived Google Cloud Storage signed upload URL, and records completed uploads.

Administrator account configured for deployment: `miscmacha@gmail.com`.

## Important architecture/security notes

- Public visitors cannot write directly through Firebase Storage SDK rules.
- Public visitors submit metadata only. The owner approves from `/admin.html`.
- The backend issues a short-lived V4 signed PUT URL only after approval and quota reservation.
- Daily quota is 5 GiB of approved/reserved upload bytes per UTC day. It is not a hard cap on total cloud spend.
- Maximum file size is 100 MiB.
- Files are stored under `uploads/YYYY-MM-DD/`.
- Public read/list/update/delete via Firebase client SDK is denied.
- The admin dashboard requires a verified Google account whose email matches the configured `ADMIN_EMAIL`.
- The public request token is a bearer secret held in the visitor's browser session; do not share it.
- Signed URLs are bearer credentials valid for 15 minutes. Anyone who obtains one can use it until it expires.
- This project is a starter implementation. Test thoroughly before public use. Add App Check, abuse monitoring, cleanup of expired pending requests/reservations, and operational alerts before wide distribution.

## Prerequisites

1. Firebase project upgraded to Blaze.
2. Cloud Storage bucket created in Mumbai (`asia-south1`) if the console offers it.
3. Firestore database created in Native mode.
4. Google Authentication provider enabled.
5. Cloud Functions deployment requires billing and a Node.js 20 runtime.
6. Firebase CLI installed locally (`npm install -g firebase-tools`).

## 1. Set project configuration

Copy `.firebaserc.example` to `.firebaserc` and replace the project ID. `.firebaserc` is gitignored.

Set Firebase web config in BOTH `public/app.js` and `public/admin.js`.

Set the backend parameters during deployment:
- `ADMIN_EMAIL=miscmacha@gmail.com`
- `BUCKET_NAME=YOUR_EXACT_STORAGE_BUCKET_NAME` (copy from Firebase Storage page; often ends in `.firebasestorage.app`)

## 2. Configure Firebase

- Authentication > Sign-in method > enable Google.
- Authentication > Settings > Authorized domains: add your GitHub Pages hostname, e.g. `YOUR-USERNAME.github.io`.
- Create Firestore database in Native mode.
- Storage > Rules: publish `storage.rules`.
- Firestore > Rules: publish `firestore.rules`.

## 3. Grant signed-URL permissions

The Functions runtime service account must be able to sign blobs for V4 signed URLs. In Google Cloud IAM, grant the runtime service account `roles/iam.serviceAccountTokenCreator` on the service account used for signing (often the project's Compute default service account or the Functions runtime service account, depending on deployment configuration). Also ensure the runtime identity has object create permission on the bucket (for example `roles/storage.objectCreator`). Do not download or commit a service-account key.

If signed URL generation fails, inspect the Cloud Functions logs and IAM service-account configuration.

## 4. Deploy Functions

From the project root:

```bash
firebase login
firebase use --add
cd functions
npm install
cd ..
firebase deploy --only firestore:rules,storage,functions
```

The first deployment prompts for `ADMIN_EMAIL` and `BUCKET_NAME` parameters. Enter the exact values. Keep them out of source control if you prefer to configure them through Firebase Functions parameter management.

## 5. Configure bucket CORS for browser uploads

Edit `cors.json` and replace `https://YOUR-USERNAME.github.io` with your exact GitHub Pages origin (for a project site this is typically `https://YOUR-USERNAME.github.io`; the repository path is not part of the origin). Apply it using Google Cloud CLI:

```bash
gcloud storage buckets update gs://YOUR_EXACT_BUCKET_NAME --cors-file=cors.json
```

The bucket's CORS policy must allow PUT from your GitHub Pages origin or the browser will block signed URL uploads.

## 6. Deploy website to GitHub Pages

A GitHub Actions workflow is included at `.github/workflows/pages.yml` and publishes the `public/` directory.

1. Push the entire project to your GitHub repository's `main` branch.
2. In GitHub repository Settings > Pages, set **Build and deployment** source to **GitHub Actions**.
3. The workflow will deploy `public/` on pushes that change it. You can also run it manually from Actions.
4. Your public page is the GitHub Pages URL; the admin dashboard is the same URL followed by `/admin.html`.

Alternatively, use Firebase Hosting. The included `firebase.json` serves the `public/` directory.

## 7. Important testing

## 7. Important testing

1. Sign into `/admin.html` as `miscmacha@gmail.com`.
2. Submit a small test file from a separate browser/device.
3. Approve it in admin.
4. Verify the visitor upload completes and object appears in Storage.
5. Verify a second account cannot open admin functions.
6. Verify a request larger than 100 MiB is rejected.
7. Verify approving a request that exceeds remaining daily quota is rejected.

## Known hardening tasks before broad public sharing

This starter should be hardened further before production: add rate limiting / App Check enforcement on public callable functions, a scheduled cleanup function for expired pending requests and stale reservations, robust upload failure reconciliation (including deleting incomplete/abandoned objects and releasing quota), and a stronger notification/refresh experience. The quota is per UTC day. Budget alerts are notifications, not spending caps.
