ALTER TABLE "orders" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_customer_idem_uidx" ON "orders" USING btree ("customer_id","idempotency_key");