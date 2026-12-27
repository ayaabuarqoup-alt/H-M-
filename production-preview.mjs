import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createOperationsDatabase, demoCatalogProducts, OperationError } from './server/operations.mjs';
import { allowsOperation, demoProfiles, endSession, startSession, viewerFor } from './server/demo-accounts.mjs';
import { canEditProduct, canReadProductionCost, productMetadata } from './product-metadata.mjs';
import { productAssemblyCosts, productionMaterialCosts } from './production-costs.mjs';

const directory = new URL('./data/', import.meta.url);
const snapshotPath = fileURLToPath(new URL('production-preview.sqlite', directory));
const route = '/api/production-preview';
const cookieName = 'hm_angular_production';
const profileLabels = new Map(demoProfiles().map(({ id, label }) => [id, label]));
profileLabels.set('procurement', 'موظف المشتريات');
const operationsAlertProfiles = new Set(['production-partner', 'administration-partner', 'accounting']);
const standardCommands = ['material-issue', 'material-consume', 'material-return', 'production-plan', 'production-log', 'production-receive', 'sale-record',
  'customer-invoice-create', 'customer-payment-create', 'customer-create', 'supplier-create', 'purchase-create', 'purchase-approve', 'purchase-receive',
  'customer-import', 'customer-update', 'customer-archive', 'supplier-import', 'supplier-update', 'supplier-archive',
  'company-invoice-details-save', 'machine-save', 'machine-archive', 'mold-create', 'mold-rename', 'mold-archive', 'machine-service-record'];
const localHosts = new Set(['127.0.0.1:8770', '127.0.0.1:8771', 'localhost:8770', 'localhost:8771']);

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(JSON.stringify(data));
}

async function readJson(request, limit = 8192) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new OperationError('invalid', 415);
  let size = 0;
  const parts = [];
  for await (const part of request) {
    size += part.length;
    if (size > limit) throw new OperationError('invalid', 413);
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new OperationError('invalid', 400);
  }
}

function scopedSession(request, response) {
  const cookie = request.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const authRequest = { headers: { cookie: cookie?.replace(cookieName, 'hm_demo_session') } };
  const authResponse = {
    setHeader(name, value) {
      response.setHeader(name, value.replace('hm_demo_session=', `${cookieName}=`).replace('Path=/;', `Path=${route};`));
    },
  };
  return { authRequest, authResponse };
}

function numericProductCode(code) {
  const digits = code.replace(/[٠-٩]/gu, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/gu, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
  return /^\d+$/u.test(digits) ? BigInt(digits) : null;
}

function suggestProductCode(products, productDetails) {
  const used = new Set();
  let last = 0n;
  for (const { id, kind } of products) {
    const code = numericProductCode(productDetails[id]?.code || id);
    const original = numericProductCode(id);
    if (original !== null) used.add(original);
    if (code !== null) {
      used.add(code);
      if (kind === 'finished' && !demoCatalogProducts.has(id) && code > last) last = code;
    }
  }
  let next = last + 1n;
  while (used.has(next)) next++;
  const suggestion = String(next);
  return suggestion.length <= 20 ? suggestion : null;
}

export async function createProductionPreview(databasePath = snapshotPath, {
  enableSalesReturns = false, enableOrderEntry = false, enableMaintenanceAlerts = false, enableOrderFilters = false, enablePurchaseArchive = false, enableOrderDrafts = false, enableOrderProgress = false, defaultTransactionCurrency, invoiceCostConversions,
} = {}) {
  const commands = new Set(standardCommands);
  if (enableSalesReturns) commands.add('customer-return-create');
  if (enableOrderEntry) commands.add('order-create');
  if (enablePurchaseArchive) commands.add('purchase-archive');
  if (enableOrderDrafts) for (const action of ['sales-draft-create', 'sales-draft-save', 'purchase-draft-create', 'purchase-draft-save']) commands.add(action);
  const operations = createOperationsDatabase(databasePath, { invoiceCostConversions });
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA busy_timeout = 5000');
  const metadata = productMetadata(db, join(dirname(databasePath), 'product-images'));
  await metadata.migratePhotos();
  const catalogQuery = db.prepare(`SELECT p.id, p.name, p.kind, COALESCE(raw.unit, p.unit) AS unit, p.threshold,
    COALESCE(raw.source_unit, finished.source_unit, assembly.source_unit) AS sourceUnit,
    raw.material_number AS materialNumber,
    EXISTS (SELECT 1 FROM purchasable_catalog allowed WHERE allowed.id = p.id) AS purchasable,
    p.archived AS archived FROM products p
    LEFT JOIN factory_raw_catalog raw ON raw.product_id = p.id
    LEFT JOIN factory_finished_catalog finished ON finished.product_id = p.id
    LEFT JOIN factory_assembly_catalog assembly ON assembly.product_id = p.id ORDER BY p.id`);
  const productMaterials = db.prepare('SELECT product_id AS product, material_id AS material FROM production_weighted_materials');
  const recentProductionLogs = db.prepare(`SELECT log.id, work.id AS workOrderId, work.shift, work.work_date AS workDate,
    COALESCE(machine.code, work.machine) AS machine, product.name AS product, log.good, log.scrap,
    log.scrap_reason AS scrapReason, log.recorded_at AS recordedAt, log.recorded_by AS recordedBy
    FROM production_logs log JOIN work_orders work ON work.id = log.work_order_id
    JOIN orders ON orders.id = work.order_id JOIN products product ON product.id = orders.product
    LEFT JOIN machine_catalog machine ON machine.machine_id = work.machine
    ORDER BY log.id DESC LIMIT 20`);
  const audit = db.prepare(`
    SELECT * FROM (
      SELECT 'production-log' AS action, 'MO-' || work_order_id AS subject, recorded_by AS actor, recorded_at AS date FROM production_logs
      UNION ALL SELECT 'material-' || kind, 'MO-' || work_order_id, recorded_by, recorded_at FROM work_material_movements
      UNION ALL SELECT 'production-plan', 'MO-' || id, planned_by, planned_at FROM work_orders
      UNION ALL SELECT 'purchase-create', 'PO-' || id, created_by, created_at FROM purchase_orders
      UNION ALL SELECT 'purchase-approve', 'PO-' || id, approved_by, approved_at FROM purchase_orders WHERE approved_at IS NOT NULL
      UNION ALL SELECT 'purchase-receive', 'PO-' || purchase_id, received_by, received_at FROM purchase_receipts
      UNION ALL SELECT 'customer-invoice-create', 'SI-' || id, created_by, created_at FROM customer_invoices
      UNION ALL SELECT 'customer-payment-create', 'SI-' || invoice_id, recorded_by, recorded_at FROM customer_payments
      UNION ALL SELECT 'customer-return-create', 'SI-' || invoice_id, recorded_by, recorded_at FROM customer_sales_returns
      UNION ALL SELECT 'machine-service-record', machine_id, recorded_by, recorded_at FROM machine_service_log
      UNION ALL SELECT 'supplier-invoice-create', 'PI-' || id, created_by, created_at FROM supplier_invoices
      UNION ALL SELECT 'supplier-payment-create', 'PI-' || invoice_id, recorded_by, recorded_at FROM supplier_payments
    ) ORDER BY date DESC LIMIT 80
  `);

  function payload(state, viewer) {
    const allProducts = catalogQuery.all();
    const purchaseUnits = new Map(allProducts.map(({ id, sourceUnit }) => [id, sourceUnit]));
    const products = Object.fromEntries(allProducts.map(({ id, name }) => [id, name]));
    const validItems = allProducts.filter(({ kind, sourceUnit }) => kind !== 'material' || sourceUnit !== null);
    const catalog = validItems.filter(({ archived, id, kind }) => !archived &&
      (kind !== 'finished' || !demoCatalogProducts.has(id)))
      .map(({ archived, ...item }) => ({ ...item, demo: demoCatalogProducts.has(item.id) }));
    const stockCatalog = new Map(validItems.filter(({ id, archived }) => {
      const balance = state.stock[id];
      return !demoCatalogProducts.has(id) && (!archived || balance?.onHand || balance?.reserved);
    }).map((item) => [item.id, item]));
    const workProducts = new Set(state.workOrders.map(({ product }) => product));
    const deliveries = viewer?.views.includes('sales') ? new Map(state.sales.map((sale) => [sale.id, sale])) : new Map();
    const canReadAccounts = viewer?.views.includes('receivables');
    const showProductionAlerts = operationsAlertProfiles.has(viewer?.id);
    const showMaintenanceAlerts = enableMaintenanceAlerts && showProductionAlerts;
    const canReadPurchases = viewer?.views.includes('purchases');
    const canReadPayables = viewer?.views.includes('payables');
    const isPartner = viewer?.views.includes('partners');
    const customerDirectory = viewer?.views.includes('orders') || viewer?.views.includes('sales')
      ? state.customerParties.filter(({ archived }) => !archived).map(({ name }) => name) : null;
    const invoiced = new Set(canReadAccounts ? state.customerInvoices.map((invoice) => invoice.saleId) : []);
    const importedCosts = {};
    if (canReadProductionCost(viewer)) {
      for (const order of state.purchases) {
        if (order.shipping === null || !order.receipts.length) continue;
        const receipt = order.receipts[0];
        const previous = importedCosts[order.product];
        if (previous && previous.receiptId > receipt.id) continue;
        importedCosts[order.product] = {
          purchaseId: order.id, receiptId: receipt.id, currency: order.currency,
          perPiece: (order.total + order.shipping) / order.quantity,
        };
      }
    }
    const productDetails = metadata.snapshot(viewer);
    const canEditProducts = canEditProduct(viewer);
    return {
      machines: state.machines, molds: state.molds, workOrders: state.workOrders, products, catalog, productMaterials: productMaterials.all(),
      archivedRawMaterials: allProducts.filter(({ kind, archived, materialNumber }) => kind === 'material' && archived && materialNumber != null)
        .map(({ archived, ...item }) => ({ ...item, demo: false })),
      machineServiceLog: viewer?.grants.includes('machine-service-record') ? state.machineServiceLog.map((entry) =>
        ({ ...entry, recordedByLabel: profileLabels.get(entry.recordedBy) })) : [],
      showMaintenanceAlerts, showProductionAlerts,
      maintenanceAlertRecords: showMaintenanceAlerts ? state.machineServiceLog
        .filter(({ kind }) => kind === 'maintenance')
        .map(({ machineId, performedAt }) => ({ machineId, performedAt })) : [],
      companyInvoiceDetails: canReadAccounts ? state.companyInvoiceDetails : null,
      productMetadata: productDetails, canEditProduct: canEditProducts, canReadProductionCost: canReadProductionCost(viewer),
      nextProductCode: canEditProducts ? suggestProductCode(allProducts, productDetails) : null,
      nextRawMaterialNumber: canEditProducts ? metadata.nextRawMaterialNumber() : null,
      productionMaterialCosts: canReadProductionCost(viewer) ? productionMaterialCosts(db, state.workOrders) : {},
      productAssemblyCosts: canReadProductionCost(viewer) ? productAssemblyCosts(db) : {},
      importedCosts,
      dashboardSales: viewer?.views.includes('sales') ? state.sales.map(({ id, orderId, product, quantity, total, currency, recordedAt, shift }) =>
        ({ id, orderId, product, quantity, total, currency, recordedAt, shift })) : null,
      salesReportFiltersEnabled: enableSalesReturns,
      enableOrderFilters,
      enablePurchaseArchive,
      enableOrderDrafts,
      enableOrderProgress,
      orderDrafts: enableOrderDrafts && viewer ? operations.draftsFor(viewer.id) : [],
      defaultTransactionCurrency,
      viewer: viewer ? { id: viewer.id, label: viewer.label, grants: viewer.grants.filter((grant) => commands.has(grant)) } : null,
      rawAvailable: viewer?.grants.includes('material-issue') ? Object.fromEntries(
        Object.entries(state.stock).filter(([, item]) => item.unit === 'kg').map(([id, item]) => [id, Math.round(item.onHand * 1000)]),
      ) : {},
      finishedStock: viewer?.grants.includes('production-receive') ? Object.fromEntries(
        Object.entries(state.stock).filter(([id]) => workProducts.has(id)),
      ) : {},
      stockOverview: viewer?.views.includes('stock') ? Object.fromEntries(Object.entries(state.stock)
        .filter(([id]) => stockCatalog.has(id))
        .map(([id, item]) => {
          const { archived, sourceUnit, threshold, materialNumber } = stockCatalog.get(id);
          return [id, { ...item, sourceUnit, materialNumber, archived: Boolean(archived),
            threshold: archived ? 0 : item.threshold ?? threshold }];
        })) : null,
      purchaseStockReceipts: viewer?.views.includes('stock') ? state.purchases.flatMap((purchase) =>
        purchase.receipts.map((receipt) => ({ ...receipt, purchaseId: purchase.id, product: purchase.product }))) : [],
      purchasing: canReadPurchases ? {
        suppliers: state.suppliers,
        orders: state.purchases.filter(({ archived }) => !enablePurchaseArchive || !archived || viewer.grants.includes('purchase-archive'))
          .map(({ id, supplier, product, quantity, received, status, total, currency, shipping, quantityUnit, unitGrams, receipts, createdAt, archived }) =>
          ({ id, supplier, product, quantity, received, status, quantityUnit, receipts, createdAt, archived: Boolean(archived),
            purchaseUnit: quantityUnit === 'bag' ? 'شوال' : quantityUnit === 'kg' ? 'كيلو' : purchaseUnits.get(product),
            bagKg: quantityUnit === 'bag' ? unitGrams / 1000 : null, imported: shipping !== null,
            ...(viewer.finance ? { total, currency, shipping } : {}) })),
      } : null,
      supplierAccounts: canReadPayables ? state.supplierInvoices.map(({ id, supplierId, supplier, purchaseId, total, paid, currency, invoiceDate, reference, payments }) =>
        ({ id, supplierId, supplier, purchaseId, total, paid, currency, invoiceDate, reference, payments })) : null,
      customerDirectory,
      customerParties: viewer?.grants.includes('customer-create') || canReadAccounts ? state.customerParties : null,
      supplierParties: viewer?.grants.includes('supplier-create') || canReadPayables ? state.supplierParties : null,
      oversight: isPartner ? {
        profiles: demoProfiles().map(({ id, label, grants }) =>
          ({ id, label, grants: grants.filter((grant) => commands.has(grant)) })),
        audit: audit.all(),
      } : null,
      receivables: canReadAccounts ? {
        invoices: state.customerInvoices.map((invoice) => ({
          ...invoice, orderId: deliveries.get(invoice.saleId)?.orderId ?? null,
        })),
        unbilled: state.sales.filter((sale) => !invoiced.has(sale.id)).map(({ id, orderId, customer, total, currency }) =>
          ({ id, orderId, customer, total, currency })),
      } : null,
      customerOrders: viewer?.views.some((view) => view === 'orders' || view === 'production')
        ? state.orders.map((order) => {
          const sale = deliveries.get(order.saleId);
          return {
            id: order.id, product: order.product, quantity: order.quantity, produced: order.produced, createdAt: order.createdAt,
            reserved: order.reserved, delivered: Boolean(order.saleId), cancelled: Boolean(order.cancelledAt),
            ...(viewer.id === 'production' ? {} : { customer: order.customer }),
            ...(enableOrderEntry && viewer.finance ? { currency: order.currency, total: order.total } : {}),
            ...(sale ? { delivery: { id: sale.id, quantity: sale.quantity, shift: sale.shift, recordedAt: sale.recordedAt } } : {}),
          };
        })
        : null,
    };
  }

  const server = createServer(async (request, response) => {
    const path = request.url.split('?')[0];
    if (![route, `${route}/session`, `${route}/product`, `${route}/product/create`, `${route}/product/assembly`,
      `${route}/product/archive`, `${route}/photo`, `${route}/production-alerts`].includes(path)) {
      response.writeHead(404).end();
      return;
    }
    const host = request.headers.host;
    if (!localHosts.has(host) || (request.headers.origin && request.headers.origin !== `http://${host}`)) {
      return json(response, 403, { error: 'forbidden' });
    }
    const { authRequest, authResponse } = scopedSession(request, response);
    try {
      if (path === `${route}/production-alerts` && request.method === 'GET') {
        if (!operationsAlertProfiles.has(viewerFor(authRequest)?.id)) return json(response, 403, { error: 'forbidden' });
        return json(response, 200, recentProductionLogs.all().map(({ recordedBy, ...entry }) =>
          ({ ...entry, recordedBy: profileLabels.get(recordedBy) ?? recordedBy })));
      }
      if (path === `${route}/photo` && request.method === 'GET') {
        const id = new URL(request.url, `http://${host}`).searchParams.get('id');
        const photo = id && metadata.photo(id);
        if (!photo) return response.writeHead(404).end();
        response.writeHead(200, { 'Content-Type': photo.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }).end(photo.bytes);
        return;
      }
      if (path === `${route}/product` && request.method === 'POST') {
        const viewer = viewerFor(authRequest);
        if (!viewer) return json(response, 401, { error: 'signed-out', state: payload(operations.snapshot(), null) });
        if (!canEditProduct(viewer)) return json(response, 403, { error: 'forbidden' });
        await metadata.save(await readJson(request, 1_450_000));
        return json(response, 200, payload(operations.snapshot(), viewer));
      }
      if (path === `${route}/product/create` && request.method === 'POST') {
        const viewer = viewerFor(authRequest);
        if (!viewer) return json(response, 401, { error: 'signed-out', state: payload(operations.snapshot(), null) });
        if (!canEditProduct(viewer)) return json(response, 403, { error: 'forbidden' });
        const createdCatalogItemId = await metadata.create(await readJson(request, 1_450_000));
        return json(response, 200, { ...payload(operations.snapshot(), viewer), createdCatalogItemId });
      }
      if (path === `${route}/product/assembly` && request.method === 'POST') {
        const viewer = viewerFor(authRequest);
        if (!viewer) return json(response, 401, { error: 'signed-out', state: payload(operations.snapshot(), null) });
        if (!canEditProduct(viewer)) return json(response, 403, { error: 'forbidden' });
        metadata.saveAssembly(await readJson(request, 32_768));
        return json(response, 200, payload(operations.snapshot(), viewer));
      }
      if (path === `${route}/product/archive` && request.method === 'POST') {
        const viewer = viewerFor(authRequest);
        if (!viewer) return json(response, 401, { error: 'signed-out', state: payload(operations.snapshot(), null) });
        if (!canEditProduct(viewer)) return json(response, 403, { error: 'forbidden' });
        const draft = await readJson(request);
        if (draft?.archived === undefined) metadata.archive(draft);
        else metadata.setRawArchived(draft);
        return json(response, 200, payload(operations.snapshot(), viewer));
      }
      if (request.url === `${route}/session`) {
        if (request.method === 'DELETE') {
          endSession(authRequest, authResponse);
          return json(response, 200, payload(operations.snapshot(), null));
        }
        if (request.method === 'POST') {
          const { profile } = (await readJson(request)) ?? {};
          const viewer = startSession(authRequest, authResponse, profile === 'procurement' ? 'sales' : profile);
          if (!viewer) return json(response, 400, { error: 'invalid-account' });
          return json(response, 200, payload(operations.snapshot(), viewer));
        }
      } else if (path === route && request.method === 'GET') {
        return json(response, 200, payload(operations.snapshot(), viewerFor(authRequest)));
      } else if (path === route && request.method === 'POST') {
        const viewer = viewerFor(authRequest);
        if (!viewer) return json(response, 401, { error: 'signed-out', state: payload(operations.snapshot(), null) });
        const command = await readJson(request, 1_500_000);
        if (command?.action === metadata.saveAction) {
          if (!canEditProduct(viewer)) return json(response, 403, { error: 'forbidden' });
          await metadata.save(command.payload);
          return json(response, 200, payload(operations.snapshot(), viewer));
        }
        if (!commands.has(command?.action) || !allowsOperation(viewer, command)) {
          return json(response, 403, { error: 'forbidden' });
        }
        if (command.action === 'sale-record') {
          const { orderId, shift } = command.payload ?? {};
          if (!Number.isSafeInteger(orderId) || orderId < 1) throw new OperationError('invalid');
          // This preview records delivery for linked orders without taking a payment.
          command.payload = { orderId, shift, payment: 'unpaid', received: 0 };
        }
        if (defaultTransactionCurrency && (command.action === 'order-create' || command.action === 'purchase-create') &&
            command.payload && command.payload.currency === undefined) {
          command.payload = { ...command.payload, currency: defaultTransactionCurrency };
        }
        const { id, state } = operations.execute(command, viewer.id);
        return json(response, 200, command.action.endsWith('-import')
          ? { ...payload(state, viewer), importedPartyCount: id } : payload(state, viewer));
      }
      response.writeHead(405, { Allow: request.url === route ? 'GET, POST' : 'POST, DELETE' }).end();
    } catch (error) {
      if (error instanceof OperationError) {
        return json(response, error.status, { error: error.message, state: payload(operations.snapshot(), viewerFor(authRequest)) });
      }
      console.error(error);
      return json(response, 500, { error: 'unavailable' });
    }
  });
  server.once('close', () => {
    db.close();
    operations.close();
  });
  return server;
}
