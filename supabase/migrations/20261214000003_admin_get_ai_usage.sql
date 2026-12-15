-- QA-513: the admin AI Analytics page shows real AI chat figures.
--
-- Before: /admin/ai showed seeded example figures (admin_portal_context and
-- admin_ai_usage_breakdown): "All AI systems operational · 1.2s avg · 99.9% uptime",
-- "+23.1% vs yesterday", satisfaction stars, "AI -> Appointment %", AI-driven revenue and
-- margin, per-portal metrics, languages and topics.
--
-- Now: admin_get_ai_usage returns counts from the AI chat's own tables (no message text, no
-- patient details):
--   sessions_today        AI chat sessions started today (Dubai day)
--   sessions_7d / _30d    sessions started in the last 7 / 30 days
--   signed_in_30d         of those 30-day sessions, by a signed-in user
--   guest_30d             of those 30-day sessions, without a user (guest)
--   questions_30d         messages written by users in the last 30 days
--   replies_30d           AI replies in the last 30 days
--   helpful_30d           replies rated helpful in the last 30 days (ai_chat_message_feedback = 1)
--   not_helpful_30d       replies rated not helpful in the last 30 days (= -1)
-- Super admins only.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_get_ai_usage()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  day_start timestamptz := (date_trunc('day', now() AT TIME ZONE 'Asia/Dubai')) AT TIME ZONE 'Asia/Dubai';
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can read AI analytics.' USING ERRCODE = 'P0001';
  END IF;

  SELECT jsonb_build_object(
    'sessions_today', (SELECT count(*) FROM public.ai_chat_sessions s WHERE s.started_at >= day_start),
    'sessions_7d', (SELECT count(*) FROM public.ai_chat_sessions s WHERE s.started_at >= now() - interval '7 days'),
    'sessions_30d', (SELECT count(*) FROM public.ai_chat_sessions s WHERE s.started_at >= now() - interval '30 days'),
    'signed_in_30d', (SELECT count(*) FROM public.ai_chat_sessions s
                       WHERE s.started_at >= now() - interval '30 days' AND s.user_id IS NOT NULL),
    'guest_30d', (SELECT count(*) FROM public.ai_chat_sessions s
                   WHERE s.started_at >= now() - interval '30 days' AND s.user_id IS NULL),
    'questions_30d', (SELECT count(*) FROM public.ai_chat_messages m
                       WHERE m.created_at >= now() - interval '30 days' AND m.role = 'user'),
    'replies_30d', (SELECT count(*) FROM public.ai_chat_messages m
                     WHERE m.created_at >= now() - interval '30 days' AND m.role = 'assistant'),
    'helpful_30d', (SELECT count(*) FROM public.ai_chat_message_feedback f
                     WHERE f.created_at >= now() - interval '30 days' AND f.rating = 1),
    'not_helpful_30d', (SELECT count(*) FROM public.ai_chat_message_feedback f
                         WHERE f.created_at >= now() - interval '30 days' AND f.rating = -1)
  )
  INTO payload;

  RETURN payload;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_get_ai_usage() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_get_ai_usage() FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_get_ai_usage() TO authenticated;
