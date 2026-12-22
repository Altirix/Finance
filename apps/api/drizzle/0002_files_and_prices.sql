CREATE TABLE "cash_balances" (
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "cash_balances_account_id_date_pk" PRIMARY KEY("account_id","date")
);
--> statement-breakpoint
CREATE TABLE "instrument_aliases" (
	"key" text PRIMARY KEY NOT NULL,
	"instrument_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_listings" (
	"instrument_id" uuid PRIMARY KEY NOT NULL,
	"code" text,
	"currency" text,
	"isin" text,
	"checked_on" date,
	CONSTRAINT "price_listings_whole" CHECK (("price_listings"."code" is null) = ("price_listings"."currency" is null))
);
--> statement-breakpoint
ALTER TABLE "cash_balances" ADD CONSTRAINT "cash_balances_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instrument_aliases" ADD CONSTRAINT "instrument_aliases_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_listings" ADD CONSTRAINT "price_listings_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "instrument_aliases_instrument" ON "instrument_aliases" USING btree ("instrument_id");