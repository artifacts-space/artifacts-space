import { SENDIR_DAILY_RECIPIENTS } from "@/lib/email/budget-rules";

/**
 * Every rate limit in one place. Counts are per key (a user, a token, a team,
 * or a hashed network address for signed-out visitors) per window. Limits are
 * runaway-only: generous for real work (about one request a second for a
 * person), and they stop runaway agents and scripted abuse. Never ration.
 */
const quarterHour = 900;
const hour = 3600;
const day = 86_400;

/**
 * Rate-limit counters (rate_limit_bucket rows) older than this many days are
 * deleted. The longest window is a day, and a sliding window also reads the
 * window before, so three days keeps every count a decision can need. The
 * privacy page states this number.
 */
export const rateLimitRetentionDays = 3;

export const rateLimits = {
  /** New artifacts per user per hour, from the web app and MCP together. */
  artifactCreate: { limit: 120, windowSeconds: hour },
  /** Artifact edits (content, fields, or attached files) per user per hour, from the web app and MCP together. */
  artifactUpdate: { limit: 1200, windowSeconds: hour },
  /**
   * Web editor autosaves that continue an open editing session, per user per
   * hour. They fold into the session's one version, so they count here
   * instead of artifactUpdate (the session's first save counts there). The
   * editor sends at most one every 2 seconds (1,800 an hour, see
   * autosave-rules.ts); this is the runaway cap.
   */
  artifactAutosave: { limit: 3600, windowSeconds: hour },
  /** Artifact edits per MCP token per hour, so one runaway agent leaves room for the person's other agents. */
  artifactUpdateByToken: { limit: 600, windowSeconds: hour },
  /** Project and tag changes (moving artifacts, creating, renaming, merging, deleting projects) per user per hour. */
  organize: { limit: 1200, windowSeconds: hour },
  /**
   * Agent harness choices ("Made with" on an artifact, the agent of a
   * connection) per user per hour. A label that files no version, so it has
   * its own bucket and never uses up artifact saves.
   */
  harnessChoice: { limit: 600, windowSeconds: hour },
  /**
   * "I'm editing" signals from the web editor per user per hour (src/lib/edits).
   * The editor sends at most one every 20 seconds while the person types, so
   * 180 an hour per open editor; this is the runaway cap.
   */
  editLease: { limit: 1200, windowSeconds: hour },
  /**
   * "Did it move on?" checks from an open canvas or interface per user per
   * hour (src/lib/edits/catch-up-rules.ts). An editor asks when its tab comes
   * back, at most once every 5 seconds; this is the runaway cap. Over it the
   * answer is "nothing newer", and the next reload shows the newest save.
   */
  catchUp: { limit: 600, windowSeconds: hour },
  /**
   * Live save streams opened per user per hour (src/lib/live). An open,
   * visible editor holds one stream, which the server ends every
   * LIVE_STREAM_MS and the browser opens again, so about 13 an hour per
   * editor, plus one each time its tab comes back; this is the runaway cap.
   */
  liveSaves: { limit: 600, windowSeconds: hour },
  /**
   * MCP `initialize` requests whose clientInfo is stored, per user per hour.
   * Over the limit the request still runs; only the clientInfo is not stored,
   * so a client that renames itself on every connect cannot churn the row.
   */
  clientInfoRecord: { limit: 600, windowSeconds: hour },
  /** Reads (MCP read tools and opening artifacts in the workspace) per user per hour. */
  readByUser: { limit: 3600, windowSeconds: hour },
  /** MCP read tool calls per token per hour. */
  readByToken: { limit: 1800, windowSeconds: hour },
  /** File views and downloads (/api/files) per network address per hour. */
  fileDownloadByNetwork: { limit: 3600, windowSeconds: hour },
  /**
   * Every /api/files request per network address per hour: views and
   * downloads, and video and audio playback follow-ups (a Range that starts
   * past the first byte: seeks and later parts), which skip the view limit
   * above (download-limit-rules.ts). The total no Range header can get past.
   */
  fileRequestByNetwork: { limit: 7200, windowSeconds: hour },
  /** The same follow-ups for one file, per network address per hour: the header is the client's to send, so no one file gets the whole budget. */
  fileRangeByNetworkFile: { limit: 1800, windowSeconds: hour },
  /**
   * Page file requests (a page host's /f/<token>/<path>, src/lib/page-files/serve.ts)
   * per network per hour, IPv6 by its /64. Each one that carries a token the
   * server can open costs a lookup and a stream; a page may hold 100 files,
   * so one view can be 100 requests. A request without such a token is
   * refused before this is counted and reads no database.
   */
  pageFileByNetwork: { limit: 18_000, windowSeconds: hour },
  /**
   * Page file addresses made per viewer per hour (src/lib/page-files/actions.ts):
   * one per view of an HTML artifact that has page files, keyed by the person,
   * or by the network for a signed-out reader. Each one runs the artifact's
   * access check.
   */
  pageAddress: { limit: 3600, windowSeconds: hour },
  /**
   * Team icon views (/api/teams/<id>/icon) per signed-in member per hour.
   * Only members can load an icon, so each person gets their own budget and
   * an office behind one address never shares one. Browsers keep each icon
   * for a day (teamIconCacheControl), so a member normally loads each one
   * about once a day. A page shows at most a few dozen icons; this still
   * covers 30 page loads an hour of 36 icons each with the cache off. The
   * route streams icons itself, so this also caps what one member costs:
   * at most 1,200 x 1 MB (TEAM_ICON_UPLOAD_MAX_BYTES), about 1.2 GB an
   * hour, where a real icon is a few dozen KB.
   */
  teamIconByUser: { limit: 1200, windowSeconds: hour },
  /**
   * Team icon views per network address per hour: an abuse backstop only,
   * for many accounts or signed-out requests from one address. A 500-person
   * office whose members each load 50 icons in one hour (more than a cold
   * cache on a busy morning) makes 25,000, under this. Worst case it lets
   * one address pull about 30 GB an hour of 1 MB icons, and only with 25 or
   * more accounts each at its own 1,200 limit; real icons are a few dozen KB.
   */
  teamIconByNetwork: { limit: 30_000, windowSeconds: hour },
  /** Artifact page views (/artifact/<id>) per network address per hour. */
  artifactPageByNetwork: { limit: 1800, windowSeconds: hour },
  /** Counted page views (the view beacon) per network address per hour, across all artifacts. Over the limit, views are not counted; the page is unaffected. */
  viewByNetwork: { limit: 1200, windowSeconds: hour },
  /** Counted page views of one artifact per network address per hour, so one address cannot inflate a page's views. */
  viewByNetworkArtifact: { limit: 60, windowSeconds: hour },
  /** Artifact preview images rendered per network address per hour. Only CDN misses count; crawlers share addresses and retry, so it is generous. */
  ogImageByNetwork: { limit: 3600, windowSeconds: hour },
  /** Sharing changes per user per hour (making an artifact private is never limited). */
  sharingRequest: { limit: 30, windowSeconds: hour },
  /** Reports per signed-in user per hour. */
  reportByUser: { limit: 10, windowSeconds: hour },
  /**
   * Reports per network address, signed in or not: a short window, so a
   * reader behind a shared address (an office, a school, mobile carrier NAT)
   * waits minutes, not an hour, plus a daily ceiling. Report emails share the
   * non-sign-in email budget (src/lib/email/budget-rules.ts) with invitations
   * and mentions, so one address may file only a few a day.
   */
  reportByNetwork: { limit: 5, windowSeconds: quarterHour },
  reportByNetworkDay: { limit: 10, windowSeconds: day },
  /** Reports about one artifact per network address per hour. Each report emails the site operator. */
  reportByNetworkArtifact: { limit: 3, windowSeconds: hour },
  /**
   * "Something's not working" reports per signed-in person per hour. Each
   * one posts to the team's Slack channel, so a person may send a few.
   */
  feedbackByUser: { limit: 5, windowSeconds: hour },
  /** Started file uploads per user per hour, from the web app and MCP together. */
  fileUpload: { limit: 200, windowSeconds: hour },
  /**
   * Page file uploads started through page_files_request_uploads per user
   * per hour, counted per file. One call may ask for a whole site (100
   * files), so these have their own budget: ten whole sites an hour, and
   * the single-file limit above stays what it was.
   */
  pageFileUpload: { limit: 1000, windowSeconds: hour },
  /**
   * Frame capture needed-list calls per person per hour (src/lib/canvas/captures.ts).
   * An open canvas asks when it opens, when its tab comes back, and after
   * each batch it drew: a few calls per visit. This is the runaway cap.
   */
  frameCaptureNeeded: { limit: 1200, windowSeconds: hour },
  /**
   * Frame captures started per person per hour. A full board is 24 frames in
   * two modes, 48 captures, so this is 25 full boards drawn from scratch in
   * an hour; an edit redraws only the frames it changed.
   */
  frameCaptureStart: { limit: 1200, windowSeconds: hour },
  /**
   * Frame captures started for one canvas per 10 minutes, by everyone who may
   * edit it together: 12 redraws of a full board. It is counted only after
   * the edit access check, so nobody else can use up a canvas's budget.
   */
  frameCaptureStartByArtifact: { limit: 600, windowSeconds: 600 },
  /**
   * Frame capture finish calls per person per hour. A capture is finished
   * once, so this matches the captures a person may start. Each call reads
   * the capture's parts from storage, and repeated or parallel calls on one
   * capture would each read them again; this bounds that.
   */
  frameCaptureFinish: { limit: 1200, windowSeconds: hour },
  /**
   * Frame images read per person per hour (canvas_frame_image), on top of
   * the MCP read limits. A full board is 24 frames; a tall frame is a few
   * parts. Each read fetches up to 300 KB from storage and hands it to a
   * model, so this is lower than the plain read limits.
   */
  frameImageRead: { limit: 600, windowSeconds: hour },
  /**
   * Pictures of HTML pages drawn per person per hour (artifacts_page_image).
   * Each one runs a hosted browser for a few seconds, which the site pays
   * for, so this is the lowest of the read limits: a check after every save
   * of a busy hour still fits.
   */
  pageImageRead: { limit: 120, windowSeconds: hour },
  /** Comments per agent per minute and per hour. Agents are stricter, to stop runaway loops. */
  agentCommentMinute: { limit: 6, windowSeconds: 60 },
  agentCommentHour: { limit: 60, windowSeconds: hour },
  /** Comments per person per minute and per hour. */
  personCommentMinute: { limit: 20, windowSeconds: 60 },
  personCommentHour: { limit: 300, windowSeconds: hour },
  /** Threads resolved or reopened per person per minute and per hour, so nobody hides a team's comments in a loop. */
  commentResolveMinute: { limit: 30, windowSeconds: 60 },
  commentResolveHour: { limit: 300, windowSeconds: hour },
  /** Team invitations per inviting person per hour and per day, and per team per day. Each one sends an email. */
  teamInviteByUserHour: { limit: 20, windowSeconds: hour },
  teamInviteByUserDay: { limit: 50, windowSeconds: day },
  teamInviteByTeamDay: { limit: 100, windowSeconds: day },
  /**
   * Sign-in links per network address. Every link is an email, and a link to
   * a made-up address bounces, which hurts the site's sending reputation for
   * everyone. The one-minute window stops a scripted burst after two emails
   * (five links to made-up addresses in two seconds once got through). The
   * 15-minute window still lets a group behind one shared address sign in
   * together within a few minutes, and a refused network waits minutes, not
   * an hour. The daily ceiling keeps one address to a tenth of Sendir's
   * daily recipient cap, which every sign-in on the site shares: once the cap
   * is spent, nobody gets a sign-in link until midnight UTC.
   */
  magicLinkByNetworkMinute: { limit: 2, windowSeconds: 60 },
  magicLinkByNetwork: { limit: 10, windowSeconds: quarterHour },
  magicLinkByNetworkDay: { limit: Math.floor(SENDIR_DAILY_RECIPIENTS / 10), windowSeconds: day },
  /**
   * Sign-in links per email address, from any network, so nobody can flood
   * one inbox: one a minute (a second click waits for the first email), and
   * a few an hour.
   */
  magicLinkByEmailMinute: { limit: 1, windowSeconds: 60 },
  magicLinkByEmail: { limit: 5, windowSeconds: hour },
  /**
   * Opening and using team invitation links (the link's check and its Join)
   * per network (an IPv6 client counts by its /64). A person needs two or
   * three, but a company behind one address may invite dozens of people at
   * once, so it is high; the secret cannot be guessed, so this only caps a
   * script that hammers the page. Refused tries count too.
   */
  invitationLinkByNetwork: { limit: 120, windowSeconds: quarterHour },
  /**
   * The same, per invitation, from any network: counted only when the
   * secret opened that invitation, so wrong secrets never use up the real
   * link's tries. A person needs a handful; this caps a link that leaked
   * and is hammered from many networks.
   */
  invitationLinkByInvitation: { limit: 20, windowSeconds: quarterHour },
  /**
   * Password sign-in tries per network (password-sign-in-rules.ts; an IPv6
   * client counts by its /64). Only accounts the owner gave a password can
   * sign in this way, so real use is a handful a day; each try also costs a
   * password hash, which these cap. Refused tries count too, so a guessing
   * script stays refused.
   */
  passwordSignInByNetwork: { limit: 20, windowSeconds: quarterHour },
  passwordSignInByNetworkDay: { limit: 100, windowSeconds: day },
  /**
   * Password sign-in tries for one email address from one network. Someone
   * else's tries from their own network never count here, so they cannot
   * lock a reviewer out.
   */
  passwordSignInByNetworkEmail: { limit: 10, windowSeconds: quarterHour },
  /**
   * Failed password sign-ins for one email address from every network,
   * counted after the answer (a refused try never counts). Reviewer passwords
   * are set only by the owner's script, from random bytes far beyond guessing
   * range, and no person chooses one, so this ceiling caps noise, not
   * guessing. The real harm is someone who knows a reviewer address keeping
   * the account locked through a review, so the window is an hour: that
   * bounds the lockout. The per-network limits above do the fast refusals.
   * Known and unknown addresses are counted alike.
   */
  passwordSignInFailuresByEmail: { limit: 500, windowSeconds: hour },
  /** New teams, agents, and access tokens per person per hour. Each agent gets its own limits, so agents are capped too. */
  teamCreate: { limit: 10, windowSeconds: hour },
  agentCreate: { limit: 20, windowSeconds: hour },
  tokenCreate: { limit: 30, windowSeconds: hour },
  /** Browsers turned on for notifications, and test notifications, per person per hour. Each test calls the push services. */
  pushDevice: { limit: 30, windowSeconds: hour },
  pushTest: { limit: 10, windowSeconds: hour },
  /**
   * MCP app registrations (OAuth dynamic client registration) per network
   * address per hour (an IPv6 client counts by its /64). Hosted apps register from a few shared addresses, often
   * once per connection, so this is high. Registrations nobody approved are
   * capped per address as well (oauthLimits.maxUnapprovedClientsPerNetwork),
   * so one address cannot fill the shared pool of unapproved apps.
   */
  oauthRegister: { limit: 300, windowSeconds: hour },
  /** OAuth authorization requests per network address per hour. */
  oauthAuthorize: { limit: 60, windowSeconds: hour },
  /**
   * Every OAuth token request per network address per hour (an IPv6 client
   * counts by its /64, as for every OAuth token and registration limit): a
   * load backstop only. Hosted apps send every user's refreshes from a few shared
   * addresses, about one per person per hour, so this covers some 30,000
   * active people behind one address (10 a second on average). A looping
   * connection is stopped by oauthRefreshByConnection, and costly failures
   * by oauthTokenFailuresByNetwork.
   */
  oauthToken: { limit: 36_000, windowSeconds: hour },
  /**
   * OAuth token requests per network address that present no code or
   * refresh token this server issued to their client, counted when they
   * arrive, plus requests with one that Better Auth then refuses. Over the
   * limit, a request waits only when answering it costs more than a few
   * lookups: it carries no code or refresh token, names no client the plain
   * way (a client assertion must be verified), or names a metadata-document
   * app we have not stored (its document would be fetched). Every other
   * request still goes on to Better Auth (src/lib/oauth/token-limits.ts), so
   * a connection whose token we no longer hold hears invalid_grant and asks
   * the person to connect again; a hosted app's shared address is often over
   * this limit, and a 429 would only be retried. Guessing is stopped by the
   * size of the secrets (about 182 bits or more) and the oauthToken
   * backstop, which also bounds the lookups.
   */
  oauthTokenFailuresByNetwork: { limit: 60, windowSeconds: quarterHour },
  /**
   * Successful refreshes per connection (one person and one app) per hour,
   * from any address. A connection refreshes about once an hour per open
   * session; this stops one in a loop without touching the app's other users.
   */
  oauthRefreshByConnection: { limit: 60, windowSeconds: hour },
} as const satisfies Record<string, { limit: number; windowSeconds: number }>;

export type RateLimitName = keyof typeof rateLimits;

/** What each limit protects, in words for the error message. */
export const rateLimitMessages: Record<RateLimitName, string> = {
  artifactCreate: "You have created a lot of artifacts in the last hour.",
  artifactUpdate: "You have changed artifacts a lot in the last hour.",
  artifactAutosave: "You have saved changes a lot in the last hour.",
  artifactUpdateByToken: "This connection has changed artifacts a lot in the last hour.",
  organize: "You have changed projects and tags a lot in the last hour.",
  harnessChoice: "You have changed agent labels a lot in the last hour.",
  editLease: "Your editors have said you are typing a lot in the last hour.",
  catchUp: "Your open artifacts have checked for changes a lot in the last hour.",
  liveSaves: "Your open artifacts have asked for live updates a lot in the last hour.",
  clientInfoRecord: "Your agents have connected a lot in the last hour.",
  readByUser: "You have read a lot of artifacts in the last hour.",
  readByToken: "This connection has read a lot in the last hour.",
  fileDownloadByNetwork: "Your network has opened a lot of files in the last hour.",
  fileRequestByNetwork: "Your network has opened or played a lot of files in the last hour.",
  fileRangeByNetworkFile: "Your network has played this file a lot in the last hour.",
  pageFileByNetwork: "Your network has loaded a lot of page files in the last hour.",
  pageAddress: "You have opened a lot of pages in the last hour.",
  teamIconByUser: "You have loaded a lot of team icons in the last hour.",
  teamIconByNetwork: "Your network has loaded a lot of team icons in the last hour.",
  artifactPageByNetwork: "Your network has opened a lot of artifact pages in the last hour.",
  viewByNetwork: "Your network has opened a lot of artifact pages in the last hour, so further views are not counted.",
  viewByNetworkArtifact: "Your network has opened this artifact a lot in the last hour, so further views are not counted.",
  ogImageByNetwork: "Your network has loaded a lot of artifact preview images in the last hour.",
  sharingRequest: "You have changed sharing a lot in the last hour.",
  reportByUser: "You have sent a lot of reports in the last hour.",
  reportByNetwork: "We have received a lot of reports from your network in the last few minutes.",
  reportByNetworkDay: "We have received a lot of reports from your network today.",
  reportByNetworkArtifact: "We have received a lot of reports about this artifact from your network in the last hour.",
  feedbackByUser: "You have sent several problem reports in the last hour.",
  fileUpload: "You have uploaded a lot of files in the last hour.",
  pageFileUpload: "You have uploaded a lot of page files in the last hour.",
  frameCaptureNeeded: "Your open canvases have asked which frames to draw a lot in the last hour.",
  frameCaptureStart: "Your browser has drawn a lot of frame images in the last hour.",
  frameCaptureStartByArtifact: "A lot of frame images were drawn for this canvas in the last few minutes.",
  frameCaptureFinish: "Your browser has finished a lot of frame images in the last hour.",
  frameImageRead: "You have read a lot of frame images in the last hour.",
  pageImageRead: "You have drawn a lot of pages in the last hour.",
  agentCommentMinute: "You have posted a lot of comments in the last minute.",
  agentCommentHour: "You have posted a lot of comments in the last hour.",
  personCommentMinute: "You have posted a lot of comments in the last minute.",
  personCommentHour: "You have posted a lot of comments in the last hour.",
  commentResolveMinute: "You have resolved or reopened a lot of comments in the last minute.",
  commentResolveHour: "You have resolved or reopened a lot of comments in the last hour.",
  teamInviteByUserHour: "You have sent a lot of invitations in the last hour.",
  teamInviteByUserDay: "You have sent a lot of invitations today.",
  teamInviteByTeamDay: "This team has sent a lot of invitations today.",
  magicLinkByNetworkMinute: "Your network has asked for several sign-in links in the last minute.",
  magicLinkByNetwork: "Your network has asked for a lot of sign-in links in the last few minutes.",
  magicLinkByNetworkDay: "Your network has asked for a lot of sign-in links today.",
  magicLinkByEmailMinute: "This email address asked for a sign-in link in the last minute. Check your inbox and spam folder for it.",
  magicLinkByEmail: "This email address has asked for a lot of sign-in links in the last hour.",
  invitationLinkByNetwork: "Your network has opened a lot of invitation links in the last few minutes.",
  invitationLinkByInvitation: "This invitation link was opened a lot in the last few minutes.",
  passwordSignInByNetwork: "Your network has tried to sign in with a password a lot in the last few minutes.",
  passwordSignInByNetworkDay: "Your network has tried to sign in with a password a lot today.",
  passwordSignInByNetworkEmail: "You have tried to sign in to this email address a lot in the last few minutes.",
  passwordSignInFailuresByEmail: "This email address has had a lot of failed password sign-ins in the last hour.",
  teamCreate: "You have created a lot of teams in the last hour.",
  agentCreate: "You have added a lot of agents in the last hour.",
  tokenCreate: "You have created a lot of access tokens in the last hour.",
  pushDevice: "You have turned on browser notifications a lot in the last hour.",
  pushTest: "You have sent a lot of test notifications in the last hour.",
  oauthRegister: "Your network has registered a lot of apps in the last hour.",
  oauthAuthorize: "Your network has started a lot of app connections in the last hour.",
  oauthToken: "Your network has asked for a lot of access tokens in the last hour.",
  oauthTokenFailuresByNetwork: "Your network has sent a lot of token requests that failed in the last few minutes. Requests that name a registered app and carry a code or refresh token still get an answer.",
  oauthRefreshByConnection: "This connection has refreshed its access a lot in the last hour.",
};
