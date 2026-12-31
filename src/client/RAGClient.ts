/**
 * Kumbukumbu RAG API Client
 *
 * Type-safe client for interacting with the Kumbukumbu RAG REST API.
 */

import {
  DocumentInput,
  IngestRequest,
  IngestResponse,
  SearchRequest,
  SearchResponse,
  Document,
  ListDocumentsResponse,
  Collection,
  ListCollectionsResponse,
  HealthResponse,
  LivenessResponse,
  ReadinessResponse,
  InfoResponse,
  ClientConfig,
  ApiResponse,
  LogLevel,
  LoggerFn,
} from '../types';

const SENSITIVE_FIELDS = new Set(['api_key', 'password', 'token', 'secret', 'authorization', 'apikey']);

function sanitizeBody(body: any): any {
  if (body === null || body === undefined || typeof body !== 'object') {
    return body;
  }
  if (Array.isArray(body)) {
    return body.map(sanitizeBody);
  }
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (SENSITIVE_FIELDS.has(key.toLowerCase())) {
      sanitized[key] = '***REDACTED***';
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeBody(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

const defaultLogger: LoggerFn = (level: LogLevel, message: string, data?: Record<string, unknown>) => {
  const prefix = `[RAG SDK] [${level.toUpperCase()}]`;
  if (data) {
    console.log(`${prefix} ${message}`, data);
  } else {
    console.log(`${prefix} ${message}`);
  }
};

/** Methods that are safe to repeat. */
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'PUT', 'DELETE']);

/** Why the server refused, in its own words. */
function errorMessage(body: string, fallback: string): string {
  try {
    // `error` on most routes, `message` on ingestion.
    const parsed = JSON.parse(body);
    const told = parsed?.error ?? parsed?.message;
    if (typeof told === 'string') {
      return told;
    }
  } catch {
    // Plain text, when the body itself was refused.
  }
  return body || fallback;
}

/** Marks a name no path can hold: sent, the request would reach another route. */
const NO_SUCH_PATH = '\0';

/** `name` as one segment of a path. */
function segment(name: string): string {
  return ['', '.', '..'].includes(name) ? NO_SUCH_PATH : encodeURIComponent(name);
}

/** Internal per-request controls. */
interface RequestOptions {
  /** A read expressed as POST (search): safe to retry. */
  retrySafe?: boolean;
  /** The answer is plain text, not JSON. */
  text?: boolean;
}

/**
 * Main Kumbukumbu RAG API Client.
 */
export class KumbukumbuRAGClient {
  // Private to the runtime too: printing a client does not show its key.
  #baseUrl: string;
  #timeout: number;
  #retries: number;
  #headers: Record<string, string>;
  #debug: boolean;
  #log: LoggerFn;

  constructor(config: ClientConfig = {}) {
    let baseUrl = config.baseUrl || 'http://localhost:8000';
    while (baseUrl.endsWith('/')) {
      baseUrl = baseUrl.slice(0, -1);
    }
    this.#baseUrl = baseUrl;
    this.#timeout = config.timeout ?? 30000;
    this.#retries = config.retries ?? 3;
    this.#debug = config.debug ?? false;
    this.#log = config.logger ?? defaultLogger;
    this.#headers = {
      'Content-Type': 'application/json',
      'X-Tenant-ID': config.tenantId ?? 'default_tenant',
      'X-App-ID': config.appId ?? 'default_app',
      ...(config.workspaceId ? { 'X-Workspace-ID': config.workspaceId } : {}),
      ...config.headers,
    };

    if (config.apiKey) {
      this.#headers['Authorization'] = `Bearer ${config.apiKey}`;
      this.#headers['x-api-key'] = config.apiKey;
    }

    // Refused here, not at each request. `fetch` would send an accented name in
    // an encoding the server cannot read.
    for (const [name, value] of Object.entries(this.#headers)) {
      if (!/^[\x20-\x7e]*$/.test(value)) {
        throw new TypeError(`the ${name} header holds a character that is not printable ASCII`);
      }
    }
    new Headers(this.#headers);

    if (this.#debug) {
      this.#log('info', 'Client initialized', { baseUrl: this.#baseUrl, timeout: this.#timeout, retries: this.#retries });
    }
  }

  // ── HTTP layer ──────────────────────────────────────────

  private async request<T>(
    method: string,
    path: string,
    body?: any,
    opts: RequestOptions = {},
    retryCount = 0,
  ): Promise<ApiResponse<T>> {
    if (path.endsWith(NO_SUCH_PATH)) {
      return { error: 'an empty name, "." and ".." cannot be asked for by name', status: 0 };
    }
    const url = `${this.#baseUrl}${path}`;

    // A write sent as POST is never repeated on its own: when its answer is lost,
    // only the caller can tell whether to send it again.
    const retryable =
      IDEMPOTENT_METHODS.has(method.toUpperCase()) || opts.retrySafe === true;

    if (this.#debug) {
      this.#log('debug', `${method} ${path}`, body ? { body: sanitizeBody(body) } : undefined);
    }

    // Each attempt owns its own AbortController/timer; clearTimeout lives in a
    // `finally` so the abort timer can never leak, on any exit path.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.#timeout);

    try {
      const response = await fetch(url, {
        method,
        headers: this.#headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        // `fetch` would repeat x-api-key to whatever host a redirect names.
        redirect: 'manual',
      });

      if (response.status >= 300 && response.status < 400) {
        const to = response.headers.get('Location') ?? 'elsewhere';
        return { error: `redirected to ${to}: use that address as baseUrl`, status: response.status };
      }

      if (!response.ok) {
        // Retry on 429 with Retry-After or exponential backoff
        if (response.status === 429 && retryCount < this.#retries && retryable) {
          const retryAfter = response.headers.get('Retry-After');
          let delay: number;
          if (retryAfter) {
            const parsed = Number(retryAfter);
            delay = Number.isNaN(parsed) ? Math.min(32000, Math.pow(2, retryCount) * 1000) : Math.min(32000, parsed * 1000);
          } else {
            delay = Math.min(32000, Math.pow(2, retryCount) * 1000);
          }
          await new Promise(resolve => setTimeout(resolve, delay));
          return this.request<T>(method, path, body, opts, retryCount + 1);
        }

        // Retry on transient 5xx
        if ([502, 503, 504].includes(response.status) && retryCount < this.#retries && retryable) {
          const delay = Math.min(32000, Math.pow(2, retryCount) * 1000);
          await new Promise(resolve => setTimeout(resolve, delay));
          return this.request<T>(method, path, body, opts, retryCount + 1);
        }

        const error = await response.text();
        if (this.#debug) {
          this.#log('warn', `${method} ${path} failed`, { status: response.status, error });
        }
        return { error: errorMessage(error, response.statusText), status: response.status };
      }

      const answer = await response.text();
      if (opts.text || !answer) {
        return { data: (answer || undefined) as T, status: response.status };
      }
      try {
        return { data: JSON.parse(answer) as T, status: response.status };
      } catch {
        return { error: 'the answer is not JSON: is baseUrl a RAG server?', status: response.status };
      }
    } catch (error: unknown) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      if (retryCount < this.#retries && !isAbort && retryable) {
        const delay = Math.min(32000, Math.pow(2, retryCount) * 1000);
        const jitter = Math.random() * delay * 0.1;
        await new Promise(resolve => setTimeout(resolve, delay + jitter));
        return this.request<T>(method, path, body, opts, retryCount + 1);
      }

      // `fetch` says "fetch failed" and keeps the reason in `cause`.
      const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : '';
      const message = error instanceof Error ? error.message + cause : 'Request failed';
      if (this.#debug) {
        this.#log('error', `${method} ${path} failed permanently`, { error: message, isTimeout: isAbort });
      }
      return { error: message, status: isAbort ? 408 : 0 };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // ── Document Ingestion ──────────────────────────────────

  /**
   * Ingest documents with chunking.
   *
   * Never retried on its own.
   */
  async ingest(request: IngestRequest): Promise<ApiResponse<IngestResponse>> {
    return this.request<IngestResponse>('POST', '/ingest', request);
  }

  /** Batch ingest (alias for ingest). Never retried on its own. */
  async ingestBatch(request: IngestRequest): Promise<ApiResponse<IngestResponse>> {
    return this.request<IngestResponse>('POST', '/ingest/batch', request);
  }

  // ── Document Management ─────────────────────────────────

  /** List documents with pagination. */
  async listDocuments(limit = 100, offset = 0): Promise<ApiResponse<ListDocumentsResponse>> {
    return this.request<ListDocumentsResponse>('GET', `/documents?limit=${limit}&offset=${offset}`);
  }

  /** Store one document, replacing the one that has its id. Never retried on its own. */
  async createDocument(doc: DocumentInput): Promise<ApiResponse<Document>> {
    return this.request<Document>('POST', '/documents', doc);
  }

  /** Get a document by ID. */
  async getDocument(id: string): Promise<ApiResponse<Document>> {
    return this.request<Document>('GET', `/documents/${segment(id)}`);
  }

  /** Delete a document by ID. */
  async deleteDocument(id: string): Promise<ApiResponse<{ success: boolean }>> {
    return this.request<{ success: boolean }>('DELETE', `/documents/${segment(id)}`);
  }

  // ── Search ──────────────────────────────────────────────

  /** Search every document. Retried like a GET. */
  async search(request: SearchRequest): Promise<ApiResponse<SearchResponse>> {
    return this.request<SearchResponse>('POST', '/search', request, { retrySafe: true });
  }

  /** Search within a specific collection. Retried like a GET. */
  async searchCollection(collection: string, request: SearchRequest): Promise<ApiResponse<SearchResponse>> {
    return this.request<SearchResponse>('POST', `/search/${segment(collection)}`, request, { retrySafe: true });
  }

  // ── Collection Management ───────────────────────────────

  /** List all collections. */
  async listCollections(): Promise<ApiResponse<ListCollectionsResponse>> {
    return this.request<ListCollectionsResponse>('GET', '/collections');
  }

  /** Create a collection. Never retried on its own. */
  async createCollection(name: string): Promise<ApiResponse<Collection>> {
    return this.request<Collection>('POST', '/collections', { name });
  }

  /** Get a collection by name. */
  async getCollection(name: string): Promise<ApiResponse<Collection>> {
    return this.request<Collection>('GET', `/collections/${segment(name)}`);
  }

  /** Delete a collection by name. */
  async deleteCollection(name: string): Promise<ApiResponse<{ success: boolean }>> {
    return this.request<{ success: boolean }>('DELETE', `/collections/${segment(name)}`);
  }

  // ── Health & Monitoring ─────────────────────────────────

  /** Full health check. */
  async health(): Promise<ApiResponse<HealthResponse>> {
    return this.request<HealthResponse>('GET', '/health');
  }

  /** Liveness probe. */
  async liveness(): Promise<ApiResponse<LivenessResponse>> {
    return this.request<LivenessResponse>('GET', '/health/live');
  }

  /** Readiness probe. */
  async readiness(): Promise<ApiResponse<ReadinessResponse>> {
    return this.request<ReadinessResponse>('GET', '/health/ready');
  }

  /** Prometheus metrics (raw text). */
  async metrics(): Promise<ApiResponse<string>> {
    return this.request<string>('GET', '/metrics', undefined, { text: true });
  }

  /** System info. */
  async info(): Promise<ApiResponse<InfoResponse>> {
    return this.request<InfoResponse>('GET', '/info');
  }

  // ── Admin ───────────────────────────────────────────────

  /** Delete everything of this client's tenant in its application. */
  async adminReset(): Promise<ApiResponse<{ success: boolean; message: string }>> {
    return this.request<{ success: boolean; message: string }>('POST', '/admin/reset');
  }

  /** Delete everything of this client's tenant, in every application. */
  async adminTenantReset(): Promise<ApiResponse<{ success: boolean; message: string }>> {
    return this.request<{ success: boolean; message: string }>('POST', '/admin/tenant-reset');
  }
}
