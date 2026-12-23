import { NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { ensureCurrentMonth } from "@/lib/months";

// Creates this month's content folder when a new month starts.
export const POST = handler(async () => NextResponse.json(await ensureCurrentMonth()));
