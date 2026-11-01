import type { ReactNode } from "react";

/**
 * A path or endpoint that may wrap, but only after a `/`.
 *
 * Three forms were tried on `--cd ~/Project-CodeHaven-ui/backend-api` in a
 * 360px column, and only the third is honest:
 *
 * - `break-all` split it into `…/bac` + `kend-api`, which reads as a different
 *   path in the one dialog whose job is to show the exact command a person is
 *   approving.
 * - `whitespace-nowrap` + `overflow-x-auto` kept the token whole but the column
 *   then cut it off, hiding the same characters — and with scrollbars hidden
 *   there is not even an affordance to say so.
 * - a `<wbr>` after each separator keeps every segment intact, shows all of
 *   them, and breaks where a path is meant to break.
 *
 * The lookbehind keeps the slash attached to the segment before it, so the break
 * opportunity lands *after* the separator rather than before it.
 *
 * Each segment is `whitespace-pre` because a `<wbr>` is not the only break
 * opportunity CSS will take: UAX #14 also breaks after a hyphen, so
 * `Project-CodeHaven-ui` split as `Project-CodeHaven-` + `ui/backend-api` —
 * still mid-token, one level down. Suppressing breaks inside a segment leaves
 * the separators as the only places a path can wrap, which is the whole point. A
 * single segment longer than the column would overflow rather than break, which
 * is visible and therefore fixable; a silent mid-token break is not.
 *
 * `pre` rather than `nowrap`: `nowrap` also collapses whitespace, which ate the
 * newlines of a multi-line command and rendered six lines as one run-on. `pre`
 * keeps them and still refuses to wrap.
 */
export const slashBreak = (text: string): ReactNode =>
  text
    .split(/(?<=\/)/)
    .flatMap((chunk, index) => [
      <span key={`c${index}`} className="whitespace-pre">
        {chunk}
      </span>,
      <wbr key={`w${index}`} />,
    ]);
