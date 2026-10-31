import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/** No DOM: every assertion is made against the string a server would send. */
export const renderToHtml = (node: ReactElement): string => renderToStaticMarkup(node);
