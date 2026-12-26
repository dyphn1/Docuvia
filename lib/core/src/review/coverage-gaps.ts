import path from "node:path";
import type { ChangedFileEntry } from "@workspace/contracts";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";

/** Files that state versions or dependencies in a format the brief does not read. */
const UNREAD_MANIFEST =
  /(?:^|\/)(?:pyproject\.toml|requirements[^/]*\.txt|setup\.(?:py|cfg)|Pipfile|pom\.xml|build\.gradle(?:\.kts)?|libs\.versions\.toml|[^/]+\.(?:csproj|gemspec)|Directory\.Packages\.props|composer\.json|Gemfile|CMakeLists\.txt|vcpkg\.json|conanfile\.(?:txt|py)|Package\.swift|go\.work|rust-toolchain(?:\.toml)?)$/;
/** Languages whose commands and flags are not looked for. */
const UNREAD_SOURCE =
  /\.(?:go|rs|py|rb|java|kt|kts|cs|php|c|cc|cpp|cxx|swift|sh|ps1)$/;

/** Which of the changed files the detectors cannot judge, so that silence is not read as safe. */
export function coverageGaps(changes: ChangedFileEntry[]): string[] {
  const files = changes.map(({ file }) => file);
  const unreadable = changes.filter((c) => c.unreadable).map((c) => c.file);
  const manifests = files.filter((file) => UNREAD_MANIFEST.test(file));
  const sources = new Set(
    files
      .filter((file) => UNREAD_SOURCE.test(file))
      .map((file) => path.posix.extname(file)),
  );
  return [
    ...(unreadable.length > 0 ? [Messages.unreadableFiles(unreadable)] : []),
    ...(manifests.length > 0 ? [Messages.unreadManifests(manifests)] : []),
    ...(sources.size > 0 ? [Messages.unreadSources([...sources].sort())] : []),
    Messages.NOT_COVERED,
  ];
}
