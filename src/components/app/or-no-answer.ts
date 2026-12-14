import { unstable_rethrow } from "next/navigation";

// When the connection drops, a Server Action throws in the browser, React
// shows the error page and everything typed is gone. With this, the form
// gets `lost` as its answer instead, and stays (T-SAL-1):
//
//   useActionState(orNoAnswer(saveAction, { formError: "noAnswer" }), {})
//
// The action may have worked and only its answer got lost, so never say
// "nothing was saved", and make sure sending it again is safe.
export function orNoAnswer<State extends object>(
  action: (prev: State, data: FormData) => Promise<State>,
  lost: State,
) {
  return async (prev: State, data: FormData): Promise<State> => {
    try {
      return await action(prev, data);
    } catch (error) {
      unstable_rethrow(error); // a redirect is not a problem
      return { ...lost }; // a new object, or useSendOnce stays locked
    }
  };
}
