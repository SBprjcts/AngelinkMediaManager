# Angelink Media Manager

A private, pink web app for the Angelink team: browse the Angelink Google Drive, upload and organise content, and (coming next) make new Instagram and TikTok content with an AI chat and a simple video editor.

## Features

- Google sign-in, limited to the emails in `ALLOWED_EMAILS`
- Library that mirrors the Drive live (no hard-coded folders), with breadcrumbs
- Smart views: Recent, Videos, Photos, Docs, and search
- Photo, video and Google Doc viewer
- Upload (drag and drop or picker), straight from the browser to Drive in chunks, so 4K files work
- New folder, rename, move to trash (never a permanent delete)
- Automatic monthly folder: when a new month starts, "Uploaded Content - <Mon YYYY>" is created with the same subfolders as the previous month
- Works on phone (bottom tabs) and computer (sidebar)
- **Catalogue**: Gemini describes every photo and video (sampled frames), stored as `_angelink-catalogue.json` in the Drive
- **Studio**: a Gemini chat that knows the Drive and builds videos with tools (search, look at, analyse style, read captions docs, create and update edits)
- **Editor**: clips with trims and order, photos with slow zoom, text layers (TikTok, Instagram and Angelink fonts, size, colour, box, outline, timing, animation, drag to move), formats, fades, filters, clip sound and music from the Drive, undo/redo
- **Save to Drive**: renders in the browser (MP4 in Chrome and Safari), uploads to this month's platform folder and adds the caption to that folder's captions doc

## Setup

### 1. Google Cloud (about 10 minutes, as saif.buheis@gmail.com)

1. Go to https://console.cloud.google.com and create a project called "Angelink Media Manager".
2. **APIs & Services → Library**: enable **Google Drive API** and **Google Docs API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - App name "Angelink Media Manager", user type **External**, your email as support and developer contact.
   - Data access / scopes: add `.../auth/drive` and `.../auth/documents`.
   - Audience: add both emails as test users, then **Publish app** (so sign-ins don't expire every 7 days). Google will show an "unverified app" warning on first sign-in; click *Advanced → Go to Angelink Media Manager*.
4. **Credentials → Create credentials → OAuth client ID → Web application**:
   - Authorized redirect URIs: `https://<your-vercel-domain>/api/auth/callback` and `http://localhost:3000/api/auth/callback`.
   - Copy the client ID and secret.

### 2. Gemini key (for Studio)

Create a free key at https://aistudio.google.com/apikey.

### 3. Vercel

1. Import this GitHub repo at https://vercel.com/new.
2. Add the environment variables from `.env.example`:
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
   - `SESSION_SECRET` (any long random string, 32+ characters)
   - `DRIVE_ROOT_ID` (the "Angelink Socials" folder ID)
   - `ALLOWED_EMAILS` (comma-separated)
   - `GEMINI_API_KEY`
3. Deploy, then add the deployed URL's callback to the Google OAuth client (step 1.4).

## Local development

```bash
cp .env.example .env.local   # fill in the values
npm install
npm run dev                  # http://localhost:3000
```

## How it works

- **Sign-in**: Google OAuth; the tokens are kept in an encrypted, http-only cookie (no database). The server refreshes the Drive token when needed.
- **Drive**: API routes under `app/api/drive/*` call the Drive API as the signed-in user. Every route checks the file is inside `DRIVE_ROOT_ID`.
- **Uploads**: the server only opens a resumable upload session; the browser sends the bytes straight to Google (`lib/upload.ts`).
- **Monthly folders**: `lib/months.ts` reads the naming pattern of the latest month folder and creates the next one.

## Models

`GEMINI_MODEL` (default `gemini-3.8-flash`) runs the chat; `GEMINI_FAST_MODEL` (default `gemini-3.5-flash-lite`) describes files and watches videos. Change them in Vercel if Google renames models.
