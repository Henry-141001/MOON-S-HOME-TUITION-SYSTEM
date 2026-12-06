"use client";

import { useMemo, useState } from "react";
import { Send, Smartphone } from "lucide-react";
import { ActionForm, Field, FieldError, SubmitButton } from "@/components/forms";
import { Input, Textarea, buttonClass, cn } from "@/components/ui";
import { sendTeacherMessage } from "@/app/admin/_actions/messages";

export type MessageStudent = { id: string; name: string; code: string; phone: boolean; hasParent: boolean };

/** Pick students, type a message, send. Only the chosen students' parents receive it. */
export function MessageForm({ students }: { students: MessageStudent[] }) {
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const shown = useMemo(
    () => students.filter((s) => `${s.name} ${s.code}`.toLowerCase().includes(search.trim().toLowerCase())),
    [students, search],
  );
  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <ActionForm action={sendTeacherMessage} className="space-y-4" resetOnSuccess onSuccess={() => setChosen(new Set())}>
      <fieldset>
        <legend className="text-[13px] font-medium text-ink-soft">
          Pilih murid<span className="ml-0.5 text-rose-ink">*</span>{" "}
          <span className="font-normal text-muted">· {chosen.size} dipilih</span>
        </legend>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama murid…"
            aria-label="Cari nama murid"
            className="h-9 max-w-60 py-1.5"
          />
          <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setChosen(new Set(shown.map((s) => s.id)))}>
            Pilih semua{search ? " (dicari)" : ""}
          </button>
          <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setChosen(new Set())}>
            Kosongkan
          </button>
        </div>
        <div className="mt-2 grid max-h-72 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl border border-line p-2 sm:grid-cols-2">
          {shown.map((s) => (
            <label
              key={s.id}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm hover:bg-beige-50",
                chosen.has(s.id) && "bg-navy-50",
                !s.hasParent && "opacity-60",
              )}
            >
              <input
                type="checkbox"
                name="studentIds"
                value={s.id}
                checked={chosen.has(s.id)}
                onChange={() => toggle(s.id)}
                className="size-4 accent-navy-600"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{s.name}</span>
                <span className="text-xs text-muted">
                  {s.code} · {!s.hasParent ? "tiada akaun ibu bapa" : s.phone ? "telefon + aplikasi" : "dalam aplikasi sahaja"}
                </span>
              </span>
              {s.phone && <Smartphone className="size-4 shrink-0 text-success-ink" aria-label="Notifikasi telefon hidup" />}
            </label>
          ))}
          {shown.length === 0 && <p className="px-2 py-3 text-sm text-muted">Tiada murid sepadan.</p>}
        </div>
        <FieldError name="studentIds" />
      </fieldset>

      <Field label="Tajuk (pilihan)" name="title" hint="Jika kosong: “Peringatan daripada Cikgu”.">
        <Input id="title" name="title" maxLength={60} placeholder="Peringatan daripada Cikgu" />
      </Field>
      <Field label="Mesej" name="body" required>
        <Textarea id="body" name="body" rows={3} maxLength={300} placeholder="Contoh: Jangan lupa buat kerja rumah. / Esok bawa buku latihan." required />
      </Field>
      <div className="flex justify-end">
        <SubmitButton pendingText="Menghantar…">
          <Send className="size-4" /> Hantar kepada {chosen.size || "…"} murid
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
