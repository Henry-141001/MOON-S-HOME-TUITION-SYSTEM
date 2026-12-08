-- Kelas Ganti and Kelas Tambahan may now be held on any day. Normal (scheduled) classes
-- stay on Saturday/Sunday. On a weekday, only time in a Kelas Ganti / Kelas Tambahan
-- counts towards the fee.
CREATE OR REPLACE FUNCTION attendance_fee_duration(p_student TEXT, p_date DATE) RETURNS TABLE(minutes INTEGER, classes INTEGER)
LANGUAGE SQL STABLE AS $$
  WITH relevant AS (
      SELECT int4range(
        (extract(epoch FROM s."startTime"::time)/60)::int,
        (extract(epoch FROM s."endTime"::time)/60)::int, '[)') AS slot
      FROM tuition_sessions s WHERE s.date = p_date
      AND s.status IN ('SCHEDULED','EXTRA','REPLACEMENT')
      AND (extract(isodow FROM p_date) IN (6,7) OR s.status IN ('REPLACEMENT','EXTRA'))
      AND (NOT EXISTS (SELECT 1 FROM tuition_session_subjects x WHERE x."sessionId" = s.id)
      OR EXISTS (SELECT 1 FROM tuition_session_subjects x JOIN student_subjects e USING ("subjectId")
        WHERE x."sessionId" = s.id AND e."studentId" = p_student))
  )
  SELECT CASE WHEN extract(isodow FROM p_date) IN (6,7) OR EXISTS (SELECT 1 FROM relevant) THEN
    coalesce((SELECT sum(upper(slot)-lower(slot)) FROM unnest((SELECT range_agg(slot) FROM relevant)) slot),0)::integer END,
    greatest(1,(SELECT count(*)::int FROM relevant))
$$;

-- Per-day fee adjustments are also allowed on a weekday Kelas Ganti / Tambahan (checked in the app).
ALTER TABLE fee_days DROP CONSTRAINT IF EXISTS fee_days_date_check;

-- Weekday attendance at a Kelas Ganti / Tambahan that was not charged before now gets its hours.
-- Attendance that already has hours is left alone, so settled fees do not change.
UPDATE attendance SET ("feeMinutes","feeClasses") = (SELECT * FROM attendance_fee_duration("studentId", date))
WHERE status = 'PRESENT' AND "feeMinutes" IS NULL;
