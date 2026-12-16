// A thin HTTP client for the seed driver: it calls the running backend exactly as the frontend does,
// with the session cookie, the Origin header and the CSRF token on every write. `agent` calls it the way the
// agents service does instead (the Sirius chapter, 2026-12-16).

export type Session = { email: string; accountId: string; cookie: string; csrfToken: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly method: string,
    readonly path: string,
    readonly body: unknown,
  ) {
    const message = typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : JSON.stringify(body);
    super(`${method} ${path} → ${status}: ${message}`);
  }

  /** The backend's own words, without the route. */
  get reason(): string {
    const message = typeof this.body === 'object' && this.body && 'message' in this.body ? (this.body as { message: unknown }).message : this.body;
    return Array.isArray(message) ? message.join('; ') : String(message);
  }
}

type Json = Record<string, unknown>;

export class ApiClient {
  readonly calls = { total: 0 };

  constructor(
    private readonly baseUrl: string,
    private readonly origin: string,
  ) {}

  /** Signs in; the session cookie and CSRF token are kept on the returned Session. */
  async login(email: string, password: string): Promise<Session> {
    const response = await this.raw('POST', '/auth/login', { body: { email, password } });
    const body = (await response.json()) as { id: string; csrfToken: string };
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    return { email, accountId: body.id, cookie, csrfToken: body.csrfToken };
  }

  get<T = Json>(session: Session | null, path: string): Promise<T> {
    return this.json('GET', path, session);
  }

  post<T = Json>(session: Session | null, path: string, body: object = {}): Promise<T> {
    return this.json('POST', path, session, body);
  }

  patch<T = Json>(session: Session, path: string, body: object): Promise<T> {
    return this.json('PATCH', path, session, body);
  }

  put<T = Json>(session: Session, path: string, body: object): Promise<T> {
    return this.json('PUT', path, session, body);
  }

  /**
   * A call made the way the agents service makes it: `Service <token>` on an internal route, or `Delegated <token>`
   * for a user, with the id of the action that user approved when the call changes something.
   */
  async agent<T = Json>(authorization: string, method: string, path: string, body?: object, actionId?: string): Promise<T> {
    const response = await this.raw(method, path, { body, authorization, actionId });
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  /** A multipart upload: one or more files under one field name. */
  async upload<T = Json>(session: Session, method: 'PUT' | 'POST', path: string, field: string, files: { bytes: Buffer; name: string; type: string }[]): Promise<T> {
    const form = new FormData();
    for (const file of files) form.append(field, new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
    const response = await this.raw(method, path, { session, form });
    return (await response.json()) as T;
  }

  private async json<T>(method: string, path: string, session: Session | null, body?: object): Promise<T> {
    const response = await this.raw(method, path, { session, body });
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private async raw(
    method: string,
    path: string,
    { session = null, body, form, authorization, actionId }: { session?: Session | null; body?: object; form?: FormData; authorization?: string; actionId?: string },
  ): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (session) headers.cookie = session.cookie;
    if (authorization) headers.authorization = authorization;
    if (actionId) headers['x-copilot-action'] = actionId;
    if (method !== 'GET') {
      headers.origin = this.origin;
      if (session) headers['x-csrf-token'] = session.csrfToken;
    }
    if (body) headers['content-type'] = 'application/json';

    this.calls.total += 1;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: form ?? (body ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      const errorBody = await response.json().catch(() => response.statusText);
      throw new ApiError(response.status, method, path, errorBody);
    }
    return response;
  }
}
