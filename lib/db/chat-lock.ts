import postgres from "postgres";

type LockClient = ReturnType<typeof postgres>;

/** Warm single-connection clients kept per URL between back-to-back turns. */
const MAX_IDLE_CLIENTS_PER_URL = 4;
const idleClients = new Map<string, LockClient[]>();
const allClients = new Set<LockClient>();

/**
 * One client = one backend session (`max: 1`), so `pg_try_advisory_lock` and
 * `pg_advisory_unlock` always run on the same session.
 *
 * Do NOT use `pool.reserve()` here. postgres@3.4.5 opens a reserved
 * connection with `initial = true`; if that connect fails (database down,
 * restarted, connection refused, too many clients) its error path calls
 * `true.origin.replace(...)`, throws `TypeError: Cannot read properties of
 * undefined (reading 'replace')` as an uncaughtException, never clears
 * `initial`, and reconnects in a tight loop forever while the reserve promise
 * never settles (thousands of TypeErrors per second, hung chat turns). A
 * normal tagged query on a `max: 1` client goes through the regular connect
 * path, so a connect failure simply rejects that query.
 */
function takeClient(url: string): LockClient {
  const key = url.trim();
  const idle = idleClients.get(key);
  const existing = idle?.pop();
  if (existing) {
    return existing;
  }
  const client = postgres(key, {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    // Short idle_timeout keeps warm sessions across back-to-back chat turns
    // while allowing CLI test processes (`node --test`) to exit promptly.
    idle_timeout: 3,
  });
  allClients.add(client);
  return client;
}

function returnClient(url: string, client: LockClient) {
  const key = url.trim();
  const idle = idleClients.get(key) ?? [];
  if (idle.length < MAX_IDLE_CLIENTS_PER_URL) {
    idle.push(client);
    idleClients.set(key, idle);
    return;
  }
  discardClient(client);
}

function discardClient(client: LockClient) {
  allClients.delete(client);
  client.end({ timeout: 1 }).catch(() => null);
}

export async function closeChatLockPoolsForTests(): Promise<void> {
  const clients = [...allClients];
  allClients.clear();
  idleClients.clear();
  await Promise.all(
    clients.map((client) => client.end({ timeout: 1 }).catch(() => null))
  );
}

/**
 * A session advisory lock MUST use a dedicated PostgreSQL session: each lock
 * holds its own single-connection client until release, and the warm client
 * is reused for later turns.
 */
export async function acquireChatLock(
  chatId: string,
  url = process.env.POSTGRES_URL_NON_POOLING ??
    process.env.DATABASE_URL_UNPOOLED
): Promise<(() => Promise<void>) | null> {
  if (!url?.trim()) {
    throw new Error(
      "Direct database connection required for chat coordination"
    );
  }
  const session = takeClient(url);
  let acquired = false;
  try {
    const [row] =
      await session`SELECT pg_try_advisory_lock(hashtextextended(${chatId}, 0)) AS acquired`;
    acquired = Boolean(row?.acquired);
  } catch (error) {
    // Connection-level failure: never reuse this client.
    discardClient(session);
    throw error;
  }
  if (!acquired) {
    returnClient(url, session);
    return null;
  }
  let released = false;
  return async () => {
    if (released) {
      return;
    }
    released = true;
    try {
      await session`SELECT pg_advisory_unlock(hashtextextended(${chatId}, 0))`;
      returnClient(url, session);
    } catch (error) {
      // A dropped session already released its advisory lock server-side.
      discardClient(session);
      throw error;
    }
  };
}
