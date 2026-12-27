import { NextResponse } from "next/server";
import prisma from "@/lib/db";

// Supabase pauses Free-plan projects after about 7 days of low database
// activity. Vercel Cron (vercel.json) calls this four times a day; each call
// adds a heartbeat row and deletes the ones older than a week.
//
// Four paths instead of one schedule: Vercel's Hobby plan runs each cron job
// at most once per day, and Supabase asks for "a few" requests per day.
//
// Safe to be public: it takes no input that reaches the database, returns no
// data, and writes at most once per MIN_GAP_MS however often it is called. If
// CRON_SECRET is set in Vercel, only Vercel Cron can call it.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const SLOTS = ["1", "2", "3", "4"];
const MIN_GAP_MS = 60 * 60 * 1000;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const ATTEMPTS = 3;

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function beat(slot: string) {
  const now = Date.now();
  const last = await prisma.keepAlive.findFirst({ orderBy: { at: "desc" }, select: { at: true } });
  if (last && now - last.at.getTime() < MIN_GAP_MS) return false;

  await prisma.keepAlive.create({ data: { source: `cron-${slot}` } });
  await prisma.keepAlive.deleteMany({ where: { at: { lt: new Date(now - KEEP_MS) } } });
  return true;
}

export async function GET(request: Request, { params }: { params: Promise<{ slot: string }> }) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return json({ ok: false }, 401);
  }

  const { slot } = await params;
  if (!SLOTS.includes(slot)) return json({ ok: false }, 404);

  // Cron jobs are not retried by Vercel, so ride out a brief connection drop.
  for (let attempt = 1; ; attempt++) {
    try {
      return json({ ok: true, wrote: await beat(slot) });
    } catch (err) {
      if (attempt >= ATTEMPTS) {
        console.error("[keepalive] database unreachable:", err);
        return json({ ok: false }, 503);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}
