import { useActionState } from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";

type Lost<State> = State | ((prev: Awaited<State>) => State);

// useActionState for a form that also works BEFORE the page is ready
// (<form action={early}>): there the browser itself sends the form, which
// only works with the Server Action as it is. Once ready, `send` is used,
// and a dropped connection gives `lost` instead of the error page (#175):
//
//   const { state, send, early, pending } = useSafeActionState(saveAction, {
//     formError: "noAnswer",
//   });
//   <form action={early} onSubmit={...send(data) in a transition...}>
export function useSafeActionState<State extends object>(
  action: (prev: State, data: FormData) => Promise<State>,
  lost: Lost<State>,
) {
  type Action = (
    prev: Awaited<State>,
    data: FormData,
  ) => Promise<Awaited<State>>;
  const [earlyState, early] = useActionState<State, FormData>(
    action as unknown as Action,
    {} as Awaited<State>,
  );
  const [state, send, pending] = useActionState<State, FormData>(
    orNoAnswer(action, lost as State) as unknown as Action,
    earlyState,
  );
  return { state, send, early, pending };
}
