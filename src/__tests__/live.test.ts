/**
 * Against a real server: `KUMBUKUMBU_RAG_URL=... KUMBUKUMBU_RAG_API_KEY=... npm test`.
 * It deletes what its own tenant holds. Skipped without KUMBUKUMBU_RAG_URL.
 */
import { ApiResponse, KumbukumbuRAGClient } from '../index';

const baseUrl = process.env.KUMBUKUMBU_RAG_URL;
const config = { baseUrl, apiKey: process.env.KUMBUKUMBU_RAG_API_KEY, tenantId: 'sdk-ts-live' };

function ok<T>(answer: ApiResponse<T>): T {
  expect(answer.error).toBeUndefined();
  return answer.data as T;
}

(baseUrl ? test : test.skip)('the whole API', async () => {
  const c = new KumbukumbuRAGClient(config);
  ok(await c.adminTenantReset());
  expect(ok(await c.health()).status).toBe('healthy');
  expect(ok(await c.liveness()).live).toBe(true);
  expect(ok(await c.readiness()).ready).toBe(true);
  ok(await c.info());
  expect(ok(await c.metrics()).length).toBeGreaterThan(0);

  // A document's own collection wins over the request's.
  const request = {
    documents: [
      { id: 'a/b é', text: 'filed apart', domain: 'law', collection: 'own' },
      { id: 'shared', text: 'filed there' },
    ],
    collection: 'shared',
  };
  expect(ok(await c.ingest(request)).documents_processed).toBe(2);
  ok(await c.ingestBatch(request));
  expect(ok(await c.getDocument('a/b é'))).toMatchObject({ domain: 'law', collection: 'own' });
  expect(ok(await c.getDocument('shared')).collection).toBe('shared');
  expect(ok(await c.search({ query: 'filed' })).results).toHaveLength(2);
  expect(ok(await c.searchCollection('own', { query: 'filed' })).results).toHaveLength(1);

  ok(await c.createDocument({ id: 'one', text: 'first' }));
  expect(ok(await c.createDocument({ id: 'one', text: 'second' })).text).toBe('second');
  expect(ok(await c.listDocuments()).total).toBe(3);
  ok(await c.deleteDocument('one'));
  expect((await c.getDocument('one')).status).toBe(404);

  ok(await c.createCollection('made'));
  expect(ok(await c.getCollection('made')).document_count).toBe(0);
  expect(ok(await c.listCollections()).collections).toHaveLength(3);
  ok(await c.deleteCollection('made'));

  // A workspace sees its own documents only.
  const w = new KumbukumbuRAGClient({ ...config, workspaceId: 'w1' });
  ok(await w.createDocument({ id: 'in-w1', text: 'apart' }));
  expect(ok(await w.listDocuments()).total).toBe(1);

  const refused = await c.ingest({ documents: [{ id: 'x', text: 'x' }], chunk_size: 10, overlap: 20 });
  expect(refused.error).toContain('overlap');
  expect(refused.error).not.toContain('{');

  ok(await c.adminReset());
  ok(await c.adminTenantReset());
  expect(ok(await c.listDocuments()).total).toBe(0);
});
