# Workspaces, homes, projects, and harnesses

Part of the agent and contributor guide, [AGENTS.md](../../AGENTS.md), whose
rules apply here too. Read this before you change workspace lists, moving artifacts between Personal and teams, leaving a team, team invitations, the sidebar's projects, or agent harness labels.

## Workspaces and an artifact's home

Decided by the owner on 16 Nov 2026: "if i move it to team - it should no
longer be in personal." Every artifact has one home: the shared team it is
shared through (team, link, or public), else its author's Personal
workspace (`artifactHomeScope` in `src/lib/projects/rules.ts`). A link or
public artifact approved by the personal team stays Personal.

- Places are exclusive. A workspace's lists, counts, search, and filters
  hold only the artifacts whose home it is. One condition says so in SQL
  (`scopeCondition` in `src/lib/artifact-list-scope.ts`: `personal` is what
  the viewer wrote, less what is shared through one of their shared teams;
  `team` is what is shared through that team) and one pure rule in the
  browser (`listedInWorkspace` in `src/lib/sharing/home-move-rules.ts`).
  Every new list or count of a workspace uses them. `artifact-list-scope.test.ts`
  reads the SQL, and `artifact-list-scope.db.test.ts` checks that each
  artifact a person wrote is in exactly one workspace.
- `mine` is for agents only: MCP `artifacts_list` with scope "mine" lists
  everything the caller wrote, in every workspace. Do not use it for a web
  list.
- An artifact shared through a team its author is no longer in stays in
  the author's Personal list, so it is never in no list. Leaving a team
  hands such artifacts to the team's longest-standing owner
  (`src/lib/sharing/transfer.ts`), so this is only a row left behind. What
  happens when an author and a home come apart is decided: see the next
  section.
- Views may cross the line; places may not. The one row that can be from
  another workspace is an artifact a link opened here: it names its
  workspace ("In Design", `elsewhereName`), and it is never counted.
- The verb matches. Sharing with a team is a move, so the Share dialog
  says "Move to <team>" on the picker and the button, says what the
  artifact leaves, and says "Ask to move to <team>" while the team's rule
  needs an approval; private reads as the move back. Link and public keep
  the word share. The words are pure functions in `home-move-rules.ts`;
  MCP descriptions for `visibility: "team"` say the same.
- Nothing seems to vanish. After a move the workspace's toast says where
  the artifact went, with "Open in <team>" and, where putting the sharing
  back applies at once, Undo (`useHomeMoves` in
  `src/components/app/home-moves.tsx`). A request that waits moves
  nothing and gets no Undo. Undo saves the old sharing through the same
  action, so the server decides again.
- A row's menu in the sidebar moves too (the owner, 30 Nov 2026: "need way
  to move artifact to team from here"). Under the projects, "Move to team"
  lists Personal and the viewer's shared teams, with the home checked, and
  says "Needs approval first" where the team's rule makes the move wait
  (`HomeMoveSubmenu` in `src/components/app/home-move-menu.tsx`). It is
  only for whoever may change who reads the artifact (`mayMoveHome`, which
  is `canShareArtifact`), and only when the viewer is in a shared team. It
  saves through the Share dialog's action, never a second move path, and
  says what happened with the same toast (`announceShareSave` in
  `share-announce.ts`). What it saves is `homeMoveChoice` in
  `src/lib/sharing/home-move-menu-rules.ts`: it keeps who can read the
  artifact where it can. A private or team artifact is shared with the
  team it moves to, and turns private when it moves back to Personal; a
  link or public one keeps its level, with the new home's team (the
  personal team for Personal) as its approver, so a move never takes a
  page offline. The Share dialog is still where the level changes. The
  row's menu is named "Options" (it was "Move" until it also took "Copy
  link", its first item, on 2 Dec 2026): it copies the artifact's link
  without opening the artifact.
  The move keeps the comments setting where the server lets it apply with
  the move; only "anyone signed in" that would wait for an approval in a
  shared team becomes "team members". A kept setting can still mean other
  people ("team" is only the author in Personal, the team's members in a
  team), so the toast says who can read and write the comments whenever
  that changed (`commentsNote`, read from the server's answer). For an
  agent's artifact the menu offers only what the server takes: Personal
  and the agent's team (`agentAllowsChoice` mirrors `teamForAgentArtifact`;
  the DTO's `agentTeamId` names that team).
- `e2e/workspace-home.spec.ts` runs the move, Open in, Undo, the approval
  case, and the row's label on `/dev/workspace?scopes=1`, whose sharing is
  an in-memory stand-in (`src/components/dev/fixture-sharing.ts`).
  `e2e/workspace-row-move.spec.ts` runs the row menu's move the same way,
  with its axe scans and menu tree.

## When an author and a home come apart

Decided by the owner on 18 Nov 2026 (#219). "Their artifacts in a team" are
the rows `homeInTeamCondition` (`src/lib/sharing/transfer.ts`) matches: the
team is the home (any visibility but private) and the person is the author.
These four outcomes are the rule. Rules 1 and 4 are held by the database
itself (`drizzle/0057_keep_artifacts_findable.sql`): a trigger runs on every
delete of a `user` or `team` row, from any code, so a deletion path built
later cannot skip them.

1. **An account is deleted:** its artifacts whose home is a shared team go
   to that team first, by the same rule as leaving (2), before the account's
   rows are deleted (`user_hand_over_before_delete`, a BEFORE DELETE
   trigger on `user`; `artifact.user_id` still cascades for everything
   else). The new owner is `team_heir`, the SQL twin of `heirAfterLeaving`
   (`team-heir.db.test.ts` holds them equal). The level and team stay;
   "Show in search engines" turns off, as in a hand-over. The person is not
   kept as first author: the account and its name are gone
   (`original_author_id` sets null), and an earlier first author stays. The
   agents the person added go to the heir of each agent's team with their
   tokens revoked, as `reconcileTeamAgents` does on leaving, so their
   private work stays findable. The account's own Personal artifacts go
   with it. The trigger first locks each shared team the account is in, has
   artifacts in, or added an agent to (in id order, as
   `team_member_keeps_an_owner` does), so two owners deleted at once, or a
   deletion beside an owner change, take turns and the second reads the
   heir from what the first left (`home-after-deletion-race.db.test.ts`).
   - **Nobody to take them** (the person is the team's only owner and
     admin, or its only member): the delete is refused with
     `restrict_violation` (SQLSTATE 23001) and the words "A team always
     keeps at least one owner.", which `actionErrorMessage` already shows,
     as the last owner may not leave (`leaveProblem`). A shared team always
     keeps an owner (`team_member_keeps_an_owner`, 0035), which would refuse
     this account's deletion later in the same statement anyway; this
     refusal comes first, before any row moves. Deleting the artifacts
     would lose the team's work, and handing them to a plain member would
     make an owner nobody chose. An account deletion path first makes
     someone else an owner, or deletes the team (4 returns its artifacts to
     their authors, then the account's go with it). The same refusal holds
     for an agent the person added to such a team.
   - A deletion path should still run the leave flow first (memberships,
     then `reconcileAfterDeparture`), so the app's caches and notices
     follow; the trigger is the floor, not the flow.
2. **Leaving a team, or being removed:** the team's longest-standing owner
   takes the person's artifacts there, with the person kept as the first
   author (`reconcileTeamArtifacts`, run after every departure by
   `reconcileAfterDeparture`). Who that is comes from one rule,
   `heirAfterLeaving` in `transfer-rules.ts` (`pickTransferOwner` over the
   members who stay); any screen that names the new owner uses it, never a
   copy.
3. **Before leaving:** the person sees which of their artifacts stay behind,
   who becomes their owner, and can move some or all to Personal first
   (`LeaveTeamButton`, `LeaveChoiceDialog`, actions in
   `src/app/(workspace)/teams/leave-actions.ts`, words in
   `src/lib/teams/departure-rules.ts`). A move is the Share dialog's private
   choice (`requestArtifactSharing`, visibility private), so every rule of
   that path applies; a move that waits is never shown as done. With
   artifacts to choose about, the dialog has no "Don't ask again" and shows
   even when the plain leave confirm was turned off; with none, the plain
   confirm stays. The remove confirm tells the owner or admin what becomes
   of the member's artifacts and asks under its own kind
   (`removeMemberWithArtifacts`). Being removed sends no notification today.
4. **A team is deleted:** each artifact whose team it was (any level,
   including a link or public one it approved, and one whose author left
   without the hand-over) returns to its author's Personal workspace as
   private (`team_return_artifacts_before_delete`, a BEFORE DELETE trigger
   on `team`): `team_id` null, `visibility` private, no approved version,
   "Show in search engines" off; comments setting and tags kept, as a move
   to Personal keeps them. Its pages go offline. The team's projects are
   deleted with it (`project.team_id` cascades), so these artifacts have no
   project; nothing recreates them in Personal, where the project limits
   and names are the person's own to choose. Pending requests for the team
   go with it (`sharing_request.team_id` cascades).
   - **The team's agents** end with it (`agent.team_id` cascades; the user
     rows stay). Their tokens are revoked, so no token outlives its agent
     and acts as a person, and their artifacts go to the person who added
     each agent, else the team's heir, private, with the agent kept as first
     author (as `removeAgent` hands them to a keeper). With nobody to take
     them the delete is refused (`restrict_violation`). A team deletion
     path should remove the agents with `removeAgent` first, which also
     deletes their user rows.
   - **A personal team** follows the same rule: the link and public
     artifacts it approved turn private. Only an account deletion would
     delete one.
   - There is no team deletion in the product: Better Auth's is off
     (`disableOrganizationDeletion`) and no screen offers it, so nothing
     warns before it today. Whoever builds it says first, in its confirm,
     that every artifact goes back to its author as private and its pages
     go offline.

No code deletes a person's account or a team today. Removing an agent
(`removeAgent` in `src/lib/agents/service.ts`) is the one path that deletes
a user row, and it hands over first, so the trigger finds nothing to move.
The triggers also run when a test deletes rows: delete a test's teams
before its people (or its artifacts first), or a person who is a team's
only owner is refused. The safety net is `listUnfindableArtifacts`
(`src/lib/sharing/unfindable.ts`): artifacts no signed-in person can find
in a workspace, or a `team` artifact with no team. `unfindable.db.test.ts`
runs it in the CI **Database tests** job and expects none;
`departure.db.test.ts` runs the preview, the move, and the hand-over; and
`home-after-deletion.db.test.ts` runs each case (leave, remove, account
deleted, team deleted, and the refusal) by deleting the rows directly, then
expects none, that a deleted account leaves the team's artifact in place,
and that a returned artifact is readable by its author only.
`e2e/team-leave.spec.ts` runs both dialogs on `/dev/team` (`?leaving=<n>`,
`?move=wait|refuse`), whose leave actions are an in-memory stand-in
(`src/components/dev/fixture-leave.tsx`).

## Invitations

A person joins a team only through an invitation to their address, and
only with Join on an invitation. There are exactly two ways to press it,
and both end in Better Auth's own `acceptInvitation`, which checks the
invitation is open, addressed to the account, and that the account's
address is confirmed:

- Signed in: `acceptInvitationAction` in `src/app/invitations/actions.ts`,
  through `InvitationButtons`, on every surface that offers Join or Decline.
- From the email's link: `joinWithInvitationLinkAction` in
  `src/app/invitations/link-actions.ts` (below), which signs the person in
  first when needed.

Never add a third.

- **One click from the email** (the owner, 30 Nov 2026: "invite to team
  abstracts everything like sign up and email confirmation"). The email's
  link carries a one-use secret in its fragment (`#key=…`,
  `invitation-link-rules.ts`); only its SHA-256 is stored, on the
  invitation (`team_invitation.link_token_hash`). Holding the link proves
  the inbox, as an emailed sign-in link does, so one press of Join signs
  in as the invited address (creating the account through Better Auth's
  own emailed-link sign-in, run in the same call and never emailed:
  `src/lib/auth/invitation-sign-in.ts`), confirms it, and joins. The rules,
  each held by a test:
  - A GET changes nothing. The fragment never reaches the server, the
    page only reads what the link opens (`previewInvitationLinkAction`),
    and only the Join press, a server action, uses it up. Mail scanners
    that fetch or even render the link leave it working. Once the page
    has read the secret, it takes it out of the address bar and the
    history entry and keeps it for that tab only (sessionStorage by
    invitation, `invitation-link-tab-store.ts`), so a reload in the same
    tab still works; a browser that refuses storage keeps it in the
    address. A join forgets it.
  - The secret opens one invitation and its address: every read and the
    use name the invitation id and the hash together, and the address
    signed in is read from the invitation, never from the request.
  - It works once (`consumeInvitationLink`, one conditional update), only
    while the invitation is open and unexpired (7 days), and each email
    replaces the one before: a resend makes the earlier link stop working.
    A failed send keeps the earlier link. A press that used the link but
    did not join (no session, or Better Auth refused the accept) gives it
    back (`releaseInvitationLink`), only while the invitation is open and
    the link unchanged. An account that the link signed in to and that is
    already in the team joins nothing new: it lands in the team and the
    link stays used.
  - Signed in as another inbox, or to an unconfirmed account at another
    spelling of the invited inbox (the link would sign in to the invited
    address's own account), nothing changes until the person chooses
    "Switch account and join"; a confirmed account at another Gmail
    spelling joins as itself, and the invited address itself, confirmed
    or not, joins with one press. In a switch, the browser stops the
    earlier account's notifications only once the server says it went
    through; the other session ends only once the new
    one exists, so a sign-in that makes no session leaves the person as
    they were. The invitation never joins the account that was signed in,
    and a session for any inbox but the invited one is ended at once (its
    cookie already replaced the old one, so that browser ends signed out;
    no spelling reaches that branch today).
  - An address that signs in with a password, or an agent's, gets no
    sign-in from the link (as with emailed sign-in links); the person
    signs in and joins as before.
  - The inviter never holds the secret: "Copy invitation link" on the
    Members list copies the page without it, which asks the person to sign
    in.
  - Link checks and presses count against `invitationLinkByNetwork`
    (high, for a company behind one address), and those whose secret
    opened the invitation against `invitationLinkByInvitation` too, so a
    leaked link is capped from any network and wrong secrets never use up
    the real link's tries.
- **One Gmail inbox is one person** (the owner, 30 Nov 2026). Gmail ignores
  dots and anything after `+` before the @, and `googlemail.com` is
  `gmail.com`, so `mailboxKey` (`src/lib/auth/mailbox-key-rules.ts`) merges
  those spellings for those two domains only. Every other address matches
  exactly, apart from letter case: at a company `a.b@` and `ab@` can be
  two people. Every place an invitation is matched to a person uses it,
  through the generated `mailbox_key` column on `user` and
  `team_invitation` (the SQL function `mailbox_key`, held equal to the
  TypeScript one by `src/lib/auth/mailbox-key.db.test.ts`): the invitation
  page, the notice, accept and decline, the link, "already in this team",
  and the open invitation a re-invite resends (sent to the address it
  first went to) or replaces (one open invitation per inbox). Better
  Auth's accept and decline compare addresses apart from case only, so
  before either, `addressInvitationTo` writes the account's own spelling
  on the invitation, only when both reach the same inbox and the
  account's address is confirmed (read from its row, not the session);
  for every other domain that can change only letter case. An
  unconfirmed account never changes it: the emailed link signs in as the
  stored address, so it would move the invited person's sign-in into an
  account nobody proved. Never compare invitation
  addresses with `lower()` again.

- **Waiting invitations show where people land** (30 Nov 2026: an invited
  person signed in and saw only Personal). Someone who signs in directly,
  with Google, or never opens the email still finds them: a notice above
  the workspace on /app, in every scope, and on /teams
  (`InvitationNotice` in `src/components/teams/invitation-notice.tsx`).
  It is not in the inbox: an invitation reaches people who have no account
  yet, and the inbox holds only what happened to an account. Join opens the
  team's workspace with its welcome card; Decline stays and reloads. The
  workspace lists the first three (`WORKSPACE_NOTICE_LIMIT`) and links to
  /teams for the rest. The notice reads the address and whether it is
  confirmed from `user`, not the session cookie, which keeps them for up to
  5 minutes (`listInvitationsForViewer`).
- **Only the confirmed owner of the address sees the team.** What the
  notice may show is `inviteeNotice` in `invitation-rules.ts`, read through
  `listInvitationsForViewer` (`src/lib/teams/queries.ts`): open, unexpired
  invitations to the account's own inbox (`mailboxKey`), less teams the
  person is already in. An account whose address is not confirmed learns
  only that a team invited that address and how to confirm it, never the
  team, inviter, or role, as on the invitation page (`showsTeam`).
  `invitation-queries.db.test.ts` fails if another address, or an
  unconfirmed one, is shown a team.
- **The inviter sees what went wrong.** The Members list keeps an expired
  invitation for 30 days with "Send a new invitation", and marks an open
  one whose email did not go out "Email not sent" with Resend and Copy
  invitation link (`invitationRowStatus`). A refused address is never
  saved (see auth-and-abuse.md); any other failed send is saved and marked
  (`recordInvitationDelivery`), and the invite dialog and the toast say so
  (`sentInvitationNote`). A resend that goes out clears the mark.
- **Agents read the same invitations** (MCP `invitations_list`,
  `src/lib/mcp/invitation-tools.ts`): the notice for the caller's own
  address (`listInvitationsForViewer`, so an unconfirmed address gets only
  its own address, never the team), and the Members list's invitations for
  each team where the caller `managesInvitations` (`member-row-rules.ts`,
  which the team page uses too), with `can` from `invitationRowActions`. Both match the caller to an
  invitation by `mailbox_key`, as the web does, so MCP and the web list
  the same invitations for every Gmail spelling.
  An address appears only in that Members list; never a token, an
  invitation's id, or its link. It is read only: joining, declining,
  sending, and cancelling over MCP wait for the owner's decision.
  `invitation-tools.db.test.ts` checks each caller's refusals and that the
  statement count does not grow with the rows.
- `e2e/invitation-notice.spec.ts` checks the notice and the Members row on
  the fixtures (`/dev/workspace?invited=open|verify`, `/dev/team`), with
  axe; `e2e/invite-flow-db.spec.ts` joins, declines, and checks the
  unconfirmed case against a database; `e2e/invitation-link-db.spec.ts`
  follows the emailed link (from `/api/dev/invitation-link?email=`, which
  `next dev` serves while Sendir is not set up) for a new account, an
  existing one, a resent link, a signed-in other account, and a Gmail
  spelling of an existing account's inbox.

## Projects in the sidebar

An artifact's project lives in the artifact's home scope
(`src/lib/projects/rules.ts`): the shared team it is shared with, else its
author. The sidebar's rules are in `src/lib/projects/sidebar-rules.ts` and
`sidebar-queries.ts`.

- **Personal and team are separate** (the owner's decision, 16 Nov 2026:
  "personal projects show personal projects and team show team - keep them
  separate"). A person's own list holds only the projects they made, the
  empty ones too. A team's tab holds only that team's. A team's project
  never shows in a person's own list, in any state, and is created,
  renamed, and deleted on the team's tab. Never load a team's project into
  a person's own list: a person once could delete a team's empty project
  for everyone from a list that read as theirs.
- **An artifact does not need a project.** Artifacts without one are listed
  plainly after the projects, newest first, under the quiet heading
  "Artifacts" (`sidebar-loose-artifacts.tsx`). Never show them as a row that
  looks like a project: no dot, no count, no chevron, and nothing at all
  when there are none (`showsLoose`). A choice says "No project" (the
  picker, a card's menu, the filter); the product never says "Unfiled".
  Drop a card on that section to take it out of its project; it shows while
  a card is dragged even when it lists nothing.

## Agent harnesses

An artifact records the agent harness it came through ("via Claude Code").
People still own their artifacts: a harness is a label, never an account.
The list of harnesses, with names and icons, is `src/lib/harness/harnesses.ts`
(icons in `public/agent-icons/`, single-color `currentColor` marks drawn as a
CSS mask by `HarnessIcon`); use it on every surface that names harnesses.
Detection is pure (`src/lib/harness/harness-rules.ts`): the MCP `initialize`
`clientInfo` (or the per-request `_meta` one), then the OAuth client's name or
`software_id`; anything unknown is "Other agent". The MCP transport is
stateless, so `mcp_connection` keeps what each OAuth app or API token said
it was, and the person's override from the Connections page. Saves over MCP
stamp `artifact.harness` and the version's `harness`; web saves stamp nothing.
An artifact's own override (its More menu, for anyone who may edit it) wins
over the connection's override, which wins over detection. The artifact's
override is a label, not content: it applies at once, files no version, and
needs no approval, so readers of the approved version see it too. That is
deliberate: any team member who may edit the artifact can relabel it without
review, because detection can be wrong and the byline names a tool, not an
author. Versions record the agent that actually saved them, so History stays
factual; the override is a label shown on top in bylines. clientInfo is
untrusted: it is checked with zod, cleaned, capped, and shown only as plain
text to the connection's owner. The byline is what the client claims, not a
verified attribution: any client can name itself "Claude Code", and the
byline's tooltip says so. Readers see the harness name and icon, never
OAuth client ids or raw client names.

## People's names

Every person has a name, asked for on the new-account step beside the
username ("Your name", `UsernameOnboarding`, saved with the username in one
statement by `changeUsername`; rules in `src/lib/person-name-rules.ts`: NFC,
no control characters, spaces collapsed, 1 to 80 characters, checked with
zod in the form and again in `chooseUsernameAction`). A Google or GitHub
profile name is prefilled; an emailed sign-in link brings none, and the field
starts empty. Never guess it from the address: one press of Continue would
save the guess. A name is untrusted text wherever it is shown.

Accounts made before 1 Dec 2026 by an emailed link have an empty name, and the
column stays "" for them. Nothing shows "Unnamed". One rule labels a person:
their name, else "@handle", else the start of their address only where the
reader already sees the address (the Members list, the person's own menu)
(`personLabel`; `personLabelSql` for queries that return a label: inviter,
agent owner, who set a theme, who changed a role). Add a new place that
names a person to one of those, never a new `name || "…"`. MCP gives the
same: the handle always, the `name` only when there is one (`toMcpActor`,
`teams_list`), and a query label for an agent's owner, so a caller reads what
the web shows.
