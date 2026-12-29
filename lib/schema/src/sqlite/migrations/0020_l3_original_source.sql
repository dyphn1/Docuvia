-- Who wrote an imported decision (#780). `source` of such a row stays 'git-import'; this is the
-- `source` it had where it was written. NULL: written here, or on a card from before this column.
ALTER TABLE l3_nodes ADD COLUMN original_source TEXT;
