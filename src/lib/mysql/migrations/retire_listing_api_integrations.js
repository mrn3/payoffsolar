/**
 * Migration: retire the marketplace API listing integrations.
 *
 * Listings are now posted by hand from the Listings page, so this removes:
 * - listings created by the old API integration (Facebook catalog items, not real Marketplace posts),
 * - stored marketplace credentials, listing templates and listing image tables,
 * - platforms other than Facebook Marketplace and KSL,
 * - product_listings columns used only by the API sync.
 *
 * Idempotent. Run from the project root: node src/lib/mysql/migrations/retire_listing_api_integrations.js
 */

const KEPT_PLATFORMS = ['facebook_marketplace', 'ksl'];

async function columnExists(connection, table, column) {
  const [rows] = await connection.execute(
    `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return rows.length > 0;
}

async function up(connection) {
  if (await columnExists(connection, 'product_listings', 'external_listing_id')) {
    const [result] = await connection.execute('DELETE FROM product_listings WHERE external_listing_id IS NOT NULL');
    console.log(`✓ Removed ${result.affectedRows} listings created by the old API integration`);
  }

  await connection.execute('DROP TABLE IF EXISTS listing_images');
  await connection.execute('DROP TABLE IF EXISTS platform_credentials');
  console.log('✓ Dropped listing_images and platform_credentials (stored marketplace credentials)');

  const [foreignKeys] = await connection.execute(
    `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_listings' AND REFERENCED_TABLE_NAME = 'listing_templates'`
  );
  for (const { CONSTRAINT_NAME } of foreignKeys) {
    await connection.execute(`ALTER TABLE product_listings DROP FOREIGN KEY \`${CONSTRAINT_NAME}\``);
  }
  for (const column of ['template_id', 'external_listing_id', 'error_message', 'auto_sync']) {
    if (await columnExists(connection, 'product_listings', column)) {
      await connection.execute(`ALTER TABLE product_listings DROP COLUMN \`${column}\``);
      console.log(`✓ Dropped product_listings.${column}`);
    }
  }
  await connection.execute('DROP TABLE IF EXISTS listing_templates');
  console.log('✓ Dropped listing_templates');

  const [platforms] = await connection.execute(
    `DELETE FROM listing_platforms WHERE name NOT IN (${KEPT_PLATFORMS.map(() => '?').join(', ')})`,
    KEPT_PLATFORMS
  );
  console.log(`✓ Removed ${platforms.affectedRows} unused listing platforms`);

  await connection.execute("DELETE FROM product_listings WHERE status NOT IN ('active', 'ended')");
  await connection.execute(
    "ALTER TABLE product_listings MODIFY status ENUM('active', 'ended') NOT NULL DEFAULT 'active'"
  );
  console.log('✓ product_listings.status is now active/ended');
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
      console.log('✅ Listing API integrations retired');
    } finally {
      await connection.end();
    }
  })().catch(error => {
    console.error('❌ Migration failed:', error.message);
    process.exit(1);
  });
}
