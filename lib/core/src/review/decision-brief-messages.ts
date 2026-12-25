/** Text shown in the decision brief. */
export const DecisionBriefMessages = {
  NODE: "Node",
  README_ONLY:
    "Only README files were searched for outdated version statements.",
  UNCOMMITTED:
    "This compares the working tree; the graph may not contain uncommitted changes.",
  UNKNOWN_GRAPH: "The commit the graph was built from is unknown.",
  graphMismatch: (graphSha: string, headSha: string) =>
    `The dependents come from a graph built at ${graphSha}, not at ${headSha}; they may be incomplete.`,
  unreadableManifest: (file: string) =>
    `${file} could not be parsed, so it was not checked.`,
  unreadableRange: (
    file: string,
    engine: string,
    previous: string,
    next: string,
  ) =>
    `${file} changes "${engine}" from "${previous}" to "${next}", which is not a version range that can be compared.`,
  dropVersions: (engine: string, versions: string, name: string) =>
    `Stop supporting ${engine} ${versions} for users of ${name}?`,
  narrowRange: (engine: string, previous: string, next: string, name: string) =>
    `Narrow the supported ${engine} range from "${previous}" to "${next}" for users of ${name}?`,
  widenRange: (engine: string, previous: string, next: string, name: string) =>
    `Promise support for more ${engine} versions to users of ${name}, from "${previous}" to "${next}"?`,
  WIDENED_AFFECTED:
    "Users of the added versions will expect it to work. Whether it is tested on them was not checked.",
  COMMANDS_NOT_CHECKED:
    "Too many source files to compare, so removed commands and flags were not checked.",
  DOCUMENTS_LIMITED:
    "Too many documents to search, so only README files and changed documents were searched.",
  runtimeAffected: (name: string, engine: string, next: string) =>
    `Anyone who installs ${name} with a ${engine} version outside "${next}". npm warns about it, and fails when engine-strict is on.`,
  addsDependencies: (added: string[]) => `adds ${added.join(", ")}`,
  movesDependencies: (moved: string[]) => `moves ${moved.join(", ")}`,
  movedDependency: (dependency: string, previous: string, next: string) =>
    `${dependency} from ${previous} to ${next}`,
  shipDependencies: (name: string, changes: string) =>
    `Ship these runtime dependency changes to users of ${name}: ${changes}?`,
  dependenciesAffected: (name: string) =>
    `Everyone who installs ${name} also installs these. Their licence, size and supported platforms were not checked.`,
  removeFlag: (flag: string) => `Remove ${flag} from the command line?`,
  removeCommand: (command: string) => `Remove the "${command}" command?`,
  cliAffected: (name: string) =>
    `Scripts, hooks and CI jobs that still call ${name} stop working.`,
  undocumentedFlag: (flag: string) =>
    `${flag} is gone from the source, but no document mentions it, so it may not have been a public flag.`,
  destructiveMigration: (file: string) =>
    `Delete or rewrite existing data with ${file}?`,
  addMigration: (file: string) =>
    `Change every existing database with ${file}?`,
  editMigration: (file: string) =>
    `Edit ${file}, which existing databases may already have run?`,
  removeMigration: (file: string) =>
    `Remove ${file}, which existing databases may already have run?`,
  DESTRUCTIVE_MIGRATION_AFFECTED:
    "Everyone with existing data. The quoted statements cannot be undone by going back to the old version.",
  MIGRATION_AFFECTED:
    "Everyone with an existing database. Whether the old version still works on a migrated database was not checked.",
  APPLIED_MIGRATION_AFFECTED:
    "Databases that already ran it will not run it again, so they can end up different from new ones.",
} as const;
