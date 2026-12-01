export type CategoryKind = 'spend' | 'income' | 'transfer' | 'invest';
export type DefaultCategory = { key: string; name: string; kind: CategoryKind; tint: string };

export const DEFAULT_CATEGORIES: DefaultCategory[] = [
  { key: 'food', name: 'Food delivery', kind: 'spend', tint: 'area.c6' },
  { key: 'dining', name: 'Eating out', kind: 'spend', tint: 'area.c4' },
  { key: 'groceries', name: 'Groceries', kind: 'spend', tint: 'area.c2' },
  { key: 'shopping', name: 'Shopping', kind: 'spend', tint: 'area.c3' },
  { key: 'transport', name: 'Travel & commute', kind: 'spend', tint: 'area.c7' },
  { key: 'fuel', name: 'Fuel', kind: 'spend', tint: 'area.c5' },
  { key: 'bills', name: 'Bills & recharges', kind: 'spend', tint: 'area.c9' },
  { key: 'rent', name: 'Rent', kind: 'spend', tint: 'area.c1' },
  { key: 'emi', name: 'EMI & loans', kind: 'spend', tint: 'area.c11' },
  { key: 'invest', name: 'SIP & investments', kind: 'invest', tint: 'area.c10' },
  { key: 'insurance', name: 'Insurance', kind: 'spend', tint: 'area.c1' },
  { key: 'health', name: 'Health & fitness', kind: 'spend', tint: 'area.c2' },
  { key: 'fun', name: 'Subscriptions & fun', kind: 'spend', tint: 'area.c3' },
  { key: 'education', name: 'Education', kind: 'spend', tint: 'area.c9' },
  { key: 'cash', name: 'Cash withdrawal', kind: 'spend', tint: 'area.c8' },
  { key: 'charges', name: 'Bank charges', kind: 'spend', tint: 'area.c11' },
  { key: 'upi', name: 'UPI transfers', kind: 'transfer', tint: 'area.c7' },
  { key: 'cardbill', name: 'Card bill payment', kind: 'transfer', tint: 'area.c8' },
  { key: 'salary', name: 'Salary', kind: 'income', tint: 'area.c10' },
  { key: 'refund', name: 'Refunds & cashback', kind: 'income', tint: 'area.c2' },
  { key: 'interest', name: 'Interest', kind: 'income', tint: 'area.c10' },
  { key: 'income', name: 'Other income', kind: 'income', tint: 'area.c10' },
  { key: 'other', name: 'Other', kind: 'spend', tint: 'area.c8' },
];

export const CATEGORY_KEYS = new Set(DEFAULT_CATEGORIES.map((c) => c.key));
export const categoryOf = (key: string) => DEFAULT_CATEGORIES.find((c) => c.key === key);

export const KEYWORD_RULES: { words: string[]; category: string; direction?: 'debit' | 'credit' }[] = [
  { words: ['salary', 'sal credit', 'payroll'], category: 'salary', direction: 'credit' },
  { words: ['refund', 'reversal', 'cashback', 'rev-upi', 'chargeback'], category: 'refund', direction: 'credit' },
  {
    words: ['int.pd', 'int pd', 'interest paid', 'credit interest', 'sb interest', 'int.coll'],
    category: 'interest',
    direction: 'credit',
  },
  {
    words: ['emi', 'loan', 'ach d-', 'nach-dr', 'nach dr', 'ecs dr', 'bajaj finance', 'home credit'],
    category: 'emi',
    direction: 'debit',
  },
  {
    words: [
      'sip',
      'mutual fund',
      'indian clearing',
      'iccl',
      'bse star',
      'nse clearing',
      'cams',
      'kfintech',
      'ppf',
      'nps trust',
    ],
    category: 'invest',
  },
  {
    words: ['credit card', 'cc payment', 'card payment', 'bbps cc', 'billdesk cc', 'autopay si'],
    category: 'cardbill',
    direction: 'debit',
  },
  { words: ['rent'], category: 'rent', direction: 'debit' },
  {
    words: ['atm wdl', 'atw-', 'nwd-', 'cash wdl', 'atm withdrawal', 'cash withdrawal'],
    category: 'cash',
    direction: 'debit',
  },
  {
    words: ['charges', 'chrg', 'gst', 'amc', 'sms alert', 'min bal', 'penalty', 'annual fee', 'dc fee'],
    category: 'charges',
    direction: 'debit',
  },
  { words: ['petrol', 'fuel', 'filling station', 'service station'], category: 'fuel', direction: 'debit' },
  {
    words: ['electricity', 'broadband', 'recharge', 'dth', 'postpaid', 'prepaid', 'water bill', 'gas bill', 'bbps'],
    category: 'bills',
    direction: 'debit',
  },
  {
    words: ['hospital', 'pharmacy', 'medical', 'clinic', 'diagnostic', 'chemist'],
    category: 'health',
    direction: 'debit',
  },
  {
    words: ['restaurant', 'cafe', 'bakery', 'dhaba', 'bar ', 'kitchen', 'foods'],
    category: 'dining',
    direction: 'debit',
  },
  {
    words: ['supermarket', 'kirana', 'mart', 'general store', 'stores', 'grocery', 'provision', 'vegetable', 'dairy'],
    category: 'groceries',
    direction: 'debit',
  },
  { words: ['school', 'college', 'tuition', 'university', 'academy'], category: 'education', direction: 'debit' },
  { words: ['insurance', 'premium'], category: 'insurance', direction: 'debit' },
];
