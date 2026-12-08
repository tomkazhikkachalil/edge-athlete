-- ============================================================================
-- 331_browser_cannot_write_guarded_columns.sql — the database holds what a
-- route decides (docs/specs/family-console.md, "The bullet-proof round")
-- ============================================================================
-- Found Dec 8 2026 by a probe on staging: a managed athlete signed in with
-- their own session could, with one direct table call and no app screen,
--   * set their held post to `published`, or insert one already published;
--   * open their own `visibility`, `messaging_permission`, `comment_moderation`
--     (which also undoes Lock now);
--   * set their own `supervision_state` to `self` (leave supervision).
-- The policies allow it: `profiles_update_policy` is `id = auth.uid()` on every
-- column, `posts_update_policy` lets the owner or a guardian write any column.
-- Every one of these facts has ONE writer in the app, and each writes through
-- the service role after its own checks. So the rule here is simple:
--
--   A BROWSER (a request whose JWT role is `authenticated` or `anon`) cannot
--   change these columns. The service role and the SQL editor are not held.
--
--   profiles, every account:     supervision_state, dob_locked,
--                                moderation_state, moderation_until
--   profiles, a managed athlete: visibility, messaging_permission,
--                                comment_moderation, dob, birthday, user_type
--                                (the list PUT /api/profile already strips)
--   posts, every account:        a post that is `hidden` / `profile_hidden`
--                                stays so
--   posts, a managed athlete's:  status may only become `pending_approval`
--                                (the resend) or `draft`; a new row is
--                                `pending_approval` unless it is a `draft`
--
-- A held value is kept silently (the write of the other columns goes through),
-- the same shape as 329's stamp columns. Nothing in the app writes these
-- columns with a user's session: checked route by route before this file
-- (posts: every status write is the service role; group-posts inserts a
-- `draft`; profiles: the three safety columns are written by the guardian
-- routes, Controls, the lock and the handover, all service role).
--
-- Idempotent. Run on staging (scripts/staging-sql.mjs) and on production
-- (SQL editor), after 330.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guard_profile_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  caller text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
BEGIN
  IF caller NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  NEW.supervision_state := OLD.supervision_state;
  NEW.dob_locked := OLD.dob_locked;
  NEW.moderation_state := OLD.moderation_state;
  NEW.moderation_until := OLD.moderation_until;
  IF OLD.supervision_state = 'supervised' THEN
    NEW.visibility := OLD.visibility;
    NEW.messaging_permission := OLD.messaging_permission;
    NEW.comment_moderation := OLD.comment_moderation;
    NEW.dob := OLD.dob;
    NEW.birthday := OLD.birthday;
    NEW.user_type := OLD.user_type;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.guard_profile_columns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_profile_columns() TO service_role;
DROP TRIGGER IF EXISTS guard_profile_columns ON public.profiles;
-- "a_" sorts first: the guard runs before sync_profile_privacy and the rest,
-- so they see the kept values.
DROP TRIGGER IF EXISTS a_guard_profile_columns ON public.profiles;
CREATE TRIGGER a_guard_profile_columns BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.guard_profile_columns();

-- SECURITY DEFINER: the owner's supervision_state is read whoever writes (a
-- guardian's session may not see every column of the athlete's row).
CREATE OR REPLACE FUNCTION public.guard_post_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  caller text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  managed boolean;
BEGIN
  IF caller NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
      RETURN NEW;
    END IF;
    -- A post taken down stays down.
    IF OLD.status IN ('hidden', 'profile_hidden') THEN
      NEW.status := OLD.status;
      RETURN NEW;
    END IF;
  END IF;
  SELECT (p.supervision_state = 'supervised') INTO managed FROM public.profiles p WHERE p.id = NEW.profile_id;
  IF COALESCE(managed, false) THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status IS DISTINCT FROM 'draft' THEN
        NEW.status := 'pending_approval';
      END IF;
    ELSIF NEW.status NOT IN ('pending_approval', 'draft') THEN
      NEW.status := OLD.status;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.guard_post_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_post_status() TO service_role;
DROP TRIGGER IF EXISTS a_guard_post_status ON public.posts;
CREATE TRIGGER a_guard_post_status BEFORE INSERT OR UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.guard_post_status();

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (331, '331_browser_cannot_write_guarded_columns.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 331 APPLIED | 2 | false | 331
SELECT '331 APPLIED' AS result,
  (SELECT count(*) FROM pg_trigger WHERE tgname IN ('a_guard_profile_columns', 'a_guard_post_status') AND NOT tgisinternal) AS triggers_expect_2,
  (has_function_privilege('authenticated', 'public.guard_profile_columns()', 'EXECUTE') OR has_function_privilege('authenticated', 'public.guard_post_status()', 'EXECUTE')) AS browser_can_call_expect_false,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_331;
