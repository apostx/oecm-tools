-- shop-db-production
--
-- A snapshot of Shop database; origin: captured; capturedAt: 2026-10-05; revision: 0042
--
-- As read from the production database.
--
-- For PostgreSQL.

SET standard_conforming_strings = on;

CREATE SCHEMA IF NOT EXISTS "ops";
CREATE SCHEMA IF NOT EXISTS "shop";

CREATE TYPE "status" AS ENUM ('new', 'paid');

CREATE TABLE "shop"."orders" (
  "id" bigint NOT NULL,
  "status" "status" DEFAULT 'new',
  "created_at" timestamptz DEFAULT now(),
  PRIMARY KEY ("id"),
  CONSTRAINT "orders_created_key" UNIQUE ("created_at")
);
CREATE INDEX "orders_status_idx" ON "shop"."orders" ("status");
COMMENT ON TABLE "shop"."orders" IS 'One row for each order.';

CREATE TABLE "shop"."order_lines" (
  "order_id" bigint,
  "line" int,
  PRIMARY KEY ("order_id", "line")
);

CREATE TABLE "ops"."audit_log" (
  "at" timestamptz
);

ALTER TABLE "shop"."order_lines" ADD FOREIGN KEY ("order_id") REFERENCES "shop"."orders" ("id");
