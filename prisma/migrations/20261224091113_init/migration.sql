-- CreateEnum
CREATE TYPE "trade" AS ENUM ('PLUMBING', 'ELECTRICAL', 'CLEANING', 'APPLIANCE_REPAIR');

-- CreateEnum
CREATE TYPE "technician_status" AS ENUM ('AVAILABLE', 'EN_ROUTE', 'ON_JOB', 'OFF_DUTY');

-- CreateEnum
CREATE TYPE "job_status" AS ENUM ('UNASSIGNED', 'ASSIGNED', 'EN_ROUTE', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "technicians" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "trades" "trade"[],
    "status" "technician_status" NOT NULL DEFAULT 'AVAILABLE',
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "position_at" TIMESTAMPTZ(3),
    "base_lat" DOUBLE PRECISION NOT NULL,
    "base_lng" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "technicians_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "trade" "trade" NOT NULL,
    "customer_name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "status" "job_status" NOT NULL DEFAULT 'UNASSIGNED',
    "technician_id" UUID,
    "scheduled_start" TIMESTAMPTZ(3),
    "duration_minutes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "companies_slug_key" ON "companies"("slug");

-- CreateIndex
CREATE INDEX "technicians_company_id_status_idx" ON "technicians"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "technicians_company_id_email_key" ON "technicians"("company_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "technicians_id_company_id_key" ON "technicians"("id", "company_id");

-- CreateIndex
CREATE INDEX "jobs_company_id_status_idx" ON "jobs"("company_id", "status");

-- CreateIndex
CREATE INDEX "jobs_company_id_technician_id_idx" ON "jobs"("company_id", "technician_id");

-- CreateIndex
CREATE INDEX "jobs_company_id_scheduled_start_idx" ON "jobs"("company_id", "scheduled_start");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_company_id_reference_key" ON "jobs"("company_id", "reference");

-- AddForeignKey
ALTER TABLE "technicians" ADD CONSTRAINT "technicians_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_technician_id_company_id_fkey" FOREIGN KEY ("technician_id", "company_id") REFERENCES "technicians"("id", "company_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here on: Prisma cannot express CHECK constraints, and its
-- drift check does not see them.

-- AddCheckConstraint
ALTER TABLE "technicians"
    ADD CONSTRAINT "technicians_lat_check" CHECK ("lat" BETWEEN -90 AND 90),
    ADD CONSTRAINT "technicians_lng_check" CHECK ("lng" BETWEEN -180 AND 180),
    ADD CONSTRAINT "technicians_base_lat_check" CHECK ("base_lat" BETWEEN -90 AND 90),
    ADD CONSTRAINT "technicians_base_lng_check" CHECK ("base_lng" BETWEEN -180 AND 180),
    -- The column is nullable (Prisma lists are), and a NULL check result passes.
    ADD CONSTRAINT "technicians_trades_check" CHECK ("trades" IS NOT NULL AND cardinality("trades") >= 1);

-- AddCheckConstraint
ALTER TABLE "jobs"
    ADD CONSTRAINT "jobs_lat_check" CHECK ("lat" BETWEEN -90 AND 90),
    ADD CONSTRAINT "jobs_lng_check" CHECK ("lng" BETWEEN -180 AND 180),
    ADD CONSTRAINT "jobs_duration_minutes_check" CHECK ("duration_minutes" BETWEEN 15 AND 480);
