ALTER TABLE "team_invitation" ADD COLUMN "link_token_hash" text;--> statement-breakpoint
ALTER TABLE "team_invitation" ADD COLUMN "link_used_at" timestamp;