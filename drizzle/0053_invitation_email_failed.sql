ALTER TABLE "team_invitation" ADD COLUMN "email_failed_at" timestamp;--> statement-breakpoint
CREATE INDEX "team_invitation_email_lower_idx" ON "team_invitation" USING btree (lower("email"));