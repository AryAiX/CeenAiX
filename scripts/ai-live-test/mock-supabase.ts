// In-memory stand-in for the Supabase REST, Auth and Storage APIs used by the AI Edge Functions, so
// the real function code can run against synthetic data without touching any Supabase project.

type Row = Record<string, unknown>;

export interface MockUser {
  id: string;
  email: string;
  user_metadata: Record<string, unknown>;
}

export interface StoredObject {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
}

export interface RecordedRequest {
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface MockSupabaseOptions {
  users: Record<string, MockUser>;
  tables: Record<string, Row[]>;
  objects: Map<string, StoredObject>;
  /** Query string appended to signed URLs, e.g. a read-only SAS for the public copy of the audio. */
  signedUrlQuery: () => string;
  /** Optional fake Azure OpenAI v1 endpoint for offline contract runs. */
  fakeAzureOpenAi?: {
    apiKey: string;
    respond: (path: 'chat/completions' | 'responses', body: Record<string, unknown>) => Record<string, unknown>;
  };
}

export interface MockSupabase {
  url: string;
  tables: Record<string, Row[]>;
  aiRequests: RecordedRequest[];
  close: () => Promise<void>;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const unquote = (value: string) => value.replace(/^"(.*)"$/, '$1');

const matchesFilter = (row: Row, column: string, expression: string): boolean => {
  const [operator, ...rest] = expression.split('.');
  const operand = rest.join('.');
  const value = row[column];
  const text = value === null || value === undefined ? null : String(value);
  switch (operator) {
    case 'eq':
      return text === operand;
    case 'neq':
      return text !== operand;
    case 'is':
      return operand === 'null' ? value === null || value === undefined : text === operand;
    case 'in':
      return operand
        .replace(/^\(|\)$/g, '')
        .split(',')
        .map(unquote)
        .includes(text ?? '');
    case 'gte':
      return text !== null && text >= operand;
    case 'gt':
      return text !== null && text > operand;
    case 'lte':
      return text !== null && text <= operand;
    case 'lt':
      return text !== null && text < operand;
    case 'not':
      return !matchesFilter(row, column, operand);
    default:
      return true;
  }
};

const RESERVED_PARAMS = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);

const filterRows = (rows: Row[], params: URLSearchParams) =>
  rows.filter((row) =>
    [...params.entries()].every(([key, expression]) => RESERVED_PARAMS.has(key) || matchesFilter(row, key, expression))
  );

const orderRows = (rows: Row[], order: string | null) => {
  if (!order) return rows;
  const [column, direction] = order.split(',')[0].split('.');
  const sign = direction === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => String(a[column] ?? '').localeCompare(String(b[column] ?? '')) * sign);
};

const withDefaults = (row: Row): Row => ({
  id: crypto.randomUUID(),
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  is_deleted: false,
  ...row,
});

const respondRows = (request: Request, rows: Row[], status: number) => {
  const prefer = request.headers.get('Prefer') ?? '';
  const wantsObject = (request.headers.get('Accept') ?? '').includes('vnd.pgrst.object');
  if (request.method !== 'GET' && !prefer.includes('return=representation')) {
    return new Response(null, { status: status === 200 ? 204 : status });
  }
  if (wantsObject) {
    if (rows.length !== 1) {
      return json(
        {
          code: 'PGRST116',
          details: `The result contains ${rows.length} rows`,
          hint: null,
          message: 'JSON object requested, multiple (or no) rows returned',
        },
        406
      );
    }
    return json(rows[0], status);
  }
  return json(rows, status);
};

const handleRest = async (request: Request, url: URL, tables: Record<string, Row[]>) => {
  const table = decodeURIComponent(url.pathname.replace('/rest/v1/', ''));
  const rows = (tables[table] ??= []);
  const params = url.searchParams;

  if (request.method === 'GET' || request.method === 'HEAD') {
    let result = orderRows(filterRows(rows, params), params.get('order'));
    const limit = Number(params.get('limit'));
    if (Number.isFinite(limit) && limit > 0) result = result.slice(0, limit);
    return respondRows(request, result, 200);
  }

  if (request.method === 'POST') {
    const payload = (await request.json()) as Row | Row[];
    const incoming = (Array.isArray(payload) ? payload : [payload]).map(withDefaults);
    const conflictColumns = (params.get('on_conflict') ?? '').split(',').filter(Boolean);
    const merge = (request.headers.get('Prefer') ?? '').includes('resolution=merge-duplicates');
    const written = incoming.map((row) => {
      const existing =
        merge && conflictColumns.length > 0
          ? rows.find((candidate) => conflictColumns.every((column) => candidate[column] === row[column]))
          : undefined;
      if (existing) {
        return Object.assign(existing, row, { id: existing.id, created_at: existing.created_at });
      }
      rows.push(row);
      return row;
    });
    return respondRows(request, written, 201);
  }

  if (request.method === 'PATCH') {
    const changes = (await request.json()) as Row;
    const matched = filterRows(rows, params);
    matched.forEach((row) => Object.assign(row, changes, { updated_at: new Date().toISOString() }));
    return respondRows(request, matched, 200);
  }

  if (request.method === 'DELETE') {
    const matched = new Set(filterRows(rows, params));
    tables[table] = rows.filter((row) => !matched.has(row));
    return respondRows(request, [...matched], 200);
  }

  return json({ message: `Unsupported method ${request.method}` }, 405);
};

const handleStorage = async (request: Request, url: URL, options: MockSupabaseOptions) => {
  const signPrefix = '/storage/v1/object/sign/';
  if (request.method === 'POST' && url.pathname.startsWith(signPrefix)) {
    const objectPath = decodeURIComponent(url.pathname.slice(signPrefix.length));
    if (!options.objects.has(objectPath)) return json({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400);
    return json({ signedURL: `/object/sign/${objectPath}?${options.signedUrlQuery()}` });
  }

  const objectPrefix = '/storage/v1/object/';
  if (request.method === 'GET' && url.pathname.startsWith(objectPrefix)) {
    const objectPath = decodeURIComponent(url.pathname.slice(objectPrefix.length).replace(/^authenticated\//, ''));
    const object = options.objects.get(objectPath);
    if (!object) return json({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400);
    return new Response(object.bytes, { headers: { 'Content-Type': object.contentType } });
  }

  return json({ message: 'Unsupported storage request' }, 400);
};

const handleFakeAzureOpenAi = async (request: Request, url: URL, options: MockSupabaseOptions, log: RecordedRequest[]) => {
  const fake = options.fakeAzureOpenAi;
  const path = url.pathname.replace('/openai/v1/', '');
  if (!fake || (path !== 'chat/completions' && path !== 'responses')) {
    return json({ error: { code: 'NotFound', message: 'Unknown fake Azure OpenAI route' } }, 404);
  }
  if (request.headers.get('api-key') !== fake.apiKey) {
    return json({ error: { code: '401', message: 'Access denied due to invalid subscription key.' } }, 401);
  }
  const body = (await request.json()) as Record<string, unknown>;
  log.push({ path, headers: Object.fromEntries(request.headers.entries()), body });
  return json(fake.respond(path, body));
};

export const startMockSupabase = (options: MockSupabaseOptions): MockSupabase => {
  const aiRequests: RecordedRequest[] = [];
  const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen: () => undefined }, async (request) => {
    const url = new URL(request.url);
    if (url.pathname === '/auth/v1/user') {
      const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const user = options.users[token];
      return user
        ? json({ ...user, aud: 'authenticated', role: 'authenticated', app_metadata: {} })
        : json({ code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' }, 401);
    }
    if (url.pathname.startsWith('/rest/v1/')) return handleRest(request, url, options.tables);
    if (url.pathname.startsWith('/storage/v1/')) return handleStorage(request, url, options);
    if (url.pathname.startsWith('/openai/v1/')) return handleFakeAzureOpenAi(request, url, options, aiRequests);
    return json({ message: `No mock for ${url.pathname}` }, 404);
  });
  return {
    url: `http://127.0.0.1:${server.addr.port}`,
    tables: options.tables,
    aiRequests,
    close: () => server.shutdown(),
  };
};
