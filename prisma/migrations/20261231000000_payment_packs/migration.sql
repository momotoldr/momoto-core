-- How many strip packs (3 strips for one price, New Year 2027) priced a payment.
ALTER TABLE "Payment" ADD COLUMN "packs" INTEGER NOT NULL DEFAULT 0;
