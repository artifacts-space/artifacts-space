import { readFileSync } from "node:fs";

import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import * as confirmationSchema from "@/db/confirmation-schema";
import * as connectionSchema from "@/db/connection-schema";
import * as editLeaseSchema from "@/db/edit-lease-schema";
import * as fileCopySchema from "@/db/file-copy-schema";
import * as frameCaptureSchema from "@/db/frame-capture-schema";
import * as notificationSchema from "@/db/notification-schema";
import * as oauthSchema from "@/db/oauth-schema";
import * as rolesSchema from "@/db/roles-schema";
import * as appSchema from "@/db/schema";
import * as teamWelcomeSchema from "@/db/team-welcome-schema";
import * as viewsSchema from "@/db/views-schema";

import { confirmationCondition, keptOnConfirmation, revocationStatements, revokedOnConfirmation, unclassifiedUserColumns } from "./unproven-access-rules";

const modules: readonly Record<string, unknown>[] = [appSchema, confirmationSchema, connectionSchema, editLeaseSchema, fileCopySchema, frameCaptureSchema, notificationSchema, oauthSchema, rolesSchema, teamWelcomeSchema, viewsSchema];

/** Every `table.column` in the schema with a foreign key to `"user"`. */
function userColumns(): string[] {
  const found = new Set<string>();
  const values: unknown[] = modules.flatMap((module) => Object.values(module));
  for (const value of values) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    for (const key of config.foreignKeys) {
      const reference = key.reference();
      if (getTableConfig(reference.foreignTable).name !== "user") continue;
      for (const column of reference.columns) found.add(`${config.name}.${column.name}`);
    }
  }
  return [...found].sort();
}

const migration = readFileSync(new URL("../../../drizzle/0057_revoke_unproven_access.sql", import.meta.url), "utf8").replace(/\s+/g, " ");

describe("unproven access rules", () => {
  it("should classify every column that points at a user as revoked or kept when the schema changes", () => {
    const columns = userColumns();

    expect(columns.length).toBeGreaterThan(30);
    expect(unclassifiedUserColumns(columns)).toEqual([]);
  });

  it("should name only columns that exist when a table or column is renamed", () => {
    const columns = new Set(userColumns());
    const named = [...Object.keys(keptOnConfirmation), ...revokedOnConfirmation.map((grant) => grant.column)].filter((column) => column !== "verification.value");

    expect(named.filter((column) => !columns.has(column))).toEqual([]);
  });

  it("should list a column as an unclassified one when no rule names it", () => {
    expect(unclassifiedUserColumns(["session.user_id", "artifact.user_id", "new_grant.user_id"])).toEqual(["new_grant.user_id"]);
  });

  it("should revoke every credential and grant a person could make before the address was proved", () => {
    const revoked = revokedOnConfirmation.map((grant) => grant.column);

    for (const column of ["session.user_id", "api_token.user_id", "agent.owner_id", "oauth_access_token.user_id", "oauth_refresh_token.user_id", "oauth_consent.user_id", "oauth_client.user_id", "mcp_connection.user_id", "push_subscription.user_id", "team_invitation.inviter_id", "verification.value"]) {
      expect(revoked, column).toContain(column);
      expect(Object.hasOwn(keptOnConfirmation, column), column).toBe(false);
    }
  });

  it("should hold the trigger's condition and every statement word for word when the migration is read", () => {
    expect(migration).toContain(`WHEN (${confirmationCondition})`);
    expect(migration).toContain("AFTER UPDATE OF email_verified ON \"user\"");
    for (const statement of revocationStatements()) expect(migration, statement).toContain(`${statement};`);
  });

  it("should run no statement in the migration that the rules do not list", () => {
    const body = /BEGIN (.*) RETURN NULL; END/.exec(migration)?.[1] ?? "";
    const statements = body.split(";").map((part) => part.trim()).filter(Boolean);

    expect(statements).toEqual(revocationStatements());
  });
});
