import {
  unstable_isUnrecognizedActionError,
  unstable_rethrow,
} from "next/navigation";

// When the connection drops, a Server Action throws in the browser, React
// shows the error page and everything typed is gone. With this, the form
// gets `lost` as its answer instead, and stays (T-SAL-1, #175):
//
//   useActionState(orNoAnswer(saveAction, { formError: "noAnswer" }), {})
//
// `lost` can be a function of the last answer, to keep parts of it.
//
// The action may have worked and only its answer got lost, so never say
// "nothing was saved". If sending it again could save twice (a new product, a
// stock change, a note), the message must say: check first.
export function orNoAnswer<State extends object>(
  action: (prev: State, data: FormData) => Promise<State>,
  lost: State | ((prev: State) => State),
) {
  return async (prev: State, data: FormData): Promise<State> => {
    try {
      return await action(prev, data);
    } catch (error) {
      unstable_rethrow(error); // a redirect is not a problem
      // The page is older than the server (a new version went live): trying
      // again can't work, only the error page's reload can.
      if (unstable_isUnrecognizedActionError(error)) throw error;
      // A new object each time, or useSendOnce stays locked.
      return { ...(typeof lost === "function" ? lost(prev) : lost) };
    }
  };
}
