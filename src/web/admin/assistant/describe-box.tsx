import { ImagePlus, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { AI_UI } from '../../../shared/copy/assistant-ui.ts';
import { Button, FileDrop, Textarea } from '../../ui/index.ts';

export const MAX_IMAGES = 2;

/** The describe field: text, up to two images and a foot (credits and Create) in one framed box. */
export function DescribeBox({
  value,
  onChange,
  images,
  onImages,
  disabled,
  autoFocus,
  children,
}: {
  value: string;
  onChange: (text: string) => void;
  images: readonly File[];
  onImages: (files: File[]) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Right of the image control: the credit chip and the Create button. */
  children?: ReactNode;
}) {
  return (
    <div className="as-box flex flex-col gap-3 rounded-lg border border-border-strong bg-surface-raised p-3 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/30">
      <Textarea
        aria-label={AI_UI.heading}
        rows={4}
        maxLength={4000}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={AI_UI.placeholder}
        className="resize-none border-0 bg-transparent p-1 shadow-none focus:border-transparent focus-visible:border-transparent focus-visible:outline-none focus-visible:ring-0"
        onChange={(e) => onChange(e.target.value)}
      />
      {images.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {images.map((file, i) => (
            <li
              key={`${file.name}:${file.size}:${file.lastModified}`}
              className="flex min-h-9 items-center gap-2 rounded-md border border-border bg-surface-sunken ps-3 pe-1 text-sm"
            >
              <span className="max-w-48 truncate">{file.name}</span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${file.name}`}
                iconStart={<X aria-hidden />}
                onClick={() => onImages(images.filter((_, at) => at !== i))}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {images.length < MAX_IMAGES ? (
          <FileDrop
            multiple
            accept="image/png,image/jpeg"
            maxBytes={5 * 1024 * 1024}
            disabled={disabled}
            label={
              <span className="inline-flex items-center gap-2">
                <ImagePlus aria-hidden className="size-4" />
                {AI_UI.addImage}
              </span>
            }
            className="w-auto [&_.wl-file-drop]:flex-row [&_.wl-file-drop]:gap-2 [&_.wl-file-drop]:rounded-md [&_.wl-file-drop]:border-transparent [&_.wl-file-drop]:px-2 [&_.wl-file-drop]:py-1.5 [&_.wl-file-drop_svg.lucide-upload]:hidden"
            onFiles={(files) => onImages([...images, ...files].slice(0, MAX_IMAGES))}
          />
        ) : null}
        <div className="ms-auto flex flex-wrap items-center gap-2">{children}</div>
      </div>
    </div>
  );
}
