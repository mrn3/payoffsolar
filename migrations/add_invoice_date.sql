-- Customer-facing invoice date (editable); NULL falls back to created_at.
ALTER TABLE invoices
  ADD COLUMN invoice_date DATE NULL AFTER status;
