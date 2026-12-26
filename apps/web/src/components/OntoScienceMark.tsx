import type { SVGProps } from "react";
import { readWorkbenchHost } from "~/workbenchHost";

import { ONTOSCIENCE_MARK_PATH } from "./ontoscienceMarkPath";

export function OntoScienceMark(props: SVGProps<SVGSVGElement>) {
  const markUrl = readWorkbenchHost()?.branding?.markUrl;
  if (markUrl) {
    return (
      <img aria-hidden={props["aria-hidden"]} className={props.className} src={markUrl} alt="" />
    );
  }
  return (
    <svg {...props} viewBox="9.5 22 75.5 57" xmlns="http://www.w3.org/2000/svg">
      <path d={ONTOSCIENCE_MARK_PATH} fill="currentColor" />
    </svg>
  );
}
