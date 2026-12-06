import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireAdminView } from "@/lib/session";
import { ActionForm, ConfirmButton, InlineAction, SubmitButton } from "@/components/forms";
import { PageHeader, Card, CardHeader, CardBody, Input, Select, buttonClass } from "@/components/ui";
import { createSection, deleteMaterial, uploadMaterial } from "./actions";

export const metadata = { title: "Bahan PdP" };
export default async function MaterialsPage() {
  const viewer = await requireAdminView();
  const [sections, available] = await Promise.all([
    prisma.pdpSection.findMany({ orderBy: { subject: { name: "asc" } }, include: {
      subject: { select: { name: true } },
      materials: { select: { id: true, title: true, kind: true }, orderBy: { createdAt: "desc" } }
    }}),
    prisma.subject.findMany({ where: { isActive: true, pdpSection: null }, orderBy: { name: "asc" } })
  ]);
  return <>
    <PageHeader title="Bahan PdP" description="Rancangan Pengajaran Harian (RPH) dan nota pembelajaran mengikut subjek." />
    {!viewer.readOnly && <Card><CardBody>
      {available.length ? <ActionForm action={createSection}><div className="flex flex-wrap items-end gap-3">
        <label>Subjek<Select name="subjectId">{available.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></label>
        <SubmitButton>Tambah bahagian subjek</SubmitButton>
      </div></ActionForm> : <p>Untuk bahagian baharu, tambah subjek di <Link className="underline" href="/admin/subjek">Subjek Tuisyen</Link>.</p>}
    </CardBody></Card>}
    <div className="mt-5 grid gap-4">{sections.map(section => <Card key={section.subjectId}>
      <CardHeader title={section.subject.name} />
      <CardBody>{!viewer.readOnly && <details className="mb-4"><summary className={buttonClass("secondary","sm")}>Muat naik bahan</summary>
        <div className="mt-3">
        <ActionForm action={uploadMaterial.bind(null, section.subjectId)} resetOnSuccess><div className="grid gap-3">
          <label>Jenis bahan<Select name="kind"><option value="RPH">RPH</option><option value="NOTA">Nota pembelajaran</option></Select></label>
          <label>Tajuk<Input name="title" maxLength={120} required /></label>
          <label>Fail PDF (maksimum 1 MB)<Input type="file" name="file" accept="application/pdf,.pdf" required /></label>
          <SubmitButton>Muat naik</SubmitButton>
        </div></ActionForm></div></details>}{section.materials.length ? <ul className="space-y-2">{section.materials.map(m => <li key={m.id} className="flex flex-wrap items-center justify-between gap-2">
        <span>{m.kind === "NOTA" ? "Nota" : "RPH"} · {m.title}</span>
        <span className="flex flex-wrap items-center gap-2">
          <a className={buttonClass("secondary","sm")} href={`/admin/bahan-pdp/${m.id}`}>Muat turun PDF</a>
          <InlineAction action={deleteMaterial.bind(null, m.id)}>
            <ConfirmButton message={`Padam "${m.title}"? Fail ini akan dibuang secara kekal.`}>Padam</ConfirmButton>
          </InlineAction>
        </span>
      </li>)}</ul> : <p>Belum ada bahan untuk subjek ini.</p>}</CardBody>
    </Card>)}</div>
  </>;
}
