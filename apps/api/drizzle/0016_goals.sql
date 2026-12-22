CREATE TABLE "goals" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"target_minor" bigint NOT NULL,
	"date" date NOT NULL,
	"growth" numeric(38, 18) NOT NULL,
	CONSTRAINT "goals_amounts" CHECK ("goals"."target_minor" > 0 and "goals"."growth" >= 0)
);
--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;