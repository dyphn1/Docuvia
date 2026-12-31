import { describe, expect, it } from "vitest";
import { buildMinimalLspEnv } from "./lsp-process-env.js";

describe("the environment of a language server", () => {
  // TDD-SOURCE: #823, gopls had no build cache on Windows and answered everything with nothing
  it("[happy] has the folders that gopls needs, also those the user chose", () => {
    const folders = {
      LOCALAPPDATA: "C:/Local",
      APPDATA: "C:/Roaming",
      GOCACHE: "D:/cache",
      GOMODCACHE: "D:/mod",
      GOPATH: "D:/go",
    };
    expect(buildMinimalLspEnv(folders)).toEqual(folders);
  });

  it("[security] has nothing that can hold a credential", () => {
    expect(
      buildMinimalLspEnv({
        GOPROXY: "https://user:secret@proxy",
        GOFLAGS: "-x",
        GITHUB_TOKEN: "secret",
      }),
    ).toEqual({});
  });
});
