CREATE TABLE "forecast_plan" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"born_on" date NOT NULL,
	"stop_age" smallint NOT NULL,
	"until_age" smallint NOT NULL,
	"spending_minor" bigint NOT NULL,
	"pension_monthly_minor" bigint NOT NULL,
	"other_monthly_minor" bigint NOT NULL,
	"state_pension_minor" bigint NOT NULL,
	"state_pension_age" smallint NOT NULL,
	"pension_age" smallint NOT NULL,
	"growth" numeric(38, 18) NOT NULL,
	"swing" numeric(38, 18) NOT NULL,
	"count_savings" boolean NOT NULL,
	"count_crypto" boolean NOT NULL,
	CONSTRAINT "forecast_plan_single_row" CHECK ("forecast_plan"."id" = 1),
	CONSTRAINT "forecast_plan_ages" CHECK ("forecast_plan"."stop_age" < "forecast_plan"."until_age"),
	CONSTRAINT "forecast_plan_amounts" CHECK ("forecast_plan"."spending_minor" >= 0 and "forecast_plan"."pension_monthly_minor" >= 0 and "forecast_plan"."other_monthly_minor" >= 0 and "forecast_plan"."state_pension_minor" >= 0 and "forecast_plan"."growth" >= 0 and "forecast_plan"."swing" >= 0)
);
