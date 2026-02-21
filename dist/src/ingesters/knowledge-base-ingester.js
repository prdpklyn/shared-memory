import { formatForStorage } from '../formatter/memory-formatter.js';
import { parseMarkdownSections } from '../parser/markdown-parser.js';
import { classifySection, clusterSections } from '../parser/semantic-clusterer.js';
import { detectTables, tableToTOON } from '../parser/table-detector.js';
import { DuplicateChunkError, IngesterValidationError } from './errors.js';
import { assertNonEmptyString, normalizeWhitespace } from './utils.js';
import { buildPendingChunkInput } from './write-helpers.js';
const KNOWLEDGE_SOURCE_INGESTER = 'knowledge-base';
function connectClusters(graph, left, right) {
    if (left === right) {
        return;
    }
    const leftSet = graph.get(left) ?? new Set();
    leftSet.add(right);
    graph.set(left, leftSet);
    const rightSet = graph.get(right) ?? new Set();
    rightSet.add(left);
    graph.set(right, rightSet);
}
function addSiblingRelations(sections, classify, graph) {
    for (let index = 1; index < sections.length; index += 1) {
        const previous = sections[index - 1];
        const current = sections[index];
        if (!previous || !current) {
            continue;
        }
        connectClusters(graph, classify(previous), classify(current));
    }
}
function detectClusterRelations(sections, classify) {
    const graph = new Map();
    const walk = (nodes) => {
        addSiblingRelations(nodes, classify, graph);
        for (const node of nodes) {
            const parentCluster = classify(node);
            for (const child of node.subsections) {
                connectClusters(graph, parentCluster, classify(child));
            }
            if (node.subsections.length > 0) {
                walk(node.subsections);
            }
        }
    };
    walk(sections);
    return graph;
}
function buildTopic(cluster, sections) {
    const firstTitle = sections[0]?.title ?? cluster.toLowerCase();
    const normalizedTitle = normalizeWhitespace(firstTitle);
    if (normalizedTitle.length > 0) {
        return normalizedTitle;
    }
    return cluster.toLowerCase();
}
function buildSectionPayload(section, tableDetector, toonFormatter) {
    const tables = tableDetector(section.content)
        .map((table) => toonFormatter(table))
        .filter((toon) => toon.trim().length > 0);
    const payload = {
        title: section.title,
        level: section.level,
        content: section.content
    };
    if (tables.length > 0) {
        payload.tables = tables;
    }
    return payload;
}
export class KnowledgeBaseIngester {
    memoryType = 'knowledge';
    updateSemantics = 'immutable';
    store;
    formatter;
    dependencies;
    constructor(options) {
        this.store = options.store;
        this.formatter = options.formatter ?? { formatForStorage };
        this.dependencies = {
            parseMarkdownSections,
            clusterSections,
            classifySection,
            detectTables,
            tableToTOON,
            ...options.dependencies
        };
    }
    async ingest(input) {
        const content = assertNonEmptyString(input.content, 'content');
        const source = input.source ? assertNonEmptyString(input.source, 'source') : undefined;
        if (input.maxChunkChars !== undefined
            && (!Number.isFinite(input.maxChunkChars) || input.maxChunkChars <= 0)) {
            throw new IngesterValidationError('maxChunkChars must be a positive number.', 'maxChunkChars');
        }
        const sections = this.dependencies.parseMarkdownSections(content);
        const groupedByCluster = this.dependencies.clusterSections(sections);
        const relationGraph = detectClusterRelations(sections, this.dependencies.classifySection);
        const topicByCluster = new Map();
        for (const [cluster, clusterSectionsList] of groupedByCluster.entries()) {
            topicByCluster.set(cluster, buildTopic(cluster, clusterSectionsList));
        }
        const candidates = [];
        for (const [cluster, clusterSectionsList] of groupedByCluster.entries()) {
            const topic = topicByCluster.get(cluster) ?? buildTopic(cluster, clusterSectionsList);
            const relatedClusters = relationGraph.get(cluster) ?? new Set();
            const relatedTopics = Array.from(relatedClusters)
                .map((candidateCluster) => topicByCluster.get(candidateCluster))
                .filter((candidateTopic) => candidateTopic !== undefined)
                .filter((candidateTopic) => candidateTopic !== topic)
                .sort((left, right) => left.localeCompare(right));
            const sectionPayloads = clusterSectionsList.map((section) => buildSectionPayload(section, this.dependencies.detectTables, this.dependencies.tableToTOON));
            const payload = {
                topic,
                cluster,
                sections: sectionPayloads
            };
            if (source) {
                payload.source = source;
            }
            if (relatedTopics.length > 0) {
                payload.related = relatedTopics;
            }
            const formatted = this.formatter.formatForStorage(payload);
            candidates.push({
                topic,
                cluster,
                content: formatted,
                related: relatedTopics,
                sectionCount: clusterSectionsList.length
            });
        }
        const existingTopics = this.store.getExistingTopicsByMemoryType(this.memoryType, candidates.map((candidate) => candidate.topic));
        const pendingTopics = new Set();
        for (const candidate of candidates) {
            if (existingTopics.has(candidate.topic) || pendingTopics.has(candidate.topic)) {
                throw new DuplicateChunkError(candidate.topic, this.memoryType);
            }
            pendingTopics.add(candidate.topic);
        }
        return candidates.map((candidate) => this.store.insertRaw(buildPendingChunkInput({
            memoryType: this.memoryType,
            tier: 2,
            topic: candidate.topic,
            cluster: candidate.cluster,
            content: candidate.content,
            related: candidate.related,
            sourceIngester: KNOWLEDGE_SOURCE_INGESTER,
            metadata: {
                source: source ?? null,
                sectionCount: candidate.sectionCount
            }
        })));
    }
}
//# sourceMappingURL=knowledge-base-ingester.js.map