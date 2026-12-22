CREATE TABLE "regular_savers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"rate" numeric(38, 18) NOT NULL,
	"monthly_max_minor" bigint NOT NULL,
	"monthly_min_minor" bigint NOT NULL,
	"withdrawals" boolean NOT NULL,
	"term_months" smallint NOT NULL,
	"ends_on" date,
	"balance_minor" bigint,
	"paid_month" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regular_savers_opened" CHECK (("regular_savers"."ends_on" is null) = ("regular_savers"."balance_minor" is null)),
	CONSTRAINT "regular_savers_paid_month" CHECK ("regular_savers"."paid_month" is null or "regular_savers"."ends_on" is not null),
	CONSTRAINT "regular_savers_amounts" CHECK ("regular_savers"."rate" >= 0 and "regular_savers"."monthly_min_minor" >= 0 and "regular_savers"."monthly_max_minor" >= "regular_savers"."monthly_min_minor" and "regular_savers"."monthly_max_minor" > 0 and "regular_savers"."balance_minor" >= 0 and "regular_savers"."term_months" > 0)
);
--> statement-breakpoint
CREATE TABLE "saver_money" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"available_minor" bigint NOT NULL,
	"monthly_minor" bigint NOT NULL,
	"easy_rate" numeric(38, 18) NOT NULL,
	"easy_tax_free" boolean NOT NULL,
	"tax_band" text,
	CONSTRAINT "saver_money_single_row" CHECK ("saver_money"."id" = 1),
	CONSTRAINT "saver_money_tax_band" CHECK ("saver_money"."tax_band" in ('basic', 'higher', 'additional')),
	CONSTRAINT "saver_money_amounts" CHECK ("saver_money"."available_minor" >= 0 and "saver_money"."monthly_minor" >= 0 and "saver_money"."easy_rate" >= 0)
);
