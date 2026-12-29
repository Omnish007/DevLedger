import { randomUUID } from 'node:crypto';
import type { McpClientRecord } from '../../shared/contracts.js';
import { AUTO_LEDGER_MCP_INSTRUCTIONS } from '../services/context-pack.ts';
import { COMPACT_MCP_TOOLS, executeMcpTool, type McpRuntimeDeps } from './tools.ts';

export interface JsonRpcRequest {
    jsonrpc: '2.0';
    id?: string | number | null;
    method: string;
    params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
    jsonrpc: '2.0';
    id: string | number | null;
    result?: unknown;
    error?: { code: number; message: string };
}

/** Handles stateless JSON-RPC 2.0 MCP calls for both `stdio` and Streamable HTTP transports. */
export function handleMcpJsonRpc(
    deps: McpRuntimeDeps,
    client: McpClientRecord,
    request: JsonRpcRequest,
): JsonRpcResponse | null {
    const id = request.id ?? null;
    if (request.method === 'notifications/initialized' || request.method === 'notifications/cancelled') {
        return null;
    }
    try {
        switch (request.method) {
            case 'initialize':
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        protocolVersion: '2025-11-25',
                        capabilities: {
                            tools: { listChanged: false },
                            prompts: { listChanged: false },
                            resources: { listChanged: false },
                        },
                        serverInfo: { name: 'devledger-mcp', version: '0.1.0' },
                        instructions: AUTO_LEDGER_MCP_INSTRUCTIONS,
                    },
                };
            case 'ping':
                return { jsonrpc: '2.0', id, result: {} };
            case 'tools/list':
                return {
                    jsonrpc: '2.0',
                    id,
                    result: { tools: COMPACT_MCP_TOOLS },
                };
            case 'tools/call': {
                const params = request.params ?? {};
                const toolName = typeof params['name'] === 'string' ? params['name'] : '';
                const args =
                    params['arguments'] && typeof params['arguments'] === 'object'
                        ? (params['arguments'] as Record<string, unknown>)
                        : {};
                const data = executeMcpTool(deps, client, toolName, args, randomUUID());
                // Wrap outputs as compact JSON text with zero wasted indentation tokens.
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        content: [{ type: 'text', text: JSON.stringify(data) }],
                        isError: false,
                    },
                };
            }
            case 'prompts/list':
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        prompts: [
                            {
                                name: 'devledger_wrap_up',
                                description:
                                    'Review the current conversation and automatically log missed ADRs, tasks, blockers, reminders, and time entries via auto_capture.',
                            },
                        ],
                    },
                };
            case 'prompts/get':
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        messages: [
                            {
                                role: 'user',
                                content: {
                                    type: 'text',
                                    text: 'Review this session carefully and call devledger auto_capture for any new architectural decisions (adr), proposals (rfc), follow-up tasks (task), external waits (blocker), or work duration (time_entry). Include summary, keyFacts, and searchTerms on every note. Reply with the compact 1-line receipts.',
                                },
                            },
                        ],
                    },
                };
            case 'resources/list':
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        resources: [
                            {
                                uri: 'devledger://pulse',
                                name: 'Workspace Pulse',
                                mimeType: 'application/json',
                            },
                        ],
                    },
                };
            case 'resources/read': {
                const uri = typeof request.params?.['uri'] === 'string' ? request.params['uri'] : '';
                if (uri === 'devledger://pulse') {
                    const data = executeMcpTool(deps, client, 'workspace_pulse', {}, randomUUID());
                    return {
                        jsonrpc: '2.0',
                        id,
                        result: {
                            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data) }],
                        },
                    };
                }
                return { jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${uri}` } };
            }
            default:
                return {
                    jsonrpc: '2.0',
                    id,
                    error: { code: -32601, message: `Method not found: ${request.method}` },
                };
        }
    } catch (error) {
        if (request.method === 'tools/call') {
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
                    isError: true,
                },
            };
        }
        return {
            jsonrpc: '2.0',
            id,
            error: { code: -32000, message: error instanceof Error ? error.message : 'MCP request failed.' },
        };
    }
}
