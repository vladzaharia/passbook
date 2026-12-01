import type { SceneText } from '../../passkit/print/scene.ts';
import { faceFamily, faceWeight } from './scene-fonts.ts';

/** One line pinned to the engine's measured width, so breaks and widths match the PDF. */
export function SceneSvgText({ item }: { item: SceneText }) {
  return (
    <text
      className="pb-print-text"
      x={item.x}
      y={item.baseline}
      fontSize={item.size}
      fill={item.outline ? 'none' : item.color}
      stroke={item.outline?.color}
      strokeWidth={item.outline?.width}
      letterSpacing={item.letterSpacing || undefined}
      textLength={item.width}
      lengthAdjust="spacing"
      xmlSpace="preserve"
    >
      {item.runs.map((run, i) => (
        <tspan
          // biome-ignore lint/suspicious/noArrayIndexKey: runs have no id and never reorder
          key={i}
          fontFamily={faceFamily(run.face)}
          fontWeight={faceWeight(run.face)}
        >
          {run.text}
        </tspan>
      ))}
    </text>
  );
}
