import "server-only";
import { prisma } from "@/lib/prisma";
import { formatLongDate, parseISODate } from "@/lib/dates";
import { formatTime12 } from "@/lib/schedule";
import { notifyParents } from "@/lib/push";
import { RUNNING_SESSION_STATUSES, type SessionStatusValue } from "@/lib/constants";

type SessionInfo = {
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  notes: string | null;
  status: SessionStatusValue;
  subjectIds: string[];
};

/** Statuses parents are told about automatically when a class is set to them. */
export function statusNeedsNotice(status: SessionStatusValue) {
  return status === "CANCELLED" || status === "HOLIDAY" || status === "REPLACEMENT" || status === "EXTRA";
}

/** Active parents of active students in a class (students taking any of its subjects, or everyone if none). */
async function parentsForSubjects(subjectIds: string[]) {
  const links = await prisma.parentStudent.findMany({
    where: {
      parent: { isActive: true },
      student: { isActive: true, ...(subjectIds.length ? { subjects: { some: { subjectId: { in: subjectIds } } } } : {}) },
    },
    select: { parentId: true },
    distinct: ["parentId"],
  });
  return links.map((l) => l.parentId);
}

/**
 * Tells every parent whose child is in this class that it was cancelled / is a holiday /
 * is a replacement or extra class — in the app AND on their phone.
 * Returns how many parents were notified.
 */
export async function notifyParentsAboutSession(s: SessionInfo): Promise<number> {
  if (!statusNeedsNotice(s.status)) return 0;
  const parentIds = await parentsForSubjects(s.subjectIds);
  if (parentIds.length === 0) return 0;

  const when = `${formatLongDate(s.date)}, ${formatTime12(s.startTime)} – ${formatTime12(s.endTime)}`;
  const note = s.notes ? ` Nota: ${s.notes}` : "";
  const message = {
    CANCELLED: { title: "Kelas dibatalkan", body: `Kelas "${s.title}" pada ${when} telah dibatalkan.${note}` },
    HOLIDAY: { title: "Cuti — tiada kelas", body: `Tiada kelas "${s.title}" pada ${formatLongDate(s.date)} (cuti).${note}` },
    REPLACEMENT: { title: "Kelas ganti", body: `Kelas ganti "${s.title}" akan diadakan pada ${when}.${note}` },
    EXTRA: { title: "Kelas tambahan", body: `Kelas tambahan "${s.title}" akan diadakan pada ${when}.${note}` },
  }[s.status as "CANCELLED" | "HOLIDAY" | "REPLACEMENT" | "EXTRA"];

  await notifyParents(parentIds.map((parentId) => ({ parentId, ...message, link: "/ibu-bapa/jadual" })));
  return parentIds.length;
}

/**
 * Morning reminder: "there is class today" to each parent whose child has a class on `date`.
 * Safe to run more than once a day: each parent gets it only once per date.
 */
export async function sendTodayClassReminders(date: string) {
  const sessions = await prisma.tuitionSession.findMany({
    where: { date: parseISODate(date), status: { in: [...RUNNING_SESSION_STATUSES] } },
    orderBy: { startTime: "asc" },
    select: { title: true, startTime: true, endTime: true, subjects: { select: { subjectId: true } } },
  });
  const perParent = new Map<string, string[]>();
  for (const s of sessions) {
    const line = `${s.title} (${formatTime12(s.startTime)} – ${formatTime12(s.endTime)})`;
    for (const parentId of await parentsForSubjects(s.subjects.map((x) => x.subjectId))) {
      perParent.set(parentId, [...(perParent.get(parentId) ?? []), line]);
    }
  }
  const { saved, pushed } = await notifyParents(
    [...perParent.entries()].map(([parentId, lines]) => ({
      parentId,
      title: "Kelas hari ini",
      body: `Ada kelas hari ini, ${formatLongDate(date)}: ${lines.join("; ")}.`,
      link: "/ibu-bapa/jadual",
      dedupeKey: `class-today:${date}:${parentId}`,
    })),
  );
  return { sessions: sessions.length, parents: perParent.size, saved, pushed };
}
