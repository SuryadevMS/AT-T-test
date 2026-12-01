# ATT File Upload Website

A static GitHub Pages website that uploads directly from the browser to Firebase Cloud Storage.

## Current design

- Public, unauthenticated direct uploads
- All file types accepted
- 100 MiB maximum per file
- Objects stored under `uploads/`
- Unique object names
- Public read, update and delete disabled
- No gallery or download interface

## Important limitation: no 5 GB/day hard cap

This direct-upload design does **not** enforce a shared 5 GB/day aggregate quota. Firebase Storage rules can validate each upload's path, size and metadata, but they do not provide a shared counter across anonymous visitors. The 5 GB/day figure is only a planning target.

App Check can help reject requests that do not carry valid app attestation, but it is not a rate limiter, quota system, or spending cap. A public endpoint can still be abused. For a hard aggregate daily limit, a trusted backend must reserve/check quota before issuing upload permissions or proxying uploads.

## Configure Firebase

1. In Firebase Console, register a Web app.
2. Copy its Firebase config into `app.js`.
3. Create a Cloud Storage bucket in the intended location (Mumbai: `asia-south1`) if that location is available for your project.
4. In Storage > Rules, publish `storage.rules`.
5. Test with a small file before sharing the website.

Do not put service-account JSON, Admin SDK credentials, or private keys in this repository. Firebase web config is designed for client-side use, but Storage rules are what protect the bucket.

## Enable App Check (recommended)

1. In Firebase Console, open Security > App Check.
2. Register the web app with a supported web provider (follow the current Firebase console instructions).
3. Add the provider's site key and initialize App Check in `app.js` before using Storage.
4. First monitor App Check metrics. Only enforce Cloud Storage after verifying legitimate uploads are passing.
5. Remember: App Check does not impose the 5 GB/day quota.

## GitHub Pages

1. Upload `index.html`, `style.css`, `app.js`, and `storage.rules` to the repository root.
2. Open repository Settings > Pages.
3. Choose Deploy from a branch, branch `main`, folder `/ (root)`, then Save.
4. Wait for the Pages URL to appear.

`storage.rules` must be published in Firebase Console; GitHub Pages does not deploy Firebase rules.

## Billing protection

- Set a Google Cloud budget and email alerts.
- Alerts are notifications, not automatic spending limits.
- Monitor Storage usage and unusual upload activity.
- Avoid sharing the public link widely until App Check is configured and tested.
- A true hard daily quota requires a trusted backend; direct client uploads alone cannot guarantee it.
