"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { fail, formObject, handleError, ok, parse } from "@/lib/action";
import { PAYMENT_LABELS, PAYMENT_STATUSES } from "@/lib/constants";
import { formatDate, formatMonth, isValidISODate, parseISODate } from "@/lib/dates";
import { monthFees, formatRM } from "@/lib/fees";
import { adminActor, logActivity, studentLabel } from "@/lib/activity";
import type { ActionState } from "@/lib/action-state";

// Status Yuran is ADMIN ONLY: every action here starts with requireAdmin().

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The only thing the admin edits: Sudah Bayar / Belum Bayar / Tertunggak. */
export async function setFeeStatus(studentId: string, month: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!MONTH.test(month)) return fail("Bulan tidak sah.");
  const status = String(formData.get("status") ?? "");
  if (!(PAYMENT_STATUSES as readonly string[]).includes(status)) return fail("Sila pilih Status Bayaran.");
  const s = status as (typeof PAYMENT_STATUSES)[number];
  try {
    const student = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
    if (!student) return fail("Murid tidak dijumpai.");
    // Remember the fee at the moment it was paid, so extra classes later are easy to spot.
    let paidAmount: number | null = null;
    if (s === "PAID") {
      const row = (await monthFees(month)).rows.find((r) => r.studentId === studentId);
      paidAmount = row?.charge ?? 0;
    }
    await prisma.feePayment.upsert({
      where: { studentId_month: { studentId, month } },
      create: { studentId, month, status: s, paidAmount, updatedById: admin.id },
      update: { status: s, paidAmount, updatedById: admin.id },
    });
    await logActivity(
      adminActor(admin),
      "fee.status",
      `Status Bayaran ${await studentLabel(studentId)} (${formatMonth(month)}): ${PAYMENT_LABELS[s]}${paidAmount !== null ? ` · ${formatRM(paidAmount)}` : ""}`,
      studentId,
    );
  } catch (e) {
    return handleError(e);
  }
  revalidatePath("/admin", "layout");
  return ok(`Status Bayaran dikemas kini: ${PAYMENT_LABELS[s]}.`);
}

const rateSchema = z.object({
  ratePerClass: z.coerce
    .number({ error: "Masukkan jumlah dalam RM." })
    .refine((n) => Number.isFinite(n), "Masukkan jumlah dalam RM.")
    .min(0, "Yuran tidak boleh negatif.")
    .max(10000, "Jumlah terlalu besar."),
  effectiveMonth: z.string().regex(MONTH, "Sila pilih bulan."),
});

/** Fee per attended class, from a month onwards (earlier months keep their old rate). */
export async function setFeeRate(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = parse(rateSchema, formObject(formData));
  if (parsed.error) return parsed.error;
  const rate = Math.round(parsed.data.ratePerClass * 100) / 100;
  const { effectiveMonth } = parsed.data;
  try {
    await prisma.feeRate.upsert({
      where: { effectiveMonth },
      create: { effectiveMonth, ratePerClass: rate },
      update: { ratePerClass: rate },
    });
    await logActivity(adminActor(admin), "fee.rate", `Yuran sejam ditetapkan ${formatRM(rate)} mulai ${formatMonth(effectiveMonth)}`);
  } catch (e) {
    return handleError(e);
  }
  revalidatePath("/admin", "layout");
  return ok(`Yuran sejam: ${formatRM(rate)} mulai ${formatMonth(effectiveMonth)}.`);
}

export async function saveFeeDay(studentId: string, month: string, date: string, _prev: ActionState, data: FormData) {
  const admin = await requireAdmin();
  if (!isValidISODate(date) || date.slice(0, 7) !== month) return fail("Sila pilih tarikh dalam bulan yang dipaparkan.");
  // Saturday/Sunday, or a weekday with a Kelas Ganti or Kelas Tambahan.
  const isWeekend = [0, 6].includes(parseISODate(date).getUTCDay());
  if (!isWeekend && !(await prisma.tuitionSession.count({ where: { date: parseISODate(date), status: { in: ["REPLACEMENT", "EXTRA"] } } })))
    return fail("Sila pilih hari Sabtu, Ahad atau hari yang ada Kelas Ganti / Kelas Tambahan.");
  const key = { studentId, date: parseISODate(date) };
  try {
    const student = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
    if (!student) return fail("Murid tidak dijumpai.");
    if (data.get("mode") === "auto") {
      await prisma.feeDay.deleteMany({ where: key });
      await logActivity(adminActor(admin), "fee.day", `Memulihkan kiraan yuran automatik ${await studentLabel(studentId)} (${formatDate(date)})`, studentId);
    } else {
      const number = (field: string) => {
        const raw = data.get(field);
        return typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
      };
      const classes = number("classes"), hours = number("hours");
      const amount = data.get("amount") === "" ? null : number("amount");
      if (!Number.isInteger(classes) || classes < 0 || classes > 24 ||
        !Number.isFinite(hours) || hours < 0 || hours > 24 ||
        (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 100000)) ||
        (!classes && (hours > 0 || (amount ?? 0) > 0)))
        return fail("Semak bilangan kelas, jam dan yuran. Jika tiada kehadiran, jam dan yuran mestilah sifar.");
      const values = { classes, hours, amount: amount === null ? null : Math.round(amount * 100) / 100 };
      await prisma.feeDay.upsert({ where: { studentId_date: key }, create: { ...key, ...values }, update: values });
      await logActivity(
        adminActor(admin),
        "fee.day",
        `Pelarasan yuran ${await studentLabel(studentId)} (${formatDate(date)}): ${classes} kelas, ${hours} jam${values.amount === null ? "" : `, ${formatRM(values.amount)}`}`,
        studentId,
      );
    }
  } catch (error) { return handleError(error); }
  revalidatePath("/admin", "layout");
  return ok("Yuran harian dikemas kini.");
}
