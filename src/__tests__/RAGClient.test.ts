import { inspect } from 'node:util';
import { KumbukumbuRAGClient } from '../client/RAGClient';

// Mock global fetch
const mockFetch = jest.fn();
global.fetch = mockFetch as any;

beforeEach(() => {
  mockFetch.mockReset();
});

describe('KumbukumbuRAGClient', () => {
  test('defaults baseUrl to the bundled server port 8000', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ status: 'ok', version: '1.0.0', uptime_seconds: 1, timestamp: 0 }),
    });

    const client = new KumbukumbuRAGClient({ retries: 0 });
    await client.health();

    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8000/health');
  });

  test('does NOT retry a POST whose response is dropped (no duplicate write)', async () => {
    // The write may have been committed before its answer was lost.
    mockFetch.mockRejectedValueOnce(new Error('socket hang up'));

    const client = new KumbukumbuRAGClient({ retries: 3 });
    const result = await client.ingest({ documents: [{ id: 'doc-1', text: 'hello' }] });

    expect(mockFetch).toHaveBeenCalledTimes(1); // exactly one attempt
    expect(result.error).toBe('socket hang up');
    expect(result.status).toBe(0);
  });

  test('does NOT retry a POST on transient 5xx by default', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      text: async () => 'unavailable',
    });

    const client = new KumbukumbuRAGClient({ retries: 3 });
    const result = await client.createCollection('c1');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(503);
  });

  test('idempotent GET DOES retry on network failure', async () => {
    jest.useFakeTimers();
    mockFetch
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ documents: [], total: 0, limit: 100, offset: 0 }),
      });

    const client = new KumbukumbuRAGClient({ retries: 1 });
    const promise = client.listDocuments();
    await jest.advanceTimersByTimeAsync(2000);
    const result = await promise;

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.status).toBe(200);
    jest.useRealTimers();
  });

  test('read-only POST search IS retried on a transient network error and returns success', async () => {
    jest.useFakeTimers();
    // A search changes nothing.
    mockFetch
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ results: [], query: 'q', total: 0 }),
      });

    const client = new KumbukumbuRAGClient({ retries: 1 });
    const promise = client.search({ query: 'q', k: 5 });
    await jest.advanceTimersByTimeAsync(2000);
    const result = await promise;

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.status).toBe(200);
    jest.useRealTimers();
  });

  test('read-only POST search IS retried on a transient 503', async () => {
    jest.useFakeTimers();
    mockFetch
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        text: async () => 'unavailable',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ results: [], query: 'q', total: 0 }),
      });

    const client = new KumbukumbuRAGClient({ retries: 1 });
    const promise = client.searchCollection('c1', { query: 'q', k: 5 });
    await jest.advanceTimersByTimeAsync(2000);
    const result = await promise;

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.status).toBe(200);
    jest.useRealTimers();
  });

  test('sends the workspace, and everything the caller sets', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '{}' });
    const client = new KumbukumbuRAGClient({ baseUrl: 'http://rag/', workspaceId: 'w1', retries: 0 });
    const request = {
      documents: [{ id: 'd', text: 't', domain: 'law', collection: 'own' }],
      collection: 'shared',
    };
    await client.ingest(request);
    await client.search({ query: 'q', rerank: true });
    await client.adminTenantReset();

    const [ingest, search, reset] = mockFetch.mock.calls;
    expect(ingest[0]).toBe('http://rag/ingest');
    expect(ingest[1].headers['X-Workspace-ID']).toBe('w1');
    expect(JSON.parse(ingest[1].body)).toEqual(request);
    expect(JSON.parse(search[1].body)).toEqual({ query: 'q', rerank: true });
    expect(reset[0]).toBe('http://rag/admin/tenant-reset');
  });

  test.each([
    ['{"success":false,"message":"too many chunks"}', 'too many chunks'],
    ['{"error":"no such thing"}', 'no such thing'],
    ['length limit exceeded', 'length limit exceeded'],
    ['', 'Payload Too Large'],
  ])('a refusal keeps the words of the server: %s', async (body, said) => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 413,
      statusText: 'Payload Too Large',
      text: async () => body,
    });
    const result = await new KumbukumbuRAGClient().ingest({ documents: [] });
    expect(result).toEqual({ error: said, status: 413 });
  });

  test('an empty answer is a success, and metrics stay text', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 204, text: async () => '' })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => 'requests_total 1' });
    const client = new KumbukumbuRAGClient({ retries: 0 });
    expect(await client.adminReset()).toEqual({ data: undefined, status: 204 });
    expect((await client.metrics()).data).toBe('requests_total 1');
  });

  test('debug logs hide secrets and keep arrays', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, text: async () => '{}' });
    const logger = jest.fn();
    const client = new KumbukumbuRAGClient({ debug: true, logger, retries: 0 });
    await client.ingest({ documents: [{ id: 'd', text: 't', metadata: { apiKey: 'hidden' } }] });
    const { body } = logger.mock.calls.find((call) => call[2]?.body)![2];
    expect(body.documents).toEqual([
      { id: 'd', text: 't', metadata: { apiKey: '***REDACTED***' } },
    ]);
  });
});

describe('what must not leave the client', () => {
  const answer = (status: number, body = '', location?: string) => ({
    ok: status < 300,
    status,
    statusText: '',
    headers: new Headers(location ? { Location: location } : {}),
    text: async () => body,
  });

  test('a redirect is refused, and says where it led', async () => {
    mockFetch.mockResolvedValueOnce(answer(307, '', 'https://rag.example'));
    const result = await new KumbukumbuRAGClient({ apiKey: 'k' }).health();
    expect(mockFetch.mock.calls[0][1].redirect).toBe('manual');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(307);
    expect(result.error).toContain('https://rag.example');
  });

  test('printing the client does not show its key', () => {
    const client = new KumbukumbuRAGClient({ apiKey: 'the-key' });
    expect(inspect(client, { depth: 5, showHidden: true })).not.toContain('the-key');
    expect(JSON.stringify(client)).not.toContain('the-key');
  });

  test.each(['a\nb', 'café', '客户'])('the tenant "%s" is refused at once, by name', (tenantId) => {
    expect(() => new KumbukumbuRAGClient({ tenantId })).toThrow('X-Tenant-ID');
  });

  test('a key that is refused is not repeated', () => {
    const build = () => new KumbukumbuRAGClient({ apiKey: 'clé-secrète' });
    expect(build).toThrow('Authorization');
    expect(build).not.toThrow('secrète');
  });

  test('an answer that is not JSON is an error, asked for once', async () => {
    mockFetch.mockResolvedValueOnce(answer(200, '<html>a website</html>'));
    const result = await new KumbukumbuRAGClient().health();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ error: expect.stringContaining('RAG server'), status: 200 });
  });

  test('a server cannot make the client wait for hours', async () => {
    jest.useFakeTimers();
    const busy = { ...answer(429), headers: new Headers({ 'Retry-After': '86400' }) };
    mockFetch.mockResolvedValueOnce(busy).mockResolvedValueOnce(answer(200, '{}'));
    const promise = new KumbukumbuRAGClient({ retries: 1 }).health();
    await jest.advanceTimersByTimeAsync(32000);
    expect((await promise).status).toBe(200);
    jest.useRealTimers();
  });

  test.each(['', '.', '..'])('the name "%s", which no path can hold, is refused', async (name) => {
    const result = await new KumbukumbuRAGClient().deleteDocument(name);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.status).toBe(0);
    expect(result.error).toContain('cannot be asked for');
  });

  test('a failure to connect says why', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('fetch failed', { cause: new Error('refused') }));
    const result = await new KumbukumbuRAGClient({ retries: 0 }).health();
    expect(result.error).toBe('fetch failed: refused');
  });
});
