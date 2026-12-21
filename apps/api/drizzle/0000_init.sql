CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"institution" text NOT NULL,
	"type" text NOT NULL,
	"currency" text NOT NULL,
	"connection_id" uuid,
	"external_id" text,
	"holdings_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_connection_external" UNIQUE("connection_id","external_id"),
	CONSTRAINT "accounts_type" CHECK ("accounts"."type" in ('isa_stocks', 'isa_cash', 'isa_lifetime', 'pension_workplace', 'pension_personal', 'general', 'crypto', 'savings', 'current')),
	CONSTRAINT "accounts_currency" CHECK ("accounts"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "cash_flows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"kind" text NOT NULL,
	"date" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"instrument_id" uuid,
	"counterpart_id" uuid,
	"note" text,
	"source" text NOT NULL,
	CONSTRAINT "cash_flows_account_ref" UNIQUE("account_id","ref"),
	CONSTRAINT "cash_flows_kind" CHECK ("cash_flows"."kind" in ('contribution', 'withdrawal', 'employer_contribution', 'tax_relief', 'government_bonus', 'transfer_in', 'transfer_out', 'dividend', 'interest', 'fee', 'tax')),
	CONSTRAINT "cash_flows_source" CHECK ("cash_flows"."source" in ('manual', 'connection', 'file', 'prices')),
	CONSTRAINT "cash_flows_amount" CHECK ("cash_flows"."amount_minor" <> 0)
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connector" text NOT NULL,
	"label" text NOT NULL,
	"sealed_credentials" text,
	"cursor" jsonb,
	"last_synced_at" timestamp with time zone,
	"last_problem" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_values" (
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"value_minor" bigint NOT NULL,
	"cash_minor" bigint,
	"source" text NOT NULL,
	CONSTRAINT "daily_values_account_id_date_pk" PRIMARY KEY("account_id","date"),
	CONSTRAINT "daily_values_source" CHECK ("daily_values"."source" in ('manual', 'connection', 'file', 'prices'))
);
--> statement-breakpoint
CREATE TABLE "fx_rates" (
	"currency" text NOT NULL,
	"date" date NOT NULL,
	"per_pound" numeric(38, 18) NOT NULL,
	CONSTRAINT "fx_rates_currency_date_pk" PRIMARY KEY("currency","date"),
	CONSTRAINT "fx_rates_currency" CHECK ("fx_rates"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "fx_rates_positive" CHECK ("fx_rates"."per_pound" > 0)
);
--> statement-breakpoint
CREATE TABLE "holding_values" (
	"account_id" uuid NOT NULL,
	"instrument_id" uuid NOT NULL,
	"date" date NOT NULL,
	"quantity" numeric(38, 18) NOT NULL,
	"cost_minor" bigint,
	"value_minor" bigint,
	CONSTRAINT "holding_values_account_id_date_instrument_id_pk" PRIMARY KEY("account_id","date","instrument_id")
);
--> statement-breakpoint
CREATE TABLE "holdings" (
	"account_id" uuid NOT NULL,
	"instrument_id" uuid NOT NULL,
	"quantity" numeric(38, 18) NOT NULL,
	"cost_minor" bigint,
	"value_minor" bigint,
	CONSTRAINT "holdings_account_id_instrument_id_pk" PRIMARY KEY("account_id","instrument_id")
);
--> statement-breakpoint
CREATE TABLE "instruments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"symbol" text,
	"isin" text,
	CONSTRAINT "instruments_key_unique" UNIQUE("key"),
	CONSTRAINT "instruments_kind" CHECK ("instruments"."kind" in ('share', 'etf', 'fund', 'bond', 'crypto', 'other'))
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"instrument_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"side" text NOT NULL,
	"executed_at" timestamp with time zone NOT NULL,
	"quantity" numeric(38, 18) NOT NULL,
	"unit_price" numeric(38, 18) NOT NULL,
	"price_currency" text NOT NULL,
	"total_minor" bigint NOT NULL,
	"fees_minor" bigint,
	"source" text NOT NULL,
	CONSTRAINT "orders_account_ref" UNIQUE("account_id","ref"),
	CONSTRAINT "orders_side" CHECK ("orders"."side" in ('buy', 'sell')),
	CONSTRAINT "orders_source" CHECK ("orders"."source" in ('manual', 'connection', 'file', 'prices')),
	CONSTRAINT "orders_currency" CHECK ("orders"."price_currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "orders_amounts" CHECK ("orders"."quantity" > 0 and "orders"."total_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "owner" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"password_hash" text NOT NULL,
	"password_set_at" timestamp with time zone NOT NULL,
	CONSTRAINT "owner_single_row" CHECK ("owner"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "prices" (
	"instrument_id" uuid NOT NULL,
	"date" date NOT NULL,
	"price" numeric(38, 18) NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "prices_instrument_id_date_pk" PRIMARY KEY("instrument_id","date"),
	CONSTRAINT "prices_currency" CHECK ("prices"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_flows" ADD CONSTRAINT "cash_flows_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_flows" ADD CONSTRAINT "cash_flows_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_flows" ADD CONSTRAINT "cash_flows_counterpart_id_cash_flows_id_fk" FOREIGN KEY ("counterpart_id") REFERENCES "public"."cash_flows"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_values" ADD CONSTRAINT "daily_values_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holding_values" ADD CONSTRAINT "holding_values_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holding_values" ADD CONSTRAINT "holding_values_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holdings" ADD CONSTRAINT "holdings_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holdings" ADD CONSTRAINT "holdings_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prices" ADD CONSTRAINT "prices_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_flows_account_date" ON "cash_flows" USING btree ("account_id","date");--> statement-breakpoint
CREATE INDEX "cash_flows_instrument" ON "cash_flows" USING btree ("instrument_id");--> statement-breakpoint
CREATE INDEX "cash_flows_counterpart" ON "cash_flows" USING btree ("counterpart_id");--> statement-breakpoint
CREATE INDEX "holding_values_instrument" ON "holding_values" USING btree ("instrument_id","date");--> statement-breakpoint
CREATE INDEX "holdings_instrument" ON "holdings" USING btree ("instrument_id");--> statement-breakpoint
CREATE INDEX "orders_account_time" ON "orders" USING btree ("account_id","executed_at");--> statement-breakpoint
CREATE INDEX "orders_instrument" ON "orders" USING btree ("instrument_id");