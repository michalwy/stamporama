import "server-only";
import { createStampAttribute, getStampAttributeLists } from "../../stamp-attributes";
import { STAMP_ATTRIBUTE_KINDS, type StampAttributeKind } from "../../stamp-attribute-kinds";
import { logError } from "../../platform/server-log";
import { checkBatchSize, countStatuses, refusalOf, refused, type BatchRefusal } from "../batch";
import { requiredString, stringList } from "../params";
import type { Operation, OperationContext, ParsedParams } from "../types";

// The four stamp-attribute dictionaries (#3811): add colours, watermarks, papers and printings, so that
// an assistant working from a catalogue does not stop at the first shade the collection has never named.
//
// **With the collector's agreement in the conversation** (the owner, 2027-01-02): the description tells
// the assistant to show the missing names beside the closest ones there are, and to add what the
// collector agreed to. Nothing here checks that it did, as for every other write. What the server does
// hold: **no value is ever added as a side effect** — `update_stamp` and the `stamp_attributes` import
// refuse an unknown one and point here.
//
// Each write is the Settings panel's own, `createStampAttribute`: at the end of the collector's order. A
// name the dictionary has, whatever its case or the spaces around it, is answered with that value and not
// added again. **Renaming, reordering, deleting, the Colnect word and the translated names stay where they
// are set today**; `tests/unit/agent-api-operation-boundary.test.ts` keeps those writes out.

/** The most names one call takes. */
export const MAX_STAMP_ATTRIBUTE_NAMES = 100;

const STATUSES = ["added", "already_there", "refused"] as const;

interface AttributeValueAnswer {
  readonly index: number;
  readonly status: "added" | "already_there";
  readonly id: string;
  readonly name: string;
}

export interface AddedAttributeValues {
  readonly attribute: StampAttributeKind;
  readonly added: number;
  readonly alreadyThere: number;
  readonly refused: number;
  readonly values: readonly ((AttributeValueAnswer | BatchRefusal) & { readonly entry: string })[];
}

const sameName = (name: string) => name.trim().toLocaleLowerCase();

export async function addStampAttributeValues(context: OperationContext, params: ParsedParams): Promise<AddedAttributeValues> {
  // The parameter's closed list has already let only these four through.
  const attribute = requiredString(params, "attribute") as StampAttributeKind;
  const names = stringList(params, "names");
  checkBatchSize(names, "names", MAX_STAMP_ATTRIBUTE_NAMES, "name", '["Carmine", "Deep rose"]');

  const held = new Map<string, { id: string; name: string }>();
  for (const { id, name } of (await getStampAttributeLists(context.ownerId, context.collectionId))[attribute]) {
    if (!held.has(sameName(name))) held.set(sameName(name), { id, name });
  }

  const values: AddedAttributeValues["values"][number][] = [];
  for (const [index, entry] of names.entries()) {
    const name = entry.trim();
    if (name === "") {
      values.push({ ...refused(index, "The name is blank. Send the name as the catalogue or the collector writes it."), entry });
      continue;
    }
    const there = held.get(sameName(name));
    if (there) {
      values.push({ index, entry, status: "already_there", ...there });
      continue;
    }
    try {
      const id = await createStampAttribute(context.ownerId, context.collectionId, attribute, { name });
      held.set(sameName(name), { id, name });
      values.push({ index, entry, status: "added", id, name });
    } catch (err) {
      logError("[api/v1] add_stamp_attribute_values name failed", err);
      values.push({ ...refusalOf(index, err), entry });
    }
  }
  const { added, already_there: alreadyThere, refused: refusedCount } = countStatuses(values, STATUSES);
  return { attribute, added, alreadyThere, refused: refusedCount, values };
}

export const addStampAttributeValuesOperation: Operation = {
  name: "add_stamp_attribute_values",
  method: "POST",
  path: "/stamp-attribute-values",
  description: `Add colours, watermarks, papers or printings to the collection's own lists, as the Settings panel does: at the end of the collector's order, in the order sent. **Ask the collector first.** Show them the names that are missing, each next to the closest ones the list already has (\`colors\`, \`watermarks\`, \`papers\` and \`printings\` in \`get_collection_vocabulary\`) — a catalogue's shade is often one they already keep under another name or in another language — and add only the names they agreed to in this conversation. Use it when \`update_stamp\` or a \`stamp_attributes\` import refuses a value the list does not have; afterwards the value is accepted at once, and the import is previewed again. Each name is answered on its own, and a refused one does not stop the others; one the list already has, whatever its case, is answered with that value and not added again. Renaming, reordering and deleting a value stay with the collector, in Settings.`,
  writes: true,
  parameters: [
    {
      name: "attribute",
      in: "body",
      type: "string",
      required: true,
      description: "Which of the four lists the names go to.",
      values: STAMP_ATTRIBUTE_KINDS,
    },
    {
      name: "names",
      in: "body",
      type: "string[]",
      required: true,
      answersBlankEntries: true,
      description: `The names the collector agreed to, in the collection's own language, one per entry, at most ${MAX_STAMP_ATTRIBUTE_NAMES}: \`["Carmine", "Deep rose"]\`.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "`attribute`, the counts `added`, `alreadyThere` and `refused`, and `values` in the order sent — each with its `index`, the `entry` as sent and its `status`: `added` or `already_there` with the value's `id` and `name`, or `refused` with the `reason`.",
  },
  handler: async (context, params) => addStampAttributeValues(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const stampAttributesOperations: readonly Operation[] = [addStampAttributeValuesOperation];
