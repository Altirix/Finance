CREATE TABLE "account_fees" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"rate" numeric(38, 18) NOT NULL,
	"most_minor" bigint,
	"fixed_minor" bigint NOT NULL,
	CONSTRAINT "account_fees_amounts" CHECK ("account_fees"."rate" >= 0 and "account_fees"."most_minor" >= 0 and "account_fees"."fixed_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "fund_charges" (
	"instrument_id" uuid PRIMARY KEY NOT NULL,
	"charge" numeric(38, 18) NOT NULL,
	CONSTRAINT "fund_charges_charge" CHECK ("fund_charges"."charge" >= 0)
);
--> statement-breakpoint
ALTER TABLE "account_fees" ADD CONSTRAINT "account_fees_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_charges" ADD CONSTRAINT "fund_charges_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE no action ON UPDATE no action;