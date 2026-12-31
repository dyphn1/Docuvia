/** A file discovered on disk that still needs to be parsed (new or content-hash changed). */
export interface DiscoveredFile {
  file: string;
  hash: string;
  code: string;
}

export interface DiscoveryResult {
  /** On the CLI's FileDiscovery channel, request a fresh process after the store closes. */
  restart?: () => never;
  filesToParse: DiscoveredFile[];
  /** Number of discoverable candidates before hash, size, and read checks; absent for older providers. */
  candidateFileCount?: number;
  existingHashes: Map<string, string>;
  skippedCount: number;
  skippedOversized: { file: string; sizeBytes: number }[];
  /** Source files with uncommitted changes, which were read as they are in HEAD. */
  uncommittedCount?: number;
}

/** Narrow read/write surface `IFileDiscovery` needs from the files table — kept separate from
 *  the full `IProjectFilesRepo` so this service can only reach what hash-diffing requires. */
export interface FileHashLookup {
  getAllHashes(): Array<{ filePath: string; contentHash: string | null }>;
}

export interface IFileDiscovery {
  discoverFiles(
    workspaceRoot: string,
    filesRepo: FileHashLookup,
    options?: { onlyIndexed?: boolean },
  ): Promise<DiscoveryResult>;
}

export interface IConfigScanner {
  scanConfigs(
    workspaceRoot: string,
  ): Promise<{ projectType: string; tags: string[] }>;
}

export interface IVcsScanner {
  extractHotspotTags(workspaceRoot: string): Promise<string[]>;
}

export interface IDiscoverableSourceFileProvider {
  isDiscoverableSourceFile(filePath: string): boolean;
}
