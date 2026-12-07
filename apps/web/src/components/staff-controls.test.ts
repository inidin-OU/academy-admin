/** Verifies the labelled staff search and access-purpose controls after loading their shared styles. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { noPurpose, PurposeBar } from "./access-purpose";
import { ListToolbar } from "./parts";
import { button, field, heading } from "./shell/styles";

it("labels the current search and disables an unavailable add action", () => {
  const html = renderToStaticMarkup(
    createElement(ListToolbar, {
      search: { value: "Ada", placeholder: "Find a member", onChange: vi.fn() },
      add: { label: "Add member", disabled: true, onClick: vi.fn() },
    }),
  );
  const search = html.match(/<input\b[^>]*type="search"[^>]*>/)?.[0];
  expect(search).toContain('aria-label="Find a member"');
  expect(search).toContain('value="Ada"');
  expect(search).toContain(`class="${field} `);
  const add = html.match(/<button\b[^>]*>\+ Add member<\/button>/)?.[0];
  expect(add).toContain(' disabled=""');
  expect(add).toContain(`class="${button}"`);
});

it("labels the access-purpose form and tells staff what is missing", () => {
  const html = renderToStaticMarkup(createElement(PurposeBar, { value: noPurpose, onChange: vi.fn() }));
  const label = html.match(/aria-labelledby="([^"]+)"/)?.[1];
  expect(label).toBeTruthy();
  expect(html).toContain(`<h2 id="${label}" class="${heading}">`);
  expect(html).toContain(`>Purpose<select class="${field}">`);
  expect(html).toContain('<option value="support_request">The person asked for help</option>');
  expect(html).toContain('role="status">Choose a purpose and give the ticket number');
});

it("summarises an accepted purpose with its ticket and offers a change", () => {
  const html = renderToStaticMarkup(
    createElement(PurposeBar, {
      value: { ...noPurpose, accessPurpose: "support_request", ticket: "42" },
      onChange: vi.fn(),
    }),
  );
  expect(html).toContain("The person asked for help");
  expect(html).toContain("ticket #42");
  expect(html).toContain(">Change</button>");
  expect(html).not.toContain("<select");
});
