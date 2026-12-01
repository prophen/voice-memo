import { Link } from "~/components/navigation";
import { BrandImage } from "~/components/brand-image";

export function Brand({ stacked = false }: { stacked?: boolean }) {
  return (
    <Link href="/" className={stacked ? "brand brand-stacked" : "brand"}>
      <BrandImage
        src={
          stacked
            ? "/thoughtjar/stacked-trim.png"
            : "/thoughtjar/horizontal-trim.png"
        }
        alt="Thoughtjar"
        width={stacked ? 702 : 1230}
        height={stacked ? 973 : 609}
      />
    </Link>
  );
}
