import type { Release } from "@/lib/release";

import { Icon } from "./icons";
import { SpecularLink } from "./specular-link";

/** The download button with the facts someone checks before pressing it. */
export function Download({ release }: { release: Release }) {
  return (
    <div className="download">
      <SpecularLink href={release.url}>
        <Icon name="download" size={24} />
        Download for Android
      </SpecularLink>
      <p>
        <b>Version {release.version}</b>
        <span>Free, {release.megabytes} MB</span>
        <span>Android 7 or newer</span>
      </p>
    </div>
  );
}
