// Operations of the connected-app interface on the catalogue (#3461): stamps, issues, areas,
// checklists, prices, sizes, translations and imports.
import { TYPED } from "../build";
import type { Ask, OperationList } from "../types";

const YES = true;

export const catalogOperations: OperationList = {
  get_collection_vocabulary: () => ({}),
  search_collection: () => ({ query: "stamp" }),
  resolve_catalog_numbers: ({ id }) => ({ numbers: ["10"], vendor: id("catalog_vendor") }),
  get_stamp: ({ id }) => ({ stamp_id: id("stamp"), include_specialised: YES }),
  get_issue: ({ id }) => ({ issue_id: id("issue"), include_specialised: YES }),
  get_stamp_images: ({ id }) => ({ stamps: [id("stamp")] }),
  get_view_pictures: ({ id }) => ({ stamps: [id("stamp")], copies: [id("item")], offers: [id("offer.preparing")] }),
  show_issue_sheet: ({ id }) => ({ issue_id: id("issue"), include_specialised: YES }),
  list_issues: ({ id }) => ({ area: id("collection_area"), catalogue: id("catalog_vendor"), include_numbers: YES, issue_format: [id("stamp_issue_format")] }),
  list_stamps: ({ id }) => ({ area: id("collection_area"), issue_format: [id("stamp_issue_format")] }),

  create_issue: ({ id }) => ({
    area: id("collection_area"),
    year: 1960,
    name: TYPED,
    catalog_numbers: [`${id("catalog_vendor")}: 500-502`],
    size_preset: id("stamp_size_preset"),
  }),
  create_issues: ({ id }) => ({
    issues: [`area=${id("collection_area")}\nyear=1960\nname=${TYPED}\ncatalog_numbers=${id("catalog_vendor")}: 500-502`],
  }),
  update_issue: ({ id }) => ({ issue_id: id("issue"), name: TYPED, catalog_numbers: [`${id("catalog_vendor")}: 10-12`] }),
  delete_issue: ({ id }) => ({ issue_id: id("issue.empty") }),
  move_issue_to_area: ({ id }) => ({ issue_id: id("issue"), area: id("collection_area.child") }),
  add_issue_stamps: ({ id }) => ({
    issue_id: id("issue"),
    catalog_numbers: [`${id("catalog_vendor")}: 500-502`],
    size_preset: id("stamp_size_preset"),
    checklist: id("checklist.second"),
  }),
  add_stamp_variants: ({ id }) => ({
    stamp_id: id("stamp"),
    numbers: "b,c",
    catalogue: id("catalog_vendor"),
    subtype: id("stamp_subtype"),
    issue_id: id("issue"),
  }),
  update_stamp: ({ id }) => ({
    stamp_id: id("stamp"),
    name: TYPED,
    color: id("stamp_color"),
    watermark: id("stamp_watermark"),
    paper: id("stamp_paper"),
    printing: id("stamp_printing"),
    issue_format: id("stamp_issue_format"),
    catalog_numbers: [`${id("catalog_vendor")}: 99`],
  }),
  update_stamps: ({ id }) => ({
    updates: [`stamp=${id("stamp")}; name=${TYPED}; color=${id("stamp_color")}; issue_format=${id("stamp_issue_format")}`],
  }),
  move_stamp_variant: ({ id }) => ({ stamp_id: id("stamp.second"), parent: id("stamp"), issue_id: id("issue") }),
  delete_stamp_variant: ({ id }) => ({ stamp_id: id("stamp.unnamed") }),
  delete_stamp: ({ id }) => ({ stamp_id: id("stamp.unused") }),
  move_stamp_to_issue: ({ id }) => ({ stamp_id: id("stamp.second"), issue_id: id("issue.second"), from_issue_id: id("issue") }),
  create_subtype: () => ({ name: TYPED, acts_as_variant: YES }),
  update_subtype: ({ id }) => ({ subtype_id: id("stamp_subtype"), name: TYPED }),
  add_stamp_attribute_values: () => ({ attribute: "color", names: [TYPED] }),
  create_issue_format: () => ({ name: TYPED, abbreviation: "typ" }),
  update_issue_format: ({ id }) => ({ issue_format_id: id("stamp_issue_format"), name: TYPED }),
  set_issue_format_order: ({ id }) => ({ issue_formats: [id("stamp_issue_format.unused"), id("stamp_issue_format")] }),

  set_stamp_colnect_id: ({ id }) => ({ stamp: id("stamp.loose"), colnect_id: "910050" }),
  set_stamp_colnect_ids: ({ id }) => ({ pairs: [`stamp=${id("stamp.loose")}; colnect_id=910050`] }),
  match_colnect_ids: () => ({ entries: ["colnect_id=910050; numbers=Mi: 12"], apply: YES }),
  move_colnect_id: ({ id }) => ({ from_stamp: id("stamp"), to_stamp: id("stamp.variant") }),

  list_catalog_editions: ({ id }) => ({ area: id("collection_area") }),
  get_catalog_prices: ({ id }) => ({
    stamp: id("stamp"),
    edition: id("catalog_edition"),
    condition: id("stamp_condition"),
  }),
  set_catalog_prices: ({ id }) => ({
    edition: id("catalog_edition"),
    prices: [`stamp=${id("stamp")}; condition=${id("stamp_condition.second")}; certificate=${id("certificate_status")}; format=${id("stamp_format")}; price=12.50`],
  }),
  clear_catalog_prices: ({ id }) => ({
    edition: id("catalog_edition"),
    cells: [`stamp=${id("stamp")}; condition=${id("stamp_condition")}`],
  }),
  find_missing_catalogue_prices: ({ id }) => ({
    stamps: [id("stamp.second")],
    edition: id("catalog_edition"),
    conditions: [id("stamp_condition.second")],
    certificates: [id("certificate_status")],
    formats: [id("stamp_format")],
  }),

  get_catalogue_percentages: () => ({}),
  set_catalogue_percentage: ({ id }) => ({ catalog: id("catalog_name"), percent: "15" }),

  list_areas: ({ id }) => ({ under: id("collection_area") }),
  create_area: ({ id }) => ({
    name: TYPED,
    parent: id("collection_area"),
    catalogues: [id("catalog_vendor")],
    leading_catalogue: id("catalog_vendor"),
    price_books: [id("catalog_name")],
    valuing_book: id("catalog_name"),
  }),
  update_area: ({ id }) => ({
    area_id: id("collection_area"),
    name: TYPED,
    catalogues: [id("catalog_vendor")],
    leading_catalogue: id("catalog_vendor"),
    price_books: [id("catalog_name")],
    valuing_book: id("catalog_name"),
  }),
  move_area: ({ id }) => ({ area_id: id("collection_area.child"), parent: id("collection_area.branch") }),
  set_area_order: ({ id }) => ({ areas: [id("collection_area.empty"), id("collection_area")] }),

  list_checklists: ({ id }) => ({ issue_id: id("issue"), include_specialised: YES }),
  list_checklist_stamps: ({ id }) => ({ checklist_id: id("checklist") }),
  create_checklist: ({ id }) => ({ name: TYPED, issue_id: id("issue") }),
  update_checklist: ({ id }) => ({ checklist_id: id("checklist"), name: TYPED }),
  add_checklist_stamps: ({ id }) => ({ checklist_id: id("checklist.spanning"), stamps: [id("stamp.loose")] }),
  remove_checklist_stamps: ({ id }) => ({ checklist_id: id("checklist"), stamps: [id("stamp")] }),
  set_checklist_order: ({ id }) => ({ checklist_id: id("checklist"), stamps: [id("stamp.second"), id("stamp")] }),
  follow_issue_order: ({ id }) => ({ checklist_id: id("checklist") }),
  order_checklists: ({ id }) => ({ issue_id: id("issue"), checklists: [id("checklist")] }),
  update_checklists: ({ id }) => ({
    entries: [`checklist_id=${id("checklist.spanning")}\nname=${TYPED}\nadd=${id("stamp.loose")}`, `issue_id=${id("issue")}\nname=${TYPED} 2\nadd=${id("stamp")}`],
    apply: YES,
  }),
  delete_checklist: ({ id }) => ({ checklist_id: id("checklist.spanning") }),

  export_catalogue: ({ id }) => ({
    area: id("collection_area"),
    include: ["issues", "stamps", "checklists", "prices", "copies"],
    edition: id("catalog_edition"),
  }),
  create_import: () => ({ kind: "stamp_names" }),
  preview_import: ({ id }) => ({ import_id: id("agent_import") }),
  apply_import: ({ id }) => ({ import_id: id("agent_import.checked") }),
  revert_import: ({ id }) => ({ import_id: id("agent_import.applied") }),

  list_size_presets: () => ({}),
  get_stamp_size: ({ id }) => ({ stamp: id("stamp"), include_specialised: YES }),
  create_size_preset: () => ({ width_mm: "21.5", height_mm: "33", name: TYPED }),
  update_size_preset: ({ id }) => ({ preset_id: id("stamp_size_preset"), name: TYPED }),
  set_stamp_size: ({ id }) => ({ stamp: id("stamp"), width_mm: "21.5", height_mm: "33", overwrite: YES }),
  preview_stamp_size_apply: ({ id }) => ({ preset: id("stamp_size_preset"), issue_id: id("issue"), overwrite: YES }),
  apply_stamp_size: ({ id }) => ({ preset: id("stamp_size_preset.second"), checklist_id: id("checklist"), overwrite: YES }),

  find_missing_translations: ({ id }) => ({ language: "de", area: id("collection_area"), include_specialised: YES }),
  set_translations: ({ id }) => ({
    language: "de",
    translations: [`issue.name.${id("issue")}: ${TYPED}`, `checklist.name.${id("checklist")}: ${TYPED}`],
  }),

  get_valuation_methods: () => ({}),
  set_valuation_method_role: ({ id }) => ({ method: "michel", role: "used", condition: id("stamp_condition") }),
};

/** One row of an import's file, by the kind of the import: what a file can name of the collection. */
export const importRows: Readonly<Record<string, (ask: Ask) => object>> = {
  colnect_ids: ({ id }) => ({ stampId: id("stamp.loose"), colnectId: "910050" }),
  catalog_numbers: ({ id }) => ({ stampId: id("stamp"), catalogNumbers: [`${id("catalog_vendor")}: 99`] }),
  prices: ({ id }) => ({
    stampId: id("stamp"),
    edition: id("catalog_edition"),
    condition: id("stamp_condition.second"),
    certificate: id("certificate_status"),
    format: id("stamp_format"),
    amount: "12.50",
  }),
  checklists: ({ id }) => ({ checklistId: id("checklist.spanning"), add: [id("stamp.loose")] }),
  issues: ({ id }) => ({
    area: id("collection_area"),
    year: 1960,
    name: TYPED,
    catalogNumbers: [`${id("catalog_vendor")}: 500-502`],
    sizePreset: id("stamp_size_preset"),
  }),
  translations: ({ id }) => ({ key: `issue.name.${id("issue")}`, language: "de", text: TYPED, replace: true }),
  stamp_names: ({ id }) => ({ stampId: id("stamp"), name: TYPED, replace: true }),
  issue_formats: ({ id }) => ({ stampId: id("stamp"), issueFormat: id("stamp_issue_format.unused") }),
  stamp_attributes: ({ id }) => ({
    stampId: id("stamp"),
    color: id("stamp_color.unused"),
    watermark: id("stamp_watermark"),
    paper: id("stamp_paper"),
    printing: id("stamp_printing"),
    replace: true,
  }),
  issue_stamps: ({ id }) => ({
    issueId: id("issue"),
    catalogNumbers: [`${id("catalog_vendor")}: 500-502`],
    checklist: id("checklist.second"),
    sizePreset: id("stamp_size_preset"),
  }),
  stamp_variants: ({ id }) => ({
    stampId: id("stamp"),
    numbers: "b,c",
    catalogue: id("catalog_vendor"),
    subtype: id("stamp_subtype"),
    issueId: id("issue"),
  }),
};
