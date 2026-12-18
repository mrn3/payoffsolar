/**
 * Migration: map catalog products to their ware.solar products and promo codes.
 *
 * Only adds mappings that don't exist yet (matched by product SKU), so edits made in the app are kept.
 * Idempotent. Run from the project root: node src/lib/mysql/migrations/seed_ware_solar_products.js
 */

const WARE_SOLAR_PRODUCTS = [
  { sku: 'ecoflow-stream-microinverter', variantId: '47056894099713', handle: 'ecoflow-stream-microinverter', code: 'STREAMMATT' },
  { sku: 'EZ1-LV-NA', variantId: '48746310533377', handle: 'apsystems-ez1-lv-120v-plug-in-solar-microinverter', code: 'EZ1MATT' },
  { sku: 'apsystems-smart-meter', variantId: '50960144072961', handle: 'apsystems-smart-meter', code: 'APMETERMATT' },
  { sku: 'BDM-1200-LV', variantId: '47034258522369', handle: 'nep-bdm-1200-lv-1200w-microinverter-for-120v-grid-tied-plug-and-play', code: 'BDMMATT' },
  { sku: 'BDNZWiFi2', variantId: '48262903267585', handle: 'nep-bdnz-wifi-2-intelligent-net-zero-smart-meter-export-power-controller', code: 'BDNZMATT' },
  { sku: 'HMS-360-1WM-LV HiFlow Pro', variantId: '51512981618945', handle: 'hoymiles-360', code: 'H360MATT' },
];

async function up(connection) {
  await connection.execute(`
    CREATE TABLE IF NOT EXISTS supplier_products (
      id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
      provider VARCHAR(50) NOT NULL,
      product_id VARCHAR(36) NOT NULL,
      variant_id VARCHAR(50) NOT NULL,
      product_url VARCHAR(500) NOT NULL,
      discount_code VARCHAR(100) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      UNIQUE KEY unique_supplier_product (provider, product_id)
    )
  `);

  for (const item of WARE_SOLAR_PRODUCTS) {
    const url = `https://ware.solar/products/${item.handle}?variant=${item.variantId}`;
    const [result] = await connection.execute(
      `INSERT IGNORE INTO supplier_products (provider, product_id, variant_id, product_url, discount_code)
       SELECT 'ware_solar', id, ?, ?, ? FROM products WHERE sku = ? ORDER BY is_active DESC LIMIT 1`,
      [item.variantId, url, item.code, item.sku]
    );
    console.log(result.affectedRows ? `✓ Mapped ${item.sku} → ${item.code}` : `- ${item.sku}: already mapped or not in catalog`);
  }
}

module.exports = { up };

if (require.main === module) {
  const fs = require('fs');
  require('dotenv').config({ path: fs.existsSync('.env.local') ? '.env.local' : '.env' });
  const mysql = require('mysql2/promise');

  (async () => {
    const connection = await mysql.createConnection({
      host: process.env.MYSQL_HOST || 'localhost',
      port: Number(process.env.MYSQL_PORT || 3306),
      user: process.env.MYSQL_USER || 'root',
      password: process.env.MYSQL_PASSWORD || '',
      database: process.env.MYSQL_DATABASE || 'payoffsolar',
    });
    try {
      await up(connection);
      console.log('✅ ware.solar product mappings seeded');
    } finally {
      await connection.end();
    }
  })().catch(error => {
    console.error('❌ Migration failed:', error.message);
    process.exit(1);
  });
}
