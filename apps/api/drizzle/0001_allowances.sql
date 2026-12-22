CREATE TABLE "tax_years" (
	"year" smallint PRIMARY KEY NOT NULL,
	"pension_limit" text NOT NULL,
	"tapered_limit_minor" bigint,
	"pension_total_minor" bigint,
	CONSTRAINT "tax_years_pension_limit" CHECK ("tax_years"."pension_limit" in ('standard', 'tapered', 'drawn')),
	CONSTRAINT "tax_years_tapered" CHECK (("tax_years"."pension_limit" = 'tapered') = ("tax_years"."tapered_limit_minor" is not null)),
	CONSTRAINT "tax_years_amounts" CHECK ("tax_years"."tapered_limit_minor" >= 0 and "tax_years"."pension_total_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "flexible" boolean DEFAULT false NOT NULL;