"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { fail, formObject, handleError, isoDate, ok, optionalText, parse, text } from "@/lib/action";
import { formatDate, isValidISODate, parseISODate, toISODate } from "@/lib/dates";
import { adminActor, logActivity } from "@/lib/activity";
import type { ActionState } from "@/lib/action-state";
import type { AttendanceStatus } from "@/generated/prisma/enums";
import { SESSION_STATUSES, SESSION_STATUS_LABELS } from "@/lib/constants";
import { notifyParentsAboutSession, statusNeedsNotice } from "@/lib/notifications";

const STATUSES = new Set(["PRESENT", "ABSENT", "EXCUSED"]);

/**
 * Saves the whole attendance table for one date.
 * Fields per student: status_<id> (PRESENT | ABSENT | EXCUSED | "" = no record), note_<id>.
 */
export async function saveAttendance(date: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!isValidISODate(date)) return fail("Tarikh tidak sah.");

  const studentIds = [...new Set(formData.getAll("studentIds").map(String))];
  if (studentIds.length === 0) return fail("Tiada murid untuk direkod.");
  const valid = await prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true } });
  const validIds = new Set(valid.map((s) => s.id));

  const day = parseISODate(date);
  const upserts: { studentId: string; status: AttendanceStatus; note: string | null }[] = [];
  const clears: string[] = [];
  for (const studentId of studentIds) {
    if (!validIds.has(studentId)) continue;
    const status = String(formData.get(`status_${studentId}`) ?? "");
    const note = String(formData.get(`note_${studentId}`) ?? "").trim().slice(0, 300) || null;
    if (status === "") clears.push(studentId);
    else if (STATUSES.has(status)) upserts.push({ studentId, status: status as AttendanceStatus, note });
    else return fail("Status kehadiran tidak sah.");
  }

  try {
    await prisma.$transaction([
      ...upserts.map((u) =>
        prisma.attendance.upsert({
          where: { studentId_date: { studentId: u.studentId, date: day } },
          create: { studentId: u.studentId, date: day, status: u.status, note: u.note, recordedById: admin.id },
          update: { status: u.status, note: u.note, recordedById: admin.id },
        }),
      ),
      prisma.attendance.deleteMany({ where: { date: day, studentId: { in: clears } } }),
    ]);
  } catch (e) {
    return handleError(e);
  }
  const present = upserts.filter((u) => u.status === "PRESENT").length;
  await logActivity(
    adminActor(admin),
    "attendance.save",
    `Merekod kehadiran ${formatDate(date)}: ${present} hadir, ${upserts.length - present} tidak hadir/bersebab`,
  );
  revalidatePath("/", "layout");
  return ok(`Kehadiran disimpan: ${present} hadir, ${upserts.length - present} tidak hadir/bersebab.`);
}

// ───────── Tuition session schedule ─────────

const weekend = (date: string) => [0, 6].includes(parseISODate(date).getUTCDay());
const weekendMessage = "Kelas biasa dan Kelas Tambahan hanya pada hari Sabtu atau Ahad. Kelas Ganti boleh dijadualkan pada mana-mana hari.";
/** Normal classes and Kelas Tambahan: Saturday/Sunday only. Kelas Ganti, Cuti and Dibatalkan: any day. */
const dayAllowed = (date: string, status: string) =>
  weekend(date) || status === "REPLACEMENT" || status === "HOLIDAY" || status === "CANCELLED";

const time = (label: string) => z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, `${label} tidak sah.`);

const sessionSchema = z
  .object({
    date: isoDate(),
    startTime: time("Masa mula"),
    endTime: time("Masa tamat"),
    title: text("Tajuk sesi", 120),
    notes: optionalText(500),
    status: z.enum(SESSION_STATUSES, { error: "Sila pilih status kelas." }).default("SCHEDULED"),
  })
  .refine((v) => v.endTime > v.startTime, { message: "Masa tamat mesti selepas masa mula.", path: ["endTime"] });

/** Ticked subjects (checkboxes named subjectIds), keeping only ones that exist. */
async function sessionSubjects(formData: FormData) {
  const ids = [...new Set(formData.getAll("subjectIds").map(String).filter(Boolean))];
  if (ids.length === 0) return [];
  return prisma.subject.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
}

const subjectsText = (subjects: { name: string }[]) => (subjects.length ? subjects.map((s) => s.name).join(", ") : "semua murid");

/**
 * Attendance marked BEFORE its class was put in the timetable was saved with 0 hours
 * (weekend) or no hours (weekday). Once a class exists for that date — e.g. a weekday
 * Kelas Ganti — fill those in from the timetable. Attendance that already has hours is
 * never touched, so earlier fees do not change.
 */
async function fillMissingHours(dates: string[]) {
  for (const date of new Set(dates)) {
    await prisma.$executeRaw`
      UPDATE attendance SET ("feeMinutes", "feeClasses") =
        (SELECT minutes, classes FROM attendance_fee_duration("studentId", date))
      WHERE date = ${date}::date AND status = 'PRESENT' AND ("feeMinutes" = 0 OR "feeMinutes" IS NULL)`;
  }
}

const notifiedText = (n: number) => (n > 0 ? ` Notifikasi dihantar kepada ${n} ibu bapa.` : "");

export async function createTuitionSession(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = parse(sessionSchema, formObject(formData));
  if (parsed.error) return parsed.error;
  const d = parsed.data;
  let notified = 0;
  try {
    const subjects = await sessionSubjects(formData);
    if (!dayAllowed(d.date, d.status)) return fail(weekendMessage, { date: weekendMessage });
    await prisma.tuitionSession.create({
      data: { ...d, date: parseISODate(d.date), subjects: { create: subjects.map((s) => ({ subjectId: s.id })) } },
    });
    notified = await notifyParentsAboutSession({ ...d, subjectIds: subjects.map((s) => s.id) });
    await fillMissingHours([d.date]);
    await logActivity(
      adminActor(admin),
      "session.create",
      `Menjadualkan sesi "${d.title}" pada ${formatDate(d.date)} ${d.startTime} (${subjectsText(subjects)}) · ${SESSION_STATUS_LABELS[d.status]}`,
    );
  } catch (e) {
    return handleError(e);
  }
  revalidatePath("/", "layout");
  return ok(`Sesi tuisyen telah dijadualkan.${notifiedText(notified)}`);
}

export async function updateTuitionSession(sessionId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = parse(sessionSchema, formObject(formData));
  if (parsed.error) return parsed.error;
  const d = parsed.data;
  let notified = 0;
  try {
    const before = await prisma.tuitionSession.findUniqueOrThrow({ where: { id: sessionId }, select: { status: true, date: true } });
    const changed = d.date !== toISODate(before.date) || d.status !== before.status;
    if (changed && !dayAllowed(d.date, d.status)) return fail(weekendMessage, { date: weekendMessage });
    const subjects = await sessionSubjects(formData);
    await prisma.tuitionSession.update({
      where: { id: sessionId },
      data: {
        ...d,
        date: parseISODate(d.date),
        subjects: { deleteMany: {}, create: subjects.map((s) => ({ subjectId: s.id })) },
      },
    });
    await fillMissingHours([d.date, toISODate(before.date)]);
    // Parents are told automatically when a class becomes cancelled / a holiday / a replacement.
    if (before.status !== d.status && statusNeedsNotice(d.status)) {
      notified = await notifyParentsAboutSession({ ...d, subjectIds: subjects.map((s) => s.id) });
    }
    await logActivity(
      adminActor(admin),
      "session.update",
      `Mengemas kini sesi "${d.title}" (${formatDate(d.date)}, ${subjectsText(subjects)}) · ${SESSION_STATUS_LABELS[d.status]}`,
    );
  } catch (e) {
    return handleError(e);
  }
  revalidatePath("/", "layout");
  return ok(`Sesi tuisyen telah dikemas kini.${notifiedText(notified)}`);
}

export async function deleteTuitionSession(sessionId: string): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const s = await prisma.tuitionSession.delete({ where: { id: sessionId }, select: { title: true, date: true } });
    await logActivity(adminActor(admin), "session.delete", `Memadam sesi "${s.title}" (${formatDate(s.date)})`);
  } catch (e) {
    return handleError(e);
  }
  revalidatePath("/", "layout");
  return ok("Sesi telah dipadam.");
}

/** One-tap cancel from the timetable. Parents of the students in that class are notified. */
export async function cancelTuitionSession(sessionId: string): Promise<ActionState> {
  const admin = await requireAdmin();
  let notified = 0;
  try {
    const s = await prisma.tuitionSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: { title: true, date: true, startTime: true, endTime: true, notes: true, status: true, subjects: { select: { subjectId: true } } },
    });
    if (s.status === "CANCELLED") return ok("Kelas ini sudah dibatalkan.");
    await prisma.tuitionSession.update({ where: { id: sessionId }, data: { status: "CANCELLED" } });
    notified = await notifyParentsAboutSession({
      title: s.title,
      date: toISODate(s.date),
      startTime: s.startTime,
      endTime: s.endTime,
      notes: s.notes,
      status: "CANCELLED",
      subjectIds: s.subjects.map((x) => x.subjectId),
    });
    await logActivity(adminActor(admin), "session.cancel", `Membatalkan kelas "${s.title}" (${formatDate(s.date)})`);
  } catch (e) {
    return handleError(e);
  }
  revalidatePath("/", "layout");
  return ok(`Kelas telah dibatalkan.${notifiedText(notified)}`);
}
