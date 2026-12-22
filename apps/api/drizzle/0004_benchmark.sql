CREATE TABLE "benchmark_choice" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"benchmark" text NOT NULL,
	"checked_on" date,
	CONSTRAINT "benchmark_choice_single_row" CHECK ("benchmark_choice"."id" = 1),
	CONSTRAINT "benchmark_choice_benchmark" CHECK ("benchmark_choice"."benchmark" in ('all_world', 'developed_world', 'sp500', 'ftse100'))
);
--> statement-breakpoint
CREATE TABLE "benchmark_prices" (
	"benchmark" text NOT NULL,
	"date" date NOT NULL,
	"price" numeric(38, 18) NOT NULL,
	CONSTRAINT "benchmark_prices_benchmark_date_pk" PRIMARY KEY("benchmark","date"),
	CONSTRAINT "benchmark_prices_benchmark" CHECK ("benchmark_prices"."benchmark" in ('all_world', 'developed_world', 'sp500', 'ftse100')),
	CONSTRAINT "benchmark_prices_positive" CHECK ("benchmark_prices"."price" > 0)
);
