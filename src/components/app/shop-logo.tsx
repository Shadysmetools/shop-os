import { logoColour, logoLetter } from "@/lib/shop/logo-placeholder";
import { cn } from "@/lib/utils";

// The shop logo: the uploaded picture, or a coloured tile with the first
// letter of the shop name. `size` is a Tailwind size class ("size-10").
export function ShopLogo({
  shopId,
  name,
  url,
  alt = "",
  className = "size-10",
}: {
  shopId: string;
  name: string;
  url: string | null;
  alt?: string;
  className?: string;
}) {
  if (url) {
    return (
      // A signed Storage link: next/image would need the Supabase host
      // configured for each environment, and logos are already small.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={alt}
        className={cn("shrink-0 rounded-xl border object-cover", className)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: logoColour(shopId) }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl font-bold text-white",
        className,
      )}
    >
      {logoLetter(name)}
    </span>
  );
}
