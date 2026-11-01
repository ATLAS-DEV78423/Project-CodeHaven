import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/** No DOM: every assertion is made against the string a server would send. */
export const renderToHtml = (node: ReactElement): string => renderToStaticMarkup(node);

/**
 * The same render with tags removed, for a claim about what a page *says*.
 *
 * A long path carries `<wbr>` break opportunities (`src/lib/slash-break.tsx`),
 * so `renderToHtml` no longer contains `snapshots/:snapshotId/apply` as a
 * substring — the markup sits in the middle of it. The claim "the page names
 * the route apply will call" was never about markup, and asserting it against
 * the text is the same claim at the level it belongs to. `<wbr>` is dropped
 * without a replacement character because it inserts no text of its own.
 */
export const renderToText = (node: ReactElement): string =>
  renderToStaticMarkup(node)
    .replace(/<wbr\s*\/?>/g, "")
    .replace(/<[^>]+>/g, "");
