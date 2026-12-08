"use client";

import { useState } from "react";
import { ActionForm, Modal, SubmitButton } from "@/components/forms";
import { Input, Select } from "@/components/ui";
import { monthBounds, formatLongDate, parseISODate } from "@/lib/dates";
import type { MonthFees } from "@/lib/fees";
import { saveFeeDay } from "@/app/admin/_actions/fees";

export function FeeDayEditor({
  month,
  row,
  weekdayClassDays = [],
}: {
  month: string;
  row: MonthFees["rows"][number];
  /** Weekdays this month that have a Kelas Ganti or Kelas Tambahan. */
  weekdayClassDays?: { date: string; label: string }[];
}) {
  const days: string[] = [];
  const end = Number(monthBounds(month).end.slice(-2));
  for (let n = 1; n <= end; n++) {
    const date = month + "-" + String(n).padStart(2, "0");
    if ([0, 6].includes(parseISODate(date).getUTCDay()) || weekdayClassDays.some((w) => w.date === date)) days.push(date);
  }
  const [selected, select] = useState("");
  const date = days.includes(selected) ? selected : days.find(d => row.days.some(r => r.date === d)) ?? days[0];
  const record = row.days.find(d => d.date === date);
  return <Modal trigger="Edit mengikut hari" title={row.name} triggerSize="sm">
    <label className="block">Tarikh kelas<Select value={date} onChange={e => select(e.target.value)}>
      {days.map(d => <option key={d} value={d}>{formatLongDate(d)}{(() => { const w = weekdayClassDays.find((x) => x.date === d); return w ? ` (${w.label})` : ""; })()}</option>)}
    </Select></label>
    <p className="my-3 text-sm text-muted">{record?.manual ? "Pelarasan manual" : "Kiraan daripada rekod kehadiran dan jadual kelas"}</p>
    <ActionForm key={date} action={saveFeeDay.bind(null, row.studentId, month, date)}>
      <div className="grid gap-3">
        <label>Bilangan kelas dihadiri<Input type="number" min="0" max="24" name="classes" defaultValue={record?.classes ?? 0} /></label>
        <label>Jumlah jam hadir<Input type="number" step="any" min="0" max="24" name="hours" defaultValue={record?.hours ?? 0} /></label>
        <label>Jumlah yuran hari ini (RM)<Input type="number" step="0.01" min="0" max="100000" name="amount" defaultValue={record?.amount ?? ""} placeholder="Automatik mengikut jam" /></label>
        <p className="text-sm text-muted">Kosongkan jumlah yuran untuk menggunakan kadar sejam. Pelarasan ini hanya digunakan dalam rekod yuran.</p>
        <SubmitButton>Simpan pelarasan</SubmitButton>
        {record?.manual && <button className="text-sm underline" name="mode" value="auto">Pulihkan kiraan automatik</button>}
      </div>
    </ActionForm>
  </Modal>;
}
