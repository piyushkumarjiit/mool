const DEFAULT_BOT_LOGIN = "mool-bot[bot]";

const TRAILER_LINE_RE = /^<!--\s*mool-batch-issues:\s*([0-9,\s]+?)\s*-->$/i;

export interface PullRequestCloseInfo {
  number: number;
  htmlUrl: string;
  authorLogin: string | null | undefined;
  merged: boolean;
  body: string | null | undefined;
}

export interface FeedbackIssueApi {
  closeIssue(issueNumber: number, comment: string): Promise<void>;
  removeLabel(issueNumber: number, label: string): Promise<void>;
  createComment(issueNumber: number, body: string): Promise<void>;
}

export interface CloseOnMergeResult {
  action: "ignored" | "closed" | "rolled_back";
  reason?: string;
  issueNumbers: number[];
}

/** Parse `<!-- mool-batch-issues: 1,2,3 -->` trailers from a Mool Bot PR body. */
export function parseBatchIssuesTrailer(prBody: string | null | undefined): number[] {
  if (!prBody) return [];
  const lines = prBody
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const lastLine = lines.at(-1);
  if (!lastLine) return [];
  const match = lastLine.match(TRAILER_LINE_RE);
  if (!match) return [];
  const nums = new Set<number>();
  for (const token of (match[1] ?? "").split(",")) {
    const trimmed = token.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const n = Number(trimmed);
    if (Number.isSafeInteger(n) && n > 0) nums.add(n);
  }
  return [...nums].sort((a, b) => a - b);
}

/**
 * Handle a closed Mool Bot PR: close listed `mool-feedback` issues on merge,
 * or remove `batched` and `accepted` labels on an unmerged close.
 */
export async function handlePrClose(opts: {
  pr: PullRequestCloseInfo;
  botLogin?: string;
  api: FeedbackIssueApi;
}): Promise<CloseOnMergeResult> {
  const botLogin = (opts.botLogin ?? DEFAULT_BOT_LOGIN).toLowerCase();
  const author = (opts.pr.authorLogin ?? "").toLowerCase();
  if (author !== botLogin) {
    return { action: "ignored", reason: "non_bot_author", issueNumbers: [] };
  }

  const issueNumbers = parseBatchIssuesTrailer(opts.pr.body);
  if (issueNumbers.length === 0) {
    return { action: "ignored", reason: "no_batch_trailer", issueNumbers: [] };
  }

  if (opts.pr.merged) {
    const comment = `Merged in ${opts.pr.htmlUrl}. Closing this feedback issue.`;
    for (const issueNumber of issueNumbers) {
      await opts.api.closeIssue(issueNumber, comment);
    }
    return { action: "closed", issueNumbers };
  }

  const rollbackComment = `Batch PR ${opts.pr.htmlUrl} was closed without merging; removed \`batched\` and \`accepted\` labels so this issue can be re-accepted.`;
  for (const issueNumber of issueNumbers) {
    await opts.api.removeLabel(issueNumber, "batched");
    await opts.api.removeLabel(issueNumber, "accepted");
    await opts.api.createComment(issueNumber, rollbackComment);
  }
  return { action: "rolled_back", issueNumbers };
}
