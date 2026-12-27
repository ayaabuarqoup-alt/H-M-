"use strict";

globalThis.hmDemoData = {
  products: [
    { id: "PL-010", name: "سطل بلاستيك 10 لتر", opening: 850, threshold: 100 },
    { id: "PL-110", name: "جالون بلاستيك 10 لتر", opening: 0, threshold: 0 },
    { id: "PL-020", name: "جالون بلاستيك 20 لتر", opening: 220, threshold: 100 },
    { id: "PL-002", name: "علبة مستطيلة 2 لتر", opening: 1400, threshold: 200 },
    { id: "PL-040", name: "صندوق بلاستيك 40 لتر", opening: 95, threshold: 60 },
    { id: "RM-025", name: "حبيبات بولي بروبيلين 25 كغ", opening: 24, threshold: 8, kind: "material", unit: "bag" },
    { id: "PK-001", name: "كرتونة تغليف", opening: 180, threshold: 40, kind: "packaging" }
  ],
  seedSales: [
    { id: 1043, customer: "شركة المدى للتعبئة", product: "PL-010", quantity: 96, total: 144000, received: 144000, payment: "cash", shift: "night", status: "supervisor", recordedAt: "2026-12-06T23:20:00" },
    { id: 1042, customer: "مستودعات الوادي", product: "PL-020", quantity: 144, total: 360000, received: 240000, payment: "check", shift: "evening", checkNumber: "00281", bank: "بنك تجريبي", dueDate: "2026-12-20", checkStatus: "received", status: "accounting", recordedAt: "2026-12-06T17:40:00", supervisorAt: "2026-12-06T18:05:00" },
    { id: 1041, customer: "مؤسسة السهل", product: "PL-002", quantity: 300, total: 210000, received: 120000, payment: "cash", shift: "morning", status: "reviewed", recordedAt: "2026-12-05T08:15:00", supervisorAt: "2026-12-05T10:50:00", accountingAt: "2026-12-05T11:15:00" }
  ]
};
