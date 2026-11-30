-- Live updates: every save of an artifact announces itself on the
-- artifact_saved channel when it commits, so an open editor shows an agent's
-- save without a reload (src/lib/live). Every write path moves updated_at
-- (src/lib/edits/save-time.ts), so one trigger covers them all, the old code
-- during a deploy included. The payload names the row and its save time only.
-- The listener does no access check: the stream route lets only editors listen
-- (src/app/api/artifacts/[publicId]/saves), and the editor reads the content
-- through the usual edit check.
CREATE OR REPLACE FUNCTION artifact_announce_save() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('artifact_saved', json_build_object('id', NEW.id, 'savedAt', NEW.updated_at)::text);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER artifact_announce_save
AFTER UPDATE OF updated_at ON artifact
FOR EACH ROW
WHEN (NEW.updated_at IS DISTINCT FROM OLD.updated_at)
EXECUTE FUNCTION artifact_announce_save();
