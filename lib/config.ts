// Server-side configuration, read from environment variables (set in Vercel).
function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export const config = {
  googleClientId: () => req("GOOGLE_CLIENT_ID"),
  googleClientSecret: () => req("GOOGLE_CLIENT_SECRET"),
  // 32+ random characters, used to encrypt the session cookie.
  sessionSecret: () => req("SESSION_SECRET"),
  // The top Drive folder the app shows ("Angelink Socials").
  driveRootId: () => req("DRIVE_ROOT_ID"),
  // Comma-separated list of Google accounts allowed to sign in.
  allowedEmails: () =>
    req("ALLOWED_EMAILS")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  geminiApiKey: () => process.env.GEMINI_API_KEY || "",
};

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/drive",
  // Needed to add captions to the captions Google Docs.
  "https://www.googleapis.com/auth/documents",
];
