import { redirect } from "next/navigation";
import { readSession } from "@/lib/session";

const ERRORS: Record<string, string> = {
  "not-allowed": "That Google account doesn't have access to Angelink Media Manager.",
  signin: "Sign-in didn't finish. Try again.",
};

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await readSession()) redirect("/library");
  const { error } = await searchParams;
  return (
    <main className="login">
      <div className="login-card">
        <div className="brand-mark" aria-hidden>A</div>
        <h1>Angelink Media Manager</h1>
        <p>Your Drive, your content, all in one pink place.</p>
        {error && <div className="login-err" role="alert">{ERRORS[error] || ERRORS.signin}</div>}
        <a className="btn" href="/api/auth/login">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><path fill="#fff" d="M21.35 11.1H12v2.98h5.35c-.23 1.43-1.66 4.2-5.35 4.2-3.22 0-5.85-2.67-5.85-5.96S8.78 6.36 12 6.36c1.83 0 3.06.78 3.76 1.45l2.57-2.47C16.7 3.83 14.56 2.9 12 2.9 6.97 2.9 2.9 6.97 2.9 12s4.07 9.1 9.1 9.1c5.25 0 8.73-3.69 8.73-8.89 0-.6-.07-1.05-.15-1.51z"/></svg>
          Sign in with Google
        </a>
      </div>
    </main>
  );
}
