import { eq } from "drizzle-orm";

import { getDb } from "@/db";
import { user } from "@/db/schema";
import type { AddressState } from "@/lib/auth/confirmed-address-rules";

/**
 * Whether an account's address is confirmed, from the database: never the
 * session cookie, which keeps the user for five minutes. Null when there is
 * no such account. The guard's one query (confirmed-address.ts).
 */
export async function addressStateOf(userId: string): Promise<AddressState | null> {
  const [row] = await getDb().select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, userId)).limit(1);
  return row ?? null;
}
