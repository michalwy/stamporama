import "server-only";
import { APIError } from "better-auth/api";
import { prisma, type Db } from "./db";

// A deleted account is closed for whoever signs in (#3485; ADR-0098), read from the account's own row, so it
// holds however the mark came to be there. The sign-in library asks for sessions in many places and the app
// asks the library in many more. All of them end in one of the two things here: a session is looked for, or
// one is made.

/** What an account that is not deleted looks like, as a condition. */
export const NOT_DELETED = { deletedAt: null, deletionStartedAt: null } as const;

/** Whether this account is there and deleted. */
export async function isDeletedAccount(userId: string): Promise<boolean> {
  return (await prisma.user.count({ where: { id: userId, NOT: NOT_DELETED } })) > 0;
}

/** `client` for the sign-in library: the same one, which finds no session of a deleted account. */
export function withoutDeletedAccounts(client: Db): Db {
  const ofNobodyDeleted = <Args extends { where?: object }>(args: Args): Args => ({
    ...args,
    where: { AND: [args.where ?? {}, { user: NOT_DELETED }] },
  });
  return client.$extends({
    name: "no-sessions-of-deleted-accounts",
    query: {
      session: {
        findFirst: ({ args, query }) => query(ofNobodyDeleted(args)),
        findMany: ({ args, query }) => query(ofNobodyDeleted(args)),
      },
    },
  }) as unknown as Db;
}

export const DELETED_ACCOUNT_TEXT =
  "This account was deleted. Until it is removed for good, an administrator of this instance can restore it.";

/** For the sign-in library's hook before it makes a session, whichever way the person came. */
export async function refuseDeletedAccount(session: { userId: string }): Promise<void> {
  if (await isDeletedAccount(session.userId)) throw new APIError("FORBIDDEN", { message: DELETED_ACCOUNT_TEXT });
}
