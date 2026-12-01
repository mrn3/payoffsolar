-- Migration: Add delivery option to orders
-- Description: How the customer will receive a solar panel freight delivery, chosen at checkout
-- (loading_dock, own_equipment, terminal_pickup, liftgate_commercial, liftgate_residential)

ALTER TABLE orders
  ADD COLUMN delivery_option VARCHAR(50) NULL AFTER pro_number;
