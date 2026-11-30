import { randomUUID } from "node:crypto";

import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/db";
import { artifact, sharingRequest, type ArtifactRecord } from "@/db/schema";
import { CreateRequestTaken } from "@/lib/create/created-by-request";
import { enforceRateLimit } from "@/lib/abuse/rate-limit";
import { getEditableArtifact } from "@/lib/access";
import { findDeletableArtifact, ownedAgentIds } from "@/lib/agents/owner-access";
import { loadActors } from "@/lib/agents/queries";
import { assertValidArtifactContent } from "@/lib/artifact-content";
import { removeArtifactCaptures } from "@/lib/canvas/captures-store";
import {
  artifactKinds,
  type ArtifactDto,
  type ArtifactEditorDto,
  type ArtifactInput,
  type ArtifactListItemDto,
  type ArtifactProjectDto,
  type PendingCommentsDto,
  type PendingEditDto,
  type PendingSharingDto,
} from "@/lib/artifact-types";
import { artifactMetaColumns, type ArtifactMetaRecord } from "@/lib/artifact-columns";
import { artifactIconInputSchema } from "@/lib/artifact-icons";
import { artifactThemeInputSchema } from "@/lib/themes/artifact-theme";
import { assertTeamPresetUsable } from "@/lib/themes/team-preset-access";
import { artifactCoverInputSchema } from "@/lib/covers/cover";
import { artifactSizeProblem } from "@/lib/artifact-limits";
import { defaultCommentSetting } from "@/lib/comments/setting-rules";
import { firstSaveTime } from "@/lib/edits/save-time";
import { PREVIEW_CHARS, previewKinds } from "@/lib/artifact-preview";
import { projectScopeOf, scopeCondition, type ArtifactScope } from "@/lib/artifact-list-scope";
import { loadProjectFacets, projectFilterCondition, projectSearchCondition, projectsForViewer, type ProjectFacets, type ProjectFilter } from "@/lib/projects/queries";
import { loadTagFacets, tagFilterCondition, tagSearchCondition, tagsForViewer, type TagFacet } from "@/lib/tags/queries";
import { assertRoomForNewTags, parseNewTags } from "@/lib/tags/store";
import { projectChoiceSchema } from "@/lib/projects/rules";
import { findOrCreateProject } from "@/lib/projects/store";
import { checkContentFiles } from "@/lib/files/attach";
import { contentForSave } from "@/lib/files/content-on-save";
import { artifactHarnessOf, stampColumns, type HarnessStamp } from "@/lib/harness/harness-rules";
import { checkIconFile, restorableIcon } from "@/lib/files/icon-file";
import { checkCoverFile, restorableCover } from "@/lib/files/cover-file";
import { writeAndAttach } from "@/lib/files/save-attach";
import { deleteArtifactFiles, listFilesForArtifacts } from "@/lib/files/store";
import type { FileDto } from "@/lib/files/types";
import { generatePublicId } from "@/lib/public-id";
import { assertContentFits } from "@/lib/quota/usage";
import type { SharingActor } from "@/lib/sharing/rules";
import type { SaveOptions } from "@/lib/save-guard";
import { startSaveLimit, writeArtifactSave, type SaveContext } from "@/lib/artifact-save";
import { notifyDocumentMentions } from "@/lib/comments/document-mentions";
import { showsInSearch } from "@/lib/search/search-rules";
import { readSheetFormat } from "@/lib/sheet-format/rules";
import { UserFacingError } from "@/lib/user-facing-error";
import { forgetArtifactCache } from "@/lib/versions/cache";
import { getVersionOf } from "@/lib/versions/history";
import { recordArtifactSave } from "@/lib/versions/service";

/**
 * Artifact storage. The author and members of the team an artifact is shared
 * through edit it (getEditableArtifact); only the author, or the person who
 * added the agent that wrote it, deletes it (findDeletableArtifact). Every
 * save files a version. Visibility never changes here: sharing goes through
 * requestArtifactSharing in src/lib/sharing.
 */

export const artifactUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  // One emoji or an allowed "tabler:<name>"; null or "" removes it. Reviewed like the title.
  icon: artifactIconInputSchema.optional(),
  // A preset id or theme JSON (checked and normalised); null or "" removes it. Reviewed like the title.
  theme: artifactThemeInputSchema.optional(),
  // A gradient id or "file:<uuid>[@0-100]"; null or "" removes it. Reviewed like the title.
  cover: artifactCoverInputSchema.optional(),
  summary: z.string().trim().max(600).optional(),
  // Empty only for file artifacts, whose content is optional notes; validateArtifactContent checks.
  content: z.string().max(1_000_000).optional(),
  kind: z.enum(artifactKinds).optional(),
  language: z.string().trim().max(60).optional(),
  sessionId: z.string().trim().max(200).optional(),
  source: z.string().trim().max(120).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

/** Fields an update may change. Every field is optional. */
export type ArtifactUpdateInput = z.input<typeof artifactUpdateSchema>;

/** An update's fields once checked, as a save writes them. */
export type ArtifactChanges = z.output<typeof artifactUpdateSchema>;

export const artifactInputSchema = artifactUpdateSchema
  .required({ title: true, content: true })
  .extend({
    summary: artifactUpdateSchema.shape.summary.default(""),
    kind: artifactUpdateSchema.shape.kind.default("markdown"),
    language: artifactUpdateSchema.shape.language.default(""),
    // A project name, found or created among the author's projects; "" or null for none. Not part of updates: see src/lib/projects.
    project: projectChoiceSchema.optional().default(null),
    // Tags, checked and normalized in parseNewTags. Not part of updates: see src/lib/tags.
    tags: z.array(z.string()).optional(),
    sessionId: artifactUpdateSchema.shape.sessionId.default(""),
    source: artifactUpdateSchema.shape.source.default(""),
    metadata: artifactUpdateSchema.shape.metadata.default({}),
  });

/** Throws a UserFacingError when content or metadata is over the per-artifact size cap. */
function assertArtifactSize(input: { content?: string | undefined; metadata?: Record<string, unknown> | undefined }) {
  const problem = artifactSizeProblem(input);
  if (problem) throw new UserFacingError(problem);
}


/** Open requests on one artifact. */
export interface PendingRequests {
  sharing: PendingSharingDto | null;
  edit: PendingEditDto | null;
  comments: PendingCommentsDto | null;
}

const noPending: PendingRequests = { sharing: null, edit: null, comments: null };

/** What a DTO carries beyond the row: open requests, files, the last editor, and the project the viewer may see. */
interface DtoExtras {
  pending: PendingRequests;
  files: FileDto[];
  updatedBy: ArtifactEditorDto | null;
  project: ArtifactProjectDto | null;
  tags: string[];
  actsForAuthor: boolean;
  /** The agent's team when the viewer acts for the agent that wrote it; null otherwise. */
  agentTeamId: string | null;
}

const noExtras: DtoExtras = { pending: noPending, files: [], updatedBy: null, project: null, tags: [], actsForAuthor: false, agentTeamId: null };

/** Maps a row without content to the shared DTO fields. */
function toArtifactMeta(record: ArtifactMetaRecord, { pending, files, updatedBy, project, tags, actsForAuthor, agentTeamId }: DtoExtras): Omit<ArtifactDto, "content"> {
  return {
    id: record.id,
    publicId: record.publicId,
    title: record.title,
    icon: record.icon,
    theme: record.theme,
    cover: record.cover,
    fullWidth: record.fullWidth,
    sheetFormat: readSheetFormat(record.sheetFormat),
    allowCsvDownload: record.allowCsvDownload,
    summary: record.summary,
    kind: record.kind,
    language: record.language,
    project,
    tags,
    sessionId: record.sessionId,
    source: record.source,
    harness: artifactHarnessOf(record),
    visibility: record.visibility,
    comments: record.comments,
    showInSearch: showsInSearch(record),
    teamId: record.teamId,
    authorId: record.userId,
    actsForAuthor,
    ...(actsForAuthor && agentTeamId ? { agentTeamId } : {}),
    originalAuthorId: record.originalAuthorId,
    pendingSharing: pending.sharing,
    pendingEdit: pending.edit,
    pendingComments: pending.comments,
    files,
    updatedBy,
    metadata: record.metadata,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** Maps a row to the workspace's DTO. Without extras it shows no project. */
export function toArtifactDto(record: ArtifactRecord, extras: DtoExtras = noExtras): ArtifactDto {
  return { ...toArtifactMeta(record, extras), content: record.content };
}

function pendingEntry(map: Map<string, PendingRequests>, artifactId: string): PendingRequests {
  const entry = map.get(artifactId) ?? { ...noPending };
  map.set(artifactId, entry);
  return entry;
}

/** Open sharing, edit, and comments requests for these artifacts, by artifact id. */
export async function pendingRequestsFor(artifactIds: string[]): Promise<Map<string, PendingRequests>> {
  const byArtifact = new Map<string, PendingRequests>();
  if (artifactIds.length === 0) return byArtifact;
  const rows = await getDb()
    .select()
    .from(sharingRequest)
    .where(and(inArray(sharingRequest.artifactId, artifactIds), eq(sharingRequest.status, "pending")));
  for (const row of rows) {
    const requestedAt = row.createdAt.toISOString();
    const entry = pendingEntry(byArtifact, row.artifactId);
    if (row.kind === "edit") entry.edit = { requestId: row.id, requestedAt };
    else if (row.kind === "comments") entry.comments = { requestId: row.id, comments: row.comments ?? "signed_in", requestedAt };
    else entry.sharing = { requestId: row.id, level: row.visibility, teamId: row.teamId, comments: row.comments, requestedAt };
  }
  return byArtifact;
}

/** Who saved each artifact last, by user id. People and agents who are gone are left out. */
export async function lastEditorsFor(records: Pick<ArtifactRecord, "updatedBy">[]): Promise<Map<string, ArtifactEditorDto>> {
  const ids = records.flatMap((record) => (record.updatedBy ? [record.updatedBy] : []));
  const actors = await loadActors(ids);
  return new Map([...actors].map(([id, actor]) => [id, { id, kind: actor.kind, handle: actor.handle, name: actor.name }]));
}

/**
 * Each row's extras, loaded together. `viewerId` decides whose projects show
 * (src/lib/projects/queries.ts). `withPictured` marks the files a version
 * shows as icon or cover, for the Files section of a full artifact; lists
 * skip that read.
 */
async function loadExtras(rows: ArtifactMetaRecord[], viewerId: string, withPictured = false): Promise<(row: ArtifactMetaRecord) => DtoExtras> {
  const ids = rows.map((row) => row.id);
  const [pending, files, editors, projects, tags, agents] = await Promise.all([
    pendingRequestsFor(ids),
    listFilesForArtifacts(ids, { pictured: withPictured }),
    lastEditorsFor(rows),
    projectsForViewer(rows, viewerId),
    tagsForViewer(rows, viewerId),
    ownedAgentIds(viewerId),
  ]);
  return (row) => {
    const actsForAuthor = row.userId !== viewerId && agents.has(row.userId);
    return {
      pending: pending.get(row.id) ?? noPending,
      files: files.get(row.id) ?? [],
      updatedBy: row.updatedBy ? editors.get(row.updatedBy) ?? null : null,
      project: projects.get(row.id) ?? null,
      tags: tags.get(row.id) ?? [],
      actsForAuthor,
      agentTeamId: actsForAuthor ? agents.get(row.userId) ?? null : null,
    };
  };
}

/**
 * Maps rows to DTOs for one viewer, with their open sharing and edit
 * requests, files, last editor, and the project when the viewer may see it
 * (the author and members of the team it is shared through).
 */
export async function toArtifactDtos(records: ArtifactRecord[], viewerId: string): Promise<ArtifactDto[]> {
  const extras = await loadExtras(records, viewerId, true);
  return records.map((record) => toArtifactDto(record, extras(record)));
}

/** Maps list rows (no content, with a preview) to list DTOs for one viewer. */
async function toArtifactListItems(rows: (ArtifactMetaRecord & { preview: string })[], viewerId: string): Promise<ArtifactListItemDto[]> {
  const extras = await loadExtras(rows, viewerId);
  return rows.map((row) => ({ ...toArtifactMeta(row, extras(row)), preview: row.preview }));
}

/** The preview column: the first characters of readable formats, computed in Postgres so content never leaves it. */
const previewColumn = sql<string>`case when ${artifact.kind} in (${sql.join(previewKinds.map((kind) => sql`${kind}`), sql`, `)}) then left(${artifact.content}, ${PREVIEW_CHARS}) else '' end`;

export type { ArtifactScope } from "@/lib/artifact-list-scope";

export interface ListOptions {
  scope?: ArtifactScope | undefined;
  query?: string | undefined;
  /** Only artifacts in a project with this name key, or with no project. */
  project?: ProjectFilter | undefined;
  /** Only artifacts carrying every one of these normalized tags. */
  tags?: readonly string[] | undefined;
  limit?: number | undefined;
}

/** Search in the title, summary, content, the project's name, and the tags. */
async function searchCondition(viewerId: string, scope: ArtifactScope, query: string | undefined) {
  const text = query?.trim();
  if (!text) return undefined;
  const pattern = `%${text}%`;
  const [inProject, inTags] = await Promise.all([projectSearchCondition(viewerId, projectScopeOf(scope), pattern), tagSearchCondition(viewerId, pattern)]);
  return or(ilike(artifact.title, pattern), ilike(artifact.summary, pattern), ilike(artifact.content, pattern), inProject, inTags);
}

/** The project filter's entries and counts for a list scope (every artifact, not only the first page). */
export async function listProjectFacets(viewerId: string, scope: ArtifactScope): Promise<ProjectFacets> {
  return loadProjectFacets(viewerId, projectScopeOf(scope), await scopeCondition(viewerId, scope));
}

/** The tag filter's entries and counts for a list scope, among artifacts whose tags the viewer may see. */
export async function listTagFacets(viewerId: string, scope: ArtifactScope): Promise<TagFacet[]> {
  return loadTagFacets(viewerId, await scopeCondition(viewerId, scope));
}

/**
 * Lists artifacts the viewer may read in one scope, newest first: everything
 * they wrote by default (mine), or one workspace (artifact-list-scope.ts). The team
 * scope checks membership in the query itself, so a non-member gets nothing.
 * Items carry a short preview, never content: load one artifact to read it.
 */
export async function listArtifacts(viewerId: string, options: ListOptions = {}): Promise<ArtifactListItemDto[]> {
  const scope = options.scope ?? { kind: "mine" };
  const conditions: SQL[] = [await scopeCondition(viewerId, scope)];
  const search = await searchCondition(viewerId, scope, options.query);
  if (search) conditions.push(search);
  if (options.project) conditions.push(await projectFilterCondition(viewerId, projectScopeOf(scope), options.project));
  if (options.tags && options.tags.length > 0) conditions.push(await tagFilterCondition(viewerId, options.tags));

  const rows = await getDb()
    .select({ ...artifactMetaColumns(), preview: previewColumn })
    .from(artifact)
    .where(and(...conditions))
    .orderBy(desc(artifact.updatedAt))
    .limit(Math.min(Math.max(options.limit ?? 100, 1), 100));

  return toArtifactListItems(rows, viewerId);
}

/** The DTO of an artifact the editor may edit, as they see it, or null when they may not. */
export async function getEditableArtifactDto(editorId: string, id: string): Promise<ArtifactDto | null> {
  const record = await getEditableArtifact(editorId, { id });
  if (!record) return null;
  const [dto] = await toArtifactDtos([record], editorId);
  return dto ?? null;
}

/** The author's own artifact by public id, or null. */
export async function getOwnArtifactByPublicId(userId: string, publicId: string) {
  const [record] = await getDb()
    .select()
    .from(artifact)
    .where(and(eq(artifact.userId, userId), eq(artifact.publicId, publicId)))
    .limit(1);
  return record ?? null;
}

/** The public id behind a legacy /share/<shareId> link, or null. */
export async function findPublicIdByShareId(shareId: string) {
  const [record] = await getDb().select({ publicId: artifact.publicId }).from(artifact).where(eq(artifact.shareId, shareId)).limit(1);
  return record?.publicId ?? null;
}

/** The author's own project for a new artifact, made if needed; null for none. New artifacts are private, so it is among the author's own. */
async function newArtifactProjectId(userId: string, projectName: string | null | undefined): Promise<string | null> {
  return projectName ? (await findOrCreateProject({ kind: "user", userId }, projectName, userId)).id : null;
}

/** Who creates an artifact: an agent over MCP, or a person. Callers that pass only a harness mean an agent. */
function creatorOf(options: { harness?: HarnessStamp | null; actor?: SharingActor }): SharingActor {
  return options.actor ?? (options.harness ? "agent" : "person");
}

/**
 * Creates a private artifact for its author, within the hourly creation limit
 * and the account's storage quota. `harness` is the agent harness of the MCP
 * connection that created it; leave it out for the web app.
 */
export async function createArtifact(userId: string, input: ArtifactInput, options: { harness?: HarnessStamp | null; actor?: SharingActor; emptyMarkdown?: boolean; createRequestId?: string } = {}) {
  const actor = creatorOf(options);
  const { project: projectName, tags: tagInput, ...sent } = artifactInputSchema.parse(input);
  const parsed = contentForSave(sent.kind, sent);
  const tags = parseNewTags(tagInput);
  assertArtifactSize(parsed);
  assertValidArtifactContent(parsed.kind, parsed.content, { emptyMarkdown: options.emptyMarkdown === true });
  const contentFileIds = await checkContentFiles(userId, null, parsed.kind, parsed.content);
  const imageFileIds = [...(await checkIconFile(userId, null, parsed.icon)), ...(await checkCoverFile(userId, null, parsed.cover))];
  // New artifacts are private: a team preset must be one of the author's teams'.
  await assertTeamPresetUsable(userId, { userId, visibility: "private", teamId: null }, parsed.theme);
  await enforceRateLimit("artifactCreate", userId);
  await assertContentFits(userId, parsed.content);
  await assertRoomForNewTags(userId, tags);
  const projectId = await newArtifactProjectId(userId, projectName);
  const insert = getDb()
    .insert(artifact)
    .values({
      ...parsed,
      ...stampColumns(options.harness),
      projectId,
      tags,
      id: randomUUID(),
      shareId: randomUUID().replaceAll("-", ""),
      publicId: generatePublicId(),
      visibility: "private",
      // New artifacts start private, so comments stay with the author until it is shared.
      comments: defaultCommentSetting({ visibility: "private", teamPersonal: null }),
      userId,
      updatedBy: userId,
      // Save times come from the database clock (src/lib/edits/save-time.ts).
      updatedAt: firstSaveTime(),
      // A person's own create counts as their save; an agent's does not (src/lib/artifact-save.ts).
      personSavedAt: actor === "agent" ? null : firstSaveTime(),
      createRequestId: options.createRequestId ?? null,
    })
    // A second create with the same create id inserts nothing (artifact_user_create_request_idx).
    .onConflictDoNothing({ target: [artifact.userId, artifact.createRequestId], where: sql`${artifact.createRequestId} is not null` })
    .returning();
  // The uploads attach in the same statement as the insert (writeAndAttach): never a new artifact naming an upload it does not hold.
  const record = await writeAndAttach(insert.getSQL(), userId, { contentFileIds, imageFileIds });

  if (!record && options.createRequestId) throw new CreateRequestTaken();
  if (!record) throw new Error("The artifact could not be created.");
  await recordArtifactSave({ before: null, after: record, editorId: userId, actor, saveKind: "create", harness: options.harness ?? null });
  const [dto] = await toArtifactDtos([record], userId);
  return dto ?? toArtifactDto(record);
}

/**
 * Changes an artifact the user may edit: their own, or one shared through a
 * team they belong to. Returns null when they may not. Every save files a
 * version. Edits to link and public artifacts go through the approval rule:
 * the DTO's `pendingEdit` is set when readers outside the team still see the
 * approved version. `actor` is "agent" for MCP calls, which never approve.
 */
export async function updateArtifact(userId: string, id: string, input: ArtifactUpdateInput, actor: SharingActor = "person", options: SaveOptions = {}) {
  return (await saveArtifactUpdate(userId, id, input, actor, options))?.artifact ?? null;
}

/** What a save returns: the artifact after it, and whether a person's save went over agents' newer saves (theirs stay in History). */
export interface SavedArtifact {
  artifact: ArtifactDto;
  savedOverAgents: boolean;
}

/** Writes checked changes (writeArtifactSave) and returns the DTO, or null when the artifact is gone. */
async function saveChanges(changes: ArtifactChanges, context: SaveContext): Promise<SavedArtifact | null> {
  const saved = await writeArtifactSave(changes, context);
  if (!saved) return null;
  // New @mentions in a document's text notify after the response. A restore brings back old text, so it tells nobody.
  if (changes.content !== undefined && !context.restoredFromId) notifyDocumentMentions({ before: saved.before, after: saved.record, editorId: context.editorId });
  const [dto] = await toArtifactDtos([saved.record], context.editorId);
  return dto ? { artifact: dto, savedOverAgents: saved.savedOverAgents } : null;
}

/**
 * updateArtifact, also saying whether a person's save went over agents'
 * newer saves, so the web editor can say so. For agents, `options.baseVersion`
 * names the version they read; a refused save throws EditConflictError.
 */
export async function saveArtifactUpdate(userId: string, id: string, input: ArtifactUpdateInput, actor: SharingActor = "person", options: SaveOptions = {}): Promise<SavedArtifact | null> {
  const sent = artifactUpdateSchema.parse(input);
  // The save's limit is counted beside the read of the artifact, not after it. So an attempt that files nothing
  // counts too: an artifact that is gone or no longer editable (null below), content that is refused. That is
  // deliberate: the limit is on attempts, and the editor's own pace keeps it far from the cap either way.
  const limited = startSaveLimit(userId, options);
  const before = await getEditableArtifact(userId, { id });
  if (!before) return null;
  const parsed = contentForSave(sent.kind ?? before.kind, sent);
  assertArtifactSize(parsed);
  return saveChanges(parsed, { editorId: userId, before, actor, options, limited });
}

/**
 * Brings back an older version as a new save. History is never rewritten:
 * the restore is filed as its own version, and for a link or public artifact
 * it waits for approval like any edit. Returns null when the user may not
 * edit the artifact; throws when the version is not the artifact's. A
 * person's restore goes through over agents' newer saves, like any web save,
 * and `savedOverAgents` says so.
 */
export async function restoreArtifactVersion(userId: string, id: string, versionId: string, actor: SharingActor = "person", options: SaveOptions = {}): Promise<SavedArtifact | null> {
  const before = await getEditableArtifact(userId, { id });
  if (!before) return null;
  const version = await getVersionOf(before.id, versionId);
  if (!version) throw new UserFacingError("That version is no longer in the history.");
  // The project is not versioned: a restore keeps the artifact in its current project.
  const { title, theme, summary, content, kind, language, source, metadata } = version;
  const [icon, cover] = await Promise.all([restorableIcon(userId, before.id, version.icon), restorableCover(userId, before.id, version.cover)]);
  const changes = contentForSave(kind, artifactUpdateSchema.parse({ title, icon, theme, cover, summary, content, kind, language, source, metadata }));
  assertArtifactSize(changes);
  return saveChanges(changes, { editorId: userId, before, actor, options, restoredFromId: version.id });
}

/** Deletes an artifact, its files, and its frame captures, for its author or the person who added the agent that wrote it. */
export async function deleteArtifact(userId: string, id: string) {
  const own = await findDeletableArtifact(userId, { id });
  if (!own) return false;
  await deleteArtifactFiles(own.id).catch((error: unknown) => {
    // The rows lose their artifact when it goes; the cleanup job removes them.
    console.error("[files] Files of a deleted artifact were left for cleanup", error instanceof Error ? error.name : "unknown error");
  });
  await removeArtifactCaptures(own.id).catch((error: unknown) => {
    // The cleanup job finds captures whose artifact is gone and removes them.
    console.error("[captures] Frame captures of a deleted artifact were left for cleanup", error instanceof Error ? error.name : "unknown error");
  });
  const [record] = await getDb()
    .delete(artifact)
    .where(and(eq(artifact.userId, own.userId), eq(artifact.id, id)))
    .returning();

  forgetArtifactCache(own.id);
  return Boolean(record);
}
