// One-shot fix, 2026-12-09: turn OFF the uploaded Thrds "Jeans" size chart (boys-stack-fit-spec.png).
// Why: Willabor asked for it off (relayed by Speedy, online-operations/listing-rules). The lookups
// getBrandSizeChartByCategory / getMostUsedSizeChart (server/storage.ts) match vendor_id + exact category
// and do NOT filter is_active, so is_active=false alone would not stop Generate. The category rename does.
// Nothing is deleted. Undo: set category back to 'Jeans' and is_active back to true for this id.
// Run inside the app container: node /tmp/2026-12-09-thrds-jeans-chart-off.mjs [--commit]
// Without --commit it prints the rows and rolls back.
import { createRequire } from 'node:module';
const { Client } = createRequire(import.meta.url)('/app/node_modules/pg');

const ID = '81cf7174-7395-4421-a3f9-f1987f91a136';
const VENDOR = '6cc10949-6965-4d78-9a7f-b171bd57e120';
const NEW_CATEGORY = 'Jeans (off 2026-12-09)';
const commit = process.argv.includes('--commit');

const show = async (c, label) => {
  const r = await c.query(
    'select id, category, is_active, upload_method, original_file_name from brand_size_charts where vendor_id = $1 order by category, id',
    [VENDOR]);
  console.log(label, JSON.stringify(r.rows));
};

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('begin');
    await show(c, 'before');
    const u = await c.query(
      "update brand_size_charts set is_active = false, category = $2, updated_at = now() where id = $1 and vendor_id = $3 and category = 'Jeans' and original_file_name = 'boys-stack-fit-spec.png'",
      [ID, NEW_CATEGORY, VENDOR]);
    if (u.rowCount !== 1) throw new Error('expected 1 row, got ' + u.rowCount);
    await show(c, 'after');
    const j = await c.query("select count(*)::int as n from brand_size_charts where vendor_id = $1 and category = 'Jeans'", [VENDOR]);
    console.log('rows with category Jeans for this vendor:', j.rows[0].n);
    await c.query(commit ? 'commit' : 'rollback');
    console.log(commit ? 'COMMITTED' : 'DRY RUN, rolled back');
  } catch (e) {
    await c.query('rollback').catch(() => {});
    console.log('ERROR, rolled back:', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
