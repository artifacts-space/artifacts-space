import { Pool } from "pg";

import { localDatabaseEnabled, localDatabaseSkipReason } from "./local-db";

/**
 * Database helpers for the confirmed-address checks (confirm-address-db.spec.ts).
 * Local throwaway database only, like local-db.ts.
 */

let pool: Pool | null = null;

function db(): Pool {
  if (!localDatabaseEnabled()) throw new Error(localDatabaseSkipReason);
  pool ??= new Pool({ connectionString: process.env.DATABASE_URL });
  return pool;
}

/**
 * Clears the sign-in link limits (per inbox and per network), so the
 * confirmation button can send a link in each run and each project; the
 * limits allow one link a minute per inbox and two per network.
 */
export async function clearSignInLinkLimits(): Promise<void> {
  await db().query(`delete from rate_limit_bucket where key like 'magicLinkBy%'`);
}

/** Deletes a person's API tokens with this name, which a test made. */
export async function deleteTokensNamed(userId: string, name: string): Promise<void> {
  await db().query(`delete from api_token where user_id = $1 and name = $2`, [userId, name]);
}

/** How many API tokens with this name a person holds. */
export async function countTokensNamed(userId: string, name: string): Promise<number> {
  const result = await db().query<{ count: string }>(`select count(*) as count from api_token where user_id = $1 and name = $2`, [userId, name]);
  return Number(result.rows[0]?.count ?? 0);
}

/** How many approvals and codes a person holds for one app. */
export async function grantsForApp(userId: string, clientId: string): Promise<{ consents: number; codes: number }> {
  const consents = await db().query<{ count: string }>(`select count(*) as count from oauth_consent where user_id = $1 and client_id = $2`, [userId, clientId]);
  const codes = await db().query<{ count: string }>(`select count(*) as count from verification where value like '%"type":"authorization_code"%' and value like $1 and value like $2`, [`%"userId":"${userId}"%`, `%"client_id":"${clientId}"%`]);
  return { consents: Number(consents.rows[0]?.count ?? 0), codes: Number(codes.rows[0]?.count ?? 0) };
}

/** Deletes the authorization codes issued to these apps, which the test approved. */
export async function deleteCodesForApps(clientIds: readonly string[]): Promise<void> {
  for (const clientId of clientIds) {
    await db().query(`delete from verification where value like '%"type":"authorization_code"%' and value like $1`, [`%"client_id":"${clientId}"%`]);
  }
}

/** Closes the pool. */
export async function closeConfirmAddressDb(): Promise<void> {
  await pool?.end();
  pool = null;
}
