# Project requirements and progress

Status: draft for management review. Based on supplied job-description images and prior project discussion. No confidential operational records included.

## Requirements
| ID | Requirement | Status |
|---|---|---|
| R01 | Purchase requests, orders, receipts, supplier, quantity, currency, tax, discounts, freight and additional costs | Planned |
| R02 | Quotations, customer orders, invoices, returns, discounts, taxes, receipts and balances | Planned |
| R03 | Automatic stock movements, availability, low-stock and discrepancy alerts | Planned |
| R04 | Product definitions and item-specific unit conversions | Planned |
| R05 | Customer/supplier balances, payments, collections and accounting reconciliation | Planned |
| R06 | Role-based permissions, approval and audit trail | Planned |
| R07 | Reports by date, product, customer and supplier; profitability and stock movement | Planned |
| R08 | Advisory AI for anomalies, duplicates and summaries; no autonomous financial approvals | Planned |
| R09 | Backup, restoration, security, testing, training and support | Planned |
| R10 | Production, shift records, quality, scrap and finished goods (proposed extension) | Planned |

## Proposed navigation
Dashboard; Production & Shifts; Sales; Purchases; Inventory; Finance; Customers & Suppliers; Products; Reports; AI Assistant; Access & Audit; Settings. Separate login. Consolidate workflows into tabs and dialogs.

## Approval gates
Management to confirm role matrix, tax rules, currencies, valuation, chart of accounts, shift handover, approval limits and reporting tolerances. Administrative and production directors are peer roles; joint approvals subject to company policy. No real data migration or use of unapproved external services; no autonomous financial approvals. Use synthetic test data until approval.

## Acceptance criteria
- Reconcile quantities, discounts, taxes and balances against approved reference examples.
- Validate reports against approved invoices and records within management-defined tolerance.
- Test permissions, duplicate submissions, concurrent stock updates, reversals, shift handover and backup recovery.
- Deliver user guide, training and change history before production launch.

## Progress
- [x] Initialize repository and project charter.
- [x] Record draft requirements and roadmap.
- [ ] Confirm requirements and authorization matrix.
- [ ] Create application scaffold and CI.
- [ ] Build database migrations and access policies in test environment.
- [ ] Implement login, dashboard and workflows.
- [ ] Test, reconcile, train and obtain production approval.
