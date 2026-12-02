"use server";

import { cookies } from "next/headers";
import { refresh } from "next/cache";
import { SESSION_COOKIE, validToken } from "@/lib/auth/session";
import { okKey, savePlaced } from "@/lib/today/placed";

// The Placed button on Today. A write, so it needs this device unlocked, the
// same signed cookie the survivor saves use (proxy.ts covers API routes only;
// a server action posts to the page, so the check lives here).

export async function markPlaced(key: string, on: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!okKey(key) || typeof on !== "boolean") return { ok: false, error: "That bet couldn't be read." };
  const unlocked =
    (process.env.NODE_ENV === "development" && !process.env.HH_SESSION_SECRET) ||
    (await validToken(process.env.HH_SESSION_SECRET, (await cookies()).get(SESSION_COOKIE)?.value));
  if (!unlocked) return { ok: false, error: "Unlock this device first (/unlock)." };
  try {
    await savePlaced(key, on);
  } catch (e) {
    console.error("[today] placed save:", e);
    return { ok: false, error: "Couldn't save. Try again." };
  }
  refresh();
  return { ok: true };
}
