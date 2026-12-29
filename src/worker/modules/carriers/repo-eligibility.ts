/** Both the initial lookup and the admission grant read the same current assignment. */
export const eligibleCarrierSql = `FROM credential_bindings b
      JOIN carrier_assignments assignment ON assignment.id = b.assignment_id
        AND assignment.generation = b.assignment_generation
      JOIN carriers c ON c.id = assignment.carrier_id AND c.generation = assignment.generation AND c.custody_state = 'assigned'
      JOIN carrier_environments e ON e.id = b.credential_id AND e.state = 'commissioned'
      JOIN nfc_tags t ON t.id = e.tag_id AND t.status = 'active' AND t.lost_at IS NULL
        AND t.org_id = b.org_id AND t.mode = b.mode AND t.system = e.system AND t.tag_ref = c.inventory_ref
      JOIN passes p ON p.id = b.pass_id AND p.owner_generation = b.owner_generation
        AND p.credential_generation = b.credential_generation
      WHERE b.state = 'active'
        AND assignment.closed_at IS NULL AND assignment.starts_at <= ?
        AND (assignment.ends_at IS NULL OR assignment.ends_at > ?)
        AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined = 0
        AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id = p.id AND x.state = 'pending')
        AND (assignment.kind <> 'registered' OR EXISTS (
          SELECT 1 FROM profile_relationships r JOIN subject_links l ON l.id = r.subject_link_id
          JOIN credential_subjects cs ON cs.id = r.subject_id AND cs.status = 'active'
          JOIN test_people person ON person.id = l.test_person_id AND person.status = 'active'
          JOIN users u ON u.id = person.user_id AND u.status = 'active'
          WHERE r.pass_id = p.id AND r.subject_id = b.subject_id AND l.test_person_id = assignment.test_person_id
            AND r.owner_generation = p.owner_generation AND r.ended_at IS NULL AND l.ended_at IS NULL))`;
