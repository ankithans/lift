import { describe, expect, test } from 'vitest';
import { isBankAlert, SMS_BODY_BANKS, SMS_SENDERS } from '../../mobile/data/money-sms';
import { BODY_BANKS, isBankMessage, parseSms, receivedDate, SENDER_HEADERS, senderBank } from './sms';

const ON = '2026-11-28';

type Want = {
  institution: string;
  kind?: 'bank' | 'card';
  last4: string;
  direction: 'debit' | 'credit';
  amountPaise: number;
  date?: string;
  counterparty?: string;
  ref?: string;
  vpa?: string;
  balancePaise?: number;
  channel?: string;
  confident?: boolean;
};

const FIXTURES: { name: string; sender: string; body: string; want: Want }[] = [
  {
    name: 'HDFC UPI sent',
    sender: 'VM-HDFCBK-S',
    body: 'Sent Rs.250.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 28/11/26\nRef 433212345678\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808',
    want: {
      institution: 'hdfc',
      last4: '1234',
      direction: 'debit',
      amountPaise: 25000,
      counterparty: 'SWIGGY',
      ref: '433212345678',
      channel: 'upi',
      date: '2026-11-28',
    },
  },
  {
    name: 'HDFC money sent (older format)',
    sender: 'AD-HDFCBK',
    body: 'Money Sent! Rs 1,200.50 from HDFC Bank A/c **1234 to zomato@hdfcbank on 27-11-26. UPI Ref 433299991111. Not you? Call 18002586161',
    want: {
      institution: 'hdfc',
      last4: '1234',
      direction: 'debit',
      amountPaise: 120050,
      vpa: 'zomato@hdfcbank',
      ref: '433299991111',
      date: '2026-11-27',
    },
  },
  {
    name: 'HDFC card spend',
    sender: 'JD-HDFCBK-S',
    body: 'Spent Rs.1,299.00 On HDFC Bank Card 5678 At AMAZON PAY INDIA On 2026-11-28:14:22:10 Bal Rs.45,000.00 Not You? Call 18002586161/SMS BLOCK DC 5678 to 7308080808',
    want: {
      institution: 'hdfc',
      kind: 'card',
      last4: '5678',
      direction: 'debit',
      amountPaise: 129900,
      counterparty: 'AMAZON PAY INDIA',
      channel: 'card',
    },
  },
  {
    name: 'HDFC UPI credit',
    sender: 'VM-HDFCBK',
    body: 'Credit Alert!\nRs.5,000.00 credited to HDFC Bank A/c XX1234 on 28-11-26 from VPA ram.kumar@okaxis (UPI 433212349999)',
    want: {
      institution: 'hdfc',
      last4: '1234',
      direction: 'credit',
      amountPaise: 500000,
      vpa: 'ram.kumar@okaxis',
      ref: '433212349999',
    },
  },
  {
    name: 'HDFC salary (NEFT)',
    sender: 'VM-HDFCBK',
    body: 'Update! INR 85,000.00 deposited in HDFC Bank A/c XX1234 on 27-NOV-26 for NEFT Cr-CITI0000001-ACME CORP-ANKIT-CITIN26112700001.Avl bal INR 1,20,000.00. Cheque deposits in A/C are subject to clearing',
    want: {
      institution: 'hdfc',
      last4: '1234',
      direction: 'credit',
      amountPaise: 8500000,
      balancePaise: 12000000,
      channel: 'neft',
      date: '2026-11-27',
    },
  },
  {
    name: 'ICICI UPI debit',
    sender: 'JM-ICICIB-S',
    body: 'ICICI Bank Acct XX123 debited for Rs 250.00 on 28-Nov-26; SWIGGY credited. UPI:433212345678. Call 18002662 for dispute. SMS BLOCK 123 to 9215676766.',
    want: {
      institution: 'icici',
      last4: '123',
      direction: 'debit',
      amountPaise: 25000,
      counterparty: 'SWIGGY',
      ref: '433212345678',
      channel: 'upi',
    },
  },
  {
    name: 'ICICI card spend',
    sender: 'VK-ICICIT',
    body: 'INR 1,299.00 spent using ICICI Bank Card XX5678 on 28-Nov-26 on AMAZON. Avl Limit: INR 1,50,000.00. If not you, call 1800 2662/SMS BLOCK 5678 to 9215676766',
    want: {
      institution: 'icici',
      kind: 'card',
      last4: '5678',
      direction: 'debit',
      amountPaise: 129900,
      counterparty: 'AMAZON',
    },
  },
  {
    name: 'ICICI UPI credit',
    sender: 'BZ-ICICIB',
    body: 'Dear Customer, Acct XX123 is credited with Rs 5,000.00 on 28-Nov-26 from RAM KUMAR. UPI:433212345670-ICICI Bank.',
    want: {
      institution: 'icici',
      last4: '123',
      direction: 'credit',
      amountPaise: 500000,
      counterparty: 'RAM KUMAR',
      ref: '433212345670',
    },
  },
  {
    name: 'SBI UPI debit',
    sender: 'VM-SBIUPI',
    body: 'Dear UPI user A/C X1234 debited by 250.0 on date 28Nov26 trf to SWIGGY Refno 433212345678. If not u? call 1800111109. -SBI',
    want: {
      institution: 'sbi',
      last4: '1234',
      direction: 'debit',
      amountPaise: 25000,
      counterparty: 'SWIGGY',
      ref: '433212345678',
      date: '2026-11-28',
    },
  },
  {
    name: 'SBI UPI credit',
    sender: 'VM-SBIUPI-S',
    body: 'Dear SBI UPI User, ur A/cX1234 credited by Rs500 on 28Nov26 by (Ref no 433212345111)',
    want: { institution: 'sbi', last4: '1234', direction: 'credit', amountPaise: 50000, ref: '433212345111' },
  },
  {
    name: 'SBI credit card spend',
    sender: 'AX-SBICRD',
    body: 'Rs.1,299.00 spent on your SBI Credit Card ending 5678 at AMAZON on 28/11/26. Trxn. not done by you? Report at https://sbicard.com/Dispute',
    want: {
      institution: 'sbi',
      kind: 'card',
      last4: '5678',
      direction: 'debit',
      amountPaise: 129900,
      counterparty: 'AMAZON',
    },
  },
  {
    name: 'Axis UPI debit',
    sender: 'AX-AXISBK-S',
    body: 'INR 250.00 debited\nA/c no. XX1234\n28-11-26, 14:22:10\nUPI/P2M/433212345678/SWIGGY\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank',
    want: {
      institution: 'axis',
      last4: '1234',
      direction: 'debit',
      amountPaise: 25000,
      counterparty: 'SWIGGY',
      ref: '433212345678',
    },
  },
  {
    name: 'Axis UPI credit',
    sender: 'VM-AXISBK',
    body: 'INR 5000.00 credited\nA/c no. XX1234\n28-11-26, 14:22:10 IST\nUPI/P2A/433212345222/RAM KUMAR\n- Axis Bank',
    want: {
      institution: 'axis',
      last4: '1234',
      direction: 'credit',
      amountPaise: 500000,
      counterparty: 'RAM KUMAR',
      ref: '433212345222',
    },
  },
  {
    name: 'Axis card spend',
    sender: 'VM-AXISBK',
    body: 'Spent\nCard no. XX5678\nINR 1299\n28-11-26 14:22:10\nAMAZON\nAvl Lmt INR 150000\nSMS BLOCK 5678 to 919951860002, if not you - Axis Bank',
    want: {
      institution: 'axis',
      kind: 'card',
      last4: '5678',
      direction: 'debit',
      amountPaise: 129900,
      counterparty: 'AMAZON',
    },
  },
  {
    name: 'Kotak UPI sent',
    sender: 'VM-KOTAKB',
    body: 'Sent Rs.250.00 from Kotak Bank AC X1234 to swiggy@ybl on 28-11-26.UPI Ref 433212345678. Not you, https://kotak.com/KBANKT/Fraud',
    want: {
      institution: 'kotak',
      last4: '1234',
      direction: 'debit',
      amountPaise: 25000,
      vpa: 'swiggy@ybl',
      ref: '433212345678',
    },
  },
  {
    name: 'Kotak UPI received',
    sender: 'JM-KOTAKB-S',
    body: 'Received Rs.5000.00 in your Kotak Bank AC X1234 from ram@okaxis on 28-11-26.UPI Ref:433212345333.',
    want: {
      institution: 'kotak',
      last4: '1234',
      direction: 'credit',
      amountPaise: 500000,
      vpa: 'ram@okaxis',
      ref: '433212345333',
    },
  },
  {
    name: 'Paytm Payments Bank paid',
    sender: 'VM-PAYTMB',
    body: 'Paid Rs.120 to Chai Point from Paytm Payments Bank a/c XX1234. UPI Ref: 433212345444',
    want: {
      institution: 'paytm',
      last4: '1234',
      direction: 'debit',
      amountPaise: 12000,
      counterparty: 'Chai Point',
      ref: '433212345444',
    },
  },
  {
    name: 'an unknown HDFC wording falls to the generic reader and is not confident',
    sender: 'VM-HDFCBK',
    body: 'Rs 499.00 has been debited from your HDFC Bank A/c XX1234 towards NETFLIX on 28-11-26. Avl bal Rs 10,000.00',
    want: {
      institution: 'hdfc',
      last4: '1234',
      direction: 'debit',
      amountPaise: 49900,
      counterparty: 'NETFLIX',
      balancePaise: 1000000,
      confident: false,
    },
  },
];

describe('bank SMS parsers', () => {
  for (const f of FIXTURES) {
    test(f.name, () => {
      const v = parseSms(f.sender, f.body, ON);
      expect(v.kind).toBe('alert');
      if (v.kind !== 'alert') return;
      expect(v.alert).toMatchObject({ confident: true, date: ON, ...f.want });
    });
  }

  test('OTPs, bill reminders, requests, declines and offers are not transactions', () => {
    const not = [
      [
        'VM-HDFCBK',
        '123456 is OTP for txn of INR 1,299.00 at AMAZON on HDFC Bank card ending 5678. Valid till 14:30. Do not share OTP for security reasons.',
      ],
      [
        'VM-ICICIB',
        'Your ICICI Bank Credit Card XX5678 statement: Total Amount Due Rs 12,000.00, Minimum Amount Due Rs 600.00 is due on 05-Dec-26.',
      ],
      ['VM-SBIUPI', 'Ram Kumar has requested money Rs 500 from you on BHIM SBI Pay. Ignore if not you.'],
      [
        'VM-AXISBK',
        'Transaction of INR 2,000.00 on Axis Bank Card XX5678 at FLIPKART has been declined due to insufficient limit.',
      ],
      [
        'VM-KOTAKB',
        'Get a pre-approved personal loan of up to Rs 5,00,000 from Kotak. Apply now: https://kotak.com/pl',
      ],
      [
        'VM-HDFCBK',
        'Your NACH mandate has been registered. Rs 5,000.00 will be debited from HDFC Bank A/c XX1234 on 05-12-26.',
      ],
    ];
    for (const [sender, body] of not) {
      expect(parseSms(sender, body, ON).kind, body).toBe('skip');
      expect(isBankMessage(sender, body), body).toBe(false);
    }
  });

  test('a message from a person or a shop is never a bank alert, even with an amount in it', () => {
    expect(senderBank('+919876543210')).toBeNull();
    expect(senderBank('VM-SWIGGY')).toBeNull();
    expect(isBankMessage('+919876543210', 'Sent you Rs 500 for dinner')).toBe(false);
    expect(parseSms('VM-SWIGGY', 'Your order of Rs 250 is paid. Enjoy!', ON)).toEqual({
      kind: 'skip',
      reason: 'sender',
    });
  });

  test('a known bank named in the body counts, but only as a guess to review', () => {
    const v = parseSms(
      'HDFC Bank',
      'Sent Rs.250.00 From HDFC Bank A/C *1234 To SWIGGY On 28/11/26 Ref 433212345678',
      ON,
    );
    expect(v.kind === 'alert' && v.alert.confident).toBe(false);
  });

  test('a date far from when the message arrived falls back to the arrival date', () => {
    const v = parseSms(
      'VM-HDFCBK',
      'Sent Rs.250.00 From HDFC Bank A/C *1234 To SWIGGY On 28/11/24 Ref 433212345678',
      ON,
    );
    expect(v.kind === 'alert' && v.alert.date).toBe(ON);
  });

  test('the arrival date is the person’s local date', () => {
    const lateEvening = Date.UTC(2026, 10, 28, 20, 0);
    expect(receivedDate(lateEvening, 'Asia/Kolkata')).toBe('2026-11-29');
    expect(receivedDate(lateEvening, 'UTC')).toBe('2026-11-28');
  });
});

describe('the phone filters exactly as Lift reads', () => {
  test('the same bank sender IDs and bank names', () => {
    expect([...SMS_SENDERS].sort()).toEqual(Object.values(SENDER_HEADERS).flat().sort());
    const device = new RegExp(SMS_BODY_BANKS, 'i');
    for (const [, re] of BODY_BANKS)
      expect(device.test(re.source.replace(/\\b|\\s\*|[()|^$]/g, ' ').trim())).toBe(true);
  });

  test('every fixture passes the phone’s filter, and every non-transaction is kept on the phone', () => {
    for (const f of FIXTURES) expect(isBankAlert(f.sender, f.body), f.name).toBe(isBankMessage(f.sender, f.body));
    for (const f of FIXTURES) expect(isBankAlert(f.sender, f.body), f.name).toBe(true);
    expect(isBankAlert('+919876543210', 'Sent you Rs 500 for dinner')).toBe(false);
    expect(isBankAlert('VM-HDFCBK', '482913 is OTP for txn of INR 1,299.00 at AMAZON. Do not share.')).toBe(false);
    expect(isBankAlert('VM-KOTAKB', 'Get a pre-approved personal loan of up to Rs 5,00,000. Apply now')).toBe(false);
  });
});
