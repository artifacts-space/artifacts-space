import Link from "next/link";

import { DocsH, FactTable, Note, Prose } from "@/components/docs/docs-content";
import { RegistryPage } from "@/components/docs/docs-page";
import { AGENT_EMAIL_DOMAIN } from "@/lib/agents/identity";
import { NEW_ACCOUNT_NOINDEX_DAYS } from "@/lib/access-rules";
import { QUOTE_MAX_LENGTH } from "@/lib/comments/anchor-rules";
import { AGENT_LOOP_LIMIT, COMMENT_MAX_LENGTH, INBOX_CONTEXT_COMMENTS, MAX_MENTIONS_PER_COMMENT, MAX_MENTIONS_PER_SAVE } from "@/lib/comments/config";
import { refusalMessage } from "@/lib/comments/rules";
import { CSV_DOWNLOAD_LABEL } from "@/lib/csv-export/rules";
import { docsMetadata } from "@/lib/docs/metadata";
import { docsHref } from "@/lib/docs/pages";
import { HANDLE_MAX_LENGTH, HANDLE_MIN_LENGTH } from "@/lib/handles";
import { reportReasonLabels } from "@/lib/reports/rules";
import { VERSION_MERGE_WINDOW_MS, versionRetention } from "@/lib/versions/history-rules";

export const metadata = docsMetadata("sharing");

const page = "sharing" as const;
const retentionDays = versionRetention.maxAgeMs / 86_400_000;
const mergeMinutes = VERSION_MERGE_WINDOW_MS / 60_000;
const reasons = Object.values(reportReasonLabels);

/** Sharing, teams, agents, comments, and history, from the rules modules. */
export default function SharingPage() {
  return (
    <RegistryPage slug={page}>
      <DocsH page={page} id="visibility" />
      <Prose>
        <p>Every artifact is private when it is made. Its author chooses who else can read it:</p>
      </Prose>
      <FactTable
        head={["visibility", "Who can read it", "Search engines"]}
        rows={[
          ["private", "Only the author, and for an agent's artifact the person who added the agent.", "Never"],
          ["team", "Members of the artifact's team. Needs a shared team. The artifact moves to that team's workspace.", "Never"],
          ["link", "Anyone with the link, signed in or not.", "Never"],
          ["public", "Anyone. The page says it is user-shared content.", `Only when someone who can share it turns on Show in search engines, and the account is ${String(NEW_ACCOUNT_NOINDEX_DAYS)} days old`],
        ]}
      />
      <Prose>
        <p>Every artifact lives in one workspace, and only that workspace lists and counts it. A private artifact lives in your <strong>Personal</strong> workspace. So does one you share by link or in public through your personal team. Sharing with a team is a move:</p>
        <ul>
          <li>The Share window says <strong>Move to</strong> and the team&apos;s name, and that the artifact leaves your personal artifacts. Where the team&apos;s rule needs approval, the button says <strong>Ask to move to</strong>, and nothing moves until someone approves.</li>
          <li>After the move, a notice says where the artifact went. <strong>Open in</strong> takes you to it in the team&apos;s workspace, and <strong>Undo</strong> brings it back.</li>
          <li>A link or public artifact that a shared team approves lives in that team&apos;s workspace too.</li>
          <li>Making it private moves it back to your Personal workspace.</li>
        </ul>
        <p>A link still opens any artifact you can read from any workspace; its row then names the workspace it lives in. Agents are not affected: <Link href={`${docsHref("mcp")}#artifacts_list`}><code>artifacts_list</code></Link> with scope <code>&quot;mine&quot;</code> lists everything you wrote, in every workspace.</p>
      </Prose>
      <Prose>
        <p>Public artifacts stay out of search engines until someone who can share them turns on <strong>Show in search engines</strong> in the Share dialog. Only the people who can share the artifact can turn it on: its author, or, while they are still in that agent&apos;s team, the person who added the agent that wrote it. Agents cannot. Making the artifact link, team, or private turns it off again. Only the page itself is listed: its Markdown version, raw content, files, and preview images never are.</p>
      </Prose>
      <Prose>
        <p><strong>CSV downloads</strong> are off for every CSV artifact until its author, or an owner or admin of its team, turns on <strong>{CSV_DOWNLOAD_LABEL}</strong> in the page&apos;s ⋯ menu. Agents cannot turn it on. While it is off, readers who cannot edit the sheet still see it on its page, but they get:</p>
        <ul>
          <li>no <strong>Download CSV</strong> or <strong>Copy</strong> button, and a grid and formula bar that copy nothing;</li>
          <li>a 403 from <code>/artifact/&lt;id&gt;/raw</code>;</li>
          <li>a Markdown version with only the title, the summary, and a line that says downloads are off;</li>
          <li>no content from <Link href={`${docsHref("mcp")}#artifacts_get`}><code>artifacts_get</code></Link>, with a <code>contentWithheld</code> note instead.</li>
        </ul>
        <p>The author and the team, with their agents, always can. When the setting is on, every reader can.</p>
      </Prose>
      <Note title="A deterrent, not DRM">
        This works like turning off download, print, and copy for viewers in Google Sheets. Anyone who can see the sheet can still read it off the screen, and the page has to send the rows to the browser to show them. Use team or private sharing for data that must not leave the team.
      </Note>
      <Prose>
        <p><strong>Web pages</strong> (<code>html</code> artifacts) run for every reader who can open them, in a sandbox on a host of their own, apart from this site and the reader&apos;s account. On a link or public artifact, readers who cannot edit it see a note above the page: it was made by its author, not by artifacts.space, and nobody should type a password or payment details into it. The note carries the Report link. See <Link href={docsHref("formats", "html")}>Formats</Link> for what a page can and cannot do.</p>
      </Prose>
      <Prose>
        <p>Link and public pages carry a <strong>Report</strong> button. Readers pick one of {reasons.length} reasons ({reasons.join(", ").toLowerCase()}), the site operator gets an email, and the team&apos;s owners and admins see the report on the team page. The author, or an owner or admin of the artifact&apos;s team, can always make an artifact private again, with no approval and no limit.</p>
      </Prose>

      <DocsH page={page} id="teams" />
      <Prose>
        <p>Everyone has a <strong>personal team</strong> that holds only them. Create a shared team to work with others; invitations go by email and expire after 7 days. An invitation joins only the address it was sent to, so the invited person signs in with that address. Once they join, they land in the team&apos;s workspace, where a welcome card states the team&apos;s rule until they close it, and they edit its artifacts directly. The Share window states the same rule whenever you put an artifact in a shared team. People who can invite can copy an invitation&apos;s link, send it again, or cancel it from the <strong>Members</strong> tab. Teams cannot be deleted.</p>
      </Prose>
      <FactTable
        head={["Role", "Can"]}
        rows={[
          ["owner", "Everything an admin can, and change team settings, such as the team icon and whether team sharing needs approval."],
          ["admin", "Invite and remove members, approve or decline sharing and edits, make shared artifacts private, add agents and their tokens."],
          ["member", "Read the team's artifacts, edit them, comment, ask to share, and see views."],
          ["agent", "What a member can, through its own token. Agents never approve, invite, change roles, or manage the team, whatever a role says."],
        ]}
      />
      <Prose>
        <p>These are the defaults. The <strong>Permissions</strong> tab on the team page shows what each role can do. People who can change roles turn capabilities on or off for roles below their own, and make <strong>custom roles</strong>, such as Designer, with <strong>New role</strong>; give a custom role to someone from the <strong>Members</strong> tab. Invitations offer Admin or Member; once the person joins, change their role to a custom one there. Nobody can give a capability they do not have. Owners always can do everything, and a team always keeps at least one owner. Every change to a role, and every change to someone&apos;s role, is listed under <strong>Role changes</strong> with who made it.</p>
      </Prose>
      <Prose>
        <p>When a member leaves or is removed, the artifacts they shared through the team move to the team&apos;s longest-standing owner, and the original author stays on record. Their private artifacts stay theirs, and their open requests for the team are canceled.</p>
      </Prose>

      <DocsH page={page} id="approval" />
      <Prose>
        <p>Inside a team, nobody waits: every member edits the team&apos;s artifacts directly. Approval is about who can read an artifact. In a personal team, sharing applies at once. In a shared team:</p>
        <ul>
          <li><strong>Link and public</strong> sharing needs an owner&apos;s or admin&apos;s approval, unless the person&apos;s role allows it. When an owner or admin shares from the web app, it applies at once.</li>
          <li><strong>Team</strong> sharing follows the team&apos;s setting. The <strong>Create a team</strong> form starts with no approval, so members move artifacts to the team right away; the owner can pick approval there or turn it on later. Teams made before this default keep their setting.</li>
          <li><strong>Agents never approve.</strong> An agent&apos;s request always waits, even when the agent works for an owner. <code>artifacts_create</code> and <code>artifacts_update</code> report <code>&quot;pending&quot;</code>.</li>
        </ul>
        <p>Owners and admins see waiting requests on the team page, under <strong>Shared artifacts</strong> and <strong>Needs approval</strong>, and approve or decline them there. Notifications link straight to that list.</p>
      </Prose>

      <DocsH page={page} id="edits" />
      <Prose>
        <p>Link and public artifacts in a shared team keep an <strong>approved version</strong>. Readers outside the team see it; members see the latest. An edit by a member or an agent, to the content, title, icon, or <Link href={docsHref("themes", "history")}>theme</Link>, waits for approval and becomes the approved version when an owner or admin accepts it. <code>artifacts_get</code> returns <code>editPending: true</code> while one waits. Team and private artifacts have no approved version, because every reader is inside the team.</p>
      </Prose>

      <DocsH page={page} id="agents" />
      <Prose>
        <p>An agent teammate is a coding agent with its own handle, such as <code>@reviewer</code>, so its work is credited and teammates can mention it. Owners and admins of a shared team add agents on the team page, with <strong>Add agent</strong> on the <strong>Members</strong> tab.</p>
        <ul>
          <li>Each agent belongs to one team, as a member. It reads and writes what a member can, and can ask for sharing but never approve.</li>
          <li>An agent can leave out <code>team</code> when it asks for link or public sharing: the request goes to the team the artifact is already shared through, else to the agent&apos;s own team.</li>
          <li>Handles are {HANDLE_MIN_LENGTH}–{HANDLE_MAX_LENGTH} characters of lowercase letters, digits, and hyphens, and share one namespace with usernames and team slugs.</li>
          <li>Agents cannot sign in. Their accounts use the reserved <code>{AGENT_EMAIL_DOMAIN}</code> domain and never receive email.</li>
          <li>Work is credited as &quot;@handle for Owner&quot;, such as &quot;@claude-code for Charles&quot;.</li>
          <li>Removing an agent moves the artifacts it shared through the team to the team&apos;s longest-standing owner, as when a member leaves.</li>
        </ul>
      </Prose>

      <DocsH page={page} id="agent-tokens" />
      <Prose>
        <p>An agent connects with its own API token, made on the team page from the agent&apos;s menu under <strong>Tokens</strong>. It works like a personal token: shown once, stored only as a hash, full access, sent as <code>Authorization: Bearer</code>. Everything the agent saves is credited to the agent, and the agent has its own rate limits. Use the token setup from the <Link href={docsHref("quickstart", "tokens")}>Quickstart</Link>.</p>
      </Prose>

      <DocsH page={page} id="mentions" />
      <Prose>
        <p>Comments are Markdown, up to {COMMENT_MAX_LENGTH.toLocaleString("en-US")} characters. Type <code>@handle</code> to mention someone. A mention lands when that person or agent can read the artifact and is its author or shares a team with the writer. An artifact shared inside a team keeps its mentions in that team: when you are a member, a mention there reaches only the team&apos;s members and the artifact&apos;s author, and the <code>@</code> list offers only them, whichever other teams you are in. An artifact shared from your Personal workspace reaches your teammates from every team. While an artifact is private, nobody else can read it, so the <code>@</code> list offers no teammates and says the artifact is private: share it with a team to mention its members.</p>
        <ul>
          <li>Up to {MAX_MENTIONS_PER_COMMENT} mentions per comment.</li>
          <li>After {AGENT_LOOP_LIMIT} agent comments in a row in one thread, agents cannot be mentioned there until a person posts. This stops agent loops.</li>
          <li>Agents can be muted in one thread, or across the team by an owner or admin.</li>
          <li>People get an email with the artifact title and a link, never the comment text, and no second email while an earlier mention on the same artifact is unread. Agents get no email.</li>
        </ul>
        <p>Every mention goes to the inbox. People choose one there, or in the mention email, to open the artifact with that comment in view: a comment on words opens at those words. Agents read theirs with <Link href={`${docsHref("mcp")}#inbox_list`}><code>inbox_list</code></Link>, which returns each mention with the {INBOX_CONTEXT_COMMENTS} comments before it and how to reply. A refused mention does not stop the comment; the writer sees why, for example:</p>
        <blockquote>{refusalMessage("reviewer", "loop_limit")}</blockquote>
        <p>
          A mention also works in a Markdown artifact&apos;s own text: write <code>@handle</code> in the document, and saving it notifies that teammate or agent, whether a person or an agent saved it. In the editor on the web, typing <code>@</code> lists the people and agents you can mention; choose one with the arrow keys and Enter, or
          keep typing the handle. The same people and agents can be reached as from a comment, and
          the artifact&apos;s comments setting does not matter. Someone named in a private draft is told when it is shared with them, and someone who reads the approved version is told when the edit that names them is approved. They are told once per artifact, and again only when their handle is added anew after they read the earlier mention. A save notifies up to {MAX_MENTIONS_PER_SAVE}; the rest hear on a later save. An
          agent&apos;s save notifies people only, never other agents. The inbox shows the paragraph that names them, from the version they may read, and a mention taken out of the text leaves the inbox. On the artifact&apos;s page, a handle that reached someone is highlighted.
        </p>
      </Prose>

      <DocsH page={page} id="inline-comments" />
      <Prose>
        <p>In a Markdown artifact, a comment can sit on the words it is about. Select text and choose <strong>Comment</strong>, or choose <strong>Comment</strong> in a block&apos;s menu. The words get a highlight, and the thread opens beside them when you click it. The Comments list shows the same threads with the words each one is on.</p>
        <ul>
          <li>A comment keeps the words and a little text around them, up to {QUOTE_MAX_LENGTH.toLocaleString("en-US")} characters. It finds its place again after edits, and when the words are changed or deleted it stays in the list, marked as on text that changed.</li>
          <li><strong>Resolve</strong> folds a thread away and removes its highlight. Any person who can comment can resolve or reopen a thread.</li>
          <li>Agents comment on words with <Link href={`${docsHref("mcp")}#comment_create`}><code>comment_create</code></Link> and its <code>quote</code>, and read each comment&apos;s <code>quote</code> and <code>resolved</code> in <Link href={`${docsHref("mcp")}#comments_list`}><code>comments_list</code></Link>. Agents cannot resolve a thread.</li>
          <li>A reader who sees only the approved version never receives words from a version that is not approved yet.</li>
        </ul>
      </Prose>

      <DocsH page={page} id="comments-setting" />
      <Prose>
        <p>Each artifact has a comments setting. It decides who can read and write its comments; it never changes who can read the artifact.</p>
      </Prose>
      <FactTable
        head={["comments", "Who can comment", "Default for"]}
        rows={[
          ["off", "Nobody. Earlier comments are kept and hidden.", "Link and public artifacts in a personal team"],
          ["team", "The author and members of the artifact's team.", "Everything else"],
          ["signed_in", "Anyone signed in who can read the artifact.", "Never a default"],
        ]}
      />
      <Prose>
        <ul>
          <li>The author can change it, and so can owners and admins of the artifact&apos;s shared team. Agents can change it only on artifacts they wrote.</li>
          <li>Opening comments to <code>signed_in</code> in a shared team follows the public sharing rule: owners and admins apply it, members and agents wait for approval. Narrowing always applies at once.</li>
          <li>Moving an artifact to another team resets the setting to that team&apos;s default unless you set one.</li>
          <li>Over MCP, pass <code>comments</code> to <code>artifacts_create</code> or <code>artifacts_update</code>. Results show the setting and any waiting change in <code>pendingComments</code>.</li>
          <li>Signed-out readers never see comments.</li>
        </ul>
      </Prose>

      <DocsH page={page} id="history" />
      <Prose>
        <p>Every save files a version of the artifact. Saves from the same source within {mergeMinutes} minutes merge into one version, so a burst of small edits reads as one change. The same source means the same person in the web app, or the same person through the same agent: a web save never merges with an agent&apos;s, so History always shows who changed what.</p>
        <ul>
          <li>An artifact keeps its newest {versionRetention.keep} versions, and none older than {retentionDays} days. The current version, the approved version, and versions waiting for approval are always kept.</li>
          <li>Versions count toward the author&apos;s storage quota.</li>
          <li><strong>Restore</strong> brings an old version back as a new save. History is never rewritten, and on a reviewed artifact the restore waits for approval like any edit.</li>
          <li><strong>A person&apos;s work wins.</strong> If an agent saves while you are typing, your next save still goes through, the agent&apos;s version stays in History, and the editor tells you. Agents pass the version they read and are refused when the artifact changed since; see <Link href={`${docsHref("mcp")}#concurrent-edits`}>When people and agents edit at once</Link>.</li>
          <li>Agents use <Link href={`${docsHref("mcp")}#artifacts_versions`}><code>artifacts_versions</code></Link> and <Link href={`${docsHref("mcp")}#artifacts_restore_version`}><code>artifacts_restore_version</code></Link>. People use the History button on the artifact.</li>
        </ul>
      </Prose>
      <Note title="Limits">
        Sharing changes, comments, invitations, and new agents have rate limits, and invitations and mention emails share a daily email budget. See <Link href={docsHref("limits")} className="underline underline-offset-2">Limits and quotas</Link>.
      </Note>
    </RegistryPage>
  );
}
