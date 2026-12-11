import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

// The spacing system for every /app page. The side padding and the bottom
// room for the phone tab bar come from <Container> in the app layout; these
// four pieces give every page the same rhythm:
//   Page       one column, `space-y-6` between its sections
//   PageHeader title on the start side, actions on the end side
//   Section    optional h2, then its content, `space-y-4` inside
//   Card       `p-4 sm:p-6` box (cardClass for an <li>)
// Logical classes only, so Arabic (RTL) and English (LTR) both work.

const pageWidth = {
  // Lists and tables: the whole container.
  full: "",
  // Pages with a list plus forms (Staff, Product): readable rows.
  wide: "mx-auto max-w-3xl",
  // Forms: centred, never wider than 36rem.
  form: "mx-auto max-w-xl",
  // One short form or a choice list.
  narrow: "mx-auto max-w-md",
} as const;

export function Page({
  size = "full",
  className,
  ...props
}: ComponentProps<"div"> & { size?: keyof typeof pageWidth }) {
  return (
    <div
      className={cn("w-full space-y-6", pageWidth[size], className)}
      {...props}
    />
  );
}

export function PageHeader({
  title,
  description,
  back,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  // A "back" link shown above the title.
  back?: ReactNode;
  // Buttons, aligned to the end of the title row.
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("space-y-2", className)}>
      {back}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h1 className="min-w-0 text-2xl font-bold">{title}</h1>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {description && (
        <div className="text-muted-foreground">{description}</div>
      )}
    </header>
  );
}

export function Section({
  title,
  titleId,
  className,
  children,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  title?: ReactNode;
  // The id of the h2, so a list inside can name itself with aria-labelledby.
  titleId?: string;
}) {
  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className={cn("space-y-4", className)}
      {...props}
    >
      {title && (
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}

// For an <li> or any element that must look like a card.
export const cardClass = "rounded-xl border bg-card p-4 shadow-sm sm:p-6";

export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn(cardClass, className)} {...props} />;
}

// A form column: fields `space-y-4`, centred, at most 28rem wide.
export const formClass = "mx-auto w-full max-w-md space-y-4";

// A pill for a role or status. Same colours as the neutral UI, no new tint.
export function Chip({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground",
        className,
      )}
      {...props}
    />
  );
}
