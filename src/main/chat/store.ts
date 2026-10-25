import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import type { ChatMessage, ConversationSummary } from "../../shared/contracts.ts";

// 会话与消息保存在 userData 的 SQLite（Node 内置 node:sqlite，无原生编译）。
// 图片以 data URL 形式内联在消息里，单用户场景下体积可接受。
export class ChatStore {
  private db: DatabaseSync;

  constructor(directory: string) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path.join(directory, "chat.db"));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        images TEXT NOT NULL DEFAULT '[]',
        model TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS messages_conversation
        ON messages(conversation_id, created_at);
    `);
  }

  close(): void {
    this.db.close();
  }

  list(): ConversationSummary[] {
    return (
      this.db
        .prepare(
          "SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC",
        )
        .all() as Array<{
        id: string;
        title: string;
        created_at: number;
        updated_at: number;
      }>
    ).map((row) => ({
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  create(title: string): ConversationSummary {
    const now = Date.now();
    const conversation: ConversationSummary = {
      id: randomUUID(),
      title,
      createdAt: now,
      updatedAt: now,
    };
    this.db
      .prepare(
        "INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
      )
      .run(conversation.id, conversation.title, now, now);
    return conversation;
  }

  exists(id: string): boolean {
    return Boolean(
      this.db
        .prepare("SELECT 1 FROM conversations WHERE id = ?")
        .get(id),
    );
  }

  rename(id: string, title: string): void {
    this.db
      .prepare(
        "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
      )
      .run(title, Date.now(), id);
  }

  delete(id: string): void {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(id);
      this.db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  messages(conversationId: string): ChatMessage[] {
    const rows = this.db
      .prepare(
        "SELECT id, role, content, images, model, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid",
      )
      .all(conversationId) as Array<{
      id: string;
      role: string;
      content: string;
      images: string;
      model: string;
      created_at: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      role: row.role === "assistant" ? "assistant" : "user",
      content: row.content,
      images: JSON.parse(row.images) as string[],
      model: row.model,
      createdAt: row.created_at,
    }));
  }

  append(
    conversationId: string,
    message: {
      role: "user" | "assistant";
      content: string;
      images?: string[];
      model?: string;
    },
  ): ChatMessage {
    const stored: ChatMessage = {
      id: randomUUID(),
      role: message.role,
      content: message.content,
      images: message.images ?? [],
      model: message.model ?? "",
      createdAt: Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO messages (id, conversation_id, role, content, images, model, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stored.id,
        conversationId,
        stored.role,
        stored.content,
        JSON.stringify(stored.images),
        stored.model,
        stored.createdAt,
      );
    this.db
      .prepare("UPDATE conversations SET updated_at = ? WHERE id = ?")
      .run(stored.createdAt, conversationId);
    return stored;
  }
}
