-- ==============================================================================
-- COLLEGE BUS MANAGEMENT PLATFORM - PHASE 7 MULTI-COLLEGE SAAS MIGRATION
-- Target Environment: PostgreSQL / Supabase
--
-- SAFETY DESIGN:
--   1. Sections 1-4 are strictly ADDITIVE and preserve ALL existing data.
--   2. college_id columns are added as NULLABLE first.
--   3. Existing records are NOT auto-assigned to an assumed tenant.
--   4. Run Section 5 (read-only verification), then uncomment and execute
--      Sections 6-8 only after confirming your existing college's identity.
--   5. No billing/payment tables are included in this phase.
-- ==============================================================================

-- 1. CORE TENANT & SUPER ADMIN TABLES

CREATE TABLE IF NOT EXISTS public.colleges (
    id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    name          VARCHAR(200) NOT NULL,
    slug          VARCHAR(100) NOT NULL UNIQUE,
    code          VARCHAR(30)  NULL UNIQUE,
    contact_email VARCHAR(255) NULL,
    contact_phone VARCHAR(30)  NULL,
    address       TEXT         NULL,
    timezone      VARCHAR(64)  NOT NULL DEFAULT 'Asia/Kolkata',
    status        VARCHAR(20)  NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'pending')),
    settings      JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.super_admin_profiles (
    id         UUID         PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name  VARCHAR(100) NOT NULL,
    email      VARCHAR(255) NOT NULL UNIQUE,
    role       VARCHAR(20)  NOT NULL DEFAULT 'super_admin' CHECK (role = 'super_admin'),
    is_active  BOOLEAN      NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_colleges_slug   ON public.colleges(slug);
CREATE INDEX IF NOT EXISTS idx_colleges_status ON public.colleges(status);
CREATE INDEX IF NOT EXISTS idx_super_admin_email ON public.super_admin_profiles(email);

DROP TRIGGER IF EXISTS tr_colleges_updated_at ON public.colleges;
CREATE TRIGGER tr_colleges_updated_at
    BEFORE UPDATE ON public.colleges
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS tr_super_admin_profiles_updated_at ON public.super_admin_profiles;
CREATE TRIGGER tr_super_admin_profiles_updated_at
    BEFORE UPDATE ON public.super_admin_profiles
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 2. ADD NULLABLE college_id TO ALL EXISTING TENANT TABLES (NON-DESTRUCTIVE)

ALTER TABLE public.admin_profiles
    ADD COLUMN IF NOT EXISTS college_id UUID NULL REFERENCES public.colleges(id) ON DELETE RESTRICT;

ALTER TABLE public.staff_profiles
    ADD COLUMN IF NOT EXISTS college_id UUID NULL REFERENCES public.colleges(id) ON DELETE RESTRICT;

ALTER TABLE public.buses
    ADD COLUMN IF NOT EXISTS college_id UUID NULL REFERENCES public.colleges(id) ON DELETE RESTRICT;

ALTER TABLE public.students
    ADD COLUMN IF NOT EXISTS college_id UUID NULL REFERENCES public.colleges(id) ON DELETE RESTRICT;

ALTER TABLE public.daily_bus_assignments
    ADD COLUMN IF NOT EXISTS college_id UUID NULL REFERENCES public.colleges(id) ON DELETE RESTRICT;

ALTER TABLE public.daily_attendance
    ADD COLUMN IF NOT EXISTS college_id UUID NULL REFERENCES public.colleges(id) ON DELETE RESTRICT;

ALTER TABLE public.daily_standing_log
    ADD COLUMN IF NOT EXISTS college_id UUID NULL REFERENCES public.colleges(id) ON DELETE RESTRICT;

ALTER TABLE public.audit_logs
    ADD COLUMN IF NOT EXISTS college_id UUID NULL REFERENCES public.colleges(id) ON DELETE SET NULL;

-- Tenant-scoped lookup indexes
CREATE INDEX IF NOT EXISTS idx_admin_profiles_college  ON public.admin_profiles(college_id);
CREATE INDEX IF NOT EXISTS idx_staff_profiles_college  ON public.staff_profiles(college_id);
CREATE INDEX IF NOT EXISTS idx_buses_college           ON public.buses(college_id);
CREATE INDEX IF NOT EXISTS idx_students_college        ON public.students(college_id);
CREATE INDEX IF NOT EXISTS idx_bus_assign_college_date ON public.daily_bus_assignments(college_id, assignment_date);
CREATE INDEX IF NOT EXISTS idx_attendance_college_date ON public.daily_attendance(college_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_standing_college_date   ON public.daily_standing_log(college_id, log_date);
CREATE INDEX IF NOT EXISTS idx_audit_logs_college_time ON public.audit_logs(college_id, created_at DESC);

-- 3. MULTI-TENANT SECURITY HELPER FUNCTIONS

CREATE OR REPLACE FUNCTION public.is_super_admin(check_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.super_admin_profiles
        WHERE id = check_user_id
          AND is_active = true
    );
$$;

CREATE OR REPLACE FUNCTION public.get_user_college_id(check_user_id UUID DEFAULT auth.uid())
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(
        (SELECT college_id FROM public.admin_profiles WHERE id = check_user_id AND is_active = true LIMIT 1),
        (SELECT college_id FROM public.staff_profiles WHERE id = check_user_id AND is_active = true LIMIT 1)
    );
$$;

CREATE OR REPLACE FUNCTION public.is_college_admin(check_user_id UUID, target_college_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.admin_profiles
        WHERE id = check_user_id
          AND is_active = true
          AND college_id = target_college_id
    );
$$;

CREATE OR REPLACE FUNCTION public.is_college_staff(check_user_id UUID, target_college_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.staff_profiles
        WHERE id = check_user_id
          AND is_active = true
          AND approval_status = 'approved'
          AND college_id = target_college_id
    );
$$;

-- 4. ENABLE RLS ON NEW TABLES & ADD TENANT-SAFE POLICIES

ALTER TABLE public.colleges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.super_admin_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS colleges_super_admin_all ON public.colleges;
CREATE POLICY colleges_super_admin_all
    ON public.colleges FOR ALL
    TO authenticated
    USING      (public.is_super_admin(auth.uid()))
    WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS colleges_member_select ON public.colleges;
CREATE POLICY colleges_member_select
    ON public.colleges FOR SELECT
    TO authenticated
    USING (id = public.get_user_college_id(auth.uid()));

DROP POLICY IF EXISTS colleges_admin_update_own ON public.colleges;
CREATE POLICY colleges_admin_update_own
    ON public.colleges FOR UPDATE
    TO authenticated
    USING      (public.is_college_admin(auth.uid(), id))
    WITH CHECK (public.is_college_admin(auth.uid(), id));

DROP POLICY IF EXISTS super_admin_select_own ON public.super_admin_profiles;
CREATE POLICY super_admin_select_own
    ON public.super_admin_profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

-- Optional foundation table for future student self-service login (does not alter existing students rows)
CREATE TABLE IF NOT EXISTS public.student_profiles (
    id         UUID         PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    student_id UUID         NULL REFERENCES public.students(id) ON DELETE SET NULL,
    college_id UUID         NULL REFERENCES public.colleges(id) ON DELETE RESTRICT,
    full_name  VARCHAR(100) NOT NULL,
    email      VARCHAR(255) NOT NULL UNIQUE,
    role       VARCHAR(20)  NOT NULL DEFAULT 'student' CHECK (role = 'student'),
    is_active  BOOLEAN      NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_student_profiles_college ON public.student_profiles(college_id);
CREATE INDEX IF NOT EXISTS idx_student_profiles_student ON public.student_profiles(student_id);

DROP TRIGGER IF EXISTS tr_student_profiles_updated_at ON public.student_profiles;
CREATE TRIGGER tr_student_profiles_updated_at
    BEFORE UPDATE ON public.student_profiles
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.student_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS student_profiles_select_own ON public.student_profiles;
CREATE POLICY student_profiles_select_own
    ON public.student_profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

GRANT ALL ON public.student_profiles TO service_role;
GRANT SELECT ON public.student_profiles TO authenticated;

-- Grants
GRANT ALL ON public.colleges             TO service_role;
GRANT ALL ON public.super_admin_profiles TO service_role;
GRANT SELECT, UPDATE ON public.colleges  TO authenticated;
GRANT SELECT ON public.super_admin_profiles TO authenticated;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';

-- ==============================================================================
-- 5. VERIFICATION QUERIES (READ-ONLY — RUN BEFORE BACKFILL!)
--    Confirm exact counts of existing records with NULL college_id.
-- ==============================================================================
-- SELECT 'admin_profiles' AS tbl, COUNT(*) AS unassigned FROM public.admin_profiles WHERE college_id IS NULL
-- UNION ALL SELECT 'staff_profiles', COUNT(*) FROM public.staff_profiles WHERE college_id IS NULL
-- UNION ALL SELECT 'buses', COUNT(*) FROM public.buses WHERE college_id IS NULL
-- UNION ALL SELECT 'students', COUNT(*) FROM public.students WHERE college_id IS NULL
-- UNION ALL SELECT 'daily_bus_assignments', COUNT(*) FROM public.daily_bus_assignments WHERE college_id IS NULL
-- UNION ALL SELECT 'daily_attendance', COUNT(*) FROM public.daily_attendance WHERE college_id IS NULL
-- UNION ALL SELECT 'daily_standing_log', COUNT(*) FROM public.daily_standing_log WHERE college_id IS NULL
-- UNION ALL SELECT 'audit_logs', COUNT(*) FROM public.audit_logs WHERE college_id IS NULL;

-- ==============================================================================
-- 6. EXPLICIT TENANT BACKFILL FOR FME COLLEGE (MANUAL — UNCOMMENT AFTER VERIFYING)
--    IMPORTANT: Take a Supabase database backup / point-in-time snapshot first!
-- ==============================================================================
-- DO $$
-- DECLARE
--     v_college_id UUID;
-- BEGIN
--     INSERT INTO public.colleges (name, slug, code, timezone, status)
--     VALUES ('FME College', 'fme-college', 'FME', 'Asia/Kolkata', 'active')
--     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
--     RETURNING id INTO v_college_id;
--
--     UPDATE public.admin_profiles        SET college_id = v_college_id WHERE college_id IS NULL;
--     UPDATE public.staff_profiles        SET college_id = v_college_id WHERE college_id IS NULL;
--     UPDATE public.buses                 SET college_id = v_college_id WHERE college_id IS NULL;
--     UPDATE public.students              SET college_id = v_college_id WHERE college_id IS NULL;
--     UPDATE public.daily_bus_assignments SET college_id = v_college_id WHERE college_id IS NULL;
--     UPDATE public.daily_attendance      SET college_id = v_college_id WHERE college_id IS NULL;
--     UPDATE public.daily_standing_log    SET college_id = v_college_id WHERE college_id IS NULL;
--     UPDATE public.audit_logs            SET college_id = v_college_id WHERE college_id IS NULL;
-- END $$;

-- ==============================================================================
-- 7. ENFORCE NOT NULL & TENANT-SCOPED UNIQUENESS (RUN ONLY AFTER SECTION 6!)
-- ==============================================================================
-- ALTER TABLE public.admin_profiles        ALTER COLUMN college_id SET NOT NULL;
-- ALTER TABLE public.staff_profiles        ALTER COLUMN college_id SET NOT NULL;
-- ALTER TABLE public.buses                 ALTER COLUMN college_id SET NOT NULL;
-- ALTER TABLE public.students              ALTER COLUMN college_id SET NOT NULL;
-- ALTER TABLE public.daily_bus_assignments ALTER COLUMN college_id SET NOT NULL;
-- ALTER TABLE public.daily_attendance      ALTER COLUMN college_id SET NOT NULL;
-- ALTER TABLE public.daily_standing_log    ALTER COLUMN college_id SET NOT NULL;
--
-- -- Swap global uniqueness to tenant-scoped uniqueness:
-- ALTER TABLE public.buses DROP CONSTRAINT IF EXISTS uq_buses_bus_number;
-- ALTER TABLE public.buses ADD CONSTRAINT uq_buses_college_number UNIQUE (college_id, bus_number);
--
-- ALTER TABLE public.students DROP CONSTRAINT IF EXISTS uq_students_roll_number;
-- DROP INDEX IF EXISTS public.uq_students_roll_number_lower;
-- CREATE UNIQUE INDEX IF NOT EXISTS uq_students_college_roll_lower
--     ON public.students (college_id, LOWER(roll_number));
--
-- ALTER TABLE public.daily_bus_assignments DROP CONSTRAINT IF EXISTS uq_daily_bus_assignment;
-- ALTER TABLE public.daily_bus_assignments
--     ADD CONSTRAINT uq_daily_bus_assignment UNIQUE (college_id, bus_id, assignment_date);
--
-- ALTER TABLE public.daily_attendance DROP CONSTRAINT IF EXISTS uq_daily_attendance;
-- ALTER TABLE public.daily_attendance
--     ADD CONSTRAINT uq_daily_attendance UNIQUE (college_id, attendance_date, student_id);
--
-- DROP INDEX IF EXISTS public.uq_standing_date_roll_lower;
-- CREATE UNIQUE INDEX IF NOT EXISTS uq_standing_college_date_roll_lower
--     ON public.daily_standing_log (college_id, log_date, LOWER(student_roll))
--     WHERE student_roll IS NOT NULL AND student_roll <> '';

-- ==============================================================================
-- 8. TENANT-ISOLATED RLS POLICIES ON OPERATIONAL TABLES (RUN AFTER SECTION 7!)
--    Replaces single-tenant policies so cross-college reads/writes are blocked
--    at the PostgreSQL layer even if a client uses the anon key directly.
-- ==============================================================================
-- -- Buses:
-- DROP POLICY IF EXISTS buses_admin_all ON public.buses;
-- DROP POLICY IF EXISTS buses_staff_select ON public.buses;
-- CREATE POLICY buses_tenant_admin_all ON public.buses FOR ALL TO authenticated
--     USING (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id))
--     WITH CHECK (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
-- CREATE POLICY buses_tenant_staff_select ON public.buses FOR SELECT TO authenticated
--     USING (public.is_college_staff(auth.uid(), college_id));
--
-- -- Students:
-- DROP POLICY IF EXISTS students_admin_all ON public.students;
-- DROP POLICY IF EXISTS students_staff_select ON public.students;
-- CREATE POLICY students_tenant_admin_all ON public.students FOR ALL TO authenticated
--     USING (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id))
--     WITH CHECK (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
-- CREATE POLICY students_tenant_staff_select ON public.students FOR SELECT TO authenticated
--     USING (public.is_college_staff(auth.uid(), college_id));
--
-- -- Staff Profiles:
-- DROP POLICY IF EXISTS staff_profiles_admin_select ON public.staff_profiles;
-- DROP POLICY IF EXISTS staff_profiles_admin_update ON public.staff_profiles;
-- CREATE POLICY staff_profiles_tenant_admin_select ON public.staff_profiles FOR SELECT TO authenticated
--     USING (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
-- CREATE POLICY staff_profiles_tenant_admin_update ON public.staff_profiles FOR UPDATE TO authenticated
--     USING (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id))
--     WITH CHECK (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
--
-- -- Daily Bus Assignments:
-- DROP POLICY IF EXISTS daily_bus_admin_all ON public.daily_bus_assignments;
-- DROP POLICY IF EXISTS daily_bus_staff_select ON public.daily_bus_assignments;
-- DROP POLICY IF EXISTS daily_bus_staff_insert ON public.daily_bus_assignments;
-- DROP POLICY IF EXISTS daily_bus_staff_update ON public.daily_bus_assignments;
-- CREATE POLICY daily_bus_tenant_admin_all ON public.daily_bus_assignments FOR ALL TO authenticated
--     USING (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id))
--     WITH CHECK (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
-- CREATE POLICY daily_bus_tenant_staff_select ON public.daily_bus_assignments FOR SELECT TO authenticated
--     USING (public.is_college_staff(auth.uid(), college_id));
-- CREATE POLICY daily_bus_tenant_staff_insert ON public.daily_bus_assignments FOR INSERT TO authenticated
--     WITH CHECK (public.is_college_staff(auth.uid(), college_id) AND staff_id = auth.uid());
-- CREATE POLICY daily_bus_tenant_staff_update ON public.daily_bus_assignments FOR UPDATE TO authenticated
--     USING (public.is_college_staff(auth.uid(), college_id) AND staff_id = auth.uid())
--     WITH CHECK (public.is_college_staff(auth.uid(), college_id) AND staff_id = auth.uid());
--
-- -- Daily Attendance:
-- DROP POLICY IF EXISTS attendance_admin_all ON public.daily_attendance;
-- DROP POLICY IF EXISTS attendance_staff_select ON public.daily_attendance;
-- DROP POLICY IF EXISTS attendance_staff_insert ON public.daily_attendance;
-- DROP POLICY IF EXISTS attendance_staff_update ON public.daily_attendance;
-- CREATE POLICY attendance_tenant_admin_all ON public.daily_attendance FOR ALL TO authenticated
--     USING (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id))
--     WITH CHECK (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
-- CREATE POLICY attendance_tenant_staff_select ON public.daily_attendance FOR SELECT TO authenticated
--     USING (public.is_college_staff(auth.uid(), college_id));
-- CREATE POLICY attendance_tenant_staff_insert ON public.daily_attendance FOR INSERT TO authenticated
--     WITH CHECK (public.is_college_staff(auth.uid(), college_id) AND recorded_by = auth.uid());
-- CREATE POLICY attendance_tenant_staff_update ON public.daily_attendance FOR UPDATE TO authenticated
--     USING (public.is_college_staff(auth.uid(), college_id) AND recorded_by = auth.uid())
--     WITH CHECK (public.is_college_staff(auth.uid(), college_id) AND recorded_by = auth.uid());
--
-- -- Daily Standing Log:
-- DROP POLICY IF EXISTS standing_log_admin_all ON public.daily_standing_log;
-- DROP POLICY IF EXISTS standing_log_staff_select ON public.daily_standing_log;
-- DROP POLICY IF EXISTS standing_staff_insert ON public.daily_standing_log;
-- DROP POLICY IF EXISTS standing_staff_delete ON public.daily_standing_log;
-- CREATE POLICY standing_tenant_admin_all ON public.daily_standing_log FOR ALL TO authenticated
--     USING (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id))
--     WITH CHECK (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
-- CREATE POLICY standing_tenant_staff_select ON public.daily_standing_log FOR SELECT TO authenticated
--     USING (public.is_college_staff(auth.uid(), college_id));
-- CREATE POLICY standing_tenant_staff_insert ON public.daily_standing_log FOR INSERT TO authenticated
--     WITH CHECK (public.is_college_staff(auth.uid(), college_id) AND recorded_by = auth.uid());
-- CREATE POLICY standing_tenant_staff_delete ON public.daily_standing_log FOR DELETE TO authenticated
--     USING (public.is_college_staff(auth.uid(), college_id) AND recorded_by = auth.uid());
--
-- -- Audit Logs (append-only for college admins, platform-wide read for super admins):
-- DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
-- DROP POLICY IF EXISTS audit_logs_admin_insert ON public.audit_logs;
-- CREATE POLICY audit_logs_tenant_select ON public.audit_logs FOR SELECT TO authenticated
--     USING (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
-- CREATE POLICY audit_logs_tenant_insert ON public.audit_logs FOR INSERT TO authenticated
--     WITH CHECK (public.is_super_admin(auth.uid()) OR public.is_college_admin(auth.uid(), college_id));
--
-- ==============================================================================
-- 9. ROLLBACK / RECOVERY INSTRUCTIONS (MANUAL — ONLY IF REVERTING SECTIONS 1-4)
--    Because Sections 1-4 are strictly additive, rollback does not lose data:
--    1. Drop nullable college_id columns if needed:
--       ALTER TABLE public.audit_logs            DROP COLUMN IF EXISTS college_id;
--       ALTER TABLE public.daily_standing_log    DROP COLUMN IF EXISTS college_id;
--       ALTER TABLE public.daily_attendance      DROP COLUMN IF EXISTS college_id;
--       ALTER TABLE public.daily_bus_assignments DROP COLUMN IF EXISTS college_id;
--       ALTER TABLE public.students              DROP COLUMN IF EXISTS college_id;
--       ALTER TABLE public.buses                 DROP COLUMN IF EXISTS college_id;
--       ALTER TABLE public.staff_profiles        DROP COLUMN IF EXISTS college_id;
--       ALTER TABLE public.admin_profiles        DROP COLUMN IF EXISTS college_id;
--    2. Drop new additive tables (only if empty / unused):
--       DROP TABLE IF EXISTS public.student_profiles;
--       DROP TABLE IF EXISTS public.super_admin_profiles;
--       DROP TABLE IF EXISTS public.colleges;
--    3. Restore single-tenant RLS policies by re-running phase6.sql.
--    4. NOTIFY pgrst, 'reload schema';
-- ==============================================================================
