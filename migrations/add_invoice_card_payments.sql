ALTER TABLE payments
  ADD COLUMN processing_fee DECIMAL(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN stripe_payment_intent_id VARCHAR(255) NULL,
  ADD UNIQUE KEY payments_stripe_payment_intent_id (stripe_payment_intent_id);
