/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { create } from "react-test-renderer";
import { SOCIAL_LINKS } from "@/lib/socialLinks";
import { SocialLinks } from "./SocialLinks";

const EXPECTED_URLS = [
  "https://www.instagram.com/agendixpro.app",
  "https://www.facebook.com/profile.php?id=61596084324485",
  "https://www.tiktok.com/@agendixpro",
  "https://www.youtube.com/@AgendixPro",
];

describe("social links data", () => {
  test("lists exactly the four owner-approved profile URLs", () => {
    expect(SOCIAL_LINKS.map((s) => s.url)).toEqual(EXPECTED_URLS);
  });

  test("every network has a name and TikTok shows its name as text", () => {
    expect(SOCIAL_LINKS.every((s) => s.name.length > 0)).toBe(true);
    const tiktok = SOCIAL_LINKS.find((s) => s.id === "tiktok");
    expect(tiktok?.showName).toBe(true);
    expect(SOCIAL_LINKS.filter((s) => s.showName).map((s) => s.name)).toEqual(["TikTok"]);
  });
});

/** Everything a reader or screen reader gets from a link: its label, its tooltip and its text. */
function linkMentions(anchor: { props: Record<string, unknown>; findAllByType: (t: string) => { children: unknown[] }[] }) {
  const text = anchor
    .findAllByType("span")
    .map((span) => span.children.filter((c) => typeof c === "string").join(""))
    .join("");
  return [anchor.props["aria-label"], anchor.props.title, text].filter(Boolean).join(" ");
}

describe("social links footer", () => {
  for (const [label, prefix] of [
    ["Síguenos", "AgendixPro en"],
    ["Follow us", "AgendixPro on"],
  ]) {
    test(`renders each profile in a new tab, named once (${prefix})`, () => {
      const tree = create(<SocialLinks label={label} ariaPrefix={prefix} />);
      const anchors = tree.root.findAllByType("a");

      expect(anchors.map((a) => a.props.href)).toEqual(EXPECTED_URLS);
      for (const anchor of anchors) {
        expect(anchor.props.target).toBe("_blank");
        expect(String(anchor.props.rel)).toContain("noopener");
      }

      const [instagram, facebook, tiktok, youtube] = anchors;
      expect(instagram.props["aria-label"]).toBe(`${prefix} Instagram`);
      expect(facebook.props["aria-label"]).toBe(`${prefix} Facebook`);
      expect(youtube.props["aria-label"]).toBe(`${prefix} YouTube`);

      // TikTok has no icon: its visible name is its only mention.
      expect(linkMentions(tiktok as never)).toBe(`${prefix} TikTok`);
      expect(linkMentions(tiktok as never).match(/TikTok/g)).toHaveLength(1);
      tree.unmount();
    });
  }
});
