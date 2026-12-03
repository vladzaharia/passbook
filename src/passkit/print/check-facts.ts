/** `facts` ruled tables: a setting the engine cannot honour is refused (02 1.4). */

import { at, DOT_MM, type PlacedFace, type PrintIssue } from './check-types.ts';
import { CARD_RULE_MIN_DOTS, ruleWeight } from './layout-facts-rules.ts';

export function checkFactsRules(face: PlacedFace, issues: PrintIssue[]): void {
  for (const { slot } of face.placed) {
    if (slot.type !== 'facts') continue;
    const add = (detail: string) =>
      issues.push({ code: 'PRINT_FACTS_RULE', at: at(face, slot.id), detail });
    if (!slot.rules) {
      if (slot.frame || slot.pad !== undefined || slot.ruleWeight !== undefined || slot.ruleRole)
        add('frame, pad and rule settings need rules');
      continue;
    }
    if (face.stock === 'card' && slot.ruleWeight !== undefined) {
      if (slot.ruleWeight < CARD_RULE_MIN_DOTS * DOT_MM - 1e-9)
        add(`rule ${slot.ruleWeight} mm, card floor ${CARD_RULE_MIN_DOTS} dots`);
    }
    if (slot.ruleRole === 'bg' || slot.ruleRole === 'paper')
      add(`rule role ${slot.ruleRole} is the page ground`);
    const w = ruleWeight(slot, face.stock);
    if (slot.pad !== undefined && slot.pad < w) add(`pad ${slot.pad} mm under the rule weight`);
  }
}
