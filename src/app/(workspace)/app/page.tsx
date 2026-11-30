import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { loadDocumentMentionablesAction } from "@/app/artifact/[publicId]/edit-actions";
import { Dashboard } from "@/components/app/dashboard";
import { DocumentMentionsLoader } from "@/components/editor/document-mentions-context";
import type { ShareTeam } from "@/components/app/share-teams-context";
import { toShareTeams } from "@/components/app/share-teams";
import { ServerCatchUp } from "@/components/app/artifact-editor/use-catch-up";
import { ServerFrameCaptures } from "@/components/artifact-view/canvas/capture/capture-api-context";
import { ServerPageHost } from "@/components/artifact-view/server-page-host";
import { enforceRateLimit } from "@/lib/abuse/rate-limit";
import { parseArtifactLink, type ArtifactLink } from "@/lib/app-link";
import { toArtifactListItem } from "@/lib/artifact-preview";
import { loadArtifactForViewer } from "@/lib/artifact-read";
import type { ArtifactDto, ArtifactListItemDto } from "@/lib/artifact-types";
import { projectScopeOf } from "@/lib/artifact-list-scope";
import { listArtifacts, listProjectFacets, listTagFacets } from "@/lib/artifacts";
import { parseProjectFilter, parseTagFilter, projectFilterId } from "@/lib/projects/filter-params";
import { listSidebarProjects } from "@/lib/projects/sidebar-queries";
import { toSidebarRows } from "@/lib/projects/sidebar-rules";
import { getSession } from "@/lib/session";
import { siteOrigin } from "@/lib/site-origin";
import { listInvitationsForViewer, listTeamsForUser, type InvitationForInvitee } from "@/lib/teams/queries";
import type { InviteeNotice } from "@/lib/teams/invitation-rules";
import { shouldWelcome } from "@/lib/teams/welcome";

export const metadata: Metadata = { title: "Artifacts" };
// Reads the signed-in session, so it renders per request.
export const instant = false;

/** The shared team the URL asks for, null for the viewer's own artifacts; 404 for a team they are not in. */
function scopeTeamFor(teams: ShareTeam[], teamParam: string | string[] | undefined): ShareTeam | null {
  const slug = typeof teamParam === "string" ? teamParam : null;
  if (!slug) return null;
  const team = teams.find((item) => item.slug === slug && !item.personal);
  if (!team) notFound();
  return team;
}

/**
 * The linked artifact when it is not in the list already (someone else's,
 * shared by link, or outside the current filters), loaded through the one
 * access check. `artifact` is null when it is in the list, missing, or not
 * readable; `failed` says the check itself could not run (a read limit, or a
 * database error), so the workspace does not call the artifact gone.
 */
async function linkedOutsideList(link: ArtifactLink | null, listed: ArtifactListItemDto[], viewerId: string): Promise<{ artifact: ArtifactDto | null; failed: boolean }> {
  if (!link || listed.some((item) => item.publicId === link.publicId)) return { artifact: null, failed: false };
  try {
    await enforceRateLimit("readByUser", viewerId);
    return { artifact: (await loadArtifactForViewer(link.publicId, viewerId))?.dto ?? null, failed: false };
  } catch (error) {
    console.error("[app] A linked artifact could not be loaded", error instanceof Error ? error.name : "unknown error");
    return { artifact: null, failed: true };
  }
}

/** Whether a new member sees the team's welcome card. A failed read hides it: the workspace still opens. */
async function welcomeFor(userId: string, scopeTeam: ShareTeam | null): Promise<boolean> {
  if (!scopeTeam) return false;
  try {
    return await shouldWelcome(userId, scopeTeam.id);
  } catch (error) {
    console.error("[app] The team welcome could not be read", error instanceof Error ? error.name : "unknown error");
    return false;
  }
}

/**
 * The team invitations waiting for the viewer, shown above the workspace,
 * where everyone lands after signing in. A failed read shows none: the
 * workspace still opens, and the teams page lists them too.
 */
async function invitationsFor(viewer: { id: string; email: string; emailVerified: boolean }): Promise<InviteeNotice<InvitationForInvitee>> {
  try {
    return await listInvitationsForViewer(viewer);
  } catch (error) {
    console.error("[app] Waiting invitations could not be read", error instanceof Error ? error.name : "unknown error");
    return { kind: "none" };
  }
}

export default async function AppPage({ searchParams }: PageProps<"/app">) {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  const [params, memberships] = await Promise.all([searchParams, listTeamsForUser(session.user.id)]);
  const teams = toShareTeams(memberships);
  const scopeTeam = scopeTeamFor(teams, params.team);

  // Previews only: content loads when an artifact is opened (loadArtifactAction).
  // Each workspace lists only the artifacts whose home it is: Personal never lists what is shared through a team (artifact-list-scope.ts).
  const scope = scopeTeam ? { kind: "team" as const, teamId: scopeTeam.id } : { kind: "personal" as const };
  const projectFilter = parseProjectFilter(params);
  const tagFilter = parseTagFilter(params);
  const [artifacts, facets, tagFacets, projectSources, welcome, invitations] = await Promise.all([
    listArtifacts(session.user.id, { scope, project: projectFilter ?? undefined, tags: tagFilter }),
    listProjectFacets(session.user.id, scope),
    listTagFacets(session.user.id, scope),
    listSidebarProjects(session.user.id, projectScopeOf(scope)),
    welcomeFor(session.user.id, scopeTeam),
    invitationsFor(session.user),
  ]);
  // A link (from a notification, say) opens its artifact even when the list does not hold it: the workspace pins it to the top.
  const link = parseArtifactLink(params);
  const { artifact: linked, failed: linkFailed } = await linkedOutsideList(link, artifacts, session.user.id);
  // Null for a link to an artifact that is gone or not readable (or not checked): the workspace says so.
  const linkTarget = link ? (artifacts.find((item) => item.publicId === link.publicId) ?? (linked ? toArtifactListItem(linked) : null)) : null;

  return (
    // Editors in the workspace draw the frames of a canvas for agents (frame-capture-host.tsx). Fixture pages do not wrap themselves in this, so they draw none.
    // HTML artifacts run in a sandbox on this deployment's page host; a fixture page has none, so its pages show their source.
    <ServerPageHost>
    <ServerFrameCaptures>
    {/* An open canvas or interface takes a newer save when the tab comes back (use-catch-up.tsx). Fixture pages have no server to ask. */}
    <ServerCatchUp>
    {/* An open Markdown artifact's text takes @mentions; fixture pages offer none. */}
    <DocumentMentionsLoader load={loadDocumentMentionablesAction}>
    <Dashboard
      key={`${scopeTeam?.id ?? "mine"}:${projectFilterId(projectFilter)}:${tagFilter.join(",")}`}
      facets={facets}
      projectRows={toSidebarRows(projectSources, teams)}
      projectFilter={projectFilter}
      tagFilter={tagFilter}
      tagFacets={tagFacets}
      initialArtifacts={artifacts}
      {...(linked ? { initialFull: [linked] } : {})}
      linkTarget={linkTarget}
      linkFailed={linkFailed}
      origin={siteOrigin()}
      viewerId={session.user.id}
      teams={teams}
      scopeTeam={scopeTeam}
      welcome={welcome}
      invitations={invitations}
      refreshAfterSaves
    />
    </DocumentMentionsLoader>
    </ServerCatchUp>
    </ServerFrameCaptures>
    </ServerPageHost>
  );
}
