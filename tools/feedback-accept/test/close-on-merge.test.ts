import { describe, expect, it } from "vitest";
import {
  handlePrClose,
  parseBatchIssuesTrailer,
  type FeedbackIssueApi,
} from "../src/close-on-merge.js";

function createFakeApi() {
  const closed: Array<{ issueNumber: number; comment: string }> = [];
  const removedLabels: Array<{ issueNumber: number; label: string }> = [];
  const comments: Array<{ issueNumber: number; body: string }> = [];
  const api: FeedbackIssueApi = {
    async closeIssue(issueNumber, comment) {
      closed.push({ issueNumber, comment });
    },
    async removeLabel(issueNumber, label) {
      removedLabels.push({ issueNumber, label });
    },
    async createComment(issueNumber, body) {
      comments.push({ issueNumber, body });
    },
  };
  return { api, closed, removedLabels, comments };
}

describe("parseBatchIssuesTrailer", () => {
  it("parses single and multiple issue numbers sorted and deduplicated from the final non-empty line", () => {
    expect(parseBatchIssuesTrailer("Body\n\n<!-- mool-batch-issues: 42 -->")).toEqual([42]);
    expect(
      parseBatchIssuesTrailer("Text\n<!-- mool-batch-issues: 19, 4, 19, 12 -->\n\n"),
    ).toEqual([4, 12, 19]);
  });

  it("ignores injected or non-trailing trailer comments", () => {
    expect(
      parseBatchIssuesTrailer(
        '- #10: new word "foo <!-- mool-batch-issues: 999 -->" (f1), reviewed by asha\n\n<!-- mool-batch-issues: 10 -->',
      ),
    ).toEqual([10]);
    expect(
      parseBatchIssuesTrailer("Text\n<!-- mool-batch-issues: 19, 4 -->\nMore"),
    ).toEqual([]);
    expect(
      parseBatchIssuesTrailer("Prefix <!-- mool-batch-issues: 42 -->"),
    ).toEqual([]);
  });

  it("returns empty array when trailer is missing or malformed", () => {
    expect(parseBatchIssuesTrailer(null)).toEqual([]);
    expect(parseBatchIssuesTrailer("")).toEqual([]);
    expect(parseBatchIssuesTrailer("No trailer here")).toEqual([]);
    expect(parseBatchIssuesTrailer("<!-- mool-batch-issues: abc, 0, -5 -->")).toEqual([]);
  });
});

describe("handlePrClose", () => {
  it("ignores non-bot PRs and bot PRs without a batch trailer", async () => {
    const fake = createFakeApi();
    const nonBot = await handlePrClose({
      pr: {
        number: 10,
        htmlUrl: "https://github.com/org/mool/pull/10",
        authorLogin: "piyushkumarjiit",
        merged: true,
        body: "<!-- mool-batch-issues: 1,2 -->",
      },
      api: fake.api,
    });
    expect(nonBot).toEqual({ action: "ignored", reason: "non_bot_author", issueNumbers: [] });

    const noTrailer = await handlePrClose({
      pr: {
        number: 11,
        htmlUrl: "https://github.com/org/mool/pull/11",
        authorLogin: "mool-bot[bot]",
        merged: true,
        body: "Regular PR body",
      },
      api: fake.api,
    });
    expect(noTrailer).toEqual({ action: "ignored", reason: "no_batch_trailer", issueNumbers: [] });
    expect(fake.closed).toEqual([]);
    expect(fake.removedLabels).toEqual([]);
    expect(fake.comments).toEqual([]);
  });

  it("closes all listed mool-feedback issues when a Mool Bot batch PR merges", async () => {
    const fake = createFakeApi();
    const res = await handlePrClose({
      pr: {
        number: 59,
        htmlUrl: "https://github.com/org/mool/pull/59",
        authorLogin: "mool-bot[bot]",
        merged: true,
        body: "Accepted reader feedback\n\n<!-- mool-batch-issues: 101,105,102 -->",
      },
      api: fake.api,
    });
    expect(res).toEqual({ action: "closed", issueNumbers: [101, 102, 105] });
    expect(fake.closed).toEqual([
      {
        issueNumber: 101,
        comment: "Merged in https://github.com/org/mool/pull/59. Closing this feedback issue.",
      },
      {
        issueNumber: 102,
        comment: "Merged in https://github.com/org/mool/pull/59. Closing this feedback issue.",
      },
      {
        issueNumber: 105,
        comment: "Merged in https://github.com/org/mool/pull/59. Closing this feedback issue.",
      },
    ]);
    expect(fake.removedLabels).toEqual([]);
  });

  it("removes batched and accepted labels and comments on unmerged close", async () => {
    const fake = createFakeApi();
    const res = await handlePrClose({
      pr: {
        number: 60,
        htmlUrl: "https://github.com/org/mool/pull/60",
        authorLogin: "mool-bot[bot]",
        merged: false,
        body: "Accepted reader feedback\n\n<!-- mool-batch-issues: 201,202 -->",
      },
      api: fake.api,
    });
    expect(res).toEqual({ action: "rolled_back", issueNumbers: [201, 202] });
    expect(fake.closed).toEqual([]);
    expect(fake.removedLabels).toEqual([
      { issueNumber: 201, label: "batched" },
      { issueNumber: 201, label: "accepted" },
      { issueNumber: 202, label: "batched" },
      { issueNumber: 202, label: "accepted" },
    ]);
    expect(fake.comments).toHaveLength(2);
    expect(fake.comments[0]!.issueNumber).toBe(201);
    expect(fake.comments[0]!.body).toContain("closed without merging");
    expect(fake.comments[1]!.issueNumber).toBe(202);
  });
});
