ALTER TYPE "PaymentStatus" ADD VALUE 'EXEMPT';
ALTER TABLE attendance ADD COLUMN "feeMinutes" INTEGER, ADD COLUMN "feeClasses" INTEGER;
-- Keep the old per-class value for closed months and previously settled bills.
UPDATE attendance a SET "feeMinutes" = 60, "feeClasses" = 1 WHERE status = 'PRESENT' AND
  (date < date_trunc('month', now() AT TIME ZONE 'Asia/Kuala_Lumpur') OR EXISTS (
    SELECT 1 FROM fee_payments p WHERE p."studentId" = a."studentId"
    AND p.month = to_char(a.date, 'YYYY-MM') AND p.status = 'PAID'));

-- Capture the duration once. Later timetable or enrolment edits must not rewrite fees.
CREATE FUNCTION attendance_fee_duration(p_student TEXT, p_date DATE) RETURNS TABLE(minutes INTEGER, classes INTEGER)
LANGUAGE SQL STABLE AS $$
  WITH relevant AS (
      SELECT int4range(
        (extract(epoch FROM s."startTime"::time)/60)::int,
        (extract(epoch FROM s."endTime"::time)/60)::int, '[)') AS slot
      FROM tuition_sessions s WHERE s.date = p_date
      AND s.status IN ('SCHEDULED','EXTRA','REPLACEMENT') AND
      (NOT EXISTS (SELECT 1 FROM tuition_session_subjects x WHERE x."sessionId" = s.id)
      OR EXISTS (SELECT 1 FROM tuition_session_subjects x JOIN student_subjects e USING ("subjectId")
        WHERE x."sessionId" = s.id AND e."studentId" = p_student))
  )
  SELECT CASE WHEN extract(isodow FROM p_date) IN (6,7) THEN
    coalesce((SELECT sum(upper(slot)-lower(slot)) FROM unnest((SELECT range_agg(slot) FROM relevant)) slot),0)::integer END,
    greatest(1,(SELECT count(*)::int FROM relevant))
$$;
UPDATE attendance SET ("feeMinutes","feeClasses") = (SELECT * FROM attendance_fee_duration("studentId", date))
WHERE status = 'PRESENT' AND "feeMinutes" IS NULL;

CREATE FUNCTION snapshot_attendance_minutes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'PRESENT' THEN NEW."feeMinutes" := NULL; NEW."feeClasses" := NULL;
  ELSIF TG_OP = 'INSERT' OR (NEW.status, NEW.date, NEW."studentId") IS DISTINCT FROM
    (OLD.status, OLD.date, OLD."studentId") THEN
    SELECT minutes, classes INTO NEW."feeMinutes", NEW."feeClasses" FROM attendance_fee_duration(NEW."studentId", NEW.date);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER attendance_minutes BEFORE INSERT OR UPDATE ON attendance
FOR EACH ROW EXECUTE FUNCTION snapshot_attendance_minutes();

CREATE TABLE fee_days (
  "studentId" TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE ON UPDATE CASCADE,
  date DATE NOT NULL CHECK (extract(isodow FROM date) IN (6,7)),
  classes INTEGER NOT NULL CHECK (classes BETWEEN 0 AND 24),
  hours DOUBLE PRECISION NOT NULL CHECK (hours BETWEEN 0 AND 24),
  amount DOUBLE PRECISION CHECK (amount BETWEEN 0 AND 100000),
  PRIMARY KEY ("studentId",date)
);
CREATE TABLE pdp_sections ("subjectId" TEXT PRIMARY KEY REFERENCES subjects(id) ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE TABLE pdp_materials (
  id TEXT PRIMARY KEY, "subjectId" TEXT NOT NULL REFERENCES pdp_sections("subjectId") ON DELETE RESTRICT ON UPDATE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('RPH','NOTA')), title TEXT NOT NULL,
  content BYTEA NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "pdp_materials_subjectId_idx" ON pdp_materials("subjectId");
