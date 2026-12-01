export type Channel =
  'upi' | 'card' | 'neft' | 'imps' | 'rtgs' | 'atm' | 'nach' | 'cheque' | 'interest' | 'charge' | 'cash' | 'other';

export type Cleaned = {
  merchant: string;
  named: boolean;
  vpa?: string;
  channel: Channel;
  upiRef?: string;
  category?: string;
};

export const KNOWN_MERCHANTS: { name: string; keys: string[]; category: string }[] = [
  { name: 'Swiggy Instamart', keys: ['instamart'], category: 'groceries' },
  { name: 'JioMart', keys: ['jiomart'], category: 'groceries' },
  { name: 'JioHotstar', keys: ['jiohotstar', 'hotstar', 'disney'], category: 'fun' },
  { name: 'Swiggy', keys: ['swiggy', 'bundl technologies'], category: 'food' },
  { name: 'Zomato', keys: ['zomato', 'eternal ltd', 'blinkit commerce'], category: 'food' },
  { name: 'Blinkit', keys: ['blinkit', 'grofers'], category: 'groceries' },
  { name: 'Zepto', keys: ['zepto', 'kiranakart'], category: 'groceries' },
  {
    name: 'BigBasket',
    keys: ['bigbasket', 'bbnow', 'supermarket grocery supplies', 'innovative retail'],
    category: 'groceries',
  },
  { name: 'DMart', keys: ['dmart', 'avenue supermarts'], category: 'groceries' },
  { name: 'Dunzo', keys: ['dunzo'], category: 'groceries' },
  { name: 'Amazon', keys: ['amazon', 'amzn'], category: 'shopping' },
  { name: 'Flipkart', keys: ['flipkart', 'fkrt'], category: 'shopping' },
  { name: 'Myntra', keys: ['myntra'], category: 'shopping' },
  { name: 'Ajio', keys: ['ajio'], category: 'shopping' },
  { name: 'Nykaa', keys: ['nykaa'], category: 'shopping' },
  { name: 'Meesho', keys: ['meesho'], category: 'shopping' },
  { name: 'Croma', keys: ['croma', 'infiniti retail'], category: 'shopping' },
  { name: 'Decathlon', keys: ['decathlon'], category: 'shopping' },
  { name: 'IKEA', keys: ['ikea'], category: 'shopping' },
  { name: 'Uber', keys: ['uber'], category: 'transport' },
  { name: 'Ola', keys: ['olacabs', 'ola cabs', 'ani technologies'], category: 'transport' },
  { name: 'Rapido', keys: ['rapido', 'roppen'], category: 'transport' },
  { name: 'Namma Yatri', keys: ['nammayatri', 'namma yatri'], category: 'transport' },
  { name: 'IRCTC', keys: ['irctc'], category: 'transport' },
  { name: 'MakeMyTrip', keys: ['makemytrip'], category: 'transport' },
  { name: 'IndiGo', keys: ['indigo', 'interglobe'], category: 'transport' },
  { name: 'redBus', keys: ['redbus'], category: 'transport' },
  { name: 'FASTag', keys: ['fastag', 'netc'], category: 'transport' },
  { name: 'Metro', keys: ['bmrcl', 'dmrc', 'metro rail'], category: 'transport' },
  { name: 'Indian Oil', keys: ['indian oil', 'iocl'], category: 'fuel' },
  { name: 'HP Petrol', keys: ['hpcl', 'hindustan petroleum'], category: 'fuel' },
  { name: 'Bharat Petroleum', keys: ['bpcl', 'bharat petroleum'], category: 'fuel' },
  { name: 'Shell', keys: ['shell'], category: 'fuel' },
  { name: 'Airtel', keys: ['airtel', 'bharti'], category: 'bills' },
  { name: 'Jio', keys: ['jio', 'reliance jio'], category: 'bills' },
  { name: 'Vi', keys: ['vodafone', 'vodaidea', 'vi postpaid'], category: 'bills' },
  { name: 'BSNL', keys: ['bsnl'], category: 'bills' },
  { name: 'ACT Fibernet', keys: ['act fibernet', 'atria convergence'], category: 'bills' },
  { name: 'Tata Play', keys: ['tataplay', 'tata play', 'tatasky', 'tata sky'], category: 'bills' },
  { name: 'Tata Power', keys: ['tatapower', 'tata power'], category: 'bills' },
  { name: 'BESCOM', keys: ['bescom'], category: 'bills' },
  { name: 'Adani Electricity', keys: ['adani electricity'], category: 'bills' },
  { name: 'Netflix', keys: ['netflix'], category: 'fun' },
  { name: 'Spotify', keys: ['spotify'], category: 'fun' },
  { name: 'YouTube', keys: ['youtube'], category: 'fun' },
  { name: 'Google Play', keys: ['google play', 'googleplay'], category: 'fun' },
  { name: 'Apple', keys: ['apple services', 'apple.com', 'itunes'], category: 'fun' },
  { name: 'Prime Video', keys: ['primevideo', 'prime video'], category: 'fun' },
  { name: 'BookMyShow', keys: ['bookmyshow', 'bigtree'], category: 'fun' },
  { name: 'PVR INOX', keys: ['pvr', 'inox'], category: 'fun' },
  { name: 'Starbucks', keys: ['starbucks', 'tata starbucks'], category: 'dining' },
  { name: "McDonald's", keys: ['mcdonald', 'hardcastle', 'westlife'], category: 'dining' },
  { name: "Domino's", keys: ['domino', 'jubilant foodworks'], category: 'food' },
  { name: 'KFC', keys: ['kfc', 'devyani'], category: 'dining' },
  { name: 'Burger King', keys: ['burger king', 'burgerking'], category: 'dining' },
  { name: 'Chaayos', keys: ['chaayos'], category: 'dining' },
  { name: 'Third Wave Coffee', keys: ['third wave', 'thirdwave'], category: 'dining' },
  { name: 'Blue Tokai', keys: ['blue tokai', 'bluetokai'], category: 'dining' },
  { name: 'Groww', keys: ['groww', 'nextbillion'], category: 'invest' },
  { name: 'Zerodha', keys: ['zerodha'], category: 'invest' },
  { name: 'Kuvera', keys: ['kuvera'], category: 'invest' },
  { name: 'Upstox', keys: ['upstox', 'rksv'], category: 'invest' },
  { name: 'Paytm Money', keys: ['paytm money', 'paytmmoney'], category: 'invest' },
  { name: 'LIC', keys: ['lic of india', 'life insurance corporation', 'licindia'], category: 'insurance' },
  { name: 'Policybazaar', keys: ['policybazaar', 'pb fintech'], category: 'insurance' },
  { name: 'Acko', keys: ['acko'], category: 'insurance' },
  { name: 'Star Health', keys: ['star health'], category: 'insurance' },
  { name: 'Apollo', keys: ['apollo'], category: 'health' },
  { name: 'PharmEasy', keys: ['pharmeasy'], category: 'health' },
  { name: 'Tata 1mg', keys: ['1mg', 'tata 1mg'], category: 'health' },
  { name: 'Practo', keys: ['practo'], category: 'health' },
  { name: 'cult.fit', keys: ['cultfit', 'cult fit', 'curefit', 'cure fit'], category: 'health' },
  { name: 'NoBroker', keys: ['nobroker'], category: 'rent' },
  { name: 'CRED', keys: ['cred club', 'credclub', 'dreamplug', 'cred.club'], category: 'cardbill' },
  { name: 'Udemy', keys: ['udemy'], category: 'education' },
  { name: 'Coursera', keys: ['coursera'], category: 'education' },
];

const BANK_CODES = new Set(
  'icic hdfc sbin utib kkbk yesb pytm axis barb cnrb punb ubin idib indb ioba fdrl kvbl ratn aubl idfb airp jiop sbi icici kotak axb ybl ibl axl okaxis okhdfcbank okicici oksbi paytm apl yapl hdfcbank yesbank'.split(
    ' ',
  ),
);

const NOISE = new Set(
  [
    'upi',
    'dr',
    'cr',
    'p2m',
    'p2a',
    'p2p',
    'upiint',
    'upiintent',
    'upi intent',
    'mb',
    'ib',
    'imps',
    'neft',
    'rtgs',
    'ach',
    'ach d',
    'ach c',
    'nach',
    'pos',
    'ecom',
    'to transfer',
    'by transfer',
    'transfer',
    'payment',
    'pay',
    'paid',
    'paid via',
    'sent',
    'received',
    'collect',
    'request',
    'na',
    'null',
    'txn',
    'ref',
    'upi ref',
    'mandate',
    'autopay',
    'ecs',
    'outward',
    'inward',
    'payment from ph',
    'sent using paytm upi',
    'pay to',
    'upi payment',
    'others',
    'other',
    'oth',
    'mmt',
    'dc',
    'cc',
    'inb',
    'mob',
    'fund trf',
    'trf',
  ].map((s) => s.toLowerCase()),
);

const VPA = /[a-z0-9._]{2,}@[a-z][a-z0-9.]{1,}/i;
const IFSC = /^[a-z]{4}0[a-z0-9]{6}$/i;

export function maskDigits(text: string): string {
  return text.replace(/\d[\d\s-]{7,}\d/g, (run) => {
    const digits = run.replace(/\D/g, '');
    return digits.length >= 9 ? `••${digits.slice(-4)}` : run;
  });
}

export function maskText(text: string): string {
  return maskDigits(text.replace(/\b\d{4,6}[x*]{4,}\d{4}\b/gi, (m) => `••${m.slice(-4)}`));
}

const lowerWords = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^a-z0-9@.]+/g, ' ')
    .trim()} `;

export function knownMerchant(haystack: string) {
  const h = lowerWords(haystack);
  for (const m of KNOWN_MERCHANTS) {
    for (const key of m.keys) {
      if (h.includes(` ${key}`) || h.includes(`.${key}`)) return m;
    }
  }
  return undefined;
}

export function titleCase(s: string): string {
  const trimmed = s
    .replace(/\b(pvt|private|ltd|limited|llp|inc|india|services|technologies|corp)\b\.?/gi, ' ')
    .replace(/[_*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = trimmed === '' ? s.trim() : trimmed;
  const mixed = /[a-z]/.test(base) && /[A-Z]/.test(base);
  if (mixed) return base;
  return base
    .toLowerCase()
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function channelOf(lower: string): Channel {
  if (/\bupi\b|^upi|upi\/|upi-|\bvpa\b|paid to|received from|money sent/.test(lower)) return 'upi';
  if (/\bneft\b/.test(lower)) return 'neft';
  if (/\bimps\b|\bmmt\b/.test(lower)) return 'imps';
  if (/\brtgs\b/.test(lower)) return 'rtgs';
  if (/\b(atm|atw|nwd|awb|eaw)\b|cash wdl|cash withdrawal/.test(lower)) return 'atm';
  if (/\b(nach|ach|ecs|si)\b|ach d-|mandate/.test(lower)) return 'nach';
  if (/\b(pos|ecom)\b|\b\d{4,6}[x*]{4,}\d{4}\b|card txn/.test(lower)) return 'card';
  if (/int\.?pd|interest|int\.coll/.test(lower)) return 'interest';
  if (/charges|chrg|\bfee\b|\bgst\b|\bamc\b/.test(lower)) return 'charge';
  if (/\b(chq|cheque|clg|clearing)\b/.test(lower)) return 'cheque';
  if (/cash dep|\bcdm\b|by cash/.test(lower)) return 'cash';
  return 'other';
}

function isNoise(token: string): boolean {
  const t = token
    .trim()
    .toLowerCase()
    .replace(/[.:]+$/, '');
  if (t.length < 2) return true;
  if (NOISE.has(t) || BANK_CODES.has(t)) return true;
  if (t.includes('@')) return true;
  if (IFSC.test(t)) return true;
  if (/\bbank\b|\bpayments?$|state bank/.test(t)) return true;
  if (/^(sent|payment|paid|money) (from|using|via|to)\b/.test(t)) return true;
  if (/^(neft|imps|rtgs|upi|ach|nach|ecs)( (cr|dr|d|c))?$/.test(t)) return true;
  if (/^[\dx*•\s-]+$/.test(t)) return true;
  if (/\d{6,}/.test(t) && !/\s/.test(t)) return true;
  if (/^(upi|imps|neft|rtgs)[\s-]/.test(t) && /\d{6,}/.test(t)) return true;
  return false;
}

const FALLBACK: Record<Channel, string> = {
  upi: 'UPI payment',
  card: 'Card payment',
  neft: 'Bank transfer',
  imps: 'Bank transfer',
  rtgs: 'Bank transfer',
  atm: 'ATM withdrawal',
  nach: 'Auto-debit',
  cheque: 'Cheque',
  interest: 'Interest',
  charge: 'Bank charges',
  cash: 'Cash deposit',
  other: 'Transaction',
};

export function cleanNarration(narration: string, vpaHint?: string): Cleaned {
  const n = narration.replace(/\s+/g, ' ').trim();
  const lower = n.toLowerCase();
  const channel = channelOf(lower);
  const vpaRaw = (vpaHint && VPA.exec(vpaHint)?.[0]) || VPA.exec(n)?.[0];
  const vpa = vpaRaw ? maskDigits(vpaRaw.toLowerCase()) : undefined;
  const upiRef = channel === 'upi' ? /(?:^|\D)(\d{12})(?:\D|$)/.exec(n)?.[1] : undefined;
  const base = { channel, ...(vpa ? { vpa } : {}), ...(upiRef ? { upiRef } : {}) };

  const known = knownMerchant(`${n} ${vpaRaw ?? ''}`);
  if (known) return { ...base, merchant: known.name, named: true, category: known.category };

  if (channel === 'atm') return { ...base, merchant: 'ATM withdrawal', named: true };
  if (channel === 'interest') return { ...base, merchant: 'Interest', named: true };
  if (channel === 'charge') return { ...base, merchant: 'Bank charges', named: true };

  const app = /^(?:paid to|paid for|money sent to|sent to|transfer to|received from|money received from)\s+(.+)$/i.exec(
    n,
  );
  if (app) {
    const who = app[1].replace(VPA, '').trim();
    if (who && !isNoise(who)) return { ...base, merchant: titleCase(who), named: true };
  }

  let text = n
    .replace(/^(to transfer|by transfer)\s*-?\s*/i, '')
    .replace(/^(pos|ecom)\s*(txn)?\s*/i, '')
    .replace(/\b\d{4,6}[x*]{4,}\d{4}\b/gi, ' ')
    .replace(/^ach\s*[dc]\s*-\s*/i, '')
    .replace(/^(nach|ecs)[\s/-]*(dr|cr)?[\s/-]*/i, '');
  if (channel === 'card') text = text.replace(/\s+(in|ind|india)$/i, '');
  const tokens = text
    .split(/\s*[/*]\s*|\s+-\s*|-(?=\S)/)
    .map((t) => t.trim())
    .filter((t) => t !== '');
  const candidate = tokens.find((t) => !isNoise(t) && /[a-z]{2,}/i.test(t));
  if (candidate) {
    const words = candidate.replace(VPA, '').replace(/\s+/g, ' ').trim();
    const named = words.length >= 2 && !/^(upi|neft|imps|rtgs)\b/i.test(words);
    if (named) return { ...base, merchant: titleCase(words).slice(0, 48), named: true };
  }
  if (vpaRaw) {
    const local = vpaRaw.split('@')[0];
    if (!/\d{6,}/.test(local) && /[a-z]{3,}/i.test(local)) {
      return { ...base, merchant: titleCase(local.replace(/[._-]+/g, ' ')), named: true };
    }
  }
  return { ...base, merchant: FALLBACK[channel], named: false };
}
