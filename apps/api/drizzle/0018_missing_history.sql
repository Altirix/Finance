ALTER TABLE "accounts" ADD COLUMN "gap_dismissed" text;--> statement-breakpoint
ALTER TABLE "share_moves" ADD COLUMN "source" text DEFAULT 'connection' NOT NULL;--> statement-breakpoint
ALTER TABLE "share_moves" ADD CONSTRAINT "share_moves_source" CHECK ("share_moves"."source" in ('manual', 'connection', 'file', 'prices'));