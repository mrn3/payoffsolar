/**
 * Migration: Add pallet pricing columns to products table
 * Description: pallet_quantity (panels per full pallet) and pallet_pricing (JSON overrides for
 * the per-panel pallet discount, additional-pallet shipping percentage and per-zone pallet shipping rates)
 */

const COLUMNS = [
  { name: 'pallet_quantity', definition: 'INT NULL AFTER shipping_methods' },
  { name: 'pallet_pricing', definition: 'JSON NULL AFTER pallet_quantity' },
];

async function columnExists(connection, column) {
  const [rows] = await connection.execute(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = ?`,
    [column]
  );
  return rows.length > 0;
}

async function up(connection) {
  for (const { name, definition } of COLUMNS) {
    if (await columnExists(connection, name)) {
      console.log(`✓ ${name} column already exists in products table`);
    } else {
      await connection.execute(`ALTER TABLE products ADD COLUMN ${name} ${definition}`);
      console.log(`✓ Added ${name} column to products table`);
    }
  }
}

async function down(connection) {
  for (const { name } of [...COLUMNS].reverse()) {
    if (await columnExists(connection, name)) {
      await connection.execute(`ALTER TABLE products DROP COLUMN ${name}`);
      console.log(`✓ Removed ${name} column from products table`);
    }
  }
}

module.exports = { up, down };
