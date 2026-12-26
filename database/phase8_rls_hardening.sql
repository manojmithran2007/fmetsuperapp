-- ==============================================================================
-- COLLEGE BUS MANAGEMENT PLATFORM - PHASE 8 DATABASE SECURITY HARDENING
-- Corrective, strictly additive migration — run AFTER phase7_multitenant.sql
--
-- Fixes PostgreSQL-level direct JWT / PostgREST security gaps:
--   1. Prevents College Admins from modifying protected columns (status, slug, code, id)
--      on their own public.colleges row via direct PostgREST JWT calls.
--   2. Prevents College Admins from modifying their own college_id, role, or is_active
--      on public.admin_profiles via direct PostgREST JWT calls.
--   3. Adds database-level self-read-only RLS for Student Portal users on
--      public.students and public.daily_attendance, plus admin management policies
--      for public.student_profiles.
--
-- Preserves Super Admin and service_role permissions. Does not modify existing data.
-- ==============================================================================

-- 1. PROTECT COLLEGES PROTECTED COLUMNS FROM NON-SUPER-ADMIN UPDATES
CREATE OR REPLACE FUNCTION public.guard_college_protected_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_is_super_admin BOOLEAN;
    v_is_service_role BOOLEAN;
BEGIN
    v_is_super_admin := public.is_super_admin(auth.uid());
    v_is_service_role := (auth.role() = 'service_role');

    IF NOT (
        v_is_service_role
        OR v_is_super_admin
        OR current_user IN ('postgres', 'service_role', 'supabase_admin')
    ) THEN
        IF NEW.id IS DISTINCT FROM OLD.id THEN
            RAISE EXCEPTION 'Unauthorized: Cannot modify college ID.';
        END IF;
        IF NEW.slug IS DISTINCT FROM OLD.slug THEN
            RAISE EXCEPTION 'Unauthorized: Cannot modify college slug.';
        END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN
            RAISE EXCEPTION 'Unauthorized: Cannot modify college status.';
        END IF;
        IF NEW.code IS DISTINCT FROM OLD.code THEN
            RAISE EXCEPTION 'Unauthorized: Cannot modify college code.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_colleges_protected_columns_guard ON public.colleges;
CREATE TRIGGER tr_colleges_protected_columns_guard
    BEFORE UPDATE ON public.colleges
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_college_protected_columns();

-- 2. PREVENT ADMIN PROFILE PRIVILEGE / TENANT ESCALATION
CREATE OR REPLACE FUNCTION public.guard_admin_profile_privilege_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_is_super_admin BOOLEAN;
    v_is_service_role BOOLEAN;
BEGIN
    v_is_super_admin := public.is_super_admin(auth.uid());
    v_is_service_role := (auth.role() = 'service_role');

    IF NOT (
        v_is_service_role
        OR v_is_super_admin
        OR current_user IN ('postgres', 'service_role', 'supabase_admin')
    ) THEN
        IF NEW.id IS DISTINCT FROM OLD.id THEN
            RAISE EXCEPTION 'Unauthorized: Cannot modify administrator ID.';
        END IF;
        IF NEW.role IS DISTINCT FROM OLD.role THEN
            RAISE EXCEPTION 'Unauthorized: Cannot modify administrator role.';
        END IF;
        IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
            RAISE EXCEPTION 'Unauthorized: Cannot modify administrator active status.';
        END IF;
        IF NEW.college_id IS DISTINCT FROM OLD.college_id THEN
            RAISE EXCEPTION 'Unauthorized: Cannot modify assigned college_id.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_admin_profiles_privilege_escalation_guard ON public.admin_profiles;
CREATE TRIGGER tr_admin_profiles_privilege_escalation_guard
    BEFORE UPDATE ON public.admin_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_admin_profile_privilege_escalation();

-- 3. HARDEN STUDENT PORTAL & STUDENT_PROFILES RLS POLICIES
--    - Students can read ONLY their own student_profiles row (already in phase7).
--    - Students cannot INSERT/UPDATE/DELETE student_profiles.
--    - Students can read ONLY their own linked student row & own attendance within their college.
REVOKE INSERT, UPDATE, DELETE ON public.student_profiles FROM authenticated, anon;

DROP POLICY IF EXISTS student_profiles_admin_all ON public.student_profiles;
CREATE POLICY student_profiles_admin_all
    ON public.student_profiles FOR ALL
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR public.is_college_admin(auth.uid(), college_id)
    )
    WITH CHECK (
        public.is_super_admin(auth.uid())
        OR public.is_college_admin(auth.uid(), college_id)
    );

DROP POLICY IF EXISTS students_student_select_own ON public.students;
CREATE POLICY students_student_select_own
    ON public.students FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.student_profiles sp
            WHERE sp.id = auth.uid()
              AND sp.is_active = true
              AND sp.student_id = students.id
              AND (sp.college_id IS NULL OR sp.college_id = students.college_id)
        )
    );

DROP POLICY IF EXISTS attendance_student_select_own ON public.daily_attendance;
CREATE POLICY attendance_student_select_own
    ON public.daily_attendance FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.student_profiles sp
            WHERE sp.id = auth.uid()
              AND sp.is_active = true
              AND sp.student_id = daily_attendance.student_id
              AND (sp.college_id IS NULL OR sp.college_id = daily_attendance.college_id)
        )
    );

-- 4. RELOAD POSTGREST SCHEMA CACHE
NOTIFY pgrst, 'reload schema';

-- ==============================================================================
-- 5. ROLLBACK INSTRUCTIONS (MANUAL — ONLY IF REVERTING PHASE 8)
-- ==============================================================================
-- DROP TRIGGER IF EXISTS tr_colleges_protected_columns_guard ON public.colleges;
-- DROP FUNCTION IF EXISTS public.guard_college_protected_columns();
-- DROP TRIGGER IF EXISTS tr_admin_profiles_privilege_escalation_guard ON public.admin_profiles;
-- DROP FUNCTION IF EXISTS public.guard_admin_profile_privilege_escalation();
-- DROP POLICY IF EXISTS student_profiles_admin_all ON public.student_profiles;
-- DROP POLICY IF EXISTS students_student_select_own ON public.students;
-- DROP POLICY IF EXISTS attendance_student_select_own ON public.daily_attendance;
-- NOTIFY pgrst, 'reload schema';
