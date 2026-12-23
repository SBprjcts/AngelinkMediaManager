import "server-only";
import { NextResponse } from "next/server";
import { AuthError, readSession } from "./session";
import { DriveError } from "./drive";

// Wraps an API handler: checks sign-in and turns errors into JSON responses.
export function handler<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      if (!(await readSession())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
      return await fn(...args);
    } catch (e) {
      if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: 401 });
      if (e instanceof DriveError) return NextResponse.json({ error: e.message }, { status: e.status });
      console.error(e);
      return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
    }
  };
}
