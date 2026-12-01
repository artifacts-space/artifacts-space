-- Adding a nullable column takes a brief ACCESS EXCLUSIVE lock on
-- "team_invitation". The lock timeout keeps the deploy from queueing behind
-- a long transaction (which would stall every read of the table behind it).
-- On a timeout the build fails and the old deployment keeps serving; deploy
-- again. Migrations run in one transaction, so SET LOCAL ends with it, and
-- the last line puts the default back for any migration after this one.
SET LOCAL lock_timeout = '15s';--> statement-breakpoint
ALTER TABLE "team_invitation" ADD COLUMN "link_token_hash" text;--> statement-breakpoint
ALTER TABLE "team_invitation" ADD COLUMN "link_used_at" timestamp;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
