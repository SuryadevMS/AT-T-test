# Minimal Firebase File Upload Website

A static, responsive upload page hosted on GitHub Pages. Files are uploaded directly from the browser to Firebase Storage under `uploads/`.

## Features

- Works on phones, tablets, and desktop browsers
- Any file type
- 100 MB maximum per file (checked in the UI and enforced by Storage rules)
- Upload progress and success/error feedback
- Upload-only public Storage rule: no public read, update, or delete access
- Unique object names to avoid overwriting files

## 1. Create/configure Firebase

1. Open the [Firebase Console](https://console.firebase.google.com/) and select or create a project.
2. Add a **Web app** to the project.
3. Copy the Firebase web app configuration.
4. Create/enable **Cloud Storage** for the project and note the bucket name.
5. In `app.js`, replace the six `PASTE_...` values in `firebaseConfig` with your project's web configuration.

The Firebase web config is intended to be used in browser apps. Do not put service-account JSON, Admin SDK credentials, or private keys in this repository.

## 2. Set Storage security rules

In Firebase Console, open **Storage > Rules**. Replace the rules with the contents of `storage.rules`, then publish.

These rules allow anyone who can reach the bucket to create an object in `uploads/` up to 100 MiB. They do not allow public listing, reading, updating, or deleting.

**Important:** This is an intentionally public upload endpoint. Anyone who discovers the site can upload repeatedly and potentially consume your Storage quota or generate costs. The 100 MB rule is a per-file limit, not a daily quota or rate limit. For a public production service, consider Firebase App Check, monitoring/budget alerts, and an authenticated or server-mediated upload flow if abuse becomes a concern. App Check is additional protection, not a guaranteed cost cap.

## 3. Publish with GitHub Pages

1. Create a new GitHub repository, for example `firebase-file-upload`.
2. Upload `index.html`, `style.css`, `app.js`, and the other project files to the repository root.
3. Commit the changes.
4. In the repository, open **Settings > Pages**.
5. Under **Build and deployment**, choose **Deploy from a branch**.
6. Select branch `main` and folder `/ (root)`, then save.
7. Wait for GitHub Pages to publish. Your site URL will appear in the Pages settings.

No build step is required. The Firebase SDK is loaded from Google's CDN.

## 4. Test

- Open the published URL on your phone and computer.
- Upload a small test file.
- Confirm it appears in Firebase Console > Storage > Files > `uploads`.
- Test a file over 100 MB and confirm the page rejects it.
- Check that an unauthorised public read is not permitted.

## Notes

- The app does not display a file gallery or expose download links.
- The original filename is recorded in custom metadata; the stored object name is made unique.
- `storage.rules` is published manually in Firebase Console; GitHub Pages does not deploy Firebase rules.
- If your Firebase project has an authorised-domain setting for any enabled auth/App Check flows, configure your GitHub Pages domain there as needed.
