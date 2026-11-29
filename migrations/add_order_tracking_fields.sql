-- Migration: Add freight tracking fields to orders
-- Description: Carrier and PRO number so orders can link to the carrier's tracking page

ALTER TABLE orders
  ADD COLUMN carrier_name VARCHAR(100) NULL AFTER notes,
  ADD COLUMN pro_number VARCHAR(100) NULL AFTER carrier_name;
