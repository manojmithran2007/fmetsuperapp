-- ==============================================================================
-- COLLEGE BUS MANAGEMENT PLATFORM - PHASE 9 MORNING & EVENING TRIP SESSIONS
-- Additive, non-destructive migration — run AFTER phase7_multitenant.sql & phase8_rls_hardening.sql
--
-- SAFETY DESIGN:
--   1. Adds nullable trip_type ('morning' | 'evening') to:
--        - public.daily_bus_assignments
--        - public.daily_attendance
--        - public.daily_standing_log
--   2. Historical rows keep trip_type = NULL (legacy/unclassified). They are NEVER
--      automatically guessed or overwritten as morning/evening.
--   3. Replaces single-per-day unique constraints with partial unique indexes so
--      the same bus/student can have independent Morning and Evening records on the
--      same calendar date, while legacy NULL rows remain protected.
--   4. Do NOT execute automatically against live Supabase without reviewing Section 1.
-- ==============================================================================

-- 1. PRE-CHECKS (READ-ONLY — VERIFY PREREQUISITES BEFORE RUNNING)
--    Confirm phase7_multitenant.sql college_id columns exist:
--    SELECT table_name, column_name
--    FROM information_schema.columns
--    WHERE table_schema = 'public'
--      AND table_name IN ('daily_bus_assignments', 'daily_attendance', 'daily_standing_log')
--      AND column_name = 'college_id';

-- 2. ADD NULLABLE trip_type COLUMNS
ALTER TABLE public.daily_bus_assignments
    ADD COLUMN IF NOT EXISTS trip_type VARCHAR(16) NULL
    CHECK (trip_type IS NULL OR trip_type IN ('morning', 'evening'));

ALTER TABLE public.daily_attendance
    ADD COLUMN IF NOT EXISTS trip_type VARCHAR(16) NULL
    CHECK (trip_type IS NULL OR trip_type IN ('morning', 'evening'));

ALTER TABLE public.daily_standing_log
    ADD COLUMN IF NOT EXISTS trip_type VARCHAR(16) NULL
    CHECK (trip_type IS NULL OR trip_type IN ('morning', 'evening'));

-- 3. SWAP DAILY UNIQUENESS TO TRIP-SCOPED PARTIAL UNIQUE INDEXES
--    (Preserves legacy trip_type IS NULL records without classification)

-- 3a. daily_bus_assignments
ALTER TABLE public.daily_bus_assignments
    DROP CONSTRAINT IF EXISTS uq_daily_bus_assignment;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bus_assign_college_date_trip
    ON public.daily_bus_assignments (college_id, bus_id, assignment_date, trip_type)
    WHERE trip_type IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bus_assign_legacy_date
    ON public.daily_bus_assignments (college_id, bus_id, assignment_date)
    WHERE trip_type IS NULL;

CREATE INDEX IF NOT EXISTS idx_bus_assign_college_date_trip
    ON public.daily_bus_assignments (college_id, assignment_date, trip_type);

-- 3b. daily_attendance
ALTER TABLE public.daily_attendance
    DROP CONSTRAINT IF EXISTS uq_daily_attendance;

CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_college_date_student_trip
    ON public.daily_attendance (college_id, attendance_date, student_id, trip_type)
    WHERE trip_type IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_legacy_date_student
    ON public.daily_attendance (college_id, attendance_date, student_id)
    WHERE trip_type IS NULL;

CREATE INDEX IF NOT EXISTS idx_att_college_date_trip
    ON public.daily_attendance (college_id, attendance_date, trip_type);

-- 3c. daily_standing_log
ALTER TABLE public.daily_standing_log
    DROP CONSTRAINT IF EXISTS uq_standing_date_student;

DROP INDEX IF EXISTS public.uq_standing_date_roll_lower;
DROP INDEX IF EXISTS public.uq_standing_college_date_roll_lower;

CREATE UNIQUE INDEX IF NOT EXISTS uq_standing_college_date_student_trip
    ON public.daily_standing_log (college_id, log_date, student_id, trip_type)
    WHERE student_id IS NOT NULL AND trip_type IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_standing_college_date_roll_trip
    ON public.daily_standing_log (college_id, log_date, LOWER(student_roll), trip_type)
    WHERE student_roll IS NOT NULL AND student_roll <> '' AND trip_type IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_standing_legacy_date_student
    ON public.daily_standing_log (college_id, log_date, student_id)
    WHERE student_id IS NOT NULL AND trip_type IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_standing_legacy_date_roll
    ON public.daily_standing_log (college_id, log_date, LOWER(student_roll))
    WHERE student_roll IS NOT NULL AND student_roll <> '' AND trip_type IS NULL;

CREATE INDEX IF NOT EXISTS idx_standing_college_date_trip
    ON public.daily_standing_log (college_id, log_date, trip_type);

-- 4. RELOAD POSTGREST SCHEMA CACHE
NOTIFY pgrst, 'reload schema';

-- ==============================================================================
-- 5. ROLLBACK / RECOVERY GUIDANCE (MANUAL)
--    Only safe to restore single-trip uniqueness if no calendar date has both
--    morning and evening entries for the same bus/student:
--      DROP INDEX IF EXISTS public.uq_bus_assign_college_date_trip;
--      DROP INDEX IF EXISTS public.uq_bus_assign_legacy_date;
--      DROP INDEX IF EXISTS public.uq_attendance_college_date_student_trip;
--      DROP INDEX IF EXISTS public.uq_attendance_legacy_date_student;
--      DROP INDEX IF EXISTS public.uq_standing_college_date_student_trip;
--      DROP INDEX IF EXISTS public.uq_standing_college_date_roll_trip;
--      DROP INDEX IF EXISTS public.uq_standing_legacy_date_student;
--      DROP INDEX IF EXISTS public.uq_standing_legacy_date_roll;
--      ALTER TABLE public.daily_standing_log    DROP COLUMN IF EXISTS trip_type;
--      ALTER TABLE public.daily_attendance      DROP COLUMN IF EXISTS trip_type;
--      ALTER TABLE public.daily_bus_assignments DROP COLUMN IF EXISTS trip_type;
--      NOTIFY pgrst, 'reload schema';
-- ==============================================================================
