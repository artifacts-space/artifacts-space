# The artifacts.space Markdown dialect

Markdown is the stored format of a Markdown artifact. Agents read and write
it over MCP, people edit it in the rich editor, and the read view, the
public page, the Markdown version (`.md`), and the link preview text all
draw it. This file gives the exact Markdown form of every block, so all of
them agree.

The base is GitHub-flavored Markdown (GFM). The editor parses it with
[marked](https://marked.js.org) through `@tiptap/markdown`; the read view
renders it with `react-markdown` and `remark-gfm`. Where the two could
disagree, the editor keeps the source as written (see "Raw blocks").

## Rules for every block

1. **It has one Markdown form.** Standard GFM where one exists. New blocks
   use, in order of preference: GFM, GitHub alerts (`> [!NOTE]`),
   `<details>`, image syntax with options in the URL fragment (media), then
   fenced blocks or `:::` directives.
2. **It round-trips.** Markdown loaded into the editor and saved without an
   edit comes back byte for byte. Rendered fresh (after an edit), it keeps
   its meaning: parsing the fresh Markdown gives the same editor content.
   `markdown-roundtrip.test.ts` checks both for every sample in
   `block-corpus.ts`.
3. **Every surface draws it.** The read view (`markdown-view.tsx`), the
   public page, the Markdown version (`src/lib/markdown`), and the link
   preview text (`src/lib/og/text-utils.ts`).
4. **Agents learn it** from `artifacts_formats_guide`
   (`src/lib/mcp/format-tools.ts`).
5. **Unknown syntax is never lost.** Anything the editor cannot show stays a
   raw block with its exact source.

## Blocks

| Block | Markdown form | Editor node |
| --- | --- | --- |
| Paragraph, bold, italic, strike, code, links | GFM | `paragraph` and marks |
| Headings 1–6 | `#` to `######` (setext `===` reads too, and is kept as written) | `heading` |
| Bulleted, numbered, and task lists | `-`, `1.`, `- [ ]` / `- [x]` | `bulletList`, `orderedList`, `taskList` |
| Quote | `>` | `blockquote` |
| Code block | Fenced with backticks, an optional language, and optional attributes in braces (below). The fence is one longer than any fence inside; tildes when the info string holds a backtick. | `codeBlock` |
| Mermaid diagram | A code block fenced as `mermaid`, with an optional view (below) | `codeBlock` with language `mermaid` |
| Table | GFM pipe table with optional alignment; `<br>` for a line break in a cell (below) | `table` |
| Divider | `---` | `horizontalRule` |
| Media: image, video, audio, PDF, file | Image syntax alone in its paragraph (below) | `media` |
| Block colors on a paragraph or heading (also in lists and quotes) | A color comment at the end of its text (below) | `color` and `background` attributes |
| Anything else | As written | `rawMarkdown` |

### Inline code in other marks

Inline code nests inside bold, italic, strike, and links, as GFM allows:
`**Set `color-scheme`,** then`, `[read `docs`](…)`. In the editor the code
mark sits beside those marks (`withNestableCode` in `markdown-schema.ts`)
and is always the innermost one, so backticks are written inside `**` and
`*`, never around them. When the other marks change part way through a run
of code, the run is written as several code spans, each in its own marks
(`` `ab`**`cd`**`ef` ``; `code-mark-spans.ts`), because a mark between
backticks would be literal text. Before this, bold text holding code kept
its whole block as written, a table included.

### Tables

A GFM pipe table: one line per row, and one line of inline text per cell
(marks, inline code, links). A line break in a cell is written `<br>`, as
GitHub reads it; Tiptap's table writer writes it that way, and the editor
(`markdown-cell-breaks.ts`), the read view (`remark-cell-breaks.ts` in
`src/lib/markdown`), and the link preview text read `<br>`, `<br/>`, and
`<br />` in a cell as a line break (`isLineBreakTag`). It is the only HTML a
cell reads: any other HTML in a table keeps the table as written, and a
`<br>` outside a table is raw HTML as before. A `|` inside a cell, also
inside inline code, is written `\|`.

The editor keeps every table in that shape after each change
(`TableShape`, `table-shape.ts`): Enter in a cell joins its paragraphs with
a line break; a pasted block in a cell becomes its lines (code keeps the
code mark) and media moves after the table; merged cells split into the
grid, content in the top-left place, so no neighbour changes column; header
cells are the first row only. Block triggers typed in a cell (`- `, `# `,
`> `) stay text, and the slash menu does not open in a cell.

### Media

An uploaded file shows in a document as image syntax, alone in its
paragraph: a blank line (or the start or end of the document) before and
after it.

```md
![Alt text](/api/files/<file id>)
![Alt text](/api/files/<file id> "Caption")
![Alt text](/api/files/<file id>#width=60 "Caption")
![Product walkthrough](/api/files/<file id>#video&width=80 "Two minutes")
![Customer interview](/api/files/<file id>#audio)
![Q3 report](/api/files/<file id>#pdf)
![budget.xlsx](/api/files/<file id>#file)
```

- **The URL** is the site-relative path `/api/files/<file id>`, where the id
  is the file's UUID. That route checks access on every request, so a media
  block never shows a file to someone who may not read it. Write it
  relative: the Markdown version makes link, image, and reference-definition
  targets absolute for readers outside the site (fenced and indented code
  blocks, also inside list items and quotes, and inline code, stay as
  written), and a save turns this site's own absolute file URLs back
  into the relative form (`absoluteFileLinks` and `relativeFileLinks`).
- **Options** follow `#`, joined with `&`, each at most once:
  - the kind: `video`, `audio`, `pdf`, or `file`. Leave it out for an image;
    `#image` reads as an image too, but is not written. When a URL names no
    kind, the read view shows the file as its type calls for (a video plays,
    a PDF opens; `shownMediaKind`).
  - `width=<10–100>`: a whole percent of the text column. Images and video
    only. Phones always use the full column. Without it, an image shows at its
    own size, never wider than the column.
  - When options are written, the kind comes first, then the width.
- **The text in brackets** is the alt text of an image, and the name shown
  for every other kind. It is plain text: Markdown punctuation in it is
  escaped with `\`, and an alt text with formatting or HTML character
  references stays a raw block.
- **The title** (`"…"`) is the caption, on one line. `"` and `\` in it are
  escaped with `\`. Single-quoted and parenthesized titles read too.
- **External images** (`![alt](https://…)`) become media blocks that never
  load. Images from other sites could track readers, so the read view shows
  their alt text and the editor shows a notice. Upload the image instead.
- **What stays as written (a raw block):** an image inside a line of text or
  with text on the next line, an image inside a list item, a URL with a query
  string or an unknown option, a relative path that is not `/api/files/`,
  and alt text with formatting. The read view still draws an upload inside
  text as an inline image.
- **Uploads attach on save.** Saving Markdown that names your own finished
  uploads attaches them to the artifact (`checkContentFiles` in
  `src/lib/files/attach.ts`); links to files you cannot use stay plain links
  that load only for people who may read those files. Every `/api/files/<id>`
  in the text counts, media and plain links alike (`markdownFileRefs`). The
  save reads the files the author may use, not the linked ids, so the
  author's own uploads are always found however many links come first, and
  the 50-file cap applies only to usable files, so many links never fail a
  save or a Restore.
- **Only documents hold media.** A ui artifact's Markdown block is text only:
  no media in its slash menu, and a pasted or dropped file is refused with a
  note, because ui saves attach only Image and File block files. Media
  already written in such a block stays as written. Full media in ui Markdown
  blocks is a later phase.
- **Content media and plain attachments.** A file a content save attached
  (the save named the editor's own upload, so the save attached it) is
  content media: `artifact_file.attached_by_content` (set by
  `attachFileRows`; see `src/lib/files/content-files.ts`). A file attached any
  other way (`files_attach`, the Files panel) is a plain attachment, even if
  content links it later. So is every file attached before the column
  existed: nothing records how those came in.
- **Access follows the artifact.** People who can read the artifact can load
  its media. Readers of the approved version (outside the team) load only
  files attached by that version's time, and never content media the
  approved version does not show (`served-images.ts`). Being content media
  is kept on the file row, so it holds after pruning deletes the versions
  that showed it. Plain attachments are never hidden this way.
- **Removed media is kept for Restore, then deleted.** A save that drops an
  embedded file always files its own version, so Restore brings it back
  (`dropsShownImage`). While only older versions name content media, it does
  not count toward the limit on files in a document's text
  (`fileLimits.maxInlineFilesPerArtifact`; `countHistoryOnlyFiles`,
  `limit-rules.ts`); once no
  version names it, history pruning deletes it (`pruneUnusedContentFiles` in
  `src/lib/files/icon-cleanup.ts`). The row is deleted in one statement that
  checks the artifact's current content, icon, and cover, and every
  version's, again, so a save
  that has just written content naming it keeps it; then its R2 object goes.
  A file attached in the last five minutes is never deleted, as a margin for
  a save still in flight (a save attaches the uploads it names in the same
  statement that writes its content, so a refused save attaches nothing). Plain
  attachments are never deleted this way.

The rules are in `src/lib/files/media-rules.ts` (URL form, kinds, widths) and
`media-markdown.ts` (the block both ways).

### Code block attributes

A fenced code block can end its opening line with attributes in braces,
after the language:

````md
```mermaid {view=split caption="How a change ships"}
flowchart TD
  A[Plan] --> B{Approved?}
```

```ts {caption="The answer, typed" wrap=true}
const answer: number = 42;
```
````

- **Form:** a space, then `{`, then `key=value` pairs separated by spaces,
  then `}` as the last thing on the line. A value is a bare word, or
  double-quoted with `\"` and `\\` escaped. Rules are in
  `src/lib/markdown/fence-info.ts`.
- **`view`** (mermaid blocks only): how the block shows, to every reader.
  `preview`, the default, shows the diagram; `code` shows only the source as
  a code block, and never loads Mermaid; `split` shows both, the source
  first. Split is side by side when the block is at least 36rem wide and
  stacked (source above diagram) when it is narrower, so phones and narrow
  panes stack. The editor writes no `view` for Preview, and drops `view`
  when a diagram turns into another language (caption, wrap, and unknown
  keys stay).
- **`caption`** (any code block): one line of plain text shown under the
  block. Empty captions are dropped. A caption with a backtick makes the
  editor write a tilde fence, since a backtick fence's info string cannot
  hold one.
- **`wrap=true`** (any code block): long lines wrap instead of scrolling
  sideways.
- **Unknown keys and values are kept and ignored.** `{view=sideways}` shows
  the default view, and a block that does not parse (an open quote, text
  after the `}`) is ignored whole. Editing a block keeps every attribute it
  does not change, as written.
- **The language comes first.** Other renderers, such as GitHub, read the
  first word as the language, so a mermaid block with attributes still draws
  there. A block with attributes and no language is written with `text`.
- **Read as written.** Both Markdown parsers decode backslash escapes in the
  info string, so the editor reads the fence line from the token's source
  (`markdown-schema.ts`) and the read view from the document's source
  (`remark-fence-info.ts`), never the decoded `lang` or `meta`.
- **In the editor**, every code block has a toolbar along its top
  (`code-block-toolbar.tsx`): the language picker on the left; Copy, Wrap
  code, and Caption on the right. Caption opens a one-line field under the
  block that saves on Enter or when it loses focus.
- **Stored** in the `codeBlock` node's `language` attribute: the whole info
  string as written, so it round-trips byte for byte. Copy and paste keeps it
  through `data-info`.

### Mermaid diagrams

A fenced code block whose language is `mermaid` draws as a diagram:

````md
```mermaid
flowchart TD
  A[Plan] --> B{Approved?}
  B -->|Yes| C[Ship]
```
````

- **Detection** is the first word of the info string, in any case
  (`isMermaidLanguage` in `src/lib/markdown/mermaid-fence.ts`). Backtick and
  tilde fences both count.
- **The Markdown is the fenced block.** It stays a `codeBlock` node with
  language `mermaid`, so it round-trips like any code block and agents read
  and write the source as text. Its view and caption are fence attributes
  (above). Nothing else is stored.
- **Drawing** uses the mermaid format's renderer and security settings
  (`src/components/artifact-view/use-mermaid-diagram.ts` and
  `mermaid-render.ts`: securityLevel `strict`, no HTML labels, shown as an
  `<img>`), so nothing in a diagram can run. Mermaid loads only when a page
  has a diagram to draw (never for the Code view), each diagram draws only
  as it nears the viewport (renders run one at a time), and it redraws for
  light, dark, and the artifact's theme. Screen readers get the source as
  text after the image, or from the code block beside it in Split.
- **Zoom:** a click on a drawn diagram, or its Zoom in button, opens it
  larger in a dialog, in the read view and in the editor (Preview and
  Split). Escape or Close shuts it, and the focus goes to Zoom in.
- **A diagram that cannot be drawn** shows a short note ("Couldn’t draw this
  diagram.") and its source as an ordinary code block, never an empty space.
- **The read view** (`MarkdownView` with `diagrams`) shows each block in its
  view, with its caption, in Markdown artifacts, a file artifact's notes, and
  a ui artifact's Markdown block. Comments keep them as code.
- **The editor** (`mermaid-block-view.tsx`) shows the block in its view, with
  a toolbar: the language picker and the view picker (Code, Preview, Split)
  on the left; Copy, Wrap code, and Caption on the right, shown on hover and
  focus and always on touch screens. Picking a view saves it in the fence.
  Split's diagram redraws once typing pauses. Preview is the diagram alone:
  picking it takes the cursor out of the source and selects the block, and
  arrow keys, clicks, and Select all never open a hidden source (a diagram
  that a selection covers is outlined, since the next key replaces it). The
  source shows in Preview only while the diagram is empty or broken, so it
  can be fixed, or while the cursor is still in a source that was already
  showing (a new diagram being typed, or an undo that puts the cursor
  back), so typed text is never hidden. The slash menu's "Mermaid diagram"
  inserts an empty one, and "Mermaid diagram" in the language picker turns
  any code block into one, or back.
- **The Markdown version** keeps the fenced source. **Link previews** skip
  it like any code block.

### Block colors

A paragraph or heading can have a text color, a background, or both. They
are a block attribute, written as an HTML comment at the end of the line's
text:

```md
Ship it on Friday <!-- color: red -->

## Open questions <!-- background: yellow -->

- [ ] Call the venue <!-- color: blue; background: gray -->

> Quoted and shaded <!-- background: green -->
```

- **Hues:** `gray`, `brown`, `orange`, `yellow`, `green`, `blue`, `purple`,
  `pink`, `red` (`blockHues` in `src/lib/block-colors/block-color-rules.ts`).
  Each is a pair of tokens in `globals.css`, `--block-<hue>` for text and
  `--block-<hue>-bg` for backgrounds, with light and dark values. Any text
  color can sit on any background, so every text hue reads at WCAG AA on
  the page, a card, and every hue's background, and body text reads at AA
  on every background (`block-color-tokens.test.ts`). An artifact theme
  derives its own pairs from the same hues (`blockColorTokens` in
  `src/lib/themes/derive.ts`): each background tints the theme's card and
  stays visibly apart from it, and each text color is re-lit to keep the
  same guarantee on the theme's surfaces. The one limit: on a card so light
  or so dark that body text close to 4.5:1 leaves no room on the card's
  side of the text (near white, or darker than about oklch 0.1), a
  background sits only as far off the card as the body text allows, and on
  the card itself (no visible background) when even that is out of reach.
  A background never moves to the other side of the body text, because the
  colored text could not then read on both it and the card. A line with a background and no text color is drawn in the
  body text color, even in a quote or a small heading that is otherwise
  muted, so it stays readable on its background.
- **The comment** holds `name: value` declarations split by `;`. `color` is
  the text color and `background` the background. The editor writes
  `<!-- color: <hue>; background: <hue> -->`, color first, with the
  default left out, and no comment at all for a line with no colors.
- **Why a comment:** it stays inside the block, so a colored line is still
  one block for the round trip, and every other Markdown reader (GitHub,
  editors, agents' renderers) hides it. Rule 1's forms all show up as text
  or structure in plain GFM; a color should not.
- **What colors:** the comment must be the last thing in a paragraph's or
  heading's text (only spaces may follow it). A list item's colors are those
  of its first line (items nested under it keep their own). In the block
  menu, Color on a quote colors every line in it; code blocks, tables,
  dividers, media, and raw blocks have no Color.
- **Unknown hues and names are ignored:** a color comment that names
  `color` or `background` with a value that is not a hue colors nothing
  (`<!-- color: teal -->`), and unknown names in it are ignored. Loading
  keeps it as written, but once that line is edited, the editor writes only
  the colors it knows, so the comment is removed (or rewritten without the
  unknown parts). Any other comment, or a color comment in the middle of
  text, is raw HTML: the block stays a raw block, as written.
- **An empty line** cannot keep colors: with no text, the comment would
  start the line and turn it into an HTML block.
- **Surfaces:** the editor sets `data-block-color` and
  `data-block-background` on the paragraph or heading
  (`block-color-nodes.ts`); the read view does the same
  (`remark-block-colors.ts`), on a span around the line for the first line
  of an item in a tight list, which has no `<p>`. The Markdown version keeps
  the comment as written, and link preview text leaves it out.

### Lists

Bulleted (`-`, `*`, `+`), numbered (`1.` or `1)`, from any start, or `1.` on
every item), and task (`- [ ]`, `- [x]`, `- [X]`) lists, tight or loose, as
CommonMark and GFM read them. An item can hold more than one block: a first
paragraph, then code blocks, more paragraphs, quotes, tables, and nested
lists, each indented under the item's text and set off by blank lines:

````md
- [ ] **Save a new artifact.** Paste:

  ```text
  Save this as an artifact in my Launch project.
  ```

  Expect: a new private artifact, with a link.

1. Install:

   ```sh
   pnpm install
   ```
````

- **Numbered lists** are read by marked's own list rule, so the editor and
  the read view agree on where an item ends: an item's blocks are indented
  to its text (three spaces under `1.`). Their items go through the same
  list item rule as a bulleted list's, so bold, links, and code inside a
  numbered item are read as formatting (`markdown-schema.ts`).
- **A numbered list keeps its start.** A list from `0.` is written from
  `0.` (`fromZero`; Tiptap's list item reads a start of 0 as 1). Under an
  item's text, only a list that starts at 1 interrupts the text, as
  CommonMark reads it, so a nested list with any other start is written
  after a blank line; without one it would read as more of the item's text.
- **Edits stay in their item.** A list loads as one block, cut into its
  items (`markdown-list-items.ts`). After an edit, every item nobody touched
  is written back as it was, with the blank lines between items; the edited
  item keeps its marker, its indent, and its blocks nobody touched; ticking
  a task box changes only the mark in the box. A new item takes the list's
  bullet (`*` stays `*`) and delimiter. When items are added, removed, or
  moved, a numbered list is numbered again from its start, or keeps one
  number on every item when it had one (`markdown-list-numbers.ts`).
- **Two ways to save an edited list, and no other.** An edited list is
  saved over its loaded items, as above, when that text is verified to read
  back as the edit (`markdown-list-check.ts`); otherwise it is written whole
  by the round trip's own writer, exactly as any other edited block is and
  as lists were before item maps. No check stands between a list and that
  writer, and nothing else is ever saved. Both ways write the content as it
  is at that save, so no save can take back an earlier edit.
- **What is verified.** Only what an edit can change is read again: the
  items written differently and the ones beside them
  (`markdown-list-runs.ts`). Both readers read a list item by item, so an
  item nobody edited, between the neighbours it loaded with, reads as it
  did. Those items must read back as the edit in the editor, load formatted
  again (the rule every block loads by), and read the same in the read view
  (remark). When the list's last item changed (a new or renumbered last
  item), the list and the block after it are split again as the document
  will hold them; if the list would take that block in, the list is written
  whole (`listsInContext` in `markdown-roundtrip-lists.ts`). A new item sits
  as far in as the list's first item, so the start of a list never moves.
  An edited block inside an item first keeps the spacing it had, then gets
  blank lines around it.
- **Read back by meaning.** The editor can hold what Markdown cannot store:
  a space at the end of an item, a line break with nothing after it, spaces
  at the start of a new item's text. A written list is compared with the
  edit after both are reduced to what Markdown stores
  (`markdown-meaning.ts`), so typing a space at the end of an item changes
  that item only.
- **An item reads the same beside any other item.** marked marks a line of
  text among an item's blocks as a paragraph only in a list it takes as
  loose; here every such line is a paragraph (`markdown-schema.ts`). A
  paragraph after a table in an item loads whatever the other items hold.
- **Where the readers differ, the list stays as written.** A list shape
  that marked and remark read differently (an empty first item, a numbered
  item other than 1 under text, code right after a marker, tab indents,
  task boxes after a number) loads as a raw block when the read view would
  show it differently (`markdown-display-shape.ts`). Numbered task items
  (`1. [ ]`) are one such shape: the editor has no numbered task list, so
  they stay as written with their boxes.
- **A comment's list is written whole.** In the comment flavor an edited
  list is never written over its loaded items: it goes through the comment's
  own writer, with the comment's escaping, and is judged by the thread
  (`toChunks` in `markdown-roundtrip.ts`). The list code itself lives in
  `markdown-roundtrip-lists.ts`, and the joining of the written pieces in
  `markdown-roundtrip-output.ts`.
- **Line ends.** A document with Windows line ends (CRLF) on every line
  keeps them when it is saved after an edit; one that mixes line ends is
  saved with LF.
- **Bulleted and task lists** are read by marked's own list rule too
  (`markdown-schema.ts`), so a task list is one list however its items are
  spaced: steps set apart by blank lines, each with a code block under it,
  are one task list. Task items and plain items in one Markdown list load as
  a task list and a bulleted list, in the order written. A box with nothing
  after it (`- [ ]`) is an item with the text `[ ]`, as the read view shows
  it: Markdown has no task without text.
- **Every save is checked against the old way.** `markdown-list-fuzz.test.ts`
  loads generated lists and the corpus (`list-generator.ts`,
  `list-corpus.ts`), makes every kind of edit, and asserts that what is
  saved is the whole-list writing of the same edit, or text that loads again
  as the edit, formatted, and reads the same in the read view, with the
  blocks around it. `markdown-list-runs.test.ts` pins how many items one
  edit makes the readers read.

### Raw blocks

A top-level block the editor cannot show as formatted text, or that would
not survive a round trip, loads as a `rawMarkdown` node holding its exact
source. It shows as an editable source box and saves unchanged. Today that is
raw HTML, footnotes, link reference definitions, images inside text, and any
block whose fresh rendering would change its meaning. A placeholder such as
`<name>` or `<file id>` is not HTML: every surface reads it as text (rules
and surfaces in `src/lib/markdown/placeholder-tags.ts`). Footnotes count as
the read view finds them (`markdown-footnotes.ts`): a definition `[^id]:` at
the start of a line, or a reference `[^id]` to a defined label, outside
code. `[^a-z]` in a code block or inline code is code.

The note over the editor names only the reasons found in the document
(`rawKinds` from `parseMarkdown`, copy in `raw-parts-notice.ts`), and stays
general when a part stays as written for another reason.

## Block node conventions

Every block is built so real-time co-editing (Yjs, later) needs no rewrite:

- **All state is in the document.** A node's attributes and content are plain
  JSON (strings, numbers, booleans, null). No DOM nodes, `File` objects,
  functions, or dates in attributes.
- **The Markdown comes only from the node.** `renderMarkdown` reads attributes
  and content and nothing else. A node that cannot be written yet (an empty
  or uploading media block) renders `""`, and the serializer leaves it out.
- **Transient state lives outside the document.** Upload progress, open menus,
  and drag previews live in React state or in a registry keyed by an
  attribute (`media-uploads.ts`, keyed by `uploadId`).
- **System updates skip the undo history.** When the editor, not the person,
  changes a node (an upload finishing), it dispatches with
  `addToHistory: false`, so Undo never puts a block back into a state that
  can no longer finish.
- **Attributes are read defensively.** Node views read attributes through a
  reader (such as `readMediaAttrs`) that falls back to safe values, since a
  collaborator or an old document may send anything.
- **Copy and paste inside the editor** keeps the node through `renderHTML` and
  `parseHTML` with `data-` attributes.
- **One view draws both sides.** The read view and the editor share the
  drawing component (`MediaBlock` in `src/components/artifact-view`); the
  editor adds only editing controls around it.

## Adding a block

1. Choose its Markdown form by the order in rule 1, and add it to the table
   above with its options.
2. Write the node in `src/components/editor/rich/` following the conventions,
   with a `markdownTokenizer` when marked does not already produce a token for
   it, and register it in `markdown-schema.ts`.
3. Add samples to `block-corpus.ts`, including forms that must stay raw. Run
   `pnpm test`.
4. Draw it in `markdown-view.tsx`, and check the Markdown version and the
   link preview text.
5. Explain it in `artifacts_formats_guide`.
