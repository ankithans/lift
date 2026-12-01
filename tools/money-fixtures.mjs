// Writes convex/money/fixtures/: made-up statements laid out as HDFC, ICICI, SBI, Axis and Kotak
// write theirs, and Paytm's and PhonePe's exports. Every name, number and amount is invented.
// The password-protected PDF needs qpdf. Run: node tools/money-fixtures.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'convex', 'money', 'fixtures');
mkdirSync(out, { recursive: true });

const ref = (n) => String(412345678900 + n);

function pdf(pages) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add('');
  const pagesObj = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const kids = [];
  for (const items of pages) {
    const stream = items.map(([x, y, size, text]) => `BT /F1 ${size} Tf ${x} ${y} Td (${esc(text)}) Tj ET`).join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`,
      ),
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const hdfcRows = [
  [
    '01/11/26',
    'UPI-SWIGGY-SWIGGY8@YBL-YESB0YBLUPI-' + ref(1) + '-PAYMENT FROM PHONE',
    ref(1),
    '01/11/26',
    '452.00',
    '',
    '84,548.00',
  ],
  [
    '01/11/26',
    'UPI-ZOMATO LTD-ZOMATO.PAYU@AXISBANK-UTIB0000100-' + ref(2) + '-ZOMATO ORDER',
    ref(2),
    '01/11/26',
    '318.50',
    '',
    '84,229.50',
  ],
  [
    '02/11/26',
    'UPI-BLINKIT-BLINKIT.PAYU@HDFCBANK-HDFC0MERUPI-' + ref(3) + '-UPI',
    ref(3),
    '02/11/26',
    '1,206.00',
    '',
    '83,023.50',
  ],
  [
    '02/11/26',
    'UPI-RAHUL SHARMA-RAHULS@OKICICI-ICIC0001234-' + ref(4) + '-DINNER SPLIT',
    ref(4),
    '02/11/26',
    '750.00',
    '',
    '82,273.50',
  ],
  [
    '03/11/26',
    'ACH D- BAJAJ FINANCE LTD-P400ABCD12345678',
    '0000000000000000',
    '03/11/26',
    '12,499.00',
    '',
    '69,774.50',
  ],
  ['04/11/26', 'NWD-416021XXXXXX1234-S1ANBG12-BANGALORE', '000000004321', '04/11/26', '5,000.00', '', '64,774.50'],
  ['05/11/26', 'POS 416021XXXXXX1234 STARBUCKS COFFEE', '000000004322', '05/11/26', '385.00', '', '64,389.50'],
  [
    '05/11/26',
    'IMPS-' + ref(5) + '-PRIYA NAIR-SBIN-XXXXXXXX9012-RENT DEC',
    ref(5),
    '05/11/26',
    '28,000.00',
    '',
    '36,389.50',
  ],
  [
    '06/11/26',
    'UPI-GROWW-GROWW.BRK@VALIDICICI-ICIC0DC0099-' + ref(6) + '-SIP NOV',
    ref(6),
    '06/11/26',
    '10,000.00',
    '',
    '26,389.50',
  ],
  [
    '07/11/26',
    'UPI-CRED CLUB-CRED.CLUB@AXISB-UTIB0000114-' + ref(7) + '-CREDIT CARD BILL',
    ref(7),
    '07/11/26',
    '18,240.75',
    '',
    '8,148.75',
  ],
  [
    '07/11/26',
    'UPI-BESCOM-BESCOM.BILLDESK@HDFCBANK-HDFC0000499-' + ref(8) + '-ELECTRICITY',
    ref(8),
    '07/11/26',
    '1,640.00',
    '',
    '6,508.75',
  ],
  [
    '08/11/26',
    'UPI-KUMAR GENERAL STORES-Q123456789@YBL-YESB0YBLUPI-' + ref(9) + '-UPI',
    ref(9),
    '08/11/26',
    '240.00',
    '',
    '6,268.75',
  ],
  [
    '08/11/26',
    'UPI-UBER INDIA-UBER.RIDES@AXISBANK-UTIB0000100-' + ref(10) + '-UBER TRIP',
    ref(10),
    '08/11/26',
    '289.00',
    '',
    '5,979.75',
  ],
  [
    '09/11/26',
    'UPI-AIRTEL-AIRTELPREPAID@AIRTEL-AIRP0000001-' + ref(11) + '-RECHARGE',
    ref(11),
    '09/11/26',
    '599.00',
    '',
    '5,380.75',
  ],
  [
    '10/11/26',
    'UPI-ZEPTO MARKETPLACE-ZEPTO.PAYU@AXISBANK-UTIB0000100-' + ref(12) + '-UPI',
    ref(12),
    '10/11/26',
    '864.00',
    '',
    '4,516.75',
  ],
  [
    '10/11/26',
    'UPI-SWIGGY-SWIGGY8@YBL-YESB0YBLUPI-' + ref(13) + '-PAYMENT FROM PHONE',
    ref(13),
    '10/11/26',
    '452.00',
    '',
    '4,064.75',
  ],
  [
    '12/11/26',
    'UPI-INDIAN OIL CORP-IOCL.PETROL@ICICI-ICIC0DC0099-' + ref(14) + '-FUEL',
    ref(14),
    '12/11/26',
    '2,000.00',
    '',
    '2,064.75',
  ],
  [
    '14/11/26',
    'UPI-NETFLIX COM-NETFLIX.UPI@HDFCBANK-HDFC0MERUPI-' + ref(15) + '-AUTOPAY',
    ref(15),
    '14/11/26',
    '649.00',
    '',
    '1,415.75',
  ],
  [
    '15/11/26',
    'UPI-AMAZON PAY-AMAZON@APL-UTIB0000553-' + ref(16) + '-ORDER',
    ref(16),
    '15/11/26',
    '1,299.00',
    '',
    '116.75',
  ],
  [
    '16/11/26',
    'UPI-APOLLO PHARMACY-APOLLO247@ICICI-ICIC0DC0099-' + ref(17) + '-MEDICINES',
    ref(17),
    '16/11/26',
    '110.00',
    '',
    '6.75',
  ],
  [
    '26/11/26',
    'NEFT CR-CITI0000001-ACME SOFTWARE PVT LTD-SALARY NOV 2026-CITIN52026112600012',
    'CITIN52026112600012',
    '26/11/26',
    '',
    '1,45,000.00',
    '1,45,006.75',
  ],
  [
    '27/11/26',
    'UPI-AMAZON PAY-AMAZON@APL-UTIB0000553-' + ref(18) + '-REFUND',
    ref(18),
    '27/11/26',
    '',
    '1,299.00',
    '1,46,305.75',
  ],
  [
    '28/11/26',
    'UPI-ANITA DESAI-ANITA.D@OKHDFCBANK-HDFC0001234-' + ref(19) + '-TICKETS',
    ref(19),
    '28/11/26',
    '',
    '1,200.00',
    '1,47,505.75',
  ],
  ['30/11/26', 'CREDIT INTEREST CAPITALISED', '000000000000', '30/11/26', '', '212.00', '1,47,717.75'],
  [
    '30/11/26',
    'UPI-SWIGGY INSTAMART-INSTAMART@YBL-YESB0YBLUPI-' + ref(20) + '-UPI',
    ref(20),
    '30/11/26',
    '642.00',
    '',
    '1,47,075.75',
  ],
];

function hdfcPdf() {
  const cols = [40, 95, 395, 515, 575, 665, 750]; // Date, Narration, Ref, Value Dt, Withdrawal, Deposit, Balance
  const header = [
    'Date',
    'Narration',
    'Chq./Ref.No.',
    'Value Dt',
    'Withdrawal Amt.',
    'Deposit Amt.',
    'Closing Balance',
  ];
  const preamble = [
    [40, 560, 14, 'HDFC BANK Ltd.'],
    [40, 542, 9, 'MR TEST PERSON'],
    [40, 530, 9, '12 MADE-UP ROAD, BENGALURU 560001'],
    [500, 542, 9, 'Account No : 50100012345678'],
    [500, 530, 9, 'Statement From : 01/11/2026 To : 30/11/2026'],
  ];
  const pages = [];
  let items = [...preamble];
  let y = 500;
  const headerAt = (yy) => header.map((h, i) => [cols[i], yy, 8, h]);
  items.push(...headerAt(y));
  y -= 16;
  for (const row of hdfcRows) {
    if (y < 60) {
      pages.push(items);
      items = headerAt(560);
      y = 544;
    }
    const narration = row[1];
    const first = narration.slice(0, 52);
    const rest = narration.slice(52);
    row.forEach((cell, i) => {
      if (cell === '') return;
      const text = i === 1 ? first : cell;
      // Amounts are right-aligned under their headers.
      const x = i >= 4 ? cols[i] + 60 - text.length * 4.4 : cols[i];
      items.push([x, y, 8, text]);
    });
    if (rest) items.push([cols[1], y - 10, 8, rest]);
    y -= rest ? 24 : 14;
  }
  items.push([40, y - 20, 8, 'STATEMENT SUMMARY : Opening Balance 85,000.00']);
  pages.push(items);
  return pdf(pages);
}

function iciciXlsx() {
  const aoa = [
    ['ICICI Bank Limited'],
    ['Detailed Statement'],
    ['Account Number', 'XXXXXXXX4821 ( INR ) - TEST PERSON'],
    ['Transaction Date from', '01/10/2026', 'to', '31/10/2026'],
    [],
    [
      'S No.',
      'Value Date',
      'Transaction Date',
      'Cheque Number',
      'Transaction Remarks',
      'Withdrawal Amount (INR )',
      'Deposit Amount (INR )',
      'Balance (INR )',
    ],
    [
      1,
      '01/10/2026',
      '01/10/2026',
      '-',
      'UPI/' + ref(31) + '/Payment from Ph/swiggy@icici/ICICI Bank',
      389.0,
      0,
      50611.0,
    ],
    [
      2,
      '02/10/2026',
      '02/10/2026',
      '-',
      'UPI/' + ref(32) + '/Groceries/bigbasket@hdfcbank/HDFC BANK LTD',
      2310.4,
      0,
      48300.6,
    ],
    [3, '03/10/2026', '03/10/2026', '-', 'BIL/ONL/000123456/AIRTEL/AIRTEL POSTPAID', 999.0, 0, 47301.6],
    [
      4,
      '05/10/2026',
      '05/10/2026',
      '-',
      'UPI/' + ref(33) + '/rent oct/nobroker@axisbank/Axis Bank',
      25000.0,
      0,
      22301.6,
    ],
    [5, '06/10/2026', '06/10/2026', '-', 'UPI/' + ref(34) + '/Ride/rapido@ybl/Yes Bank Ltd', 146.0, 0, 22155.6],
    [
      6,
      '08/10/2026',
      '08/10/2026',
      '-',
      'UPI/' + ref(35) + '/Sent from Paytm/meera.iyer@paytm/Paytm Payments',
      600.0,
      0,
      21555.6,
    ],
    [7, '10/10/2026', '10/10/2026', '-', 'ATM/CASH WDL/S1CNBG77/BANGALORE', 3000.0, 0, 18555.6],
    [
      8,
      '12/10/2026',
      '12/10/2026',
      '-',
      'UPI/' + ref(36) + '/Payment/zerodhabroking@hdfcbank/HDFC BANK',
      5000.0,
      0,
      13555.6,
    ],
    [
      9,
      '15/10/2026',
      '15/10/2026',
      '-',
      'UPI/' + ref(37) + '/Order/flipkart.payu@axisbank/Axis Bank',
      1799.0,
      0,
      11756.6,
    ],
    [
      10,
      '18/10/2026',
      '18/10/2026',
      '-',
      'UPI/' + ref(38) + '/Coffee/thirdwavecoffee@ybl/Yes Bank Ltd',
      420.0,
      0,
      11336.6,
    ],
    [
      11,
      '25/10/2026',
      '25/10/2026',
      '-',
      'NEFT-CITIN52026102500077-ACME SOFTWARE PVT LTD-SALARY OCT',
      0,
      145000.0,
      156336.6,
    ],
    [12, '31/10/2026', '31/10/2026', '-', 'MIN BAL CHARGES INCL GST', 59.0, 0, 156277.6],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'OpTransactionHistory');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function sbiXls() {
  const lines = [
    'Account Name\t:\tMR TEST PERSON',
    'Address\t:\t1 FICTION LANE',
    'Account Number\t:\t_00000034567890123',
    'Account Description\t:\tREGULAR SB CHQ-INDIVIDUALS',
    'Branch\t:\tMG ROAD',
    '',
    'Txn Date\tValue Date\tDescription\tRef No./Cheque No.\tDebit\tCredit\tBalance',
    `1 Nov 2026\t1 Nov 2026\tTO TRANSFER-UPI/DR/${ref(41)}/ZEPTO/YESB/zepto.payu@yesbank/Payment--\tTRANSFER TO 4897691162093\t712.00\t\t20,288.00`,
    `2 Nov 2026\t2 Nov 2026\tTO TRANSFER-UPI/DR/${ref(42)}/SURESH K/SBIN/sureshk@oksbi/Payment--\tTRANSFER TO 4897691162093\t1,500.00\t\t18,788.00`,
    `3 Nov 2026\t3 Nov 2026\tATM WDL-ATM CASH 1234 MG ROAD BANGALORE\t\t2,000.00\t\t16,788.00`,
    `5 Nov 2026\t5 Nov 2026\tBY TRANSFER-NEFT*CITI0000001*CITIN52026110500055*ACME SOFTWARE PV*\tTRANSFER FROM 3199413162092\t\t52,000.00\t68,788.00`,
    `7 Nov 2026\t7 Nov 2026\tTO TRANSFER-UPI/DR/${ref(43)}/IRCTC/HDFC/irctc.upi@hdfcbank/Payment--\tTRANSFER TO 4897691162093\t2,145.60\t\t66,642.40`,
    `9 Nov 2026\t9 Nov 2026\tTO TRANSFER-INB LIC OF INDIA PREMIUM--\tIGAEMCVGU1\t8,760.00\t\t57,882.40`,
  ];
  return Buffer.from(lines.join('\n') + '\n', 'utf8');
}

function axisCsv() {
  const lines = [
    'Name :- TEST PERSON',
    'Statement of Account No - 917010012345566 for the period (From : 01-11-2026 To : 30-11-2026)',
    '',
    'SRL NO,Tran Date,CHQNO,PARTICULARS,DR,CR,BAL,SOL',
    `1,01-11-2026,,UPI/P2M/${ref(51)}/Uber India Systems/Payment/YES BANK,312.00,,40688.00,4096`,
    `2,02-11-2026,,UPI/P2A/${ref(52)}/ANITA DESAI/Shared rent/HDFC BANK,12000.00,,28688.00,4096`,
    `3,03-11-2026,,"NEFT/CITIN52026110300011/ACME SOFTWARE PVT LTD/CITIBANK",,52000.00,80688.00,4096`,
    `4,04-11-2026,,ATM-CASH-AXIS/BANGALORE,2000.00,,78688.00,4096`,
    `5,05-11-2026,,ECS/BAJAJFINANCE/12345,4500.00,,74188.00,4096`,
    `6,06-11-2026,,UPI/P2M/${ref(53)}/Swiggy/Payment/ICICI Bank,512.00,,73676.00,4096`,
    `7,06-11-2026,,UPI/P2M/${ref(54)}/Swiggy/Payment/ICICI Bank,512.00,,73164.00,4096`,
  ];
  return Buffer.from(lines.join('\r\n') + '\r\n', 'utf8');
}

function kotakCsv() {
  const lines = [
    'Kotak Mahindra Bank',
    'Account No.,XXXXXX7788',
    'Period,01/11/2026 - 30/11/2026',
    '',
    'Sl. No.,Transaction Date,Value Date,Description,Chq / Ref No.,Amount,Dr / Cr,Balance,Dr / Cr',
    `1,01/11/2026,01/11/2026,UPI/NETFLIX/${ref(61)}/UPI,UPI-${ref(61)},649.00,DR,"30,351.00",CR`,
    `2,02/11/2026,02/11/2026,UPI/AMIT VERMA/${ref(62)}/dinner,UPI-${ref(62)},"1,150.00",DR,"29,201.00",CR`,
    `3,04/11/2026,04/11/2026,NACH-DR-HDFC LIFE INSURANCE-POL123,NACH123,"3,200.00",DR,"26,001.00",CR`,
    `4,08/11/2026,08/11/2026,UPI/SPOTIFY INDIA/${ref(63)}/subscription,UPI-${ref(63)},119.00,DR,"25,882.00",CR`,
    `5,15/11/2026,15/11/2026,IMPS/P2A/${ref(64)}/MEERA IYER/returned,IMPS-${ref(64)},500.00,CR,"26,382.00",CR`,
  ];
  return Buffer.from(lines.join('\n') + '\n', 'utf8');
}

function paytmXlsx() {
  const aoa = [
    [
      'Date',
      'Time',
      'Transaction Details',
      'Other Transaction Details (UPI ID or A/c No)',
      'Your Account',
      'Amount',
      'UPI Ref No.',
      'Order ID',
      'Remarks',
      'Tags',
      'Comment',
    ],
    [
      '03/11/2026',
      '13:04:11',
      'Paid to Swiggy',
      'swiggy.stores@axb',
      'State Bank Of India - 23',
      '-452',
      ref(1),
      '',
      '',
      '#Food',
      '',
    ],
    [
      '04/11/2026',
      '09:12:40',
      'Paid to Kaveri Tiffin Centre',
      'paytmqr281005050101abcd@paytm',
      'State Bank Of India - 23',
      '-90',
      ref(71),
      '',
      '',
      '#Food',
      '',
    ],
    [
      '05/11/2026',
      '19:45:02',
      'Received from Rohan Gupta',
      'rohan.g@okaxis',
      'State Bank Of India - 23',
      '+500',
      ref(72),
      '',
      '',
      '#Transfers',
      '',
    ],
    [
      '06/11/2026',
      '08:00:00',
      'Paid to Jio Prepaid Recharge',
      'jioinappdirect@paytm',
      'State Bank Of India - 23',
      '-349',
      ref(73),
      '',
      '',
      '#Bills',
      '',
    ],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Passbook Payment History');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function phonepePdf() {
  const items = [
    [40, 560, 14, 'Transaction Statement for 98XXXXXX10'],
    [40, 542, 9, 'PhonePe'],
    [40, 520, 9, 'Date'],
    [160, 520, 9, 'Transaction Details'],
    [480, 520, 9, 'Type'],
    [560, 520, 9, 'Amount'],
  ];
  const rows = [
    ['Nov 02, 2026', 'Paid to BLINKIT', 'DEBIT', '₹864'],
    ['Nov 03, 2026', 'Paid to Rapido', 'DEBIT', '₹212'],
    ['Nov 05, 2026', 'Received from Neha Kapoor', 'CREDIT', '₹2,000'],
    ['Nov 07, 2026', 'Paid to Cult Fit', 'DEBIT', '₹1,499'],
  ];
  let y = 500;
  for (const r of rows) {
    items.push([40, y, 9, r[0]], [160, y, 9, r[1]], [480, y, 9, r[2]], [560, y, 9, r[3].replace('₹', 'INR ')]);
    items.push([160, y - 11, 7, `Transaction ID T2611${y}0000123`]);
    y -= 30;
  }
  return pdf([items]);
}

const files = {
  'hdfc-nov-2026.pdf': hdfcPdf(),
  'icici-oct-2026.xlsx': iciciXlsx(),
  'sbi-nov-2026.xls': sbiXls(),
  'axis-nov-2026.csv': axisCsv(),
  'kotak-nov-2026.csv': kotakCsv(),
  'paytm-upi-nov-2026.xlsx': paytmXlsx(),
  'phonepe-nov-2026.pdf': phonepePdf(),
};
for (const [name, bytes] of Object.entries(files)) writeFileSync(join(out, name), bytes);

// The same HDFC statement behind a password, as banks send them (the test's password: "TEST1234").
const locked = join(out, 'hdfc-nov-2026-locked.pdf');
rmSync(locked, { force: true });
execFileSync('qpdf', ['--encrypt', 'TEST1234', 'OWNER-TEST', '256', '--', join(out, 'hdfc-nov-2026.pdf'), locked]);
console.log(`wrote ${Object.keys(files).length + 1} fixtures to ${out}`);
