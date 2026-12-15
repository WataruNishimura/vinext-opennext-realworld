// The D1 part of the Cloudflare REST API (`POST …/d1/database/:id/query` and `…/raw`), served by
// a Worker in Miniflare. Tests and local runs of apps without a D1 binding (apps/next) talk to it
// instead of api.cloudflare.com.
//
// Statements go to the same D1 database object that backs the Workers binding, through the
// binding's `query()` method (it needs the `d1_binding_jsrpc` compatibility flag, which
// `createTestDatabase()` sets). `query()` runs a list of statements in one transaction and returns
// rows as arrays with their column names, plus the same meta and error messages as `prepare()` and
// `batch()`. That keeps parameter handling, batch transactions, meta and errors identical to D1 in
// workerd; the tests in test/d1-http.test.ts fail if they drift.
//
// Envelope and errors follow https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/raw/:
// `{ success, errors: [{ code, message }], messages, result: [{ success, results, meta }] }`.

const ROUTE = /^\/client\/v4\/accounts\/([^/]+)\/d1\/database\/([^/]+)\/(query|raw)$/;

/**
 * `D1Database.query()`: the binding method this Worker uses.
 * @typedef {{ meta: Record<string, unknown>, data: { columns: string[], rows: unknown[][] } }} D1QueryResult
 * @typedef {{ query(request: { queries: { sql: string, params?: unknown[] }[] }): Promise<{ results: D1QueryResult[] }> }} D1Query
 */

/** @param {number} status @param {number} code @param {string} message */
function failure(status, code, message) {
  return Response.json(
    { success: false, errors: [{ code, message }], messages: [], result: null },
    { status },
  );
}

/** @param {unknown} query */
function isQuery(query) {
  return (
    typeof query === 'object' &&
    query !== null &&
    'sql' in query &&
    typeof query.sql === 'string' &&
    (!('params' in query) || query.params === undefined || Array.isArray(query.params))
  );
}

/** @param {unknown} body @returns {{ sql: string, params?: unknown[] }[] | null} */
function queriesFrom(body) {
  if (typeof body !== 'object' || body === null) return null;
  if ('batch' in body) {
    return Array.isArray(body.batch) && body.batch.every(isQuery) ? body.batch : null;
  }
  return isQuery(body) ? [body] : null;
}

export default {
  /**
   * @param {Request} request
   * @param {{ DB: D1Query, ACCOUNT_ID: string, DATABASE_ID: string, API_TOKEN: string }} env
   */
  async fetch(request, env) {
    const match = ROUTE.exec(new URL(request.url).pathname);
    if (request.method !== 'POST' || !match) {
      return failure(404, 7000, 'No route for that URI');
    }
    if (request.headers.get('authorization') !== `Bearer ${env.API_TOKEN}`) {
      return failure(401, 10000, 'Authentication error');
    }
    const [, accountId, databaseId, endpoint] = match;
    if (accountId !== env.ACCOUNT_ID || databaseId !== env.DATABASE_ID) {
      return failure(404, 7404, 'The database could not be found');
    }

    const queries = queriesFrom(await request.json().catch(() => null));
    if (!queries) return failure(400, 7400, 'Invalid request body');

    /** @type {D1QueryResult[]} */
    let results;
    try {
      ({ results } = await env.DB.query({ queries }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // SQL errors carry D1_ERROR, as the error name or as a message prefix depending on the
      // compatibility date; anything else is a rejected request (invalid parameters). The REST
      // API sends the SQLite message alone, and the client adds the `D1_ERROR: ` prefix.
      const isSqlError =
        message.startsWith('D1_ERROR: ') || (error instanceof Error && error.name === 'D1_ERROR');
      return isSqlError
        ? failure(400, 7500, message.replace(/^D1_ERROR: /, ''))
        : failure(400, 7400, message.split('\n')[0] ?? 'Invalid request body');
    }
    const result = results.map(({ meta, data: { columns, rows } }) => ({
      success: true,
      meta,
      results:
        endpoint === 'raw'
          ? { columns, rows }
          : // Later columns win on duplicate names, as with the binding's object results.
            rows.map(row => Object.fromEntries(columns.map((name, i) => [name, row[i]]))),
    }));
    return Response.json({ success: true, errors: [], messages: [], result });
  },
};
