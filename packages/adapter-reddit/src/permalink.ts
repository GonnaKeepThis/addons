/** Parses the pieces of a Reddit thread or comment permalink. */
export function parsePermalink(
  url: string,
): { subreddit: string; postId: string; commentId?: string } | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (!/(^|\.)reddit\.com$/.test(parsed.hostname)) return undefined;
  // Covers /comments/<post>/<slug>/<comment>/ and new Reddit's /comments/<post>/comment/<comment>/.
  const match = /^\/r\/([^/]+)\/comments\/([a-z0-9]+)(?:\/[^/]*(?:\/([a-z0-9]+))?)?\/?$/i.exec(
    parsed.pathname,
  );
  if (!match) return undefined;
  const [, subreddit, postId, commentId] = match;
  if (!subreddit || !postId) return undefined;
  return commentId ? { subreddit, postId, commentId } : { subreddit, postId };
}
