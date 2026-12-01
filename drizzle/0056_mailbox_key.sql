-- Adding a STORED generated column rewrites each table under an ACCESS
-- EXCLUSIVE lock, and the indexes block writes while they build; the time
-- grows with the number of rows. The lock timeout keeps the deploy
-- from queueing behind a long transaction (which would stall every read of
-- "user" behind it). On a timeout the build fails and the old deployment
-- keeps serving; deploy again. Migrations run in one transaction, so SET
-- LOCAL ends with it, and the last line puts the default back for any
-- migration after this one.
SET LOCAL lock_timeout = '15s';--> statement-breakpoint
ALTER TABLE "team_invitation" ADD COLUMN "mailbox_key" text GENERATED ALWAYS AS (mailbox_key("email")) STORED;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "mailbox_key" text GENERATED ALWAYS AS (mailbox_key("email")) STORED;--> statement-breakpoint
CREATE INDEX "team_invitation_mailbox_key_idx" ON "team_invitation" USING btree ("mailbox_key");--> statement-breakpoint
CREATE INDEX "user_mailbox_key_idx" ON "user" USING btree ("mailbox_key");--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
