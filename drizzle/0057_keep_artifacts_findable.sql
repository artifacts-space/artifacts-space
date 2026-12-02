-- #219: no artifact may end up where no signed-in person can find it when
-- its author's account or its team is deleted. No code deletes either today,
-- so these triggers hold the owner's decisions (18 Nov 2026) for whoever
-- builds those paths: they run on every delete, from any code, and cannot be
-- skipped. docs/agents/workspaces-and-teams.md ("When an author and a home
-- come apart") is the rule; home-after-deletion.db.test.ts holds it.
-- Additive: two functions and two triggers. The old code deletes a user only
-- in removeAgent, which hands over first, so it runs as before.

-- A stored team role's rank, the SQL twin of parseTeamRole and the order of
-- pickTransferOwner (src/lib/sharing/transfer-rules.ts): owner 0, admin 1,
-- anything else 2. Better Auth may store a comma-separated list; the highest
-- known role wins.
CREATE OR REPLACE FUNCTION team_role_rank(role text) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT coalesce(min(CASE btrim(part) WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 END), 2)
  FROM unnest(string_to_array(role, ',')) AS part
$$;
--> statement-breakpoint
-- Who takes over in a team when `leaving` goes: the longest-standing owner,
-- else the longest-standing admin, among the people (never an agent) still in
-- it, as heirAfterLeaving does (home-after-deletion.db.test.ts keeps the two in
-- step). Null when there is nobody. A user row deleted earlier in the same
-- statement is already invisible here, so it is never chosen.
CREATE OR REPLACE FUNCTION team_heir(p_team_id text, p_leaving text) RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT heir_member.user_id
  FROM team_member heir_member
  JOIN "user" heir ON heir.id = heir_member.user_id
  LEFT JOIN agent heir_agent ON heir_agent.user_id = heir_member.user_id
  WHERE heir_member.team_id = p_team_id
    AND heir_member.user_id IS DISTINCT FROM p_leaving
    AND heir_agent.user_id IS NULL
    AND team_role_rank(heir_member.role) < 2
  ORDER BY team_role_rank(heir_member.role), heir_member.created_at, heir_member.user_id
  LIMIT 1
$$;
--> statement-breakpoint
-- Rule 1, an account is deleted: before the row goes (artifact.user_id
-- cascades), every artifact whose home is a shared team (any level but
-- private) goes to that team's heir, as a departure does, with "Show in search
-- engines" off; the agents the person added go to the heir of the agent's team
-- with their tokens revoked, as reconcileTeamAgents does. The account's own
-- Personal artifacts go with it. The person is not kept as first author: the
-- account and its name are gone (original_author_id sets null on delete), and
-- an earlier first author is kept.
-- With no owner or admin left to take them, the delete is refused
-- (restrict_violation), as the last owner may not leave: deleting the
-- artifacts would lose the team's work, and handing them to a plain member
-- would make an owner nobody chose. The deletion path first makes someone an
-- owner, or deletes the team (rule 4 returns its artifacts to their authors).
-- A shared team always keeps an owner (0035), so this is the account of its
-- only owner, which team_member_keeps_an_owner refuses too; refusing here
-- first says so before any row moves, in the same words, which
-- actionErrorMessage already shows.
CREATE OR REPLACE FUNCTION user_hand_over_before_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  home_team text;
  owned record;
  heir text;
BEGIN
  -- Lock every shared team this account is in, has artifacts in, or added an
  -- agent to, in id order, as team_member_keeps_an_owner (0035) locks a team
  -- before an owner change. A second deletion or owner change in the same
  -- team then waits for this one, and its heir is read from what this one
  -- left, never from a membership being deleted beside it (which named an
  -- heir whose account was going, and failed on its foreign key). Each later
  -- statement here reads a fresh snapshot, so it sees what the wait let in.
  PERFORM 1
  FROM team touched
  WHERE NOT touched.personal AND touched.id IN (
    SELECT joined.team_id FROM team_member joined WHERE joined.user_id = OLD.id
    UNION SELECT written.team_id FROM artifact written WHERE written.user_id = OLD.id AND written.team_id IS NOT NULL
    UNION SELECT added.team_id FROM agent added WHERE added.owner_id = OLD.id
  )
  ORDER BY touched.id
  FOR NO KEY UPDATE OF touched;

  FOR home_team IN
    SELECT DISTINCT home.id
    FROM artifact own
    JOIN team home ON home.id = own.team_id
    WHERE own.user_id = OLD.id AND own.visibility <> 'private' AND NOT home.personal
  LOOP
    heir := team_heir(home_team, OLD.id);
    IF heir IS NULL THEN
      RAISE EXCEPTION 'A team always keeps at least one owner.'
        USING ERRCODE = 'restrict_violation',
          DETAIL = format('Account %s has artifacts in team %s and nobody is left there to take them.', OLD.id, home_team),
          HINT = 'Make another member an owner, or delete the team first. See docs/agents/workspaces-and-teams.md.';
    END IF;
    UPDATE artifact SET user_id = heir, show_in_search = false
    WHERE user_id = OLD.id AND team_id = home_team AND visibility <> 'private';
  END LOOP;

  FOR owned IN SELECT added.user_id, added.team_id FROM agent added WHERE added.owner_id = OLD.id LOOP
    heir := team_heir(owned.team_id, OLD.id);
    IF heir IS NULL THEN
      RAISE EXCEPTION 'A team always keeps at least one owner.'
        USING ERRCODE = 'restrict_violation',
          DETAIL = format('Account %s added an agent to team %s and nobody is left there to take it.', OLD.id, owned.team_id),
          HINT = 'Make another member an owner, remove the agent, or delete the team first. See docs/agents/workspaces-and-teams.md.';
    END IF;
    UPDATE api_token SET revoked_at = now() WHERE user_id = owned.user_id AND revoked_at IS NULL;
    UPDATE agent SET owner_id = heir, handed_over_at = now() WHERE user_id = owned.user_id;
  END LOOP;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER user_hand_over_before_delete
BEFORE DELETE ON "user"
FOR EACH ROW
EXECUTE FUNCTION user_hand_over_before_delete();
--> statement-breakpoint
-- Rule 4, a team is deleted: every artifact whose team it was returns to its
-- author's Personal as private (team_id null, no approved version, "Show in
-- search engines" off; comments and tags kept, as a move to Personal keeps
-- them). Its projects go with the team (project.team_id cascades), so these
-- artifacts have no project. The team's agents end with it (agent.team_id
-- cascades; their user rows stay): their tokens are revoked, so a token never
-- outlives its agent, and their artifacts go to the person who added each
-- agent, else the team's heir, with the agent kept as first author, as
-- removeAgent hands them over. With nobody to take an agent's artifacts the
-- delete is refused (restrict_violation).
CREATE OR REPLACE FUNCTION team_return_artifacts_before_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  worker record;
  keeper text;
BEGIN
  FOR worker IN SELECT member_agent.user_id, member_agent.owner_id FROM agent member_agent WHERE member_agent.team_id = OLD.id LOOP
    UPDATE api_token SET revoked_at = now() WHERE user_id = worker.user_id AND revoked_at IS NULL;
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM artifact work WHERE work.user_id = worker.user_id);
    SELECT person.id INTO keeper
    FROM "user" person
    LEFT JOIN agent person_agent ON person_agent.user_id = person.id
    WHERE person.id = worker.owner_id AND person_agent.user_id IS NULL;
    keeper := coalesce(keeper, team_heir(OLD.id, NULL));
    IF keeper IS NULL THEN
      RAISE EXCEPTION 'Team % has an agent with artifacts and nobody to take them.', OLD.id
        USING ERRCODE = 'restrict_violation',
          HINT = 'Remove the agent first. See docs/agents/workspaces-and-teams.md.';
    END IF;
    UPDATE artifact
    SET user_id = keeper, original_author_id = coalesce(original_author_id, worker.user_id), show_in_search = false
    WHERE user_id = worker.user_id;
  END LOOP;

  UPDATE artifact
  SET visibility = 'private', team_id = NULL, approved_version_id = NULL, show_in_search = false
  WHERE team_id = OLD.id;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER team_return_artifacts_before_delete
BEFORE DELETE ON team
FOR EACH ROW
EXECUTE FUNCTION team_return_artifacts_before_delete();
