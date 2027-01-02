// Operations on what the collector holds and wants (#3461): copies, scans, goals and albums.
import { TYPED } from "../build";
import type { OperationList } from "../types";

const YES = true;

export const holdingOperations: OperationList = {
  get_action_items: () => ({}),
  get_copy: ({ id }) => ({ copy_id: id("item") }),
  set_copy_stamp: ({ id }) => ({ copy_id: id("item"), stamp_ids: [id("stamp.variant")], note: TYPED }),
  set_copy_valuation: ({ id }) => ({ copy_id: id("item"), valuation_method: "michel" }),
  update_copy: ({ id }) => ({
    copy_id: id("item"),
    condition: id("stamp_condition.second"),
    notes: TYPED,
    add_tags: [id("tag.second")],
    remove_tags: [id("tag")],
    location: id("location.second"),
  }),
  update_copies: ({ id }) => ({
    updates: [`copy=${id("item")}\ncondition=${id("stamp_condition.second")}\nnotes=${TYPED}\nlocation=${id("location.second")}`],
  }),
  get_location_refs: ({ id }) => ({ location: id("location") }),
  list_holdings: ({ id }) => ({
    issue_id: id("issue"),
    stamp_id: id("stamp"),
    area: id("collection_area"),
    location: id("location"),
    condition: id("stamp_condition"),
    issue_format: [id("stamp_issue_format")],
  }),
  summarize_valuation: ({ id }) => ({
    issue_id: id("issue"),
    stamp_id: id("stamp"),
    area: id("collection_area"),
    location: id("location"),
    condition: id("stamp_condition"),
    issue_format: [id("stamp_issue_format")],
  }),

  list_scan_tiles: ({ id }) => ({ purchase_id: id("purchase"), state: "any", with_answers: YES }),
  get_scan_tile_image: ({ id }) => ({ tile_id: id("scan_tile"), side: "front" }),
  add_tile_candidates: ({ id }) => ({ tile_id: id("scan_tile"), stamps: [id("stamp.loose")] }),
  remove_tile_candidates: ({ id }) => ({ tile_id: id("scan_tile"), stamps: [id("stamp")] }),
  set_tile_perforation: ({ id }) => ({ tile_id: id("scan_tile"), perforation: "comb 11½ x 11" }),
  check_tile_shortlists: ({ id }) => ({ entries: [`tile_id=${id("scan_tile")}; stamps=${id("stamp")}`] }),

  find_checklist_gaps: ({ id }) => ({ issueId: id("issue"), include_specialised: YES }),
  get_completeness_report: ({ id }) => ({ goal: id("collecting_goal"), line: id("collecting_goal_scope") }),
  list_goal_positions: ({ id }) => ({ goal: id("collecting_goal"), status: "any" }),
  list_goal_to_certify: ({ id }) => ({ goal: id("collecting_goal") }),
  match_goals: ({ id }) => ({
    stamp_ids: [id("stamp")],
    condition: id("stamp_condition"),
    certificate: id("certificate_status"),
    format: id("stamp_format"),
  }),
  create_collecting_goal: ({ id }) => ({
    name: TYPED,
    condition_priority: id("condition_preset"),
    certificate_requirements: id("certificate_preset"),
    scope: [`area=${id("collection_area")}`],
    formats: [id("stamp_format")],
  }),
  update_collecting_goal: ({ id }) => ({
    goal_id: id("collecting_goal"),
    name: TYPED,
    condition_priority: id("condition_preset"),
    certificate_requirements: id("certificate_preset"),
    scope: [`area=${id("collection_area")}`],
    formats: [id("stamp_format")],
  }),
  order_collecting_goals: ({ id }) => ({ goals: [id("collecting_goal.second"), id("collecting_goal")] }),
  create_condition_priority: ({ id }) => ({ name: TYPED, tiers: [id("stamp_condition"), id("stamp_condition.second")] }),
  update_condition_priority: ({ id }) => ({ priority_id: id("condition_preset"), name: TYPED, tiers: [id("stamp_condition"), id("stamp_condition.second")] }),
  order_condition_priorities: ({ id }) => ({ priorities: [id("condition_preset.unused"), id("condition_preset")] }),
  create_certificate_requirements: ({ id }) => ({ name: TYPED, certificate_ladder: [`100: ${id("certificate_status")}`] }),
  update_certificate_requirements: ({ id }) => ({
    set_id: id("certificate_preset"),
    name: TYPED,
    certificate_ladder: [`100: ${id("certificate_status")}`],
  }),
  order_certificate_requirements: ({ id }) => ({ sets: [id("certificate_preset.unused"), id("certificate_preset")] }),
  list_albums: ({ id }) => ({ goal: id("collecting_goal"), include_specialised: YES }),
};
