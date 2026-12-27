import { randomUUID } from "node:crypto";

const partner = {
  views: ["overview", "partners", "orders", "sales", "receivables", "purchases", "payables", "stock"],
  grants: ["order-create", "order-cancel", "sale-record", "sale-match", "sale-review", "sale-clear",
    "production-plan", "production-log", "production-close", "production-receive",
    "material-issue", "material-consume", "material-return",
    "supplier-create", "purchase-create", "purchase-approve", "purchase-cancel", "purchase-receive",
    "supplier-invoice-create", "supplier-payment-create", "customer-invoice-create", "customer-payment-create"],
  finance: true
};
const profiles = {
  "production-partner": { label: "مدير الإنتاج", ...partner },
  "administration-partner": { label: "المدير الإداري", ...partner },
  sales: { label: "موظف المبيعات", views: ["overview", "orders", "sales", "stock"], grants: ["order-create", "order-cancel", "sale-record"], finance: true },
  production: { label: "موظف الإنتاج", views: ["production"], grants: ["production-log", "material-consume"], finance: false },
  procurement: { label: "موظف المشتريات", views: ["purchases", "stock"], grants: ["supplier-create", "purchase-create", "purchase-cancel"], finance: true },
  warehouse: { label: "موظف المستودع", views: ["stock", "orders", "production", "purchases"], grants: ["production-receive", "purchase-receive", "material-issue", "material-return"], finance: false },
  supervisor: { label: "مشرف الشفت", views: ["sales", "stock"], grants: ["sale-match"], finance: true },
  accounting: {
    label: "موظف المحاسبة", views: ["sales", "receivables", "purchases", "payables"],
    grants: ["sale-review", "sale-clear", "supplier-invoice-create", "supplier-payment-create",
      "customer-invoice-create", "customer-payment-create"], finance: true
  }
};

const sessions = new Map();
const cookieName = "hm_demo_session";
const duration = 8 * 60 * 60;

function sessionId(request) {
  const cookie = request.headers.cookie?.split(";").map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${cookieName}=`));
  return cookie?.slice(cookieName.length + 1);
}

function setSessionCookie(response, value, seconds) {
  response.setHeader("Set-Cookie", `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}`);
}

export function viewerFor(request) {
  const key = sessionId(request);
  const session = sessions.get(key);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(key);
    return null;
  }
  return { id: session.profile, ...profiles[session.profile] };
}

export function startSession(request, response, profile) {
  if (typeof profile !== "string" || !Object.hasOwn(profiles, profile)) return null;
  const now = Date.now();
  for (const [key, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(key);
  }
  sessions.delete(sessionId(request));
  const key = randomUUID();
  sessions.set(key, { profile, expiresAt: now + duration * 1000 });
  setSessionCookie(response, key, duration);
  return { id: profile, ...profiles[profile] };
}

export function endSession(request, response) {
  sessions.delete(sessionId(request));
  setSessionCookie(response, "", 0);
}

export function allowsOperation(viewer, command) {
  const grant = command?.action === "sale-advance" ? `sale-${command.payload?.action}` : command?.action;
  return viewer.grants.includes(grant);
}

export function stateFor(state, viewer) {
  const readSales = viewer.views.includes("sales");
  const readOrders = viewer.views.includes("orders") || viewer.views.includes("production");
  const orders = readOrders ? state.orders.map((order) => {
    if (viewer.finance) return order;
    const { customer, currency, total, ...stockOrder } = order;
    return viewer.id === "production" ? stockOrder : { ...stockOrder, customer };
  }) : [];
  const stock = viewer.views.includes("stock") ? state.stock : {};
  const readPurchases = viewer.views.includes("purchases");
  const purchases = readPurchases ? state.purchases.map((purchase) => {
    if (viewer.finance) return purchase;
    const { currency, total, ...warehousePurchase } = purchase;
    return warehousePurchase;
  }) : [];
  const readProduction = viewer.views.includes("production") || viewer.views.includes("partners");
  return {
    revision: state.revision, stock, sales: readSales ? state.sales : [], orders,
    purchases, suppliers: readPurchases ? state.suppliers : [],
    supplierInvoices: viewer.views.includes("payables") ? state.supplierInvoices : [],
    customerInvoices: viewer.views.includes("receivables") ? state.customerInvoices : [],
    machines: readProduction ? state.machines : [],
    workOrders: readProduction ? state.workOrders : []
  };
}
