import type { ImageProps } from "next/image";

export function BrandImage({
  src,
  alt,
  width,
  height,
  className,
}: Pick<ImageProps, "alt" | "width" | "height" | "className"> & {
  src: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- The edge SPA serves the PNG directly.
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      className={className}
    />
  );
}
