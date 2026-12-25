import { docuviaFactory, TOKENS } from "@workspace/contracts";
import { SubmoduleGitProvider } from "./submodule-git-provider.js";

/**
 * Self-registration side effect (see
 * docs/gitbook/architecture/application-lifecycle-and-state.md's Bootstrap phase) — imported
 * once, for its side effect only, by the Presentation layer. Every `resolve()` afterwards
 * returns a fresh, transient `GitLocalProvider`; each instance holds only an immutable host-
 * environment snapshot captured through the Presentation-owned composition token.
 */
docuviaFactory.register(
  TOKENS.GitProvider,
  (factory) =>
    new SubmoduleGitProvider(factory.resolve(TOKENS.HostEnvironment)),
);
import { GitDiagnosticRunner } from "./diagnostic-runner.js";
docuviaFactory.register(
  TOKENS.DiagnosticRunnerGit,
  () => new GitDiagnosticRunner(),
);
