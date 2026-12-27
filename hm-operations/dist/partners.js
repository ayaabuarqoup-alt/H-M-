"use strict";

(() => {
  const $ = (selector) => document.querySelector(selector);
  const t = window.hmText;
  const preferenceKey = "hm-partner-dashboard";
  const shifts = { morning: "الصباحي", evening: "المسائي", night: "الليلي" };
  const production = [
    { id: "MO-241", machine: "M-01", item: "سطل بلاستيك 10 لتر", shift: "morning", target: 1200, done: 1200, state: "مكتمل", tone: "reviewed" },
    { id: "MO-242", machine: "M-03", item: "علبة مستطيلة 2 لتر", shift: "morning", target: 2000, done: 1800, state: "قيد التشغيل", tone: "accounting" },
    { id: "MO-243", machine: "M-04", item: "جالون بلاستيك 20 لتر", shift: "evening", target: 1300, done: 620, state: "متوقف", tone: "supervisor" },
    { id: "MO-244", machine: "M-06", item: "صندوق بلاستيك 40 لتر", shift: "evening", target: 850, done: 680, state: "قيد التشغيل", tone: "accounting" },
    { id: "MO-245", machine: "M-02", item: "سطل بلاستيك 10 لتر", shift: "night", target: 1000, done: 760, state: "قيد التشغيل", tone: "accounting" },
    { id: "MO-246", machine: "M-07", item: "علبة مستطيلة 2 لتر", shift: "night", target: 1800, done: 1800, state: "مكتمل", tone: "reviewed" }
  ];
  const maintenance = [
    { machine: "M-04", shift: "evening", title: "فحص وحدة التبريد", description: "أمر الإنتاج متوقف لحين إتمام الفحص.", state: "أولوية عاجلة", tone: "supervisor" },
    { machine: "M-07", shift: "night", title: "صيانة وقائية مجدولة", description: "تنفّذ بعد انتهاء أمر الإنتاج الحالي.", state: "مجدولة", tone: "accounting" }
  ];
  const purchases = [
    { id: "PO-016", item: "مواد خام بلاستيكية", state: "بانتظار الاستلام", tone: "supervisor" },
    { id: "PO-015", item: "ملصقات العبوات", state: "استلام جزئي", tone: "accounting" },
    { id: "PO-014", item: "كراتين تعبئة", state: "تم الاستلام", tone: "reviewed" }
  ];
  const filter = $("#partner-shift");
  const roles = [...document.querySelectorAll("[data-partner-role]")];
  const preferences = readPreferences();

  function readPreferences() {
    try {
      return JSON.parse(sessionStorage.getItem(preferenceKey)) ?? {};
    } catch {
      return {};
    }
  }

  function savePreferences() {
    try {
      sessionStorage.setItem(preferenceKey, JSON.stringify(preferences));
    } catch {
      // The selected dashboard is still available for the current page.
    }
  }

  function selectRole(role) {
    preferences.role = role;
    for (const button of roles) {
      const selected = button.dataset.partnerRole === role;
      button.setAttribute("aria-pressed", String(selected));
      document.getElementById(button.getAttribute("aria-controls")).hidden = !selected;
    }
  }

  function metric(label, value, detail) {
    return `<article class="partner-metric"><span>${t(label)}</span><strong>${value}</strong><small>${t(detail)}</small></article>`;
  }

  function badge(tone, label) {
    return `<span class="badge ${tone}">${t(label)}</span>`;
  }

  function renderProduction() {
    if (sharedOperations) return renderWorkOrders();
    const isSelected = (record) => filter.value === "all" || record.shift === filter.value;
    const orders = production.filter(isSelected);
    const number = new Intl.NumberFormat(window.hmLocale());
    const target = orders.reduce((sum, order) => sum + order.target, 0);
    const done = orders.reduce((sum, order) => sum + order.done, 0);
    const completion = new Intl.NumberFormat(window.hmLocale(), { style: "percent" }).format(done / target);
    $("#partner-production-metrics").innerHTML = [
      metric("المستهدف", number.format(target), "قطعة مخطط لإنتاجها"),
      metric("الإنتاج الفعلي", number.format(done), "قطعة منتجة"),
      metric("تحقيق المستهدف", completion, "الفعلي مقارنة بالخطة")
    ].join("");
    const rows = orders.map((order) => [
      `<bdi>${order.id}</bdi><small class="partner-table-note">${t(order.item)}</small>`,
      `<bdi>${order.machine}</bdi>`,
      t(shifts[order.shift]),
      `<div class="partner-progress">
        <span>${t("{actual} من {target}", { actual: number.format(order.done), target: number.format(order.target) })}</span>
        <progress value="${order.done}" max="${order.target}" aria-label="${t("تقدم أمر الإنتاج {id}", { id: order.id })}"></progress>
      </div>`,
      badge(order.tone, order.state)
    ]);
    $("#partner-production-orders").innerHTML = window.hmTable(["أمر الإنتاج", "الآلة", "الشفت", "تقدم الإنتاج", "الحالة"], rows);
    const work = maintenance.filter(isSelected);
    $("#partner-maintenance-list").innerHTML = work.length
      ? `<ul class="partner-maintenance">${work.map((entry) => `<li>
          <div class="partner-maintenance-heading"><bdi>${entry.machine}</bdi>${badge(entry.tone, entry.state)}</div>
          <strong>${t(entry.title)}</strong><p>${t(entry.description)}</p>
        </li>`).join("")}</ul>`
      : `<p class="empty">${t("ما في صيانة مدرجة لهذا الشفت.")}</p>`;
  }

  roles.forEach((button) => button.addEventListener("click", () => {
    selectRole(button.dataset.partnerRole);
    savePreferences();
  }));
  filter.addEventListener("change", () => {
    preferences.shift = filter.value;
    savePreferences();
    renderProduction();
  });
  selectRole(preferences.role === "administration" ? "administration" : "production");
  if (Object.hasOwn(shifts, preferences.shift)) filter.value = preferences.shift;

  window.hmRenderPartners = (sales, lowStockCount) => {
    const number = new Intl.NumberFormat(window.hmLocale());
    const waitingReview = sales.filter((sale) => sale.status !== "reviewed").length;
    const collected = sales.filter((sale) => saleCollected(sale) > 0);
    const awaitingCheques = sales.filter((sale) => sale.checkStatus === "received");
    $("#partner-shared-stock").textContent = number.format(lowStockCount);
    $("#partner-shared-review").textContent = number.format(waitingReview);
    $("#partner-administration-metrics").innerHTML = [
      metric("قيمة المبيعات المسجّلة", moneyBreakdown(sales, (sale) => sale.total), "من سجل المبيعات التجريبي"),
      metric("المبالغ المحصّلة", moneyBreakdown(collected, saleCollected), "دفعات التسليم والدفعات اللاحقة"),
      metric("شيكات بانتظار التحصيل", moneyBreakdown(awaitingCheques, (sale) => sale.received), "شيكات مستلمة")
    ].join("");
    const rows = purchases.map((purchase) => [
      `<bdi>${purchase.id}</bdi>`,
      t(purchase.item),
      badge(purchase.tone, purchase.state)
    ]);
    $("#partner-purchase-orders").innerHTML = window.hmTable(["أمر الشراء", "الصنف", "الحالة"], rows);
    const reviews = [
      ["بانتظار المشرف", sales.filter((sale) => sale.status === "supervisor").length],
      ["بانتظار المحاسبة", sales.filter((sale) => sale.status === "accounting").length],
      ["شيكات بانتظار التحصيل", awaitingCheques.length]
    ];
    $("#partner-review-list").innerHTML = reviews.map(([label, value]) =>
      `<div><dt>${t(label)}</dt><dd>${number.format(value)}</dd></div>`).join("");
    renderProduction();
  };
})();
