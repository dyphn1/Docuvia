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
  raiseMinimum: (
    toolchain: string,
    previous: string,
    next: string,
    name: string,
  ) =>
    `Require ${toolchain} ${next} or newer for ${name}${previous ? `, up from ${previous}` : ", where no minimum was stated"}?`,
  lowerMinimum: (
    toolchain: string,
    previous: string,
    next: string,
    name: string,
  ) =>
    next
      ? `Promise that ${name} works with ${toolchain} ${next}, down from ${previous}?`
      : `Stop stating a minimum ${toolchain} version for ${name}, which was ${previous}?`,
  minimumAffected: (toolchain: string, next: string, name: string) =>
    `Anyone who builds or imports ${name} with a ${toolchain} version older than ${next}, CI and build machines included.`,
  changeEdition: (previous: string, next: string, name: string) =>
    `Move ${name} from the Rust ${previous} edition to ${next}?`,
  EDITION_AFFECTED:
    "Anyone who builds it needs a Rust version that knows this edition. Code that behaves differently in it was not looked for.",
  builtDependenciesAffected: (name: string) =>
    `These come along for people who build or import ${name}, unless the manifest limits them to a platform or an optional feature. Their licence and supported platforms were not checked.`,
  unjudgedDependencies: (file: string, dependencies: string[]) =>
    `${file} changes these dependencies in a way that states nothing about compatibility: ${dependencies.join(", ")}.`,
  droppedDependencies: (file: string, dependencies: string[]) =>
    `${file} no longer asks for ${dependencies.join(", ")}. Whether something still uses it was not checked.`,
  sameMinimum: (
    file: string,
    toolchain: string,
    previous: string,
    next: string,
  ) =>
    `${file} changes the minimum ${toolchain} version from ${previous} to ${next}. That difference was not judged.`,
  inheritedSetting: (file: string, setting: string) =>
    `${file} changes where its ${setting} comes from, so the old and the new value were not compared.`,
  downgradedDependencies: (file: string, dependencies: string[]) =>
    `${file} goes back to an older version of ${dependencies.join(", ")}. Whether something still needs the newer one was not checked.`,
  newManifest: (file: string) =>
    `${file} is new, so there was no earlier version to compare. Only the dependencies it adds were looked at.`,
  removedManifest: (file: string) =>
    `${file} was removed. Who still uses what it described was not checked.`,
  movedPlaces: (file: string, dependencies: string[]) =>
    `${file} changes where these dependencies apply: ${dependencies.join(", ")}. Whether something needs them elsewhere was not checked.`,
  dependencyOptions: (file: string, dependencies: string[]) =>
    `${file} changes options, such as features or a local path, of ${dependencies.join(", ")}; what that does was not checked.`,
  otherSettings: (file: string, settings: string[]) =>
    `${file} also changes ${settings.join(", ")}, which was not checked.`,
  unreadableFiles: (files: string[]) =>
    `These changes could not be read, so nothing in them was checked: ${files.join(", ")}.`,
  unreadManifests: (files: string[]) =>
    `Versions and dependencies in these files were not checked: ${files.join(", ")}.`,
  unreadSources: (extensions: string[]) =>
    `Removed commands and flags are only looked for in JavaScript and TypeScript, not in the changed ${extensions.join(", ")} files.`,
  NOT_COVERED:
    "Not looked for: other permission or security rules beyond simple workflow-level permissions, and changed defaults or behaviour.",
  dependenciesAffected: (name: string) =>
    `Everyone who installs ${name} also installs these. Their licence, size and supported platforms were not checked.`,
  removeFlag: (flag: string) => `Remove ${flag} from the command line?`,
  removeCommand: (command: string) => `Remove the "${command}" command?`,
  cliAffected: (name: string) =>
    `Scripts, hooks and CI jobs that still call ${name} stop working.`,
  retainedFlag: (flag: string, lostShorts: string[]) =>
    `${flag} still appears in source, but ${lostShorts.length > 0 ? `its short form ${lostShorts.join(", ")}` : "one way to write it"} is gone. Check whether the parser still accepts it.`,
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
