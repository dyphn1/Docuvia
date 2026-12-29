/** Result of the `snapshot` workflow — mirrors `SnapshotRenderResult` plus the branch it was packed onto. */
export interface SnapshotResult {
  decisionsOnly?: boolean;
  nodesWritten: number;
  edgesWritten: number;
  markdownFilesWritten: number;
  /** Nothing was analyzed yet. Sharing that would look like an up-to-date graph without content. */
  isEmptyGraph?: boolean;
}
