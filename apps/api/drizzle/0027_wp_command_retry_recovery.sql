ALTER TABLE "wp_commands" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "wp_commands_recovery_idx" ON "wp_commands" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "wp_commands_stale_sending_idx" ON "wp_commands" USING btree ("status","updated_at");