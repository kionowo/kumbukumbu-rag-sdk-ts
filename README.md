# Kumbukumbu RAG SDK for TypeScript

Client for the [Kumbukumbu RAG](https://github.com/kionowo/kumbukumbu-rag)
server: ingestion, search, documents and collections.

```bash
npm install @kionowo/kumbukumbu-rag-sdk-ts
```

Node 20 or later, with no dependency. It is a CommonJS package, which `import`
loads too. Keep it on your server: in a web page, your key would be public.

A server to try it on:

```bash
docker run -p 8000:8000 -e KUMBUKUMBU_RAG_API_KEY=my-key -e KUMBUKUMBU_RAG_TRUSTED_GATEWAY=1 \
  -e PORT=8000 -e BIND_HOST=0.0.0.0 ghcr.io/kionowo/kumbukumbu-rag:0.1.1
```

## Use it

```typescript
import { KumbukumbuRAGClient } from '@kionowo/kumbukumbu-rag-sdk-ts';

const client = new KumbukumbuRAGClient({ baseUrl: 'http://localhost:8000', apiKey: 'my-key' });

await client.ingest({
  documents: [
    { id: 'doc-1', text: 'TypeScript adds types to JavaScript.', collection: 'languages' },
    { id: 'doc-2', text: 'The baobab stores water in its trunk.' },
  ],
});

const found = await client.search({ query: 'types', k: 1 });
if (found.error) {
  throw new Error(`${found.status}: ${found.error}`);
}
for (const result of found.data!.results) {
  console.log(result.score, result.id, result.text);
}
```

**No method throws on a failure.** Each returns `{ data, error, status }`: check
`error`, which holds the server's own words. `status` is 0 when the server was
not reached and 408 when it did not answer in time.

A search result carries the whole passage it found; server 0.1.0 cuts it to 100
characters. `client.getDocument(result.id)` returns the full document.

## The client

| Option | Default | |
|---|---|---|
| `baseUrl` | `http://localhost:8000` | |
| `apiKey` | none | The server's `KUMBUKUMBU_RAG_API_KEY` |
| `tenantId`, `appId` | `default_tenant`, `default_app` | Whose documents these are |
| `workspaceId` | none | Part of a tenant; unset, reads see every workspace |
| `timeout` | 30000 | Milliseconds |
| `retries` | 3 | Reads, searches and deletions, after a network failure or a 429, 502, 503 or 504 |
| `headers` | none | Added to every request |
| `debug`, `logger` | off, `console.log` | Logs requests with their documents; keys and passwords are masked |

A write (`ingest`, `createDocument`, `createCollection`, the resets) is sent once:
if its answer is lost, you decide whether to send it again.

Every request belongs to a tenant and an application, and may name a workspace.
The server trusts these names: they separate data, they do not prove who is
calling. If your users reach the server through you, set them on your side.

| | Methods |
|---|---|
| Ingestion | `ingest`, `ingestBatch` |
| Search | `search`, `searchCollection` |
| Documents | `createDocument` (replaces the one with its id), `listDocuments`, `getDocument`, `deleteDocument` |
| Collections | `createCollection`, `listCollections`, `getCollection`, `deleteCollection` |
| Server | `health`, `liveness`, `readiness`, `info`, `metrics` |
| Reset | `adminReset` (deletes this tenant's documents in this application), `adminTenantReset` (in all of them) |

`ingest` takes the `domain` and `collection` of the documents that name none; a
document's own win.

## Versions

Until 1.0, a release that can break your code raises the middle number (0.1 to
0.2) and [CHANGELOG.md](CHANGELOG.md) says what to change; the last number
(0.1.0 to 0.1.1) is safe to take.

## License

[Apache-2.0](LICENSE).
