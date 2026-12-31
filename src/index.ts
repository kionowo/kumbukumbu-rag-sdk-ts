/**
 * Kumbukumbu RAG TypeScript SDK
 *
 * Type-safe client for the Kumbukumbu Retrieval-Augmented Generation system.
 *
 * @example
 * ```typescript
 * import { KumbukumbuRAGClient } from '@kionowo/kumbukumbu-rag-sdk-ts';
 *
 * const client = new KumbukumbuRAGClient({
 *   baseUrl: 'http://localhost:8000',
 *   apiKey: 'my-key',
 *   tenantId: 'my-tenant',
 *   appId: 'my-app',
 * });
 *
 * // Ingest documents
 * await client.ingest({
 *   documents: [{ id: 'doc-1', text: 'Important information' }],
 * });
 *
 * // Search
 * const results = await client.search({ query: 'important', k: 5 });
 * ```
 */

// Export client
export { KumbukumbuRAGClient } from './client/RAGClient';

// Export all types
export * from './types';

/** SDK version. */
export const VERSION = '0.1.0';
