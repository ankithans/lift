import { afterEach, expect, test, vi } from 'vitest';
import { readSnapshot } from './mcpRead';

afterEach(() => vi.unstubAllGlobals());

const tool = (name: string) => ({ name, inputSchema: { type: 'object', properties: {} } });
const message = (text: string) => ({ content: [{ type: 'text', text }] });
const init = { protocolVersion: '2025-06-18', capabilities: { tools: {} } };
const mcpGoDefaults = { destructiveHint: true, readOnlyHint: false, idempotentHint: false, openWorldHint: true };
const kiteTool = (name: string) => ({
  name,
  annotations: mcpGoDefaults,
  inputSchema: { type: 'object', properties: { from: { type: 'number' }, limit: { type: 'number' } } },
});
const kitePage = (data: unknown[]) =>
  message(
    JSON.stringify({
      data,
      pagination: { from: 0, limit: 12, total: data.length, has_more: false, returned: data.length },
    }),
  );
type Request = { id?: number; method: string; params: Record<string, unknown> };

function mock(...replies: unknown[]) {
  const requests: { url: string; headers: Headers; body: Request; redirect?: RequestRedirect }[] = [];
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    const body: Request = JSON.parse(String(options.body));
    requests.push({ url, headers: new Headers(options.headers), body, redirect: options.redirect });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    const result = replies.shift();
    if (result instanceof Error) throw result;
    if (result instanceof Response) return result;
    expect(result, 'Unexpected request').toBeDefined();
    return Response.json({ jsonrpc: '2.0', id: body.id, result });
  });
  return requests;
}

test('Fold carries the session and negotiated version, masks accounts and never echoes personal fields', async () => {
  const requests = mock(
    Response.json({ jsonrpc: '2.0', id: 1, result: init }, { headers: { 'Mcp-Session-Id': 'test-session' } }),
    { tools: [tool('get_transaction'), tool('get_total_balance'), tool('list_bank_accounts')] },
    message('Total balance: ₹1,23,450.75'),
    {
      structuredContent: {
        bank_accounts: [
          { bank_name: 'ABC Bank', account_number: '000009876543', holder: 'Private', balance: '123450.75' },
          { bankName: 'person@example.com', maskedAccountNumber: 'XX4567', currentBalance: 0 },
          { bank_name: 'Private 123456789', balance: null },
        ],
      },
      ...message('Private details'),
    },
  );
  expect(await readSnapshot('fold', 'private')).toEqual([
    { label: 'Total balance', value: '₹1,23,450.75' },
    { label: 'ABC Bank ••6543', value: '₹1,23,450.75' },
    { label: 'Bank account ••4567', value: '₹0' },
  ]);
  expect(requests.map((r) => r.body.method)).toEqual([
    'initialize',
    'notifications/initialized',
    'tools/list',
    'tools/call',
    'tools/call',
  ]);
  expect(requests[1].body).not.toHaveProperty('id');
  expect(requests.slice(3).map((r) => r.body.params.name)).toEqual(['get_total_balance', 'list_bank_accounts']);
  for (const [i, request] of requests.entries()) {
    expect(request.url).toBe('https://mcp.fold.money/mcp');
    expect(request.redirect).toBe('error');
    expect(request.headers.get('authorization')).toBe('Bearer private');
    expect(request.headers.get('accept')).toContain('text/event-stream');
    expect(request.headers.get('mcp-session-id')).toBe(i ? 'test-session' : null);
    expect(request.headers.get('mcp-protocol-version')).toBe(i ? init.protocolVersion : null);
  }
});

test('Kite reads JSON in MCP text and resolves the matching SSE event without waiting for EOF', async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of [
        ': keep-alive\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n',
        'data: {"jsonrpc":"2.0","id":99,"result":{"isError":true}}\r\n\r\n',
        'event: message\r\ndata: {"jsonrpc":"2.0","id":3,\r\ndata: "res',
        'ult":' +
          JSON.stringify(
            message(JSON.stringify({ data: [{ tradingsymbol: 'ABC', quantity: 2, last_price: 120.5 }] })),
          ) +
          '}\r\n\r\n',
      ])
        controller.enqueue(new TextEncoder().encode(chunk));
    },
    cancel,
  });
  const requests = mock(
    init,
    {
      tools: [
        tool('login'),
        tool('place_order'),
        tool('get_mf_holdings'),
        {
          name: 'get_holdings',
          inputSchema: { properties: { from: { type: 'number' }, limit: { type: 'number', maximum: 5 } } },
        },
      ],
    },
    new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }),
    message(JSON.stringify([{ fund: 'Example Fund', folio: '1234567890', quantity: 2.125 }])),
  );
  expect(await readSnapshot('kite', 'private')).toEqual([
    { label: 'ABC', value: '2 × ₹120.50' },
    { label: 'Example Fund', value: '2.125 units' },
  ]);
  expect(cancel).toHaveBeenCalled();
  expect(requests[0].url).toBe('https://mcp.kite.trade/mcp');
  expect(requests.slice(3).map((r) => r.body.params)).toEqual([
    { name: 'get_holdings', arguments: { from: 0, limit: 5 } },
    { name: 'get_mf_holdings', arguments: {} },
  ]);
});

test('Kite accepts the mcp-go defaults only for its two holdings reads and parses the paginated JSON text', async () => {
  const requests = mock(
    { ...init, protocolVersion: '2025-03-26' },
    { tools: ['place_order', 'get_holdings', 'get_mf_holdings', 'get_holdings_and_trade'].map(kiteTool) },
    kitePage([{ tradingsymbol: 'ABC', quantity: 2, last_price: 120.5 }]),
    kitePage([
      {
        fund: 'Example Fund',
        folio: '1234567890',
        quantity: 257.057,
        last_price: 33.0425,
        last_price_date: '2026-03-31',
      },
    ]),
  );
  expect(await readSnapshot('kite', 'private')).toEqual([
    { label: 'ABC', value: '2 × ₹120.50' },
    { label: 'Example Fund', value: '257.057 × ₹33.0425 (as of 2026-03-31)' },
  ]);
  expect(requests.slice(3).map((r) => r.body.params)).toEqual([
    { name: 'get_holdings', arguments: { from: 0, limit: 12 } },
    { name: 'get_mf_holdings', arguments: { from: 0, limit: 12 } },
  ]);
  for (const request of requests) {
    expect(request.url).toBe('https://mcp.kite.trade/mcp');
    expect(request.redirect).toBe('error');
  }
});

test.each([
  { ...mcpGoDefaults, destructiveHint: false },
  { ...mcpGoDefaults, readOnlyHint: true },
  { ...mcpGoDefaults, idempotentHint: true },
  { ...mcpGoDefaults, openWorldHint: false },
  { ...mcpGoDefaults, openWorldHint: undefined },
  { ...mcpGoDefaults, idempotentHint: 'false' },
  { ...mcpGoDefaults, extraHint: true },
])('Kite rejects conflicting annotations that differ from the defaults (%j)', async (annotations) => {
  const requests = mock(init, {
    tools: ['get_holdings', 'get_mf_holdings'].map((name) => ({ ...kiteTool(name), annotations })),
  });
  await expect(readSnapshot('kite', 'private')).rejects.toThrow(/^unavailable$/);
  expect(requests).toHaveLength(3);
});

test('mcp-go defaults never bypass provider or required argument checks', async () => {
  const groww = mock(init, { tools: [kiteTool('get_holdings')] });
  await expect(readSnapshot('groww', 'private')).rejects.toThrow(/^unavailable$/);
  expect(groww).toHaveLength(3);
  const kite = mock(init, {
    tools: [{ ...kiteTool('get_mf_holdings'), inputSchema: { required: ['accountId'] } }],
  });
  await expect(readSnapshot('kite', 'private')).rejects.toThrow(/^unavailable$/);
  expect(kite).toHaveLength(3);
});

test('fund NAV retains decimal precision without exposing malformed dates or relabelling foreign amounts', async () => {
  mock(
    init,
    { tools: [tool('get_mf_holdings')] },
    kitePage([
      { fund: 'First Fund', quantity: '123456.789', last_price: '₹12,345.678900', last_price_date: '' },
      {
        fund: 'Second Fund',
        quantity: 1,
        last_price: { amount: '0.0042', currency: 'INR' },
        last_price_date: '2026-02-30',
      },
      {
        fund: 'Third Fund',
        quantity: 2,
        last_price: { amount: 9.3456, currency: 'USD' },
        last_price_date: '2026-01-01',
      },
      { fund: 'Fourth Fund', quantity: 3, last_price: 'USD 9.1234' },
      { fund: 'Fifth Fund', quantity: 4, last_price: 10.2525, last_price_date: '2026-01-02 private' },
      { fund: 'Sixth Fund', quantity: 5, last_price: 9.3456, currency_code: 'USD' },
      { fund: 'Seventh Fund', quantity: 6, last_price: '9,3456' },
    ]),
  );
  expect(await readSnapshot('kite', 'private')).toEqual([
    { label: 'First Fund', value: '123456.789 × ₹12,345.678900' },
    { label: 'Second Fund', value: '1 × ₹0.0042' },
    { label: 'Third Fund', value: '2 units' },
    { label: 'Fourth Fund', value: '3 units' },
    { label: 'Fifth Fund', value: '4 × ₹10.2525' },
    { label: 'Seventh Fund', value: '6 units' },
  ]);
});

test('Groww follows discovery pages, uses only known pagination inputs and bounds its results', async () => {
  const holdings = Array.from({ length: 100 }, () => ({ trading_symbol: 'EXAMPLE', quantity: 4, average_price: 80 }));
  const requests = mock(
    init,
    { tools: [tool('get_equity_portfolio_holdings_and_sell')], nextCursor: 'more' },
    {
      tools: [
        {
          name: 'get_equity_portfolio_holdings',
          inputSchema: {
            required: ['page', 'pageSize'],
            properties: { page: { type: 'integer' }, pageSize: { type: 'integer' }, order: { default: 'buy' } },
          },
        },
      ],
    },
    { structuredContent: { payload: { holdings } } },
  );
  const rows = await readSnapshot('groww', 'private');
  expect(rows).toHaveLength(12);
  expect(rows[0]).toEqual({ label: 'EXAMPLE', value: '4 units' });
  expect(requests[0].url).toBe('https://mcp.groww.in/mcp');
  expect(requests[3].body.params).toEqual({ cursor: 'more' });
  expect(requests[4].body.params).toEqual({
    name: 'get_equity_portfolio_holdings',
    arguments: { page: 1, pageSize: 12 },
  });
});

test('refuses unlisted, cross-provider, destructive, or unsupported tools before calling anything', async () => {
  const requests = mock(init, {
    tools: [
      { ...tool('place_order'), annotations: { readOnlyHint: true } },
      tool('list_bank_accounts'),
      tool('get_holdings_and_trade'),
      tool('login'),
      { ...tool('get_holdings'), annotations: { destructiveHint: true } },
      { name: 'get_mf_holdings', inputSchema: { required: ['accountId'] } },
    ],
  });
  await expect(readSnapshot('kite', 'private')).rejects.toThrow('unavailable');
  expect(requests).toHaveLength(3);
});

test('an explicit empty list is different from unexpected or private free text', async () => {
  mock(init, { tools: [tool('get_holdings')] }, message('[]'));
  expect(await readSnapshot('kite', 'private')).toEqual([]);
  mock(init, { tools: [tool('get_holdings')] }, message('Private person, 9988776655, order 456'));
  await expect(readSnapshot('kite', 'private')).rejects.toThrow(/^unavailable$/);
});

test('parses a holdings table by its headers and drops identifiers and unknown columns', async () => {
  mock(
    init,
    { tools: [tool('get_equity_portfolio_holdings')] },
    message(
      [
        '| Trading Symbol | Quantity | Current Value | Client |',
        '| --- | --- | --- | --- |',
        '| ABC | 5 | ₹4,000.50 | person@example.com |',
        '| 1234567890 | 5 | ₹20 | private |',
      ].join('\n'),
    ),
  );
  expect(await readSnapshot('groww', 'private')).toEqual([{ label: 'ABC', value: '₹4,000.50' }]);
});

test('discards malformed amounts, foreign currency and account names', async () => {
  mock(
    init,
    { tools: [tool('list_bank_accounts')] },
    {
      structuredContent: {
        accounts: [
          { balance: { amount: 123, currency: 'USD' } },
          { balance: { amount: 123, currency: 'USD' }, balance_paise: 12300 },
          { balance: '123 456 7890', accountName: 'Private' },
          { balance: -4, accountName: 'Private', last4: '1234' },
        ],
      },
    },
  );
  expect(await readSnapshot('fold', 'private')).toEqual([{ label: 'Bank account ••1234', value: '−₹4' }]);
});

test('keeps explicit paise distinct from rupees and can show masked accounts without a reported balance', async () => {
  mock(
    init,
    { tools: [tool('get_total_balance'), tool('list_bank_accounts')] },
    { structuredContent: { total_balance_paise: 12345 } },
    message(
      JSON.stringify({
        accounts: [
          { bank_name: 'XYZ', account_type: 'SAVINGS', masked_account_no: 'xxxx8765' },
          { bank_name: 'ABC', balance_paise: 12345 },
        ],
      }),
    ),
  );
  expect(await readSnapshot('fold', 'private')).toEqual([
    { label: 'Total balance', value: '₹123.45' },
    { label: 'XYZ ••8765', value: 'Savings' },
    { label: 'ABC', value: '₹123.45' },
  ]);
});

test('never infers a combined balance by treating individual accounts as totals', async () => {
  mock(
    init,
    { tools: [tool('get_total_balance')] },
    { structuredContent: { data: [{ balance: 42 }, { balance: 83 }] } },
  );
  await expect(readSnapshot('fold', 'private')).rejects.toThrow(/^unavailable$/);
});

test('rejects oversized replies', async () => {
  mock(
    init,
    { tools: [tool('get_holdings')] },
    message(JSON.stringify([{ symbol: 'ABC', quantity: 10, notes: 'x'.repeat(1024 * 1024) }])),
  );
  await expect(readSnapshot('kite', 'private')).rejects.toThrow(/^unavailable$/);
});

test.each([
  new Response(null, { status: 401 }),
  Response.json({ error: 'invalid_token' }, { status: 403 }),
  Response.json({ jsonrpc: '2.0', id: 3, error: { code: -32001, message: 'access token expired' } }),
  { isError: true, ...message('Please log in first using the login tool') },
  message('invalid_token'),
])('reports authentication failures as reconnect', async (reply) => {
  mock(init, { tools: [tool('get_holdings')] }, reply);
  await expect(readSnapshot('kite', 'private')).rejects.toThrow(/^reconnect$/);
});

test.each([
  new Error('private'),
  new Response('private', { status: 500 }),
  Response.json({ jsonrpc: '2.0', id: 3, error: { code: -32602, message: 'private' } }),
  { isError: true, ...message('private') },
  Response.json({ jsonrpc: '2.0', id: 4, result: message('[]') }),
])('never exposes provider errors or accepts mismatched responses', async (reply) => {
  mock(init, { tools: [tool('get_holdings')] }, reply);
  await expect(readSnapshot('groww', 'private')).rejects.toThrow(/^unavailable$/);
});
