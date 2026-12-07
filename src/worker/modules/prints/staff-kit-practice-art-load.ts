import { parseColor, type Rgb } from '../../../shared/pass-view/color.ts';
import { normalize } from '../../../shared/pass-view/normalize.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { previewPass } from '../templates/build-check.ts';
import { createTemplateRegistry } from '../templates/registry.ts';
import type { PassArt } from './staff-kit-practice-input.ts';

const hex = (c: Rgb) => `#${[c.r, c.g, c.b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
const FIELDS = 3;

/** A colour as hex, or `fallback` when it does not read. */
const color = (v: string, fallback: string): string => {
  const c = parseColor(v);
  return c ? hex(c) : fallback;
};

/**
 * What a form page draws of a template: its colours, logo words and the first fields of its sample pass.
 * A template that cannot be previewed falls back to its name, so the page still prints.
 */
export async function passArtOf(
  ctx: ServiceContext,
  templateId: string,
  name: string,
  orgName: string,
): Promise<PassArt> {
  try {
    const template = await createTemplateRegistry(ctx.env, { ctx }).resolve(templateId);
    const { passJson } = previewPass(
      ctx.env,
      template,
      template.manifest.sample,
      orgName,
      new Date(ctx.clock.now()),
    );
    const view = normalize(passJson, { assets: {}, now: new Date(ctx.clock.now()) });
    const l = view.layout;
    const fields = [...l.primary, ...l.secondary, ...l.auxiliary.flat()]
      .filter((x) => x.text !== '')
      .slice(0, FIELDS)
      .map((x) => ({ label: x.label ?? '', value: x.text }));
    return {
      bg: color(view.colors.background, '#ffffff'),
      fg: color(view.colors.foreground, '#111111'),
      label: color(view.colors.label, '#555555'),
      logo: view.logoText ?? view.organizationName ?? name,
      fields,
    };
  } catch (error) {
    ctx.log.warn('prints.practice_art_fallback', { code: 'PRACTICE_ART_FALLBACK', error });
    return { bg: '#ffffff', fg: '#111111', label: '#555555', logo: name, fields: [] };
  }
}
