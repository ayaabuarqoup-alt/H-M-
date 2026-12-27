import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createProductionPreview } from './production-preview.mjs';

const api = await createProductionPreview(undefined, { enableOrderEntry: true, enableOrderFilters: true, enablePurchaseArchive: true, enableOrderDrafts: true, defaultTransactionCurrency: 'ILS' });
api.listen(8771, '127.0.0.1');
await once(api, 'listening');

const cli = fileURLToPath(new URL('./node_modules/@angular/cli/bin/ng.js', import.meta.url));
const angular = spawn(process.execPath, [cli, 'serve', '--host', '127.0.0.1', '--port', '8770'], { stdio: 'inherit' });
process.once('SIGINT', () => angular.kill());
process.once('SIGTERM', () => angular.kill());
try {
  const [code] = await once(angular, 'exit');
  process.exitCode = code ?? 0;
} finally {
  api.close();
}
