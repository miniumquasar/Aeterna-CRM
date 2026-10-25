import type { Database } from 'better-sqlite3'

/**
 * Six sample clients for trying the app. Only ever run on a practice with no
 * clients (settings:seed-data checks), so it adds and never deletes anything.
 */
export function seedSampleData(db: Database): { success: boolean; count: number } {
  const now = new Date().toISOString()
  const nextMonth = new Date()
  nextMonth.setMonth(nextMonth.getMonth() + 1)
  const nextMonthStr = nextMonth.toISOString().split('T')[0]

  const lastMonth = new Date()
  lastMonth.setMonth(lastMonth.getMonth() - 1)
  const lastMonthStr = lastMonth.toISOString().split('T')[0]

  // 1. LIMITED COMPANY
  db.prepare(`
    INSERT INTO clients (
      ref, client_name, client_category, client_sub_type, status, reg_no,
      accounts_due, conf_stmt_due, ct_ref, vat_no, risk_rating, completeness_pct
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'C1001', 'TechFlow Solutions Ltd', 'company', 'ltd', 'Active', '12345678',
    nextMonthStr, nextMonthStr, '1234567890', 'GB123456789', 'Low', 0.85
  )

  // 2. SOLE TRADER
  db.prepare(`
    INSERT INTO clients (
      ref, client_name, client_category, client_sub_type, status, utr, nino,
      next_sa_due, vat_no, mtd_vat_status, risk_rating, completeness_pct
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'S2001', 'Sarah Creative Design', 'sole_trader', null, 'Active', '9876543210', 'QQ123456C',
    '2027-01-31', 'GB987654321', 'enrolled', 'Low', 0.70
  )

  // 3. TRUST
  db.prepare(`
    INSERT INTO clients (
      ref, client_name, client_category, trust_type, status, utr, trust_deed_date, risk_rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'T3001', 'The Harrison Family Trust', 'trust', 'discretionary', 'Active', '5554443332', '2015-06-12', 'Medium'
  )

  // 4. CHARITY
  db.prepare(`
    INSERT INTO clients (
      ref, client_name, client_category, charity_number, status, gift_aid_registered, risk_rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    'H4001', 'Local Youth Foundation', 'charity', '1122334', 'Active', 1, 'Low'
  )

  // 5. LLP
  db.prepare(`
    INSERT INTO clients (
      ref, client_name, client_category, status, reg_no, accounts_due, risk_rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    'L5001', 'Oakwood Partners LLP', 'llp', 'Active', 'OC123456', nextMonthStr, 'Low'
  )

  // 6. INDIVIDUAL (PAYE/Landlord)
  db.prepare(`
    INSERT INTO clients (
      ref, client_name, client_category, status, utr, nino, next_sa_due, risk_rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'I6001', 'James Miller', 'individual', 'Active', '1112223334', 'AA112233D', '2027-01-31', 'Low'
  )

  // Seed Services
  const serviceInsert = db.prepare(`
    INSERT INTO client_services (client_ref, service_type, fee_pence, frequency, next_due)
    VALUES (?, ?, ?, ?, ?)
  `)
  serviceInsert.run('C1001', 'accounts_submission', 150_000, 'annual', nextMonthStr)
  serviceInsert.run('C1001', 'corporation_tax', 50_000, 'annual', nextMonthStr)
  serviceInsert.run('S2001', 'self_assessment', 35_000, 'annual', '2027-01-31')
  serviceInsert.run('S2001', 'vat_returns', 20_000, 'quarterly', nextMonthStr)
  serviceInsert.run('T3001', 'trust_tax_return', 60_000, 'annual', '2027-01-31')

  // Seed Tasks
  const taskInsert = db.prepare(`
    INSERT INTO tasks (client_ref, description, priority, due_date, status)
    VALUES (?, ?, ?, ?, ?)
  `)
  taskInsert.run('C1001', 'Prepare Year End accounts', 'high', nextMonthStr, 'pending')
  taskInsert.run('S2001', 'Quarterly VAT return check', 'medium', nextMonthStr, 'in_progress')
  taskInsert.run(null, 'Office filing cleanup', 'low', lastMonthStr, 'completed')

  // Seed AML
  const amlInsert = db.prepare(`
    INSERT INTO aml_records (client_ref, client_name, risk_level, cdd_completed, cdd_date)
    VALUES (?, ?, ?, ?, ?)
  `)
  amlInsert.run('C1001', 'TechFlow Solutions Ltd', 'low', 1, lastMonthStr)
  amlInsert.run('T3001', 'The Harrison Family Trust', 'medium', 0, null)

  // Seed Payments
  const paymentInsert = db.prepare(`
    INSERT INTO payments (client_ref, client_name, amount_pence, status, invoice_date, due_date)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  // Whole pence: £1,800.00 and £420.00
  paymentInsert.run('C1001', 'TechFlow Solutions Ltd', 180_000, 'paid', lastMonthStr, lastMonthStr)
  paymentInsert.run('S2001', 'Sarah Creative Design', 42_000, 'pending', now.split('T')[0], nextMonthStr)

  return { success: true, count: 6 }
}
