// A radio that looks like a button: the real radio is invisible and covers
// its label (so a tap hits it; still a radio for keyboards and screen
// readers). The label shows it's picked and the focus ring.
export const choiceClass =
  "relative flex cursor-pointer items-center justify-center rounded-lg border border-input text-center font-medium has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50";
