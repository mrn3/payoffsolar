-- Migration: Add order_fulfillments table
-- Description: Records shipments booked through fulfillment providers (e.g. InXpress LTL freight)

CREATE TABLE IF NOT EXISTS order_fulfillments (
  id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
  order_id VARCHAR(36) NOT NULL,
  provider VARCHAR(50) NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'booked',
  carrier_name VARCHAR(255) NULL,
  carrier_scac VARCHAR(20) NULL,
  service_description VARCHAR(255) NULL,
  price DECIMAL(10, 2) NULL,
  external_id VARCHAR(100) NULL,
  bol_number VARCHAR(100) NULL,
  pro_number VARCHAR(100) NULL,
  pickup_number VARCHAR(100) NULL,
  pickup_date DATE NULL,
  details JSON NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  INDEX idx_order_fulfillments_order_id (order_id)
);
