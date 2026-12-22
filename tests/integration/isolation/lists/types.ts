// What an entry of the isolation lists looks like (#3461). Pure: the unit suite reads the lists to
// say that every route, action, operation, page and shared link is in one.

/**
 * What a call is made of. **Every id a call carries is asked for here**, which is what lets one
 * line stand for all the ways of asking: the suite makes the call with every id the other account's,
 * then with one of them at a time the other's and the rest the caller's own, and last with all of
 * them the caller's own.
 */
export interface Ask {
  /** The id of a row of the filled collection, by its name in `world.ts`: `id("sale")`. */
  id(row: string): string;
  /** Something else that names a row across accounts, by the row it names: a slug, a file's key. */
  of(row: string, value: (mark: string) => string): string;
  /**
   * The raw secret behind a link or a token of the caller's **own** collection, whoever's the ids
   * beside it are. A secret is the permission itself: holding another's is being let in by them.
   */
  secret(name: string): string;
}

export interface CallNotes {
  /**
   * Why the call is refused even when every id is the caller's own — it needs a marketplace, say.
   * Without it, the call with the caller's own ids has to succeed: that is what shows that the other
   * calls were refused for whose the ids were, and not for something else about them.
   */
  readonly refusesOwn?: string;
  /** Why the call with the caller's own ids neither writes a row nor answers with one's text. */
  readonly saysNothing?: string;
  /** Why the call reaches the caller's own collection on purpose also once that is closed (#3485). */
  readonly reachesClosed?: string;
}

export interface ActionEntry extends CallNotes {
  readonly args: (ask: Ask) => readonly unknown[];
}

/** The actions of one file of `src/app/actions`, by name; and those open on purpose, with the reason. */
export interface ActionList {
  readonly file: string;
  readonly entries: Readonly<Record<string, ActionEntry | ActionEntry["args"]>>;
  readonly open?: Readonly<Record<string, string>>;
}

export interface RouteCall extends CallNotes {
  /** The values of the address's own parameters. */
  readonly params?: (ask: Ask) => Readonly<Record<string, string | readonly string[]>>;
  readonly query?: (ask: Ask) => Readonly<Record<string, string | readonly string[]>>;
  /** A JSON body, or a form or bytes as they are. */
  readonly body?: (ask: Ask) => unknown;
  readonly headers?: (ask: Ask) => Readonly<Record<string, string>>;
}

/** Routes by `METHOD path`, the path as its folder under `src/app` spells it. */
export type RouteList = Readonly<Record<string, RouteCall>>;

export interface OperationEntry extends CallNotes {
  readonly params: (ask: Ask) => Readonly<Record<string, unknown>>;
}

/** Operations of the connected-app interface, by name. */
export type OperationList = Readonly<Record<string, OperationEntry | OperationEntry["params"]>>;

export interface PageCall extends CallNotes {
  readonly params?: (ask: Ask) => Readonly<Record<string, string>>;
  readonly search?: (ask: Ask) => Readonly<Record<string, string>>;
}

/** Pages and layouts by their file under `src/app`. */
export type PageList = Readonly<Record<string, PageCall>>;

/** Entries that any account may reach on purpose, each with the reason. */
export type OpenList = Readonly<Record<string, string>>;
