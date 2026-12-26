// The production icon, as GitHub shows the OntoScience Code app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/ontoscience-code-mark.svg";
import { readWorkbenchHost } from "~/workbenchHost";

export function OntoScienceAppIcon(props: { readonly className?: string }) {
  return (
    <img
      src={readWorkbenchHost()?.branding?.markUrl ?? appIconUrl}
      alt=""
      className={props.className}
    />
  );
}
