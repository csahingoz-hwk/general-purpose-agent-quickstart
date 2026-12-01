import type { InferSelectModel } from "drizzle-orm";
import {
  boolean,
  foreignKey,
  json,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { HomeLocation } from "../temporal";

export const user = pgTable("User", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  email: varchar("email", { length: 64 }).notNull(),
  password: varchar("password", { length: 64 }),
  name: text("name"),
  emailVerified: boolean("emailVerified").notNull().default(false),
  image: text("image"),
  isAnonymous: boolean("isAnonymous").notNull().default(false),
  telegramChatId: varchar("telegramChatId", { length: 64 }).unique(),
  telegramLinkToken: varchar("telegramLinkToken", { length: 32 }).unique(),
  telegramLinkTokenExpiresAt: timestamp("telegramLinkTokenExpiresAt", {
    withTimezone: true,
  }),
  soul: text("soul"),
  homeLocation: jsonb("homeLocation").$type<HomeLocation>(),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  updatedAt: timestamp("updatedAt").notNull().defaultNow(),
});

export type User = InferSelectModel<typeof user>;

export const chat = pgTable("Chat", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  createdAt: timestamp("createdAt").notNull(),
  title: text("title").notNull(),
  userId: uuid("userId")
    .notNull()
    .references(() => user.id),
  visibility: varchar("visibility", { enum: ["public", "private"] })
    .notNull()
    .default("private"),
  // Phase 3: per-chat model choice (catalogue id, "auto" or null = owner
  // default), effort, and the bot this chat talks to.
  modelId: varchar("modelId", { length: 64 }),
  effort: varchar("effort", { length: 16 }),
  botSlug: varchar("botSlug", { length: 80 }),
});

export type Chat = InferSelectModel<typeof chat>;

export const message = pgTable("Message_v2", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  chatId: uuid("chatId")
    .notNull()
    .references(() => chat.id),
  role: varchar("role").notNull(),
  parts: json("parts").notNull(),
  attachments: json("attachments").notNull(),
  createdAt: timestamp("createdAt").notNull(),
});

export type DBMessage = InferSelectModel<typeof message>;

export const vote = pgTable(
  "Vote_v2",
  {
    chatId: uuid("chatId")
      .notNull()
      .references(() => chat.id),
    messageId: uuid("messageId")
      .notNull()
      .references(() => message.id),
    isUpvoted: boolean("isUpvoted").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.chatId, table.messageId] }),
  })
);

export type Vote = InferSelectModel<typeof vote>;

export const document = pgTable(
  "Document",
  {
    id: uuid("id").notNull().defaultRandom(),
    createdAt: timestamp("createdAt").notNull(),
    title: text("title").notNull(),
    content: text("content"),
    kind: varchar("text", { enum: ["text", "code", "image", "sheet", "html"] })
      .notNull()
      .default("text"),
    userId: uuid("userId")
      .notNull()
      .references(() => user.id),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.id, table.createdAt] }),
  })
);

export type Document = InferSelectModel<typeof document>;

export const suggestion = pgTable(
  "Suggestion",
  {
    id: uuid("id").notNull().defaultRandom(),
    documentId: uuid("documentId").notNull(),
    documentCreatedAt: timestamp("documentCreatedAt").notNull(),
    originalText: text("originalText").notNull(),
    suggestedText: text("suggestedText").notNull(),
    description: text("description"),
    isResolved: boolean("isResolved").notNull().default(false),
    userId: uuid("userId")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("createdAt").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.id] }),
    documentRef: foreignKey({
      columns: [table.documentId, table.documentCreatedAt],
      foreignColumns: [document.id, document.createdAt],
    }),
  })
);

export type Suggestion = InferSelectModel<typeof suggestion>;

export const cronJob = pgTable("CronJob", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  userId: uuid("userId")
    .notNull()
    .references(() => user.id),
  cronExpression: varchar("cronExpression", { length: 64 }).notNull(),
  timezone: varchar("timezone", { length: 64 }).notNull().default("UTC"),
  prompt: text("prompt").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  nextRunAt: timestamp("nextRunAt", { withTimezone: true }).notNull(),
  lastRunAt: timestamp("lastRunAt", { withTimezone: true }),
  lastError: text("lastError"),
  lastOutput: text("lastOutput"),
  createdAt: timestamp("createdAt", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // Phase 2: routine runs go through the durable executor.
  modelId: varchar("modelId", { length: 64 }),
  effort: varchar("effort", { length: 16 }),
  botSlug: varchar("botSlug", { length: 80 }),
  lastRunTaskId: uuid("lastRunTaskId"),
});

export type CronJob = InferSelectModel<typeof cronJob>;

export const telegramTurn = pgTable("TelegramTurn", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  telegramChatId: varchar("telegramChatId", { length: 64 }).notNull(),
  role: varchar("role", { enum: ["user", "assistant"] }).notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type TelegramTurn = InferSelectModel<typeof telegramTurn>;

export const stream = pgTable(
  "Stream",
  {
    id: uuid("id").notNull().defaultRandom(),
    chatId: uuid("chatId").notNull(),
    createdAt: timestamp("createdAt").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.id] }),
    chatRef: foreignKey({
      columns: [table.chatId],
      foreignColumns: [chat.id],
    }),
  })
);

export type Stream = InferSelectModel<typeof stream>;

/**
 * Phase 4 (REDESIGN_PLAN §4.4, §6.3): one approval object, many surfaces.
 * Migration 0011. `sealed` is server-only (vault staging) and never returned.
 */
export const approval = pgTable("Approval", {
  id: uuid("id").primaryKey().notNull(),
  userId: uuid("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  class: varchar("class", { length: 24 }).notNull(),
  toolName: varchar("toolName", { length: 80 }).notNull(),
  actionDigest: varchar("actionDigest", { length: 64 }).notNull(),
  summary: varchar("summary", { length: 500 }).notNull(),
  preview: jsonb("preview").notNull().default({}),
  origin: varchar("origin", { length: 16 }).notNull(),
  originId: varchar("originId", { length: 160 }).notNull(),
  toolCallId: varchar("toolCallId", { length: 160 }),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  expiresAt: timestamp("expiresAt", { withTimezone: true }),
  decidedVia: varchar("decidedVia", { length: 16 }),
  decidedAt: timestamp("decidedAt", { withTimezone: true }),
  executedAt: timestamp("executedAt", { withTimezone: true }),
  supersededById: uuid("supersededById"),
  sealed: text("sealed"),
  createdAt: timestamp("createdAt", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type Approval = InferSelectModel<typeof approval>;

/** Phase 4: one row per use of a stored secret — never the value. */
export const vaultUseLog = pgTable("VaultUseLog", {
  id: uuid("id").primaryKey().notNull(),
  userId: uuid("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  secretName: varchar("secretName", { length: 120 }).notNull(),
  tool: varchar("tool", { length: 80 }).notNull(),
  taskId: varchar("taskId", { length: 64 }),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export type VaultUseLog = InferSelectModel<typeof vaultUseLog>;
