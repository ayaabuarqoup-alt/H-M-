"use strict";

const sharedOperations = Boolean(document.querySelector("script[data-preview-revision]"));
let sharedRevision = -1;
let sharedConnected = null;
let sharedViewer = null;
let sharedStock = {};
let viewerVersion = 0;
const sharedErrors = {
  invalid: "تحقق من بيانات العملية وأعد المحاولة.",
  unavailable: "تعذّر الاتصال بقاعدة البيانات المشتركة.",
  "order-closed": "تم تحديث حالة هذا الطلب في جلسة أخرى.",
  "order-not-ready": "الطلب لم يعد جاهزًا للتسليم.",
  "receipt-changed": "تغيّرت الكمية المستلمة. راجع الطلب قبل إعادة التسجيل.",
  "receipt-quantity": "أدخل كمية لا تتجاوز المتبقي للإنتاج.",
  "stock-changed": "تغيّر الرصيد المتاح. راجع الكمية قبل إعادة الحفظ.",
  "duplicate-cheque": "رقم الشيك مسجّل لهذا البنك.",
  "duplicate-supplier": "هذا المورد مسجّل بنفس الاسم.",
  "purchase-not-pending": "تغيّرت حالة أمر الشراء. راجعه قبل المتابعة.",
  "purchase-not-approved": "استلام البضاعة يتطلب أمر شراء معتمدًا.",
  "purchase-receipt-changed": "سُجّل استلام آخر. راجع الكمية المتبقية قبل المتابعة.",
  "purchase-receipt-quantity": "أدخل كمية لا تتجاوز المتبقي من أمر الشراء.",
  "invoice-purchase": "اختاري أمر شراء معتمدًا.",
  "invoice-receipt": "أحد الوصولات مضاف إلى فاتورة أو يتبع أمر شراء آخر.",
  "invoice-duplicate": "رقم الفاتورة مسجّل لهذا المورد بالفعل.",
  "invoice-over-total": "قيمة الفاتورة تتجاوز المتبقي للفوترة من أمر الشراء.",
  "payment-invoice": "هذه الفاتورة غير متاحة.",
  "payment-changed": "تغيّر الرصيد بعد تسجيل دفعة أخرى. راجعي المتبقي.",
  "payment-over-balance": "قيمة الدفعة تتجاوز الرصيد المتبقي على الفاتورة.",
  "payment-duplicate": "مرجع الدفعة مسجّل لهذه الفاتورة بالفعل.",
  "customer-invoice-delivery": "سند التسليم غير متاح للفوترة.",
  "customer-invoice-duplicate": "صدرت فاتورة لهذا السند بالفعل.",
  "customer-pending-cheque": "قيمة الدفعة تتجاوز المتاح بعد مراعاة الشيك المعلّق.",
  "customer-duplicate-delivery-cheque": "هذا الشيك مسجّل على سند التسليم. أكّدي تحصيله من السند.",
  "production-missing": "أمر التشغيل غير متاح.",
  "production-closed": "أمر التشغيل مغلق. يمكن استلام السليم المسجّل.",
  "production-target": "الكمية تتجاوز النقص المتاح للتخطيط.",
  "production-slot": "للآلة أمر تشغيل مفتوح في التاريخ والشفت المحددين.",
  "production-log-changed": "سُجّل إنتاج آخر. راجعي كميات أمر التشغيل قبل المتابعة.",
  "production-output": "الكمية السليمة تتجاوز المستهدف المتبقي.",
  "production-receipt-changed": "سُجّل استلام آخر لهذا الأمر. راجعي الكمية الجاهزة.",
  "production-receipt-quantity": "كمية الاستلام تتجاوز الإنتاج السليم الجاهز.",
  "production-blocks-cancel": "أغلقي أوامر التشغيل واستلمي إنتاجها السليم قبل إلغاء الطلب.",
  "material-not-assigned": "المادة الخام غير مرتبطة بأمر التشغيل.",
  "material-work-closed": "أمر التشغيل مغلق. يمكن تسوية المادة المصروفة عليه بالاستهلاك أو المرتجع.",
  "material-balance-changed": "تغيّر رصيد المادة على الأمر. راجعي الكمية المتبقية.",
  "material-warehouse-quantity": "كمية الصرف تتجاوز رصيد المادة في المستودع.",
  "material-order-quantity": "الكمية تتجاوز المتبقي من المادة على أمر التشغيل.",
  "production-mass-input": "أدخلي أوزان السليم والتالف والفاقد قبل الحفظ.",
  "production-mass-changed": "تغيّر الاستهلاك المسجّل. راجعي الفرق المحدّث قبل الحفظ.",
  "review-changed": "تم تحديث حالة المراجعة في جلسة أخرى.",
  forbidden: "هذا الحساب لا يملك صلاحية تنفيذ هذه العملية.",
  "signed-out": "انتهت الجلسة. اختاري حسابًا تجريبيًا للمتابعة."
};

function canView(view) {
  return !sharedOperations ? view !== "production" : Boolean(sharedViewer?.views.includes(view));
}

function canPerform(grant) {
  return !sharedOperations || Boolean(sharedViewer?.grants.includes(grant));
}

function setSharedViewer(viewer) {
  if (sharedViewer?.id === viewer?.id) return;
  sharedViewer = viewer;
  sharedRevision = -1;
  sharedStock = {};
  viewerVersion += 1;
  window.dispatchEvent(new Event("hm:viewer"));
}

async function demoSession(method = "GET", profile) {
  const options = method === "POST"
    ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile }) }
    : { method };
  const response = await fetch("/api/demo-session", options);
  if (!response.ok) throw new Error("unavailable");
  const { viewer } = await response.json();
  setSharedViewer(viewer);
}

function markSharedStatus(connected) {
  sharedConnected = connected;
  const status = connected === null ? "جارٍ الاتصال بقاعدة البيانات المشتركة…" : connected
    ? "المعاينة المحلية متصلة بقاعدة بيانات تجريبية مشتركة."
    : "تعذّر الاتصال بقاعدة البيانات المشتركة.";
  $("#platform-data-note").textContent = t(status);
}

function applySharedState(state, refresh = false) {
  if (state.revision <= sharedRevision) return;
  sharedRevision = state.revision;
  const beforeOrder = orders.find((order) => order.id === activeOrderId);
  const beforeSale = sales.find((sale) => sale.id === activeSale);
  const beforePurchase = purchases.find((purchase) => purchase.id === activePurchaseId);
  const beforeInvoice = supplierInvoices.find((invoice) => invoice.id === activeSupplierInvoiceId);
  const beforeCustomerInvoice = customerInvoices.find((invoice) => invoice.id === activeCustomerInvoiceId);
  const beforeInvoiceForSale = customerInvoiceForSale(activeSale)?.id;
  const beforeWork = workOrders.find((work) => work.id === activeWorkOrderId);
  const beforePlan = workOrders.filter((work) => work.orderId === activeOrderId);
  const beforeBilledCount = supplierInvoices.filter((invoice) => invoice.purchaseId === activePurchaseId).length;
  ({ sales, orders } = state);
  purchases = state.purchases ?? [];
  suppliers = state.suppliers ?? [];
  supplierInvoices = state.supplierInvoices ?? [];
  customerInvoices = state.customerInvoices ?? [];
  machines = state.machines ?? [];
  workOrders = state.workOrders ?? [];
  sharedStock = state.stock;
  render();
  if (!refresh) return;
  if (orderDialog.open) updateOrderAvailability();
  if (saleDialog.open) updateQuantity();
  const afterOrder = orders.find((order) => order.id === activeOrderId);
  const afterSale = sales.find((sale) => sale.id === activeSale);
  const afterPurchase = purchases.find((purchase) => purchase.id === activePurchaseId);
  const afterInvoice = supplierInvoices.find((invoice) => invoice.id === activeSupplierInvoiceId);
  const afterCustomerInvoice = customerInvoices.find((invoice) => invoice.id === activeCustomerInvoiceId);
  const afterWork = workOrders.find((work) => work.id === activeWorkOrderId);
  const afterPlan = workOrders.filter((work) => work.orderId === activeOrderId);
  if (orderDetailDialog.open && (JSON.stringify(beforeOrder) !== JSON.stringify(afterOrder) ||
      JSON.stringify(beforePlan) !== JSON.stringify(afterPlan))) refreshOrderDialogs();
  if (detailDialog.open && afterSale && (JSON.stringify(beforeSale) !== JSON.stringify(afterSale) ||
      beforeInvoiceForSale !== customerInvoiceForSale(activeSale)?.id)) showDetail(activeSale);
  const billedCount = supplierInvoices.filter((invoice) => invoice.purchaseId === activePurchaseId).length;
  if (purchaseDetailDialog.open && afterPurchase && (JSON.stringify(beforePurchase) !== JSON.stringify(afterPurchase) ||
      beforeBilledCount !== billedCount) && !$("#purchase-receipt-form input")?.value) showPurchaseDetail(activePurchaseId);
  if (supplierInvoiceDetail.open && afterInvoice && JSON.stringify(beforeInvoice) !== JSON.stringify(afterInvoice)) showSupplierInvoice(activeSupplierInvoiceId);
  if (customerInvoiceDetail.open && afterCustomerInvoice &&
      JSON.stringify(beforeCustomerInvoice) !== JSON.stringify(afterCustomerInvoice)) showCustomerInvoice(activeCustomerInvoiceId);
  if (workOrderDetail.open && afterWork) {
    if (JSON.stringify(beforeWork) !== JSON.stringify(afterWork)) showWorkOrder(activeWorkOrderId, true);
    else updateMaterialLimits();
  }
}

async function refreshSharedOperations() {
  if (!sharedViewer) return;
  const version = viewerVersion;
  try {
    const response = await fetch("/api/operations");
    if (version !== viewerVersion) return;
    if (response.status === 401) {
      setSharedViewer(null);
      return;
    }
    if (!response.ok) throw new Error("unavailable");
    const state = await response.json();
    if (version !== viewerVersion) return;
    setSharedViewer(state.viewer);
    applySharedState(state, true);
    markSharedStatus(true);
  } catch {
    markSharedStatus(false);
  }
}

async function sendSharedCommand(action, payload) {
  const version = viewerVersion;
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requestId: crypto.randomUUID(), action, payload })
  };
  const send = () => fetch("/api/operations", options);
  try {
    const response = await send().catch(send);
    const result = await response.json();
    if (response.status === 401 && version === viewerVersion) setSharedViewer(null);
    if (version !== viewerVersion) throw new Error("signed-out");
    if (result.state) applySharedState(result.state, !response.ok);
    if (response.ok) {
      markSharedStatus(true);
      return result.id;
    }
    throw new Error(result.error ?? "unavailable");
  } catch (error) {
    if (!Object.hasOwn(sharedErrors, error.message) || error.message === "unavailable") {
      markSharedStatus(false);
      throw new Error("unavailable");
    }
    throw error;
  }
}

function operationError(error, fallback) {
  return sharedErrors[error?.message] ?? fallback;
}
