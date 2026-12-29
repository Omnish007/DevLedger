import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { handleMcpJsonRpc, type JsonRpcRequest } from './protocol.ts';
import type { McpRuntimeDeps } from './tools.ts';

const MAX_BODY_BYTES = 1_000_000;

function readJsonBody(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new Error('Request payload too large.'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch {
                reject(new Error('Invalid JSON body.'));
            }
        });
        req.on('error', reject);
    });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
    });
    res.end(payload);
}

/**
 * Opt-in loopback Streamable HTTP MCP server (`127.0.0.1:<port>/mcp`).
 * Users expose it to ChatGPT via their own HTTPS tunnel (Cloudflare Tunnel / Tailscale Funnel).
 * Publishes RFC 9728 protected-resource metadata and enforces Bearer token authentication.
 */
export class McpHttpTransport {
    private server: Server | null = null;
    private port: number | null = null;
    private readonly deps: McpRuntimeDeps;

    constructor(deps: McpRuntimeDeps) {
        this.deps = deps;
    }

    getStatus(): { running: boolean; port: number | null; url: string | null } {
        return {
            running: Boolean(this.server),
            port: this.port,
            url: this.port ? `http://127.0.0.1:${this.port}/mcp` : null,
        };
    }

    async start(port = 43821): Promise<{ port: number; url: string }> {
        if (this.server && this.port) return { port: this.port, url: `http://127.0.0.1:${this.port}/mcp` };
        const server = createServer((req, res) => {
            void this.handleRequest(req, res);
        });
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, '127.0.0.1', () => resolve());
        });
        const addr = server.address();
        this.port = typeof addr === 'object' && addr ? addr.port : port;
        this.server = server;
        return { port: this.port, url: `http://127.0.0.1:${this.port}/mcp` };
    }

    async stop(): Promise<void> {
        if (!this.server) return;
        const srv = this.server;
        this.server = null;
        this.port = null;
        await new Promise<void>((resolve) => srv.close(() => resolve()));
    }

    private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
        // RFC 9728 Protected Resource Metadata discovery endpoint (no open DCR!).
        if (req.method === 'GET' && urlPath === '/.well-known/oauth-protected-resource') {
            sendJson(res, 200, {
                resource: `http://127.0.0.1:${this.port ?? 0}/mcp`,
                bearer_methods_supported: ['header'],
                scopes_supported: [
                    'devledger:read',
                    'devledger:write',
                    'devledger:delete',
                    'devledger:purge',
                    'devledger:vault',
                ],
                resource_documentation: 'https://devledger.app/docs/mcp',
            });
            return;
        }
        if (req.method === 'GET' && urlPath === '/health') {
            sendJson(res, 200, { ok: true, paused: this.deps.policy.isPaused() });
            return;
        }
        if (urlPath !== '/mcp' || req.method !== 'POST') {
            sendJson(res, 404, { error: 'Not found' });
            return;
        }
        const authHeader = req.headers.authorization ?? '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const client = this.deps.policy.authenticateToken(token);
        if (!client || client.transport !== 'http') {
            sendJson(res, 401, { error: 'Unauthorized: valid HTTP MCP Bearer token required.' });
            return;
        }
        try {
            const payload = (await readJsonBody(req)) as JsonRpcRequest;
            if (!payload || payload.jsonrpc !== '2.0' || typeof payload.method !== 'string') {
                sendJson(res, 400, { error: 'Invalid JSON-RPC 2.0 request.' });
                return;
            }
            const reply = handleMcpJsonRpc(this.deps, client, payload);
            if (!reply) {
                res.writeHead(202).end();
                return;
            }
            sendJson(res, 200, reply);
        } catch (error) {
            sendJson(res, 400, { error: error instanceof Error ? error.message : 'Bad request.' });
        }
    }
}
