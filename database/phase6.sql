-- ==============================================================================
-- COLLEGE BUS MANAGEMENT PLATFORM - PHASE 6 DATABASE MIGRATION (SECURITY)
-- Additive security hardening migration — safe to run after phase1..phase5.sql
-- Review before executing in the Supabase SQL Editor.
-- ==============================================================================

-- 1. Prevent duplicate direct-entry standing logs (when student_id IS NULL)
--    PostgreSQL UNIQUE constraints treat NULLs as distinct, so enforce uniqueness
--    per calendar date + normalized roll number.
CREATE UNIQUE INDEX IF NOT EXISTS uq_standing_date_roll_lower
    ON public.daily_standing_log (log_date, LOWER(student_roll))
    WHERE student_roll IS NOT NULL AND student_roll <> '';

-- 2. Case-insensitive roll number uniqueness for students (optional safety net)
--    Verify no case-duplicate roll numbers exist before enabling:
--    SELECT LOWER(roll_number), COUNT(*) FROM public.students GROUP BY 1 HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_students_roll_number_lower
    ON public.students (LOWER(roll_number));

-- 3. Make audit_logs append-only for authenticated users (prevent tampering via UPDATE/DELETE)
DROP POLICY IF EXISTS audit_logs_admin_all ON public.audit_logs;
DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
DROP POLICY IF EXISTS audit_logs_admin_insert ON public.audit_logs;

CREATE POLICY audit_logs_admin_select
    ON public.audit_logs FOR SELECT
    TO authenticated
    USING (public.is_admin(auth.uid()));

CREATE POLICY audit_logs_admin_insert
    ON public.audit_logs FOR INSERT
    TO authenticated
    WITH CHECK (public.is_admin(auth.uid()));

REVOKE UPDATE, DELETE ON public.audit_logs FROM authenticated, anon;

-- 4. Tighten Staff RLS policies on daily_attendance to own recorded rows / assigned duties
DROP POLICY IF EXISTS attendance_staff_update ON public.daily_attendance;
CREATE POLICY attendance_staff_update
    ON public.daily_attendance FOR UPDATE
    TO authenticated
    USING (
        public.is_approved_staff(auth.uid())
        AND (
            recorded_by = auth.uid()
            OR EXISTS (
                SELECT 1
                FROM public.daily_bus_assignments a
                WHERE a.bus_id = daily_attendance.bus_id
                  AND a.assignment_date = daily_attendance.attendance_date
                  AND a.staff_id = auth.uid()
            )
        )
    )
    WITH CHECK (
        public.is_approved_staff(auth.uid())
        AND recorded_by = auth.uid()
    );

-- 5. Tighten Staff RLS policies on daily_standing_log
DROP POLICY IF EXISTS standing_staff_insert ON public.daily_standing_log;
CREATE POLICY standing_staff_insert
    ON public.daily_standing_log FOR INSERT
    TO authenticated
    WITH CHECK (
        public.is_approved_staff(auth.uid())
        AND recorded_by = auth.uid()
        AND EXISTS (
            SELECT 1
            FROM public.daily_bus_assignments a
            WHERE a.bus_id = daily_standing_log.bus_id
              AND a.assignment_date = daily_standing_log.log_date
              AND a.staff_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS standing_staff_delete ON public.daily_standing_log;
CREATE POLICY standing_staff_delete
    ON public.daily_standing_log FOR DELETE
    TO authenticated
    USING (
        public.is_approved_staff(auth.uid())
        AND (
            recorded_by = auth.uid()
            OR EXISTS (
                SELECT 1
                FROM public.daily_bus_assignments a
                WHERE a.bus_id = daily_standing_log.bus_id
                  AND a.assignment_date = daily_standing_log.log_date
                  AND a.staff_id = auth.uid()
            )
        )
    );

-- 6. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
