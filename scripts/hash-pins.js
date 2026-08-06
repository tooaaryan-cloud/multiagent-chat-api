/**
 * One-time migration: bcrypt-hash any legacy plaintext PINs in user_details (B11).
 *
 * Usage: node scripts/hash-pins.js
 * Safe to re-run — rows whose PIN is already a bcrypt hash are skipped.
 */
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const { DB } = require('../src/config/constants');

const pool = new Pool({
  host: DB.host,
  user: DB.user,
  password: DB.password,
  database: DB.database,
  port: DB.port,
  ssl: DB.ssl
});

const schema = DB.schema.toLowerCase();

async function main() {
  const { rows } = await pool.query(`SELECT id, pin FROM ${schema}.user_details`);

  let hashed = 0;
  let skipped = 0;

  for (const row of rows) {
    const pin = row.pin || '';

    if (pin.startsWith('$2')) {
      skipped++;
      continue;
    }

    const hash = await bcrypt.hash(String(pin), 10);
    await pool.query(`UPDATE ${schema}.user_details SET pin = $1 WHERE id = $2`, [hash, row.id]);
    hashed++;
    console.log(`Hashed PIN for user id=${row.id}`);
  }

  console.log(`Done. ${hashed} PIN(s) hashed, ${skipped} already hashed.`);
}

main()
  .catch(err => {
    console.error('Migration failed:', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
