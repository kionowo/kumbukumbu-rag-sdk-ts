/**
 * Core type definitions for Kumbukumbu RAG SDK.
 */

// ── Request Models ──────────────────────────────────────────

/** Input document for ingestion. */
export interface DocumentInput {
  /** Unique document identifier. */
  id: string;
  /** Document content. */
  text: string;
  /** Optional metadata key-value pairs. */
  metadata?: Record<string, any>;
  /** Optional domain for scoped ingestion. */
  domain?: string;
  /** Optional collection for grouping. */
  collection?: string;
}

/** Request for document ingestion. */
export interface IngestRequest {
  /** Documents to ingest. */
  documents: DocumentInput[];
  /** Size of text chunks in characters (default: 256). */
  chunk_size?: number;
  /** Overlap between consecutive chunks (default: 50). */
  overlap?: number;
  /** Domain for scoped ingestion. */
  domain?: string;
  /** Collection for grouping. */
  collection?: string;
}

/** Request for document search. */
export interface SearchRequest {
  /** Search query text. */
  query: string;
  /** Number of results to return (default: 5). */
  k?: number;
  /** Optional similarity threshold filter (0-1). */
  threshold?: number;
  /** Domain for scoped search. */
  domain?: string;
  /** Order the candidates with the server's reranker. A server without one refuses (501). */
  rerank?: boolean;
}

// ── Response Models ─────────────────────────────────────────

/** Response from document ingestion. */
export interface IngestResponse {
  success: boolean;
  message: string;
  documents_processed: number;
  chunks_created: number;
}

/** Single search result. */
export interface SearchResult {
  /** Document identifier. */
  id: string;
  /** Similarity score (0-1). */
  score: number;
  /** Document text (may be truncated). */
  text: string;
  /** Document metadata. */
  metadata: Record<string, any>;
}

/** Response from document search. */
export interface SearchResponse {
  /** Original search query. */
  query: string;
  /** Search results. */
  results: SearchResult[];
  /** Query execution time in milliseconds. */
  latency_ms: number;
  /** Whether the server reranked these results. */
  reranked?: boolean;
}

/** Document model. */
export interface Document {
  id: string;
  text: string;
  metadata: Record<string, any>;
  tenant_id?: string;
  app_id?: string;
  workspace_id?: string;
  domain?: string;
  collection?: string;
  version?: string;
  created_at?: string;
  updated_at?: string;
}

/** Response for listing documents. */
export interface ListDocumentsResponse {
  documents: Document[];
  total: number;
  limit: number;
  offset: number;
}

/** Collection model. */
export interface Collection {
  name: string;
  document_count: number;
  created_at: string;
  tenant_id?: string;
  app_id?: string;
  workspace_id?: string;
}

/** Response for listing collections. */
export interface ListCollectionsResponse {
  collections: Collection[];
}

// ── Health & Monitoring ─────────────────────────────────────

/** Health check response. */
export interface HealthResponse {
  status: string;
  version: string;
  uptime_seconds: number;
  timestamp: number;
}

/** Liveness probe response. */
export interface LivenessResponse {
  live: boolean;
}

/** Readiness probe response. */
export interface ReadinessResponse {
  ready: boolean;
  checks: Record<string, boolean>;
}

/** System information response. */
export interface InfoResponse {
  name: string;
  version: string;
  os: string;
  arch: string;
}

// ── Client Configuration ────────────────────────────────────

/** Log levels. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Custom logger function signature. */
export type LoggerFn = (level: LogLevel, message: string, data?: Record<string, unknown>) => void;

/** Client configuration. */
export interface ClientConfig {
  /** Base URL of the RAG compute server (default: http://localhost:8000). */
  baseUrl?: string;
  /** API key for REST authentication. */
  apiKey?: string;
  /** Tenant ID for multi-tenancy (default: default_tenant). */
  tenantId?: string;
  /** Application ID for scoping (default: default_app). */
  appId?: string;
  /** Workspace of the tenant to work in. Unset, reads see every workspace. */
  workspaceId?: string;
  /** Request timeout in ms (default: 30000). */
  timeout?: number;
  /** Number of retries for failed requests (default: 3). */
  retries?: number;
  /** Additional HTTP headers. */
  headers?: Record<string, string>;
  /** Enable debug logging (default: false). */
  debug?: boolean;
  /** Custom logger function. */
  logger?: LoggerFn;
}

/** API response wrapper. */
export interface ApiResponse<T> {
  data?: T;
  error?: string;
  status: number;
}
