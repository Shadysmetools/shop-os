// Who made a line of a ledger (stock T-UX-3, contacts T-CON-4). The database
// decides what comes back: a cashier gets first names only and no email;
// owners and managers get the full name and the email. The name is the
// user's own and can be faked, so the email (which can't) is its own element
// on its own line: a name typed to look like "Mona · owner@shop.com" can't
// pass for it. The name was copied onto the line, so a deleted account still
// shows it.
export function Who({
  by,
  deleted,
  someone,
}: {
  by: {
    userName: string | null;
    userEmail: string | null;
    userDeleted: boolean;
  };
  deleted: string;
  someone: string;
}) {
  const { userName, userEmail, userDeleted } = by;
  return (
    <span className="flex flex-col items-start">
      <bdi>{userName ?? (userDeleted ? deleted : someone)}</bdi>
      {userEmail && <bdi className="text-xs break-all">{userEmail}</bdi>}
      {userName && userDeleted && <span className="text-xs">{deleted}</span>}
    </span>
  );
}
