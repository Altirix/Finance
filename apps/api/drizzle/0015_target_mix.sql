CREATE TABLE "mix_target" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"shares" smallint NOT NULL,
	"bonds" smallint NOT NULL,
	"cash" smallint NOT NULL,
	"crypto" smallint NOT NULL,
	CONSTRAINT "mix_target_single_row" CHECK ("mix_target"."id" = 1),
	CONSTRAINT "mix_target_whole" CHECK ("mix_target"."shares" >= 0 and "mix_target"."bonds" >= 0 and "mix_target"."cash" >= 0 and "mix_target"."crypto" >= 0 and "mix_target"."shares" + "mix_target"."bonds" + "mix_target"."cash" + "mix_target"."crypto" = 100)
);
