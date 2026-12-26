CREATE TABLE "share_moves" (
	"account_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"instrument_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"date" date NOT NULL,
	"quantity" numeric(38, 18) NOT NULL,
	CONSTRAINT "share_moves_account_id_ref_pk" PRIMARY KEY("account_id","ref"),
	CONSTRAINT "share_moves_kind" CHECK ("share_moves"."kind" in ('split', 'swap')),
	CONSTRAINT "share_moves_quantity" CHECK ("share_moves"."quantity" <> 0)
);
--> statement-breakpoint
ALTER TABLE "share_moves" ADD CONSTRAINT "share_moves_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_moves" ADD CONSTRAINT "share_moves_instrument_id_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instruments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "share_moves_instrument" ON "share_moves" USING btree ("instrument_id");