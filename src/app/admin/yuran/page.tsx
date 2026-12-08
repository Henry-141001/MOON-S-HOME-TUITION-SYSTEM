import { Wallet } from "lucide-react";
import { requireAdminView } from "@/lib/session";
import { formatMonth, todayISO } from "@/lib/dates";
import { formatRM, monthFees } from "@/lib/fees";
import {
  Card,
  CardBody,
  CardHeader,
  Input,
  PageHeader,
  buttonClass,
} from "@/components/ui";
import { ActionForm, Field, Modal, SubmitButton } from "@/components/forms";
import { FeeSummaryCards, FeeTable } from "@/components/fees";
import { setFeeRate } from "@/app/admin/_actions/fees";

export const metadata = { title: "Status Yuran" };

/** ADMIN ONLY. Fees come from attendance; the admin only sets Status Bayaran. */
export default async function FeeStatusPage({
  searchParams,
}: PageProps<"/admin/yuran">) {
  const viewer = await requireAdminView();
  const sp = await searchParams;
  const month =
    typeof sp.bulan === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.bulan)
      ? sp.bulan
      : todayISO().slice(0, 7);
  const fees = await monthFees(month);

  return (
    <>
      <PageHeader
        title="Status Yuran"
        description="Jumlah jam hadir (kelas Sabtu dan Ahad, serta Kelas Ganti dan Kelas Tambahan pada mana-mana hari) × kadar sejam. Pilih Edit mengikut hari untuk melaraskan kehadiran, jam atau yuran murid."
      />

      <Card className="mb-6">
        <CardHeader
          title={`Bulan: ${formatMonth(month)}`}
          description={`Yuran sejam: ${formatRM(fees.ratePerClass)}${fees.rateFrom ? ` (mulai ${formatMonth(fees.rateFrom)})` : ""}`}
          icon={<Wallet className="size-4" />}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <form className="flex items-center gap-2">
                <Input
                  type="month"
                  name="bulan"
                  defaultValue={month}
                  className="w-40 py-1.5"
                  aria-label="Bulan"
                />
                <button
                  type="submit"
                  className={buttonClass("secondary", "sm")}
                >
                  Papar
                </button>
              </form>
              {!viewer.readOnly && (
                <Modal
                  trigger="Tukar Yuran Sejam"
                  triggerVariant="ghost"
                  triggerSize="sm"
                  title="Yuran Sejam"
                >
                  <ActionForm action={setFeeRate} className="space-y-4">
                    <Field
                      label="Yuran sejam (RM)"
                      name="ratePerClass"
                      required
                    >
                      <Input
                        id="ratePerClass"
                        name="ratePerClass"
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="0.01"
                        defaultValue={fees.ratePerClass}
                        required
                      />
                    </Field>
                    <Field
                      label="Berkuat kuasa mulai bulan"
                      name="effectiveMonth"
                      required
                      hint="Bulan sebelumnya kekal dengan kadar lama."
                    >
                      <Input
                        id="effectiveMonth"
                        name="effectiveMonth"
                        type="month"
                        defaultValue={month}
                        required
                      />
                    </Field>
                    <div className="flex justify-end">
                      <SubmitButton>Simpan</SubmitButton>
                    </div>
                  </ActionForm>
                </Modal>
              )}
            </div>
          }
        />
        <CardBody>
          <FeeSummaryCards summary={fees.summary} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Senarai Murid"
          description="Pengecualian terpakai untuk bulan yang dipilih. Murid terkecuali dikenakan RM0."
        />
        <FeeTable fees={fees} />
      </Card>
    </>
  );
}
