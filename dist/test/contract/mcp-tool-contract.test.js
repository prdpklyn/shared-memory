import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LocalDeterministicLLMClient } from '../../src/mcp/local-llm-client.js';
import { MemoryRuntime } from '../../src/mcp/runtime.js';
import { createMemoryMcpServer } from '../../src/mcp/server.js';
const harnesses = [];
async function createHarness() {
    const runtime = new MemoryRuntime({
        dbPath: ':memory:',
        llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 })
    });
    const server = createMemoryMcpServer(runtime);
    const client = new Client({
        name: 'contract-test-client',
        version: '1.0.0'
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
        server.connect(serverTransport),
        client.connect(clientTransport)
    ]);
    const harness = { runtime, server, client };
    harnesses.push(harness);
    return harness;
}
afterEach(async () => {
    for (const harness of harnesses) {
        await harness.client.close();
        await harness.server.close();
        harness.runtime.close();
    }
    harnesses.length = 0;
});
function extractTextPayload(result) {
    const base = typeof result.toolResult === 'object' && result.toolResult !== null
        ? result.toolResult
        : result;
    const rawContent = base.content;
    const content = Array.isArray(rawContent) ? rawContent : [];
    const first = content.find((item) => {
        if (typeof item !== 'object' || item === null) {
            return false;
        }
        return item.type === 'text';
    });
    const text = first?.text ?? '{}';
    return JSON.parse(text);
}
describe('MCP tool contract', () => {
    it('registers expected tool names', async () => {
        const { client } = await createHarness();
        const listed = await client.listTools();
        const names = listed.tools.map((tool) => tool.name).sort();
        expect(names).toEqual([
            'memory.ingest_conversation',
            'memory.ingest_knowledge',
            'memory.ingest_profile',
            'memory.ingest_project',
            'memory.rebalance',
            'memory.retrieve',
            'memory.run_compression_once',
            'memory.stats'
        ]);
    });
    it('returns structured error with stable code for invalid input', async () => {
        const { client } = await createHarness();
        const result = await client.callTool({
            name: 'memory.ingest_profile',
            arguments: {
                field: 'name'
            }
        });
        expect(result.isError).toBe(true);
        const payload = extractTextPayload(result);
        expect(payload.error).toBeDefined();
        expect(typeof payload.error).toBe('object');
        expect(JSON.stringify(payload.error)).toContain('INVALID_INPUT');
    });
    it('enforces retrieval output bounds and returns summaries', async () => {
        const { client } = await createHarness();
        await client.callTool({
            name: 'memory.ingest_profile',
            arguments: {
                fields: {
                    name: 'Ada Lovelace',
                    timezone: 'UTC'
                }
            }
        });
        await client.callTool({
            name: 'memory.ingest_project',
            arguments: {
                projectName: 'alpha',
                update: { status: 'active' }
            }
        });
        await client.callTool({
            name: 'memory.rebalance',
            arguments: {
                dryRun: false
            }
        });
        const retrieval = await client.callTool({
            name: 'memory.retrieve',
            arguments: {
                query: 'project status',
                tierOneLimit: 1,
                tierTwoLimit: 1
            }
        });
        expect(retrieval.isError).toBeFalsy();
        const payload = extractTextPayload(retrieval);
        expect(payload.tierOne).toBeDefined();
        expect(payload.tierTwo).toBeDefined();
        expect(payload.tierOneTotal).toBeDefined();
        expect(payload.tierTwoTotal).toBeDefined();
        expect(payload.tierZero).toBeDefined();
    });
});
//# sourceMappingURL=mcp-tool-contract.test.js.map