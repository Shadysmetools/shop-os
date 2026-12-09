import { cn } from "@/lib/utils";

// One shared width and side padding for the header, the menu and the page, so
// their edges line up at every screen size. Symmetric, so safe in RTL.
export function Container({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8", className)}
      {...props}
    />
  );
}
