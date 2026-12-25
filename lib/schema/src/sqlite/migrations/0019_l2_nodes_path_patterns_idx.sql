-- 0019_l2_nodes_path_patterns_idx.sql
-- issue #623: parsing a file first deletes its old nodes and its projected calls, both looked up by
-- path_patterns. Without this index each file scanned every node, so a full ingestion grew with the
-- square of the project size.

CREATE INDEX IF NOT EXISTS l2_nodes_path_patterns_idx ON l2_nodes(path_patterns);
