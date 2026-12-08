import "server-only";
import { prisma } from "@/lib/prisma";
import { monthBounds, parseISODate } from "@/lib/dates";
import { DEFAULT_FEE_PER_CLASS, type PaymentStatusValue } from "@/lib/constants";

export async function feeRateForMonth(month: string) {
  const rate = await prisma.feeRate.findFirst({
    where: { effectiveMonth: { lte: month } },
    orderBy: { effectiveMonth: "desc" },
  });
  return { ratePerClass: rate?.ratePerClass ?? DEFAULT_FEE_PER_CLASS, effectiveMonth: rate?.effectiveMonth ?? null };
}


type FeeDay = { date: string; classes: number; hours: number; amount: number | null; manual: boolean };
export type FeeSummary = Record<PaymentStatusValue, { amount: number; students: number }>;

export async function monthFees(month: string) {
  const { start, end } = monthBounds(month);
  const range = { gte: parseISODate(start), lte: parseISODate(end) };
  const [rate, students, replacements] = await Promise.all([
    feeRateForMonth(month),
    prisma.student.findMany({
      where: { OR: [{ isActive: true }, { attendance: { some: { date: range } } },
        { feeDays: { some: { date: range } } }, { feePayments: { some: { month } } }] },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, studentCode: true, isActive: true,
        attendance: { where: { date: range }, select: { date: true, status: true, feeMinutes: true, feeClasses: true } },
        feeDays: { where: { date: range } }, feePayments: { where: { month } } },
    }),
    // Weekdays with a Kelas Ganti or Kelas Tambahan also count as class days (for "Edit mengikut hari").
    prisma.tuitionSession.findMany({ where: { date: range, status: { in: ["REPLACEMENT", "EXTRA"] } }, select: { date: true, status: true } }),
  ]);
  const weekdayClasses = new Map<string, Set<string>>();
  for (const r of replacements) {
    const d = r.date.toISOString().slice(0, 10);
    if ([0, 6].includes(parseISODate(d).getUTCDay())) continue;
    weekdayClasses.set(d, new Set([...(weekdayClasses.get(d) ?? []), r.status === "EXTRA" ? "Kelas Tambahan" : "Kelas Ganti"]));
  }
  /** Weekday class days this month, e.g. { date: "2026-12-08", label: "Kelas Ganti" }. */
  const weekdayClassDays = [...weekdayClasses.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, labels]) => ({ date, label: [...labels].sort().join(" / ") }));
  const rows = students.map((student) => {
    const days = new Map<string, FeeDay>();
    for (const record of student.attendance) {
      if (record.status !== "PRESENT" || record.feeMinutes === null) continue;
      const date = record.date.toISOString().slice(0, 10);
      days.set(date, { date, classes: record.feeClasses ?? 1, hours: record.feeMinutes / 60, amount: null, manual: false });
    }
    for (const entry of student.feeDays) {
      const date = entry.date.toISOString().slice(0, 10);
      days.set(date, { date, classes: entry.classes, hours: entry.hours, amount: entry.amount, manual: true });
    }
    const entries = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
    const hours = entries.reduce((sum, day) => sum + day.hours, 0);
    const attended = entries.reduce((sum, day) => sum + day.classes, 0);
    const charge = round2(entries.reduce((sum, day) => sum + (day.amount ?? day.hours * rate.ratePerClass), 0));
    const pay = student.feePayments[0];
    const status = pay?.status ?? "UNPAID";
    const amount = status === "EXEMPT" ? 0 : charge;
    const paidAmount = pay?.paidAmount ?? null;
    const owedSincePaid = status === "PAID" && paidAmount !== null ? Math.max(0, round2(amount - paidAmount)) : 0;
    return { studentId: student.id, name: student.fullName, code: student.studentCode, isActive: student.isActive,
      days: entries, attended, hours, charge, amount, status, paidAmount, owedSincePaid };
  });
  const summary: FeeSummary = {
    EXEMPT: { amount: 0, students: 0 },
    PAID: { amount: 0, students: 0 },
    UNPAID: { amount: 0, students: 0 },
    OVERDUE: { amount: 0, students: 0 },
  };
  for (const r of rows) {
    summary[r.status].students++;
    // Extra classes attended after "Sudah Bayar" are not paid yet: they count as Belum Bayar.
    summary[r.status].amount = round2(summary[r.status].amount + r.amount - r.owedSincePaid);
    if (r.owedSincePaid > 0) summary.UNPAID.amount = round2(summary.UNPAID.amount + r.owedSincePaid);
  }
  return { month, ratePerClass: rate.ratePerClass, rateFrom: rate.effectiveMonth, rows, summary, weekdayClassDays };
}

export type MonthFees = Awaited<ReturnType<typeof monthFees>>;

/** "RM40" / "RM12.50" */
export function formatRM(value: number) {
  return `RM${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
