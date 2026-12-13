import { describe, expect, it, vi } from "vitest";

const files = ["post.md", "outside.md"];
vi.mock("fs", () => {
    const api = {
        existsSync: (p: string) => files.some((f) => p.endsWith(f)),
        readFileSync: () => "---\ntitle: T\n---\nBody",
    };
    return { default: api, ...api };
});

import { getBlogPostBySlug } from "../blog";

describe("blog post lookup", () => {
    it("finds a post by its file name", () => {
        expect(getBlogPostBySlug("post")?.title).toBe("T");
    });

    it("ignores a slug that is a path", () => {
        expect(getBlogPostBySlug("../outside")).toBeUndefined();
        expect(getBlogPostBySlug("nested/outside")).toBeUndefined();
    });
});
