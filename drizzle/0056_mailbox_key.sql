ALTER TABLE "team_invitation" ADD COLUMN "mailbox_key" text GENERATED ALWAYS AS (mailbox_key("email")) STORED;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "mailbox_key" text GENERATED ALWAYS AS (mailbox_key("email")) STORED;--> statement-breakpoint
CREATE INDEX "team_invitation_mailbox_key_idx" ON "team_invitation" USING btree ("mailbox_key");--> statement-breakpoint
CREATE INDEX "user_mailbox_key_idx" ON "user" USING btree ("mailbox_key");