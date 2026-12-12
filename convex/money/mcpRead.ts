import { formatInr, groupIndian, parseAmount } from './amount';
import { isDate } from './dates';

const endpoints = {
  fold: 'https://mcp.fold.money/mcp',
  groww: 'https://mcp.groww.in/mcp',
  kite: 'https://mcp.kite.trade/mcp',
};

type Provider = keyof typeof endpoints;
type Row = { label: string; value: string };
type ObjectValue = Record<string, unknown>;
const maxRows = 12;
const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
function isObject(x: unknown): x is ObjectValue {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
const object = (x: unknown): ObjectValue => (isObject(x) ? x : {});
const string = (x: unknown) => (typeof x === 'string' ? x.trim() : '');

const reads = {
  fold: [['get_total_balance'], ['list_bank_accounts']],
  groww: [['get_equity_portfolio_holdings', 'get_holdings', 'get_stock_holdings']],
  kite: [['get_holdings'], ['get_mf_holdings']],
} as const;

class Unavailable extends Error {
  constructor() {
    super('unavailable');
  }
}

class Reconnect extends Error {
  constructor() {
    super('reconnect');
  }
}

function checkAuth(message: string) {
  if (
    /(?:invalid|expired)[_ -](?:access[_ -])?token|(?:token|session|jwt)(?: has| is)?[ _-]+(?:expired|invalid)|unauthori[sz]ed|please log ?in|authentication required/i.test(
      message,
    )
  ) {
    throw new Reconnect();
  }
}

async function responseMessage(response: Response, id: number | undefined): Promise<ObjectValue> {
  if (response.status === 401) throw new Reconnect();
  if (!response.ok) checkAuth(response.headers.get('www-authenticate') ?? '');
  if (response.ok && id === undefined) return {};
  const reader = response.body?.getReader();
  if (!reader) throw new Unavailable();
  const sse = response.headers.get('content-type')?.toLowerCase().includes('text/event-stream');
  const decoder = new TextDecoder();
  let pending = '';
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      size += value?.length ?? 0;
      if (size > 1024 * 1024) throw new Unavailable();
      pending += decoder.decode(value, { stream: !done });
      if (!response.ok) {
        if (!done && size < 8192) continue;
        checkAuth(pending.slice(0, 8192));
        throw new Unavailable();
      }
      if (sse || done) {
        const events = sse ? pending.split(/\r?\n\r?\n/) : [pending];
        pending = done ? '' : (events.pop() ?? '');
        for (const event of events) {
          const data = sse
            ? event
                .split(/\r?\n/)
                .filter((line) => line.startsWith('data:'))
                .map((line) => line.slice(5))
                .join('\n')
            : event;
          if (!data.trim()) continue;
          const reply = object(JSON.parse(data));
          if (reply.jsonrpc === '2.0' && reply.id === id) return reply;
        }
      }
      if (done) throw new Unavailable();
    }
  } finally {
    await reader.cancel();
  }
}

async function connect(provider: Provider, token: string, signal: AbortSignal) {
  if (!token.trim()) throw new Reconnect();
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
  };
  let nextId = 1;
  async function post(
    method: 'initialize' | 'notifications/initialized' | 'tools/list' | 'tools/call',
    params: ObjectValue,
  ) {
    const id = method === 'notifications/initialized' ? undefined : nextId++;
    const response = await fetch(endpoints[provider], {
      method: 'POST',
      headers: { ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      redirect: 'error',
      signal,
    });
    const reply = await responseMessage(response, id);
    if (reply.error) {
      if (object(reply.error).code === 401) throw new Reconnect();
      checkAuth(JSON.stringify(reply.error));
      throw new Unavailable();
    }
    const result = object(reply.result);
    if (result.isError) {
      checkAuth(JSON.stringify(result));
      throw new Unavailable();
    }
    if (method === 'initialize') {
      const session = response.headers.get('mcp-session-id');
      if (session) headers['Mcp-Session-Id'] = session;
    }
    return result;
  }

  const init = await post('initialize', {
    protocolVersion: versions[0],
    capabilities: {},
    clientInfo: { name: 'Lift', version: '1.0' },
  });
  const version = string(init.protocolVersion);
  if (!versions.includes(version)) throw new Unavailable();
  headers['MCP-Protocol-Version'] = version;
  await post('notifications/initialized', {});
  return post;
}

function pagination(provider: Provider, tool: ObjectValue): Record<string, number> | null {
  const hints = object(tool.annotations);
  const kiteDefaults =
    provider === 'kite' &&
    (tool.name === 'get_holdings' || tool.name === 'get_mf_holdings') &&
    Object.keys(hints).length === 4 &&
    hints.destructiveHint === true &&
    hints.readOnlyHint === false &&
    hints.idempotentHint === false &&
    hints.openWorldHint === true;
  if (!kiteDefaults && (hints.destructiveHint === true || hints.readOnlyHint === false)) return null;
  const schema = object(tool.inputSchema);
  const properties = object(schema.properties);
  const args: Record<string, number> = {};
  for (const key of ['limit', 'pageSize', 'page_size', 'from', 'offset', 'page']) {
    if (!Object.hasOwn(properties, key)) continue;
    const spec = object(properties[key]);
    if (spec.type && spec.type !== 'integer' && spec.type !== 'number') continue;
    const max = typeof spec.maximum === 'number' ? Math.floor(spec.maximum) : maxRows;
    const first = key === 'page' && spec.minimum !== 0 ? 1 : 0;
    const position = ['from', 'offset', 'page'].includes(key);
    if (!position && max < 1) continue;
    const value = position ? first : Math.min(max, maxRows);
    if (value <= max && value >= (typeof spec.minimum === 'number' ? spec.minimum : 0)) args[key] = value;
  }
  if (Array.isArray(schema.required) && schema.required.some((key) => !Object.hasOwn(args, key))) return null;
  return args;
}

function fields(input: unknown): ObjectValue {
  return Object.fromEntries(Object.entries(object(input)).map(([k, v]) => [k.replace(/[_ ]/g, '').toLowerCase(), v]));
}

function inRupees(item: ObjectValue) {
  return [item.currency, item.currencycode].every((code) => code == null || code === 'INR');
}

function money(input: unknown, paise?: unknown): string | undefined {
  const item = fields(input);
  if (!inRupees(item)) return;
  if (typeof paise === 'number' && Number.isSafeInteger(paise)) return formatInr(paise, { short: true });
  const value = item.amount ?? input;
  if (typeof value !== 'number' && typeof value !== 'string') return;
  if (typeof value === 'string' && (value.length > 48 || /\d\s+\d/.test(value))) return;
  const amount = parseAmount(value);
  if (amount) return formatInr(amount.sign === -1 ? -amount.paise : amount.paise, { short: true });
}

function account(item: ObjectValue): Row | undefined {
  const bank = string(item.bankname ?? object(item.bank).name ?? item.bank ?? item.institutionname);
  const title = /^[a-zA-Z][a-zA-Z &.'-]{1,45}$/.test(bank) ? bank : 'Bank account';
  const number =
    item.last4 ?? item.maskedaccountnumber ?? item.maskedaccountno ?? item.maskedaccnumber ?? item.accountnumber;
  const last4 = String(number).match(/\d{4}$/)?.[0];
  const balance = money(item.balance ?? item.currentbalance ?? item.availablebalance, item.balancepaise);
  const type = string(item.accounttype).toLowerCase();
  const value =
    balance ??
    (last4 && ['savings', 'current', 'salary'].includes(type) ? type[0].toUpperCase() + type.slice(1) : undefined);
  if (!value) return;
  return { label: last4 ? title + ' ••' + last4 : title, value };
}

function fundNav(input: unknown, date: string): string | undefined {
  const item = fields(input);
  if (!inRupees(item)) return;
  const value = item.amount ?? input;
  if (typeof value !== 'number' && typeof value !== 'string') return;
  const match = /^(?:₹|INR|Rs\.?)?\s*([\d,]{1,20})(?:\.(\d{1,16}))?$/i.exec(String(value).trim());
  if (!match) return;
  const whole = Number(match[1].replaceAll(',', ''));
  if (!Number.isSafeInteger(whole)) return;
  const grouped = groupIndian(whole);
  if (match[1].includes(',') && match[1] !== grouped) return;
  const fraction = match[2] ? '.' + match[2].padEnd(2, '0') : '';
  return '₹' + grouped + fraction + (isDate(date) ? ' (as of ' + date + ')' : '');
}

function holding(item: ObjectValue, mutualFund: boolean): Row | undefined {
  const symbol = string(item.tradingsymbol ?? item.symbol ?? item.nsesymbol ?? item.ticker);
  const fund = string(item.fund ?? item.schemename ?? item.fundname);
  const label = /^[a-zA-Z][\w .&()'-]{1,70}$/.test(fund) ? fund : symbol;
  if (!label || /\d{5}/.test(label) || (label === symbol && !/^[A-Z0-9&.-]{1,24}$/i.test(symbol))) return;
  const current = money(item.currentvalue ?? item.marketvalue);
  if (current) return { label, value: current };
  const quantity = item.quantity ?? item.qty ?? item.units;
  if (typeof quantity !== 'number' && typeof quantity !== 'string') return;
  if (!/^\d{1,12}(?:\.\d{1,10})?$/.test(String(quantity))) return;
  const rawPrice = item.lastprice ?? item.ltp ?? item.currentprice;
  const price = mutualFund ? fundNav(rawPrice, string(item.lastpricedate)) : money(rawPrice);
  return { label, value: price ? quantity + ' × ' + price : quantity + ' units' };
}

function parseText(text: string): unknown {
  checkAuth(text);
  const raw = text.replace(/^```(?:json)?|```$/gi, '').trim();
  try {
    return JSON.parse(raw);
  } catch {
    const lines = raw.split(/\r?\n/).filter((line) => line.includes('|'));
    const cells = (line: string) =>
      line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
    if (lines.length > 1) {
      const header = cells(lines[0]);
      return lines
        .slice(1, maxRows + 2)
        .filter((line) => !/^[| :\t-]+$/.test(line))
        .map((line) => Object.fromEntries(cells(line).map((v, i) => [header[i], v])));
    }
    return raw;
  }
}

function rowsFor(name: string, result: ObjectValue): Row[] {
  const rows: Row[] = [];
  let empty = false;
  function read(raw: unknown, depth = 0) {
    if (depth > 5 || rows.length >= maxRows) return;
    if (Array.isArray(raw)) {
      if (name === 'get_total_balance') return;
      if (raw.length === 0) empty = true;
      for (const item of raw.slice(0, maxRows)) read(item, depth + 1);
      return;
    }
    const item = fields(raw);
    if (item.error || item.message) checkAuth(JSON.stringify(item.error ?? item.message));
    if (item.error || item.success === false || /^(error|failed|failure)$/i.test(string(item.status)))
      throw new Unavailable();
    if (!inRupees(item)) return;
    if (name === 'get_total_balance') {
      const amount = item.totalbalance ?? item.balance ?? item.amount ?? raw;
      const value = money(
        typeof amount === 'string' ? amount.replace(/^total (?:bank )?balance\s*:\s*/i, '') : amount,
        item.totalbalancepaise ?? item.balancepaise,
      );
      if (value) {
        rows.push({ label: 'Total balance', value });
        return;
      }
    } else {
      const row = name === 'list_bank_accounts' ? account(item) : holding(item, name === 'get_mf_holdings');
      if (row) {
        rows.push(row);
        return;
      }
    }
    const list =
      name === 'list_bank_accounts'
        ? (item.bankaccounts ?? item.accounts)
        : (item.holdings ?? item.equityholdings ?? item.mfholdings);
    const nested = list ?? item.data ?? item.payload ?? item.result ?? item.items;
    if (nested != null) read(typeof nested === 'string' ? parseText(nested) : nested, depth + 1);
  }

  if (result.structuredContent != null) read(result.structuredContent);
  if (!rows.length && !empty && Array.isArray(result.content)) {
    for (const block of result.content.slice(0, maxRows)) {
      if (object(block).type === 'text') read(parseText(string(object(block).text)));
    }
  }
  if ((!rows.length && !empty) || (name === 'get_total_balance' && rows.length > 1)) throw new Unavailable();
  return rows;
}

export async function readSnapshot(provider: Provider, accessToken: string): Promise<Row[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const post = await connect(provider, accessToken, controller.signal);
    const tools = new Map<string, ObjectValue>();
    let cursor = '';
    for (let page = 0; page < 5; page++) {
      const result = await post('tools/list', cursor ? { cursor } : {});
      if (!Array.isArray(result.tools)) throw new Unavailable();
      for (const tool of result.tools) {
        if (typeof tool?.name === 'string') tools.set(tool.name, tool);
      }
      cursor = string(result.nextCursor);
      if (!cursor) break;
    }
    const groups: Row[][] = [];
    for (const alternatives of reads[provider]) {
      for (const name of alternatives) {
        const tool = tools.get(name);
        if (!tool) continue;
        const args = pagination(provider, tool);
        if (!args) continue;
        const result = await post('tools/call', { name, arguments: args });
        groups.push(rowsFor(name, result));
        break;
      }
    }
    if (!groups.length) throw new Unavailable();
    const [first, second = []] = groups;
    return [...first.slice(0, maxRows - Math.min(second.length, maxRows / 2)), ...second].slice(0, maxRows);
  } catch (err) {
    if (err instanceof Reconnect) throw err;
  } finally {
    clearTimeout(timer);
  }
  throw new Unavailable();
}
