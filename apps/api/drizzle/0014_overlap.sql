CREATE TABLE "fund_lists" (
	"isin" text PRIMARY KEY NOT NULL,
	"as_of" date,
	"lines" jsonb,
	"checked_on" date NOT NULL,
	"failed" boolean NOT NULL,
	CONSTRAINT "fund_lists_whole" CHECK (("fund_lists"."as_of" is null) = ("fund_lists"."lines" is null))
);
--> statement-breakpoint
CREATE TABLE "stand_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instrument_id" uuid,
	"account_id" uuid,
	"stand_in" text NOT NULL,
	CONSTRAINT "stand_ins_instrument_id_unique" UNIQUE("instrument_id"),
	CONSTRAINT "stand_ins_account_id_unique" UNIQUE("account_id"),
	CONSTRAINT "stand_ins_one_owner" CHECK (("stand_ins"."instrument_id" is null) <> ("stand_ins"."account_id" is null)),
	CONSTRAINT "stand_ins_stand_in" CHECK ("stand_ins"."stand_in" in ('all_world', 'global_all_cap', 'developed_world', 'sp500', 'uk', 'ftse100', 'europe', 'emerging', 'mix_80', 'mix_60', 'mix_40', 'global_bonds', 'gilts'))
);
--> statement-breakpoint
ALTER TABLE "stand_ins" ADD CONSTRAINT "stand_ins_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stand_ins" ADD CONSTRAINT "stand_ins_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;