import { connect } from '../src/repositories/store.js';
import { loadConfig } from '../src/config.js';
const s = await connect(loadConfig());
try {
  console.log(
    'Database ready:',
    await s.customers.countDocuments(),
    'customers,',
    await s.invoices.countDocuments(),
    'invoices. Existing changes preserved.',
  );
} finally {
  await s.db.client.close();
}
