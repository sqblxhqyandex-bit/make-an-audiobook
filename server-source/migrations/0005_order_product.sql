-- 0005_order_product.sql
--
-- Records which Waffo product an order pays for, so the Production studio
-- unlock can be checked per product instead of per store. The Product Studio
-- unlock is a separate one-time product from the voluntary support payment.
-- Rows created before this column existed keep NULL and never unlock the
-- studio. This migration runs once and is not re-runnable (ADD COLUMN).

ALTER TABLE orders ADD COLUMN product_id TEXT;

CREATE INDEX IF NOT EXISTS orders_user_product_status ON orders (user_id, product_id, status);
