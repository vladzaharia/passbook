-- The draft's doc_json (it carries rev) at the moment the hold was written: the start applies only if the draft is still that one.
ALTER TABLE catalog_publish_holds ADD COLUMN doc_json TEXT NOT NULL DEFAULT '';
