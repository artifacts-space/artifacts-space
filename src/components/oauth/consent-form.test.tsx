import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ConsentForm } from "./consent-form";

describe("ConsentForm", () => {
  const html = renderToStaticMarkup(
    <ConsentForm oauthQuery="signed" clientName="Example app" clientUri={null} identityNote="Check the address before you approve." returnTo={null} requestedScope="openid artifacts:read artifacts:write" canWrite email="reader@example.com" />,
  );

  it("should put Approve after Deny, so Approve is on the right, when rendered", () => {
    const deny = html.indexOf("Deny</button>");
    const approve = html.indexOf("Approve</button>");
    expect(deny).toBeGreaterThan(-1);
    expect(approve).toBeGreaterThan(deny);
  });
});
