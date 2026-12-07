-- One link per userName and per group name in an org: concurrent creates cannot double-insert.
CREATE UNIQUE INDEX org_scim_links_user_email ON org_scim_links (org_id, email) WHERE kind = 'user';
CREATE UNIQUE INDEX org_scim_links_group_name ON org_scim_links (org_id, display_name) WHERE kind = 'group';
