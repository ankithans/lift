/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest';
import { formatInr, groupIndian, isPaise, parseAmount, paiseFromInput } from './amount';
import { parseDate } from './dates';
import { cleanNarration, maskText } from './merchant';
import { prepareLines } from './prepare';
import { readStatement } from './statement';
import { readTable, StatementError } from './table';

const fixtureFiles = import.meta.glob<string>('./fixtures/*', { query: '?inline', import: 'default', eager: true });
const fixture = (name: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob((fixtureFiles[`./fixtures/${name}`] ?? '').split(',')[1] ?? ''), (c) => c.charCodeAt(0));

async function parse(name: string, password?: string) {
  const { format, rows } = await readTable(fixture(name), name, password);
  const parsed = readStatement(rows, name, format === 'pdf');
  const lines = await prepareLines(parsed, []);
  return { format, parsed, lines };
}

describe('amounts are integer paise, never floats', () => {
  test('Indian formats, signs and Dr/Cr', () => {
    expect(parseAmount('₹1,23,456.78')).toEqual({ paise: 12345678, sign: 0 });
    expect(parseAmount('1,234.5 Cr')).toEqual({ paise: 123450, sign: 1 });
    expect(parseAmount('(250.00)')).toEqual({ paise: 25000, sign: -1 });
    expect(parseAmount('- Rs.100')).toEqual({ paise: 10000, sign: -1 });
    expect(parseAmount('INR 2,000')).toEqual({ paise: 200000, sign: 0 });
    expect(parseAmount('12.345')).toEqual({ paise: 1235, sign: 0 });
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });
  test('a spreadsheet float lands on whole paise', () => {
    expect(parseAmount(0.1 + 0.2)?.paise).toBe(30);
    expect(parseAmount(2310.4)?.paise).toBe(231040);
    expect(parseAmount(1e30)).toBeNull();
  });
  test('the keypad', () => {
    expect(paiseFromInput('1250')).toBe(125000);
    expect(paiseFromInput('0')).toBeNull();
    expect(paiseFromInput('12.5')).toBe(1250);
  });
  test('₹1,23,456 the Indian way', () => {
    expect(groupIndian(123456)).toBe('1,23,456');
    expect(groupIndian(12345678)).toBe('1,23,45,678');
    expect(groupIndian(999)).toBe('999');
    expect(formatInr(12345678)).toBe('₹1,23,456.78');
    expect(formatInr(50000, { short: true })).toBe('₹500');
    expect(formatInr(-150)).toBe('−₹1.50');
  });
});

test('dates, as banks and UPI apps write them', () => {
  expect(parseDate('01/11/26')).toBe('2026-11-01');
  expect(parseDate('5-11-2026')).toBe('2026-11-05');
  expect(parseDate('01-Apr-2024')).toBe('2024-04-01');
  expect(parseDate('1 Nov 2026')).toBe('2026-11-01');
  expect(parseDate('Nov 02, 2026')).toBe('2026-11-02');
  expect(parseDate('2026-11-30 10:00')).toBe('2026-11-30');
  expect(parseDate('31/02/2026')).toBeNull();
  expect(parseDate('Narration')).toBeNull();
});

test('a UPI narration becomes a merchant, a VPA and a reference', () => {
  expect(cleanNarration('UPI/DR/412345678901/SWIGGY/YESB/swiggy@yesbank/Payment')).toMatchObject({
    merchant: 'Swiggy',
    channel: 'upi',
    vpa: 'swiggy@yesbank',
    upiRef: '412345678901',
    category: 'food',
  });
  expect(cleanNarration('UPI-RAHUL SHARMA-RAHULS@OKICICI-ICIC0001234-412345678904-DINNER')).toMatchObject({
    merchant: 'Rahul Sharma',
    named: true,
  });
  expect(cleanNarration('NWD-416021XXXXXX1234-S1ANBG12-BANGALORE').merchant).toBe('ATM withdrawal');
  expect(cleanNarration('ACH D- BAJAJ FINANCE LTD-P400ABCD12345678')).toMatchObject({
    merchant: 'Bajaj Finance',
    channel: 'nach',
  });
  expect(cleanNarration('UPI-9876543210@YBL-YESB0YBLUPI-412345678999-UPI')).toMatchObject({
    merchant: 'UPI payment',
    named: false,
    vpa: '••3210@ybl',
  });
});

test('account and card numbers are masked in what is kept', () => {
  expect(maskText('IMPS-412345678905-PRIYA-SBIN-50100012345678-RENT')).not.toMatch(/\d{9,}/);
  expect(maskText('POS 416021XXXXXX1234 STARBUCKS')).toBe('POS ••1234 STARBUCKS');
});

describe('each bank’s statement parses', () => {
  test('HDFC, a two-page PDF with wrapped narrations', async () => {
    const { format, parsed, lines } = await parse('hdfc-nov-2026.pdf');
    expect(format).toBe('pdf');
    expect(parsed).toMatchObject({
      institution: 'hdfc',
      kind: 'bank',
      last4: '5678',
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(lines).toHaveLength(25);
    expect(lines[0]).toMatchObject({
      merchant: 'Swiggy',
      amountPaise: 45200,
      direction: 'debit',
      categoryKey: 'food',
      upiRef: '412345678901',
    });
    const byMerchant = Object.fromEntries(lines.map((l) => [l.merchant, l]));
    expect(byMerchant['Acme Software']).toMatchObject({
      direction: 'credit',
      amountPaise: 14500000,
      categoryKey: 'salary',
    });
    expect(byMerchant['Bajaj Finance'].categoryKey).toBe('emi');
    expect(byMerchant['Groww'].categoryKey).toBe('invest');
    expect(byMerchant['CRED'].categoryKey).toBe('cardbill');
    expect(byMerchant['Kumar General Stores'].categoryKey).toBe('groceries');
    expect(lines.filter((l) => l.merchant === 'Amazon').map((l) => l.categoryKey)).toEqual(['shopping', 'refund']);
    const named = lines.filter((l) => l.named).length / lines.length;
    expect(named).toBeGreaterThanOrEqual(0.95);
    for (const l of lines) expect(l.narration).not.toMatch(/\d{9,}/);
    for (const l of lines) expect(Number.isInteger(l.amountPaise) && isPaise(l.amountPaise)).toBe(true);
  });

  test('the same HDFC PDF behind a password: asked for, refused when wrong, read when right', async () => {
    await expect(parse('hdfc-nov-2026-locked.pdf')).rejects.toMatchObject({ code: 'password' });
    await expect(parse('hdfc-nov-2026-locked.pdf', 'WRONG')).rejects.toMatchObject({ code: 'wrong-password' });
    const { lines } = await parse('hdfc-nov-2026-locked.pdf', 'TEST1234');
    expect(lines).toHaveLength(25);
  });

  test('ICICI, an XLSX with a cover block', async () => {
    const { format, parsed, lines } = await parse('icici-oct-2026.xlsx');
    expect(format).toBe('xlsx');
    expect(parsed).toMatchObject({ institution: 'icici', last4: '4821' });
    expect(lines).toHaveLength(12);
    expect(lines.map((l) => l.merchant)).toEqual([
      'Swiggy',
      'BigBasket',
      'Airtel',
      'NoBroker',
      'Rapido',
      'Meera Iyer',
      'ATM withdrawal',
      'Zerodha',
      'Flipkart',
      'Third Wave Coffee',
      'Acme Software',
      'Bank charges',
    ]);
    expect(lines[1].amountPaise).toBe(231040);
    expect(lines.at(-1)?.categoryKey).toBe('charges');
  });

  test('SBI, whose ".xls" is tab-separated text', async () => {
    const { parsed, lines } = await parse('sbi-nov-2026.xls');
    expect(parsed).toMatchObject({ institution: 'sbi', last4: '0123' });
    expect(lines.map((l) => [l.merchant, l.categoryKey])).toEqual([
      ['Zepto', 'groceries'],
      ['Suresh K', 'upi'],
      ['ATM withdrawal', 'cash'],
      ['Acme Software Pv', 'income'],
      ['IRCTC', 'transport'],
      ['LIC', 'insurance'],
    ]);
  });

  test('Axis, a CSV with DR and CR columns; two identical Swiggy orders stay two', async () => {
    const { parsed, lines } = await parse('axis-nov-2026.csv');
    expect(parsed).toMatchObject({ institution: 'axis', last4: '5566' });
    expect(lines).toHaveLength(7);
    const swiggy = lines.filter((l) => l.merchant === 'Swiggy');
    expect(swiggy).toHaveLength(2);
    expect(swiggy[0].dedupHash).not.toBe(swiggy[1].dedupHash);
    expect(lines.find((l) => l.merchant === 'Uber')?.categoryKey).toBe('transport');
  });

  test('Kotak, one amount column and Dr/Cr', async () => {
    const { parsed, lines } = await parse('kotak-nov-2026.csv');
    expect(parsed).toMatchObject({ institution: 'kotak', last4: '7788' });
    expect(lines.map((l) => [l.merchant, l.direction])).toEqual([
      ['Netflix', 'debit'],
      ['Amit Verma', 'debit'],
      ['Hdfc Life Insurance', 'debit'],
      ['Spotify', 'debit'],
      ['Meera Iyer', 'credit'],
    ]);
  });

  test('Paytm’s UPI export, signed amounts and a VPA column', async () => {
    const { parsed, lines } = await parse('paytm-upi-nov-2026.xlsx');
    expect(parsed).toMatchObject({ institution: 'paytm', kind: 'upi' });
    expect(lines.map((l) => [l.merchant, l.direction, l.amountPaise])).toEqual([
      ['Swiggy', 'debit', 45200],
      ['Kaveri Tiffin Centre', 'debit', 9000],
      ['Rohan Gupta', 'credit', 50000],
      ['Jio', 'debit', 34900],
    ]);
    expect(lines[0].upiRef).toBe('412345678901');
  });

  test('PhonePe’s statement PDF', async () => {
    const { parsed, lines } = await parse('phonepe-nov-2026.pdf');
    expect(parsed).toMatchObject({ institution: 'phonepe', kind: 'upi' });
    expect(lines.map((l) => [l.merchant, l.direction, l.amountPaise, l.categoryKey])).toEqual([
      ['Blinkit', 'debit', 86400, 'groceries'],
      ['Rapido', 'debit', 21200, 'transport'],
      ['Neha Kapoor', 'credit', 200000, 'income'],
      ['cult.fit', 'debit', 149900, 'health'],
    ]);
  });

  test('a Type column that says Deposit is money in, Withdrawal or Charges money out', () => {
    const cells = (...xs: string[]) => xs.map((t) => ({ t }));
    const parsed = readStatement(
      [
        cells('Date', 'Description', 'Type', 'Amount', 'Balance'),
        cells('01/12/2026', 'ACME PAYROLL', 'Deposit', '50,000.00', '60,000.00'),
        cells('02/12/2026', 'ATM CASH', 'Withdrawal', '2,000.00', '58,000.00'),
        cells('03/12/2026', 'CHEQUE 000123 RAVI', 'Cheque deposit', '1,000.00', '59,000.00'),
        cells('04/12/2026', 'SWIGGY', 'D', '250.00', '58,750.00'),
        cells('05/12/2026', 'REFUND SWIGGY', 'C', '250.00', '59,000.00'),
        cells('06/12/2026', 'SMS CHARGES', 'Charges', '-15.00', '58,985.00'),
        cells('07/12/2026', 'NETFLIX', 'Direct debit', '649.00', '58,336.00'),
      ],
      'statement.csv',
      false,
    );
    expect(parsed.lines.map((l) => l.direction)).toEqual([
      'credit',
      'debit',
      'credit',
      'debit',
      'credit',
      'debit',
      'debit',
    ]);
  });

  test.each(['Credit / Debit', 'D/C', 'Dr./Cr.'])('reads a %s direction column separately from the amount', (label) => {
    const rows = [
      ['Date', 'Description', label, 'Amount'],
      ['01/12/2026', 'Coffee', 'Debited', '40.00'],
      ['02/12/2026', 'Reimbursement', 'Credited', '40.00'],
    ].map((row) => row.map((t) => ({ t })));
    const result = readStatement(rows, 'statement.csv', false);
    expect(result.lines.map((l) => l.direction)).toEqual(['debit', 'credit']);
  });

  test('a file that is not a statement says so', async () => {
    const bytes = new TextEncoder().encode('hello,world\n1,2\n');
    const { rows } = await readTable(bytes, 'notes.csv');
    expect(() => readStatement(rows, 'notes.csv', false)).toThrow(StatementError);
  });
});
