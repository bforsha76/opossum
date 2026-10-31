import type { PoolClient } from "pg";
import { db } from "./db";

/**
 * Executes multiple database operations inside one transaction.
 *
 * All operations commit together when successful.
 * If an operation fails, the transaction is rolled back.
 */
export async function withTransaction<T>(
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const result = await operation(client);

    await client.query("COMMIT");

    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error(
        "Opossum transaction rollback failed:",
        rollbackError
      );
    }

    throw error;
  } finally {
    client.release();
  }
}