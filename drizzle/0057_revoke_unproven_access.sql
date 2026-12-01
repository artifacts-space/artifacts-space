-- When an account's address is confirmed after it was not, every way in that
-- someone made before the inbox was proved is revoked in the same statement
-- (src/lib/auth/unproven-access-rules.ts is the source of truth for the
-- condition and the statements below; unproven-access-rules.test.ts checks
-- this file holds each one word for word). A trigger, not a Better Auth
-- hook: only here are the old and new row both visible, and no path can
-- confirm an address without it. Adding a function and a trigger changes no
-- data and nothing the old code reads; the trigger only acts on a later
-- confirmation, the moment the old code's own sign-in would confirm too.
-- No statement may raise on stored data: a failure would undo the
-- confirmation after Better Auth already deleted the account's logins and
-- sessions. So `verification` is searched as text, never cast to JSON.
CREATE OR REPLACE FUNCTION revoke_unproven_access() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM session WHERE user_id = NEW.id;
  DELETE FROM api_token WHERE user_id = NEW.id OR user_id IN (SELECT user_id FROM agent WHERE owner_id = NEW.id);
  DELETE FROM oauth_client WHERE user_id = NEW.id;
  DELETE FROM oauth_access_token WHERE user_id = NEW.id;
  DELETE FROM oauth_refresh_token WHERE user_id = NEW.id;
  DELETE FROM oauth_consent WHERE user_id = NEW.id;
  DELETE FROM mcp_connection WHERE user_id = NEW.id;
  DELETE FROM push_subscription WHERE user_id = NEW.id;
  UPDATE team_invitation SET status = 'canceled' WHERE inviter_id = NEW.id AND status = 'pending';
  DELETE FROM verification WHERE strpos(value, '"userId":' || to_json(NEW.id)::text) > 0;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER user_revoke_unproven_access
AFTER UPDATE OF email_verified ON "user"
FOR EACH ROW
WHEN (OLD.email_verified = false AND NEW.email_verified = true)
EXECUTE FUNCTION revoke_unproven_access();
