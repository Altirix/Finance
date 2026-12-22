CREATE TABLE "bank_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"date" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"payee" text NOT NULL,
	"detail" text,
	"bank_category" text,
	"chosen_category" text,
	CONSTRAINT "bank_payments_account_ref" UNIQUE("account_id","ref"),
	CONSTRAINT "bank_payments_amount" CHECK ("bank_payments"."amount_minor" <> 0),
	CONSTRAINT "bank_payments_bank_category" CHECK ("bank_payments"."bank_category" in ('home', 'bills', 'groceries', 'eating_out', 'transport', 'shopping', 'leisure', 'holidays', 'health', 'family', 'giving', 'cash', 'other', 'income', 'transfer')),
	CONSTRAINT "bank_payments_chosen_category" CHECK ("bank_payments"."chosen_category" in ('home', 'bills', 'groceries', 'eating_out', 'transport', 'shopping', 'leisure', 'holidays', 'health', 'family', 'giving', 'cash', 'other', 'income', 'transfer'))
);
--> statement-breakpoint
CREATE TABLE "bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"every" text NOT NULL,
	"starts_on" date NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "bills_every" CHECK ("bills"."every" in ('week', 'two_weeks', 'four_weeks', 'month', 'quarter', 'half_year', 'year')),
	CONSTRAINT "bills_amount" CHECK ("bills"."amount_minor" <> 0)
);
--> statement-breakpoint
CREATE TABLE "category_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"text" text NOT NULL,
	"category" text NOT NULL,
	CONSTRAINT "category_rules_category" CHECK ("category_rules"."category" in ('home', 'bills', 'groceries', 'eating_out', 'transport', 'shopping', 'leisure', 'holidays', 'health', 'family', 'giving', 'cash', 'other', 'income', 'transfer'))
);
--> statement-breakpoint
ALTER TABLE "bank_payments" ADD CONSTRAINT "bank_payments_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_payments_date" ON "bank_payments" USING btree ("date");--> statement-breakpoint
CREATE INDEX "bills_account" ON "bills" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "category_rules_text" ON "category_rules" USING btree (lower("text"));