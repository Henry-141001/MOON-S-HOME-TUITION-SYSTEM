import { todayISO } from "@/lib/dates";
import { sendTodayClassReminders } from "@/lib/notifications";

// GET /api/cron/kelas-hari-ini — run by Vercel Cron every Saturday and Sunday morning.
// Sends "Ada kelas hari ini" to parents whose child has a class today (in the app and on the phone).
// Each parent gets it at most once per day, so an extra call never sends duplicates.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const date = todayISO();
  const result = await sendTodayClassReminders(date);
  return Response.json({ date, ...result });
}
