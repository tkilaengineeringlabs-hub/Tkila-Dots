import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { Dot } from '../shared/types.js';
import {
  capabilitySchema,
  type DotCapabilities,
  type DotTool,
  type KnowledgeDocument,
  type KnowledgeHit,
} from '../shared/dot-capabilities.js';
const stopwords = new Set(
  'the and for with that this what which from have your about how are you can should could would these those then como para este esta esto del las los una uno que cual cuales cuando donde por con tiene tienes sobre quiero hacer haz según please use utiliza using necesito'.split(
    ' ',
  ),
);
export function queryTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .normalize('NFKC')
        .toLowerCase()
        .match(/[\p{L}\p{N}_]{3,}/gu) ?? [],
    ),
  ]
    .filter((word) => !stopwords.has(word))
    .slice(0, 32);
}
export function relevantMemories(memories: string[], query: string): string[] {
  const terms = queryTerms(query);
  return memories
    .map((text) => ({
      text,
      score: terms.filter((term) => text.toLowerCase().includes(term)).length,
    }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((hit) => hit.text.slice(0, 1200));
}
export function chunkText(text: string, size = 1000, overlap = 150): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  const chunks: string[] = [];
  for (let start = 0; start < clean.length;) {
    let end = Math.min(start + size, clean.length);
    if (end < clean.length) {
      const boundary = clean.lastIndexOf(' ', end);
      if (boundary > start + size / 2) end = boundary;
    }
    chunks.push(clean.slice(start, end));
    if (end === clean.length) break;
    start = end - overlap;
  }
  return chunks;
}
export class DotCapabilitiesStore {
  constructor(private db: DatabaseSync) {
    db.exec(`
 CREATE TABLE IF NOT EXISTS dot_capabilities(dotId TEXT PRIMARY KEY, value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS knowledge_documents(id TEXT PRIMARY KEY,dotId TEXT NOT NULL,spaceId TEXT,name TEXT NOT NULL,type TEXT NOT NULL,status TEXT NOT NULL,createdAt INTEGER NOT NULL,size INTEGER NOT NULL,error TEXT);
 CREATE TABLE IF NOT EXISTS knowledge_chunks(id TEXT PRIMARY KEY,documentId TEXT NOT NULL,dotId TEXT NOT NULL,text TEXT NOT NULL);
 CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(chunkId UNINDEXED,dotId UNINDEXED,text, tokenize='unicode61 remove_diacritics 2');
 CREATE TABLE IF NOT EXISTS knowledge_retrievals(id INTEGER PRIMARY KEY, dotId TEXT NOT NULL,threadId TEXT NOT NULL,runId TEXT NOT NULL,chunkIds TEXT NOT NULL,createdAt INTEGER NOT NULL);
 UPDATE knowledge_documents SET status='failed',error='Knowledge processing interrupted.' WHERE status='processing';`);
  }
  get(dot: Dot): DotCapabilities {
    const row = this.db
      .prepare('SELECT value FROM dot_capabilities WHERE dotId=?')
      .get(dot.id);
    if (row) return capabilitySchema.parse(JSON.parse(String(row.value)));
    const defaults = capabilitySchema.parse({
      skills: [],
      approvalTools: [],
      tools: [
        ...(dot.researchAllowed ? (['web', 'browser'] as const) : []),
        'spaces_read',
        'spaces_write',
        'computer_read',
        'computer_write',
        'computer_execute',
      ],
    });
    this.save(dot.id, defaults);
    return defaults;
  }

  save(dotId: string, value: DotCapabilities) {
    this.db
      .prepare(
        'INSERT INTO dot_capabilities VALUES (?,?) ON CONFLICT(dotId) DO UPDATE SET value=excluded.value',
      )
      .run(dotId, JSON.stringify(capabilitySchema.parse(value)));
  }
  allowed(dot: Dot, tool: DotTool) {
    return this.get(dot).tools.includes(tool);
  }
  documents(dotId: string): KnowledgeDocument[] {
    return this.db
      .prepare(
        'SELECT * FROM knowledge_documents WHERE dotId=? ORDER BY createdAt DESC',
      )
      .all(dotId) as unknown as KnowledgeDocument[];
  }
  add(dotId: string, name: string, text: string): KnowledgeDocument {
    const id = randomUUID(),
      type = name.toLowerCase().endsWith('.md') ? 'md' : 'txt',
      size = Buffer.byteLength(text);
    this.db
      .prepare(
        "INSERT INTO knowledge_documents VALUES (?,?,NULL,?,?,'processing',?,?,NULL)",
      )
      .run(id, dotId, name, type, Date.now(), size);
    try {
      const chunks = chunkText(text);
      if (!chunks.length) throw Error('Knowledge document is empty.');
      this.db.exec('BEGIN');
      try {
        for (const text of chunks) {
          const chunkId = randomUUID();
          this.db
            .prepare('INSERT INTO knowledge_chunks VALUES (?,?,?,?)')
            .run(chunkId, id, dotId, text);
          this.db
            .prepare('INSERT INTO knowledge_fts VALUES (?,?,?)')
            .run(chunkId, dotId, text);
        }
        this.db
          .prepare("UPDATE knowledge_documents SET status='ready' WHERE id=?")
          .run(id);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      this.db
        .prepare(
          "UPDATE knowledge_documents SET status='failed',error=? WHERE id=?",
        )
        .run(
          error instanceof Error
            ? error.message
            : 'Knowledge extraction failed.',
          id,
        );
    }
    return this.documents(dotId).find((doc) => doc.id === id)!;
  }
  remove(dotId: string, id: string) {
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          'DELETE FROM knowledge_fts WHERE dotId=? AND chunkId IN (SELECT id FROM knowledge_chunks WHERE documentId=? AND dotId=?)',
        )
        .run(dotId, id, dotId);
      this.db
        .prepare('DELETE FROM knowledge_chunks WHERE dotId=? AND documentId=?')
        .run(dotId, id);
      this.db
        .prepare('DELETE FROM knowledge_documents WHERE dotId=? AND id=?')
        .run(dotId, id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  retrieve(
    dotId: string,
    query: string,
    threadId: string,
    runId: string,
  ): KnowledgeHit[] {
    const words = queryTerms(query);
    if (!words.length) return [];
    const match = words
      .map((word) => '"' + word.replaceAll('"', '""') + '"')
      .join(' OR ');
    const hits = this.db
      .prepare(
        `SELECT d.id documentId,d.name,c.id chunkId,c.text,bm25(knowledge_fts) score FROM knowledge_fts JOIN knowledge_chunks c ON c.id=knowledge_fts.chunkId JOIN knowledge_documents d ON d.id=c.documentId WHERE knowledge_fts MATCH ? AND c.dotId=? AND knowledge_fts.dotId=? AND d.dotId=? AND d.status='ready' ORDER BY score LIMIT 4`,
      )
      .all(match, dotId, dotId, dotId) as unknown as KnowledgeHit[];
    if (hits.length)
      this.db
        .prepare(
          'INSERT INTO knowledge_retrievals(dotId,threadId,runId,chunkIds,createdAt) VALUES (?,?,?,?,?)',
        )
        .run(
          dotId,
          threadId,
          runId,
          JSON.stringify(hits.map((hit) => hit.chunkId)),
          Date.now(),
        );
    return hits;
  }
}
export function toolPermission(name: string): DotTool | null {
  if (name === 'search_web') return 'web';
  if (name === 'read_public_page') return 'browser';
  if (
    [
      'list_authorized_spaces',
      'list_space_pages',
      'read_space_page',
      'review_space_page',
    ].includes(name)
  )
    return 'spaces_read';
  if (['create_space_page', 'edit_space_page'].includes(name))
    return 'spaces_write';
  if (name === 'computer_exec') return 'computer_execute';
  if (
    [
      'computer_files_write',
      'computer_click',
      'computer_type',
      'computer_key',
      'computer_scroll',
      'computer_navigate',
    ].includes(name)
  )
    return 'computer_write';
  if (name.startsWith('computer_')) return 'computer_read';
  return null;
}
