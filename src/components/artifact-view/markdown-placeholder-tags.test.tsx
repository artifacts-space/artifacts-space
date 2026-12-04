import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArtifactView } from "./artifact-view";

function render(content: string) {
  return renderToStaticMarkup(<ArtifactView kind="markdown" content={content} title="Plan" files={[]} />);
}

describe("placeholder tags in the read view", () => {
  it("should show a placeholder tag in a table cell as text", () => {
    const html = render('| a | b |\n|---|---|\n| Agents | post as "claude via <name>" |\n');
    expect(html).toContain("claude via &lt;name&gt;");
  });

  it("should show placeholder tags in paragraphs, headings, and list items as text", () => {
    const html = render("# Hi <name>\n\nSend <your-token> to </name> and <file id>.\n\n- ask <user> first\n");
    expect(html).toContain("Hi &lt;name&gt;");
    expect(html).toContain("Send &lt;your-token&gt; to &lt;/name&gt; and &lt;file id&gt;.");
    expect(html).toContain("ask &lt;user&gt; first");
  });

  it("should show a placeholder tag alone on its line as a paragraph", () => {
    expect(render("Before\n\n<name>\n\nAfter\n")).toContain("<p>&lt;name&gt;</p>");
  });

  it("should still skip real HTML when the tag is an HTML element", () => {
    const html = render('Say <b>hi</b> and <span class="x">there</span>\n');
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("&lt;b&gt;");
    expect(html).not.toContain("&lt;span");
  });
});
