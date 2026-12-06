import "server-only";
import webpush from "web-push";
import { prisma } from "@/lib/prisma";

/**
 * Phone notifications (Web Push). Keys are created once and kept in the database,
 * so nothing has to be set up in Vercel. Sending never throws: a phone that cannot
 * be reached must not stop the teacher's work.
 */

const SUBJECT = "https://moonshometuitionsystem.vercel.app";

async function vapidKeys() {
  const s = await prisma.appSetting.findUnique({ where: { id: 1 }, select: { vapidPublicKey: true, vapidPrivateKey: true } });
  if (s?.vapidPublicKey && s.vapidPrivateKey) return { publicKey: s.vapidPublicKey, privateKey: s.vapidPrivateKey };
  const keys = webpush.generateVAPIDKeys();
  // Only fills the keys in if nobody else did in the meantime.
  await prisma.appSetting.upsert({
    where: { id: 1 },
    create: { id: 1, vapidPublicKey: keys.publicKey, vapidPrivateKey: keys.privateKey },
    update: {},
  });
  await prisma.appSetting.updateMany({
    where: { id: 1, vapidPublicKey: null },
    data: { vapidPublicKey: keys.publicKey, vapidPrivateKey: keys.privateKey },
  });
  const saved = await prisma.appSetting.findUniqueOrThrow({ where: { id: 1 }, select: { vapidPublicKey: true, vapidPrivateKey: true } });
  return { publicKey: saved.vapidPublicKey!, privateKey: saved.vapidPrivateKey! };
}

/** Public key the browser needs to subscribe. */
export async function pushPublicKey() {
  return (await vapidKeys()).publicKey;
}

export type PushMessage = { title: string; body: string; url?: string; tag?: string };

/**
 * Sends a phone notification to every device of these parents.
 * Returns how many parents had at least one device that accepted it.
 */
export async function sendPushToParents(parentIds: string[], message: PushMessage): Promise<number> {
  const ids = [...new Set(parentIds)];
  if (ids.length === 0) return 0;
  try {
    const subs = await prisma.pushSubscription.findMany({ where: { parentId: { in: ids }, parent: { isActive: true } } });
    if (subs.length === 0) return 0;
    const { publicKey, privateKey } = await vapidKeys();
    const payload = JSON.stringify({ title: message.title, body: message.body, url: message.url ?? "/ibu-bapa/notifikasi", tag: message.tag });
    const reached = new Set<string>();
    const gone: string[] = [];
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
            vapidDetails: { subject: SUBJECT, publicKey, privateKey },
            TTL: 60 * 60 * 24,
            urgency: "high",
          });
          reached.add(s.parentId);
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          // 404/410: the phone turned notifications off or the browser was reset.
          if (status === 404 || status === 410) gone.push(s.id);
          else console.error("push failed", status ?? error);
        }
      }),
    );
    if (gone.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } });
    if (reached.size) {
      await prisma.pushSubscription.updateMany({
        where: { parentId: { in: [...reached] }, id: { notIn: gone } },
        data: { lastUsedAt: new Date() },
      });
    }
    return reached.size;
  } catch (error) {
    console.error("push send failed", error);
    return 0;
  }
}

export type NewNotice = { parentId: string; title: string; body: string; link?: string; dedupeKey?: string };

/**
 * The one way to tell parents something: saves the in-app notification AND sends it
 * to their phones. Notices with a dedupeKey that was already used are skipped.
 * Returns { saved, pushed } counts of parents.
 */
export async function notifyParents(notices: NewNotice[]): Promise<{ saved: number; pushed: number }> {
  let list = notices;
  const keys = list.map((n) => n.dedupeKey).filter((k): k is string => Boolean(k));
  if (keys.length) {
    const used = new Set((await prisma.notification.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } })).map((n) => n.dedupeKey));
    list = list.filter((n) => !n.dedupeKey || !used.has(n.dedupeKey));
  }
  if (list.length === 0) return { saved: 0, pushed: 0 };
  await prisma.notification.createMany({
    data: list.map((n) => ({ parentId: n.parentId, title: n.title.slice(0, 120), body: n.body.slice(0, 600), link: n.link ?? null, dedupeKey: n.dedupeKey ?? null })),
    skipDuplicates: true,
  });
  // Same message for everyone → one push call; otherwise one per parent.
  let pushed = 0;
  const groups = new Map<string, NewNotice[]>();
  for (const n of list) {
    const k = `${n.title}\u0000${n.body}\u0000${n.link ?? ""}`;
    groups.set(k, [...(groups.get(k) ?? []), n]);
  }
  for (const group of groups.values()) {
    const first = group[0];
    pushed += await sendPushToParents(
      group.map((n) => n.parentId),
      { title: first.title, body: first.body, url: first.link },
    );
  }
  return { saved: list.length, pushed };
}
