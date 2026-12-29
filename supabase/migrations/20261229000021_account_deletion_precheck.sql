-- QA-651: the account page asks whether the account can be deleted before WHOOP is disconnected.
-- Deleting the account first disconnects a connected WHOOP (QA-597), because the stored WHOOP key is
-- deleted with the account. delete_current_user_account() then refuses most real patients (any
-- appointment, prescription, lab order, record or conversation), so they lost WHOOP for nothing
-- (Tooraj, 29 Dec 2026).
--
-- The check runs the real deletion for the signed-in user inside a savepoint and always rolls it back,
-- so it answers exactly what delete_current_user_account() would do: its rules, and also any table
-- that still points at the account (for example a removed allergy). Nothing is deleted or changed.
-- delete_current_user_account() itself is not changed. Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.can_delete_current_user_account()
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  BEGIN
    PERFORM public.delete_current_user_account();
    -- The deletion worked: undo it (this block's savepoint rolls back on the exception).
    RAISE EXCEPTION 'account deletion check: rolled back' USING ERRCODE = 'XQ651';
  EXCEPTION
    WHEN SQLSTATE 'XQ651' THEN
      RETURN true;
    WHEN OTHERS THEN
      RETURN false;
  END;
END;
$$;

COMMENT ON FUNCTION public.can_delete_current_user_account() IS
  'QA-651: true when delete_current_user_account() would succeed for the signed-in user. Runs it in a savepoint and always rolls back.';

REVOKE ALL ON FUNCTION public.can_delete_current_user_account() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_delete_current_user_account() FROM anon;
GRANT EXECUTE ON FUNCTION public.can_delete_current_user_account() TO authenticated;
