import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { describe, expect, it } from "vitest";

import { fakeDatabaseUrl } from "@/test/fake-database-url";

import { pendingInvitationsQuery, viewerInvitationsQuery } from "./queries";

/*
 * The invitations a signed-in person is shown name a team and its inviter,
 * so this reads the SQL itself (AGENTS.md tripwire): only the viewer's own
 * address, only open invitations, and the membership join tied to the
 * viewer and the invitation's team, never a column compared with itself.
 */

const db = drizzle({ client: neon(fakeDatabaseUrl()) });
const selfCompare = /"(\w+)" = "\1"(?!\.)/;

describe("viewerInvitationsQuery", () => {
  it("should read only open invitations addressed to the viewer's inbox, by its mailbox key", () => {
    const { sql, params } = viewerInvitationsQuery(db, { id: "user-1", email: "Kim@Example.com" }).toSQL();
    expect(sql).toMatch(/"team_invitation"\."mailbox_key" = \$\d+/);
    expect(sql).toMatch(/"team_invitation"\."status" = \$\d+/);
    expect(sql).toMatch(/"team_invitation"\."expires_at" > \$\d+/);
    expect(params).toEqual(expect.arrayContaining(["kim@example.com", "pending"]));
    expect(params).not.toContain("Kim@Example.com");
  });

  it("should match Gmail spellings of one inbox through the key, and never compare the key column with itself", () => {
    const { sql, params } = viewerInvitationsQuery(db, { id: "user-1", email: "Kim.Smith+work@googlemail.com" }).toSQL();
    expect(params).toContain("kimsmith@gmail.com");
    expect(sql).not.toMatch(selfCompare);
  });

  it("should leave out teams the viewer is in with a join on their own membership row", () => {
    const { sql, params } = viewerInvitationsQuery(db, { id: "user-1", email: "kim@example.com" }).toSQL();
    expect(sql).toContain('left join "team_member" on ("team_member"."team_id" = "team_invitation"."team_id" and "team_member"."user_id" = $');
    expect(sql).toContain('"team_member"."id" is null');
    expect(params).toContain("user-1");
    expect(sql).not.toMatch(/exists/i);
    expect(sql).not.toMatch(selfCompare);
  });
});

describe("pendingInvitationsQuery", () => {
  it("should read only pending invitations of the teams asked for, with no subquery, when it lists several teams", () => {
    const { sql, params } = pendingInvitationsQuery(db, ["team-1", "team-2"], new Date(0)).toSQL();
    expect(sql).toMatch(/"team_id" in \(\$\d+, \$\d+\)/);
    expect(sql).toMatch(/"status" = \$\d+/);
    expect(sql).toMatch(/"expires_at" > \$\d+/);
    expect(params).toEqual(expect.arrayContaining(["team-1", "team-2", "pending"]));
    expect(sql).not.toMatch(/exists|\(select/i);
    expect(sql).not.toMatch(selfCompare);
  });
});
